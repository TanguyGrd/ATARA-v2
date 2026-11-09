# Contre-audit indépendant — PR #7 (`fix/witness-qualification-and-incremental-accounting`, `a14b478`) et décision architecturale

Auditeur : Claude Code, auditeur de sécurité indépendant d'ATARA V2. Quatrième tour technique. Objet : (A) vérifier le durcissement du contrat de témoin et la comptabilité incrémentale ; (B) interpréter le diagnostic TPM réel ; (C) comparer trois architectures candidates pour une racine anti-restauration ; (D) scoper le travail de préparation Monero qui peut avancer sans matériel qualifié.

## Méthodologie — ce qui a été réellement exécuté

Worktree séparé, sans toucher à mes branches d'audit précédentes. Démon Docker redémarré (après nettoyage d'un fichier PID obsolète). Tout ce qui suit a été exécuté pour de vrai :
- `npm ci --ignore-scripts`, `npm run check` (95/95), deux ré-exécutions supplémentaires de `npm test` pour vérifier l'absence de régression d'instabilité après le passage à `--test-concurrency=1`.
- `npm run demo`, `npm run test:adversarial` (11 PoC historiques rejoués).
- **Mon PoC 10 original du tour PR #5, rejoué tel quel, sans aucune modification de ma part**, contre le nouveau code — pour vérifier moi-même, indépendamment de leur propre test, qu'il échoue désormais.
- `node scripts/test-isolation.mjs` contre de vrais conteneurs Docker.
- `npm run benchmark -- 5000` reproduit intégralement dans cet environnement.
- `verify-accounting` exécuté via la bibliothèque et via le vrai binaire CLI (`admin.ts`).
- Vérification directe dans ce sandbox Linux de l'absence de `/dev/tpm*`, pour corroborer indépendamment un point du diagnostic (sans jamais prétendre que cela renseigne sur le TPM de la machine Windows de Codex).
- Deux recherches ciblées sur les primitives de compteur anti-rollback exposées (ou non) par Android StrongBox et Apple Secure Enclave, pour fonder la Partie C sur des faits vérifiés plutôt que des suppositions.

## Partie A — Vérification technique

### 1. Rejet de tous les témoins factices injectés en production — **CONFIRMÉ**

`packages/agent-payment-security/src/store.ts` (nouveau, 11 lignes) :
```ts
export class PaymentStore extends LedgerEngine {
  constructor(directory: string, ...unsupported: unknown[]) {
    if (unsupported.length !== 0) fail('UNQUALIFIED_WITNESS',503);
    super(directory);
  }
  override enrollSimulationWitness(): void { fail('ROLLBACK_PROTECTION_UNAVAILABLE',503); }
}
```
`PaymentStore` rejette **tout** argument supplémentaire, quelle que soit sa forme, **avant même d'appeler `super()`** — donc avant d'ouvrir SQLite. Confirmé par lecture et par exécution : mon PoC 10 original (`security-audit/counter-audit-pr5/adversarial/10-trivial-witness-acceptance.ts`), rejoué sans modification, échoue maintenant avec `UNQUALIFIED_WITNESS` dès la ligne `new PaymentStore(dir, { simulationWitness: witness })` — avant même la création du répertoire d'état.

La chaîne de confiance sous-jacente (`witness.ts`) est elle-même soigneusement construite :
- `createSimulationSession()` exige dynamiquement `tests/support/simulation-witness.ts` (absent des images livrées) et échoue `SIMULATION_TOOLING_UNAVAILABLE` sinon.
- Le backend concret (`TestWitness`) utilise un `WeakSet` rempli **uniquement** par son propre constructeur (`knownTestWitnesses.add(this)`), donc un objet forgé via `Object.create(TestWitness.prototype)` (qui contourne le constructeur) est rejeté `UNREGISTERED_TEST_WITNESS` — j'ai vérifié ce point précis dans leurs tests et il est cohérent avec le code lu.
- `TestWitness.prototype` est **gelé** (`Object.freeze`), et `bindKnownTestWitness` relie les méthodes via `TestWitness.prototype.X.bind(w)`, pas `w.X` — un monkey-patch d'instance (`witness.verify = () => {}`) est donc ignoré.
- `LedgerEngine` a un constructeur **protégé** ; j'ai vérifié que leur test `Reflect.construct(LedgerEngine,[dir,forged])` échoue bien `UNQUALIFIED_WITNESS`, cohérent avec `resolveWitnessSession` qui ne reconnaît que les sessions émises par `createSimulationSession`.

C'est un durcissement net et correctement ciblé contre exactement la classe d'attaque que mon PoC 10 démontrait, sans affaiblir aucun autre contrôle.

### 2. Impossibilité d'activer le mode simulation dans le gateway livré — **CONFIRMÉ en conditions réelles**

`node scripts/test-isolation.mjs` rejoué contre de vrais conteneurs : le script exécute maintenant, **dans le vrai conteneur gateway**, exactement mon scénario PoC 10 (`new PaymentStore('/tmp/rejected',{simulationWitness:fake})`) et vérifie `UNQUALIFIED_WITNESS`, plus `createSimulationSession(fake)` → `SIMULATION_TOOLING_UNAVAILABLE`. Résultat observé : **PASS**. `apps/local-gateway/src/gateway-process.ts` et `admin-command.ts` n'ont reçu aucune modification qui introduirait un chemin de contournement — toujours aucune lecture d'environnement, de drapeau CLI ou de route HTTP liée à un témoin.

### 3. Compteurs transactionnels sous concurrence réelle — **CONFIRMÉ**

Le nouveau `usage_totals(scope,subject,period,cost)` (schéma 4) est mis à jour dans `#account()`, appelé à l'intérieur de `reserve()`, lui-même dans `#atTime` → `#transaction` (même `BEGIN IMMEDIATE` que toujours) **et** protégé par un `SAVEPOINT financial_decision` qui annule toutes les mutations financières (paiement + cinq cumuls) si une erreur métier survient après une écriture partielle, sans perdre l'avancée de l'horloge de confiance. Les tests de concurrence existants (12/20/25 processus) ont été rejoués avec succès avec ce nouveau mécanisme actif — je n'ai pas eu besoin d'écrire un nouveau test de course, celui déjà présent (`concurrent agents atomically share recipient or wallet ceilings`) exerce directement les compteurs sous le même `BEGIN IMMEDIATE`.

### 4. Migration des anciens schémas sans réinitialisation des plafonds — **CONFIRMÉ**

Lecture du constructeur de `LedgerEngine` : si `version?.value !== '4'`, les cumuls sont **reconstruits exactement** depuis les lignes `payments` existantes (`#exactTotals()`), jamais depuis une valeur supposée ou remise à zéro. Une base déjà en schéma 4 n'est **jamais** auto-réparée. Vérifié par exécution du test `v3 migration computes cumulative amounts from existing rows without resetting usage` et par ma propre relecture ligne à ligne de la logique de migration.

### 5. Réconciliation exacte, sans réparation automatique — **CONFIRMÉ**

`verifyAccounting()` recalcule `#exactTotals()` depuis `payments` et compare **chaque** entrée stockée, sans jamais écrire. Testé par moi directement via la bibliothèque **et** via le vrai binaire `node apps/local-gateway/src/admin.ts verify-accounting <state-dir>`, qui fonctionne correctement et ne modifie rien. Leur test `reconciliation detects corrupt or missing current counters without rebuilding them` (rejoué avec succès) confirme qu'une corruption manuelle d'un cumul existant est détectée et **reste en l'état** après la détection — pas de réparation silencieuse.

### 6. Comportement après crash ou restauration — **CONFIRMÉ, inchangé dans ses garanties**

Les neuf scénarios de restauration/crash du tour précédent (base complète, fichier seul, tables partielles, limites/révocations, témoin manquant, copies concurrentes, crash entre avance du témoin et commit) ont tous été rejoués avec succès, maintenant avec l'empreinte élargie au schéma SQLite (`sqlite_schema` inclus dans `#checkpoint()`) — un nouveau test (`schema tampering is covered by the full witness fingerprint`) ajoute spécifiquement la détection d'une altération de schéma (ex. un trigger injecté), que j'ai vu passer.

### 7. Isolation Docker et maintien du blocage — **CONFIRMÉ en conditions réelles**

`node scripts/test-isolation.mjs` complet : **PASS**, y compris la nouvelle vérification embarquée que le fournisseur factice échoue dans le vrai conteneur gateway (point 2 ci-dessus). Les propriétés d'isolation OS/réseau/capacités déjà vérifiées en détail au tour PR #4 reposent sur le même `deploy/Dockerfile`/`compose.yaml`, non modifiés dans cette PR — je ne les ai pas re-testées intégralement pour éviter l'empilement inutile de vérifications déjà faites.

### 8. Sensibilité aux délais / sérialisation des tests — **CONFIRMÉ, et vérifié par moi indépendamment**

`package.json` : `"test": "node --import ./scripts/runtime-guard.mjs --test --test-concurrency=1 tests/*.test.ts"` — confirmé par lecture. J'ai rejoué `npm test` **deux fois supplémentaires** après la suite principale : 95/95 les deux fois, durée stable (~8 s), aucune instabilité observée. Le changement sérialise les **fichiers** de test entre eux, sans réduire la concurrence **interne** à chaque scénario (toujours 6/12/20/25 processus indépendants dans les tests qui le demandent) — exactement ce que Codex affirme, vérifié par lecture du fichier et par l'absence de régression du nombre de processus forkés dans les tests concernés.

## Partie B — Diagnostic TPM : ce que les résultats permettent réellement de conclure

Ce qui suit est une interprétation, pas une nouvelle mesure : je n'ai pas accès à la machine Windows de Codex, et je n'ai tenté aucune modification de BIOS/BitLocker/firmware/clé Windows, conformément au mandat.

| Observation | Ce qu'elle permet de conclure | Ce qu'elle NE permet PAS de conclure |
| --- | --- | --- |
| `TBS_E_TPM_NOT_FOUND` (0x8028400F) sur `Tbsi_GetDeviceInfo` et les trois `Tbsi_Context_Create` | Le service TBS de Windows, sur cette machine, à ce moment, n'a réussi à lier aucun TPM via cette API | Que le TPM est physiquement absent. Ce même code apparaît aussi si un TPM physique existe mais est désactivé en firmware, si le service TBS lui-même est arrêté/bloqué par une politique, ou dans certains environnements virtualisés sans vTPM exposé |
| WMI `Win32_Tpm` → accès refusé | Aucune confirmation ni infirmation indépendante obtenue par cette voie | Que le TPM est absent — l'accès WMI à cette classe nécessite souvent des privilèges élevés ; un refus d'accès est cohérent avec un contexte d'exécution restreint, pas seulement avec une absence matérielle |
| `tpmtool getdeviceinformation` → `0x800710DF` | Un échec d'un second outil natif, cohérent avec les deux observations précédentes | Rien de plus — je n'ai pas identifié avec certitude la signification exacte de ce code précis et je ne l'invente pas |
| PnP : `AMD PSP Device` seul | Un sous-système de sécurité AMD est présent dans l'inventaire matériel | Que son fTPM est activé, exposé à Windows ou qu'il offre des compteurs NV — de nombreuses cartes mères AMD exposent ce périphérique sans que le fTPM soit activé en firmware |
| WSL Ubuntu : `WSL/Service/E_UNEXPECTED` | L'environnement WSL n'a pas pu démarrer pour une raison indépendante du TPM | Rien sur le TPM — et même un WSL fonctionnel n'aurait probablement pas vu le TPM physique, WSL2 n'exposant pas nécessairement le TPM de l'hôte à la VM Linux par défaut |
| Conteneur Linux jetable : aucun `/dev/tpm0`/`/dev/tpmrm0`, outils TPM2 absents | **Confirmé indépendamment dans mon propre environnement** (`ls /dev/tpm*` → `No such file or directory`, aucun autre indice) : un conteneur Docker sans passthrough explicite de périphérique n'expose jamais de TPM, quel que soit le matériel hôte | Rien sur le matériel de l'hôte Windows — c'est une propriété architecturale de la conteneurisation, pas une mesure du TPM physique |

**Conclusion bornée, conforme au mandat** : les résultats établissent qu'**aucune des voies logicielles automatisées testées n'a pu atteindre un TPM exploitable** sur cette machine, dans ce contexte. Ils n'établissent ni l'absence physique d'un TPM, ni sa présence. Version, fabricant, compteurs NV disponibles, permissions d'écriture, endurance et latence restent **inconnus**, pas seulement non prouvés favorablement.

**Point méthodologique positif** : la relance du diagnostic a été empêchée par un quota du propre mécanisme d'approbation de Codex, et Codex n'a **pas** cherché à le contourner — il a simplement repris les résultats déjà obtenus. C'est le comportement correct, cohérent avec l'exigence de la mission de ne jamais franchir un contrôle pour obtenir le résultat souhaité.

**Ce qui reste à faire, et qui n'est PAS une action technique automatisable** : seul un humain ayant un accès physique ou GUI à la machine peut trancher rapidement et sans aucune écriture — un coup d'œil à l'écran UEFI/BIOS au démarrage (section sécurité/TPM) ou à `tpm.msc` (onglet « Informations fabricant TPM ») dans Windows. Si cette lecture visuelle montre un TPM 2.0 activé, la voie automatisée a probablement échoué pour une raison de service/politique plutôt que d'absence matérielle, et vaut la peine d'être creusée. Si elle montre « TPM non détecté » ou une case désactivée, c'est la réponse la plus directe possible, obtenue en quelques secondes plutôt qu'en relançant des sondes logicielles.

## Partie C — Architecture du futur produit : comparaison des trois options

Recherche complémentaire effectuée pour cette section : aucune API publique StrongBox n'expose de compteur anti-rollback générique pour une application tierce (seulement `TAG_ROLLBACK_RESISTANCE`, qui protège la révocation d'**une clé précise**, pas un compteur applicatif arbitraire) ; aucune API publique Secure Enclave/CryptoKit n'expose de compteur anti-replay aux applications tierces (les compteurs anti-replay d'Apple servent des événements internes à l'OS — changement de code, biométrie — pas l'état financier d'une app tierce). C'est un fait vérifié qui pèse directement sur la comparaison ci-dessous.

| Critère | A. TPM/enclave matérielle locale | B. Signataire indépendant avec politique anti-rejeu | C. Autorité de fraîcheur indépendante, éventuellement auto-hébergée |
| --- | --- | --- | --- |
| Sécurité réelle et hypothèses de confiance | Dépend d'un vrai compteur NV accessible et qualifié — **aujourd'hui non confirmé pour la machine testée** (Partie B). Hypothèse : firmware/BIOS et pilote TBS non compromis, index NV non partagé. | Dépend de la protection anti-rejeu du signataire lui-même ET, pour la double-dépense réelle, s'appuie sur une garantie **déjà éprouvée** : Monero refuse nativement de dépenser deux fois la même sortie, côté réseau. | Dépend entièrement de la conception : un second fichier/serveur restaurable n'apporte rien de plus (déjà démontré par le contrôle négatif de restauration conjointe aux tours précédents) ; doit être sur un domaine de panne réellement distinct. |
| Résistance aux restaurations | Forte si un vrai TPM physique existe (hors du domaine de sauvegarde disque) ; nulle pour un vTPM inclus dans un snapshot. | Forte pour la **double-dépense de fonds réels** (déléguée au réseau) ; identique à aujourd'hui pour l'**autorisation locale** (budget/agent), sauf combinaison avec A ou C pour cette couche précise. | Moyenne : une restauration doit toucher deux systèmes séparés simultanément, plus dur qu'un seul, mais pas une garantie forte sans protection propre de ce second système. |
| Compatibilité Monero | Neutre — protège l'état ATARA local, pas directement la chaîne ; ajoute une dépendance d'écriture à chaque transaction (cadence NV historiquement limitée sur certaines générations, non mesurée ici). | **Excellente par construction** — c'est la façon native dont un portefeuille Monero fonctionne déjà (clés séparées, vérification des sorties non dépensées via un nœud). | Neutre/bonne — s'intègre en amont de n'importe quel signataire, indépendamment de Monero. |
| Compatibilité mobile | **Faible aujourd'hui, confirmé par la recherche** : ni StrongBox ni Secure Enclave n'exposent de compteur générique aux apps tierces. | Bonne — la signature elle-même (pas le compteur) est bien supportée nativement par ces puces ; la protection anti-double-dépense vient du réseau, pas du téléphone. | **Bonne — seule option sans dépendance à une primitive matérielle mobile non garantie.** Un appareil interroge une autorité réseau standard. |
| Utilisation hors ligne | Excellente si le TPM est local : aucun réseau nécessaire. | Limitée pour la diffusion réelle (nœud requis) ; la préparation/validation déterministe locale reste possible hors ligne. | Faible si distante ; un second appareil personnel auto-hébergé atténue mais ne supprime pas le besoin de connectivité locale. |
| Confidentialité des métadonnées | Excellente — rien ne quitte la machine. | Dépend du nœud Monero utilisé : un nœud distant non contrôlé corrèle IP/montant/horaire (déjà noté dans mes audits Monero précédents) ; nœud local/Tor atténue. | Bonne si auto-hébergée par l'utilisateur (seul un identifiant opaque transite, déjà conçu ainsi par Codex) ; risque réintroduit si confiée à un tiers commercial. |
| Coûts et complexité | Complexité d'intégration élevée (API bas niveau, gestion d'erreurs NV_RATE, portabilité disparate Windows/Linux/mobile) ; coût matériel nul si déjà présent. | Complexité modérée si on s'appuie sur l'écosystème Monero officiel éprouvé plutôt que d'inventer un témoin maison. | Complexité modérée (protocole déjà conçu par Codex) ; coût réel si cela implique l'achat/l'entretien d'un second appareil par utilisateur. |
| Expérience utilisateur | Transparente une fois qualifiée ; friction à l'enrôlement et au remplacement de machine. | Friction modérée et familière (configurer/faire confiance à un nœud), déjà connue des utilisateurs Monero existants. | Friction d'enrôlement d'un second appareil potentiellement lourde pour un utilisateur non technique ; bonne pour un utilisateur avancé auto-hébergeur. |
| Procédure de récupération | Difficile par nature : TPM remplacé = portefeuille gelé sans migration d'identité pré-établie, à concevoir entièrement. | **Hérite de la seed Monero (25 mots), un mécanisme déjà mature et éprouvé par le projet Monero** — gros avantage réel. | À concevoir entièrement ; pas d'équivalent standard de l'industrie, risque de réinventer une roue moins mature. |

### Recommandation justifiée

Pas d'option unique exclusive : une combinaison en couches, cohérente avec l'esquisse déjà présente dans `ROOT_QUALIFICATION.md` et avec les faits vérifiés ci-dessus.

1. **Pour la couche « l'argent n'a pas été dépensé deux fois sur la chaîne »** : s'appuyer sur Monero lui-même (vérification des sorties non dépensées auprès d'un nœud de confiance avant diffusion). C'est gratuit, déjà éprouvé cryptographiquement par le réseau, et ne nécessite **aucun** témoin maison. C'est la force structurelle de l'option B, à ne pas essayer de reconstruire différemment.
2. **Pour la couche « l'autorisation locale (budget/agent) n'a pas été restaurée »** — ce que CA-02 protège aujourd'hui en simulation — démarrer par l'**option C** comme première étape pragmatique : c'est la seule des trois qui (a) ne dépend d'aucune primitive matérielle non garantie sur desktop ou mobile, (b) peut être prototypée et testée réellement **dès maintenant**, alors que l'option A reste indéterminée (Partie B) et pourrait le rester longtemps, (c) reste alignée avec « pas d'intermédiaire commercial obligatoire » si l'utilisateur auto-héberge cette autorité.
3. Pour les appareils où un TPM/Secure Enclave est **confirmé disponible et qualifié** par la procédure déjà décrite dans `ROOT_QUALIFICATION.md` (diagnostic, accord propriétaire, enrôlement, preuves, performance, qualification indépendante), l'utiliser comme racine principale, avec l'option C en repli/partage entre appareils d'un même propriétaire.
4. Ne pas bloquer indéfiniment sur une qualification matérielle incertaine : la Partie D ci-dessous peut avancer en parallèle, dès maintenant, sans attendre.

## Partie D — Préparer Monero sans le connecter

**Peut avancer maintenant, indépendamment de la qualification matérielle** (aucune clé réelle, aucun réseau, aucune transaction stagenet) :
- **Demandes de paiement et validation déterministe** : étendre le protocole ATARA actuel (déjà strictement typé, `bigint` partout, schéma fermé) pour matcher la forme exacte des réponses `monero-wallet-rpc` (`transfer`, `get_balance`, `get_transfers`), avec un second `PaymentAdapter` **explicitement fictif** (`FakeMoneroWalletRpcAdapter`), testable intégralement en local.
- **Représentation exacte des frais et montants** : étendre la discipline `bigint`/`TEXT` déjà systématique dans ATARA aux champs RPC Monero réels — vérifier précisément dans la documentation RPC officielle le format exact de chaque champ avant d'écrire un analyseur, ne jamais convertir un montant piconero via `Number()`.
- **États de transaction** : ATARA a déjà `reserved/completed/unknown`. Construire dès maintenant la table de correspondance avec les états RPC réels (`pending`, `failed`, `double_spend_seen`, etc.), en simulation.
- **Séparation du futur signataire** : déjà conçue architecturalement (processus/UID séparé). Peut être **prototypée dès maintenant** comme un troisième conteneur Docker isolé (`signer`) sans aucune vraie clé, qui simule l'interface exacte d'un vrai signataire (accepte une intention préparée, renvoie une signature fictive) — teste toute la plomberie et l'isolation avant qu'une vraie clé n'existe.
- **Gestion des opérations incertaines** : le motif `unknown`/gel/pas-de-reprise-automatique déjà mûr dans ATARA s'étend directement à « diffusion Monero incertaine », sans rien à reconcevoir.

**Doit rester bloqué** : toute connexion à un vrai nœud (stagenet compris), tout appel RPC réel, toute vraie seed/clé/signature, et tout raccordement réel tant que la couche autorisation locale (Partie C, point 2) n'a pas au moins un prototype testé de l'option C — car même un adaptateur Monero parfait n'empêcherait pas une restauration de budget local d'autoriser une dépense réelle que le propriétaire n'a pas validée.

## Nouvelles vulnérabilités découvertes

**Aucune.** J'ai spécifiquement cherché un contournement du contrat de témoin durci (session réutilisée entre instances, construction directe de `LedgerEngine`, altération de prototype) au-delà de ce que les tests de Codex couvrent déjà, sans trouver de chemin supplémentaire praticable dans les binaires livrés. C'est un signal de convergence du processus d'audit itératif, pas une absence de vérification.

## Conditions indispensables avant Monero stagenet

1. Un prototype **testé** (pas seulement conçu) de l'option C (autorité de fraîcheur auto-hébergée), avec les mêmes preuves de restauration/crash/concurrence déjà exigées pour le témoin logiciel actuel.
2. Chiffrement SQLCipher actif — toujours non implémenté, confirmé une fois de plus par `tests/sqlcipher-readiness.test.ts` (conservé, rejoué avec succès).
3. Si l'option A doit être poursuivie en parallèle sur un appareil donné, qu'un humain ait d'abord vérifié visuellement (BIOS/`tpm.msc`, lecture seule) qu'un TPM exploitable y existe, avant tout nouveau travail d'intégration logicielle automatisée sur cette piste.
4. Le travail de la Partie D (adaptateur Monero fictif) peut et doit avancer en parallèle des points 1 à 3, sans attendre leur résolution.

## Mission Codex concrète

1. **Prototyper et tester réellement** (code exécuté, pas seulement documenté) l'option C : un second processus/appareil jouant le rôle d'autorité de fraîcheur, protocole défi/réponse authentifié, et rejouer contre lui exactement la même batterie de preuves déjà appliquée au témoin logiciel actuel (restauration simple, restauration conjointe des deux domaines, crash entre avance et commit, copies concurrentes).
2. **Démarrer en parallèle** l'adaptateur Monero fictif (Partie D) : `FakeMoneroWalletRpcAdapter`, table de correspondance d'états, conteneur `signer` isolé sans vraie clé — zéro réseau, zéro clé réelle.
3. **Ne pas** engager de nouveau travail d'intégration TPM automatisée avant qu'un humain ait fait la vérification visuelle décrite en Partie B sur la machine cible réelle.
4. Continuer à traiter toute connexion stagenet comme bloquée jusqu'à ce que les conditions ci-dessus soient remplies.

## Verdict

**GO SOUS CONDITIONS**, scope inchangé dans son exigence centrale mais la voie à suivre est maintenant plus claire : le socle CA-01/CA-02 est solide et vérifié à nouveau en conditions réelles ; la voie TPM reste à qualifier mais ne doit plus bloquer le reste du produit — l'option C peut et doit avancer en parallèle, de même que la préparation Monero hors ligne (Partie D). Aucune connexion stagenet avant les quatre conditions listées ci-dessus.

Preuves : tous les PoC historiques rejoués sont dans `security-audit/counter-audit-pr5/adversarial/` (dont mon PoC 10 original, rejoué sans modification contre ce nouveau code). Limites de cet audit : aucun accès à du matériel TPM réel pour tester l'option A moi-même ; aucun prototype de l'option C n'existe encore à auditer ; pas de nouvelle vérification de l'isolation OS de bas niveau au-delà de ce que ce tour modifie réellement.
