# Contre-audit indépendant — PR #5 (`fix/shared-wallet-limits-rollback-guard`, `4946f28`)

Auditeur : Claude Code, auditeur de sécurité indépendant d'ATARA V2. Troisième tour (après PR #2→#3 et le contre-audit PR #4). Objet : vérifier indépendamment CA-01 (plafonds partagés à trois niveaux) et CA-02 (gel des paiements sans témoin anti-restauration qualifié).

## 0. Méthodologie — ce qui a été réellement exécuté

- Lecture intégrale des 4 nouveaux documents (`CA_CLAUDE_HANDOFF.md`, `CA_FOUNDATION_DELIVERY.md`, `CA01_SHARED_LIMITS.md`, `CA02_ROLLBACK_DESIGN.md`) et du diff complet (34 fichiers, +1069/-57) dans un *worktree* séparé, sans toucher à mes branches d'audit précédentes.
- `npm ci --ignore-scripts`, `npm run check` (86/86), `npm run demo`, `npm run test:adversarial` exécutés réellement sous Node 24.22.1.
- Le démon Docker a été redémarré dans cet environnement et **`node scripts/test-isolation.mjs` a été rejoué contre de vrais conteneurs**, avec les nouvelles assertions CA-02 (503 au lieu de 403/201).
- **Le benchmark de 5000 paiements a été rejoué intégralement dans cet environnement** (pas seulement lu dans le rapport), et comparé aux logs bruts réels de la CI GitHub tirés directement via l'API (pas la description de la PR).
- Deux nouveaux PoC ciblés (`10-*.ts`, `11-*.ts`), choisis pour combler des angles non couverts par les 24 nouveaux tests de Codex plutôt que pour les dupliquer, conformément à la consigne de ne pas empiler les tests indéfiniment.
- Recherche externe ciblée (2 requêtes) sur les contraintes réelles des compteurs TPM/HSM pour qualifier la section §5.

## 1. CA-01 — **VALIDÉ**

Trois niveaux de plafond (agent, destinataire canonique, portefeuille) vérifiés et réservés dans la même transaction `BEGIN IMMEDIATE`, montant + frais, tous statuts (`reserved`/`completed`/`unknown`), toutes permissions y compris révoquées/expirées. Confirmé par :

- Les 24 nouveaux tests rejoués avec succès (`tests/shared-limits.test.ts`, 9 tests ; portions pertinentes de `tests/rollback-protection.test.ts`), y compris la course à 12 processus indépendants sur un plafond destinataire et sur un plafond portefeuille partagés.
- Le protocole agent rejette strictement tout champ `walletId`/`wallet_id`/`recipientId`/`recipient_id` — vérifié par le test existant et cohérent avec `packages/protocol/src/index.ts` (schéma à clés fermées, déjà audité aux tours précédents).
- Les alias sont liés de façon immuable (`RECIPIENT_ALIAS_IMMUTABLE`) ; réduire un plafond ou révoquer ne remet rien à zéro.
- **Nouveau, PoC 11** (`security-audit/counter-audit-pr5/adversarial/11-wallet-backstop-confirms-ca01-fix.ts`) : reproduit exactement le scénario de mon constat CA-01 du tour précédent (PR #3) — deux agents, deux destinataires **non consolidés par erreur du propriétaire**, plafonds agent/destinataire généreux — et confirme que le plafond **portefeuille** (1000) agit comme filet de sécurité réel, indépendant de toute consolidation correcte des alias. Résultat observé : premier paiement de 900 accepté, second bloqué par `WALLET_TOTAL_LIMIT`. Mon constat CA-01 d'origine (double exposition via deux agents) est donc résolu **structurellement**, pas seulement par discipline du propriétaire.
- Migration : une ligne historique sans `recipient_id` gèle **tout nouveau paiement du portefeuille entier** (`LEGACY_ACCOUNTING_RECONCILIATION_REQUIRED`), vérifié par les tests de migration schéma 1→3 et 2→3 rejoués avec succès.

**Résidu confirmé, pas un défaut** : le plafond reste commun à un seul portefeuille ; aucune fédération entre plusieurs portefeuilles ATARA distincts n'existe ni n'est prétendue. C'est hors du périmètre que la mission définit pour CA-01 (« correspond à un portefeuille logique unique »).

## 2. CA-02 — priorité absolue. **Modèle validé ; racine non restaurable non qualifiée, exactement comme déclaré**

### 2.1 Les sept points de vérification demandés par la mission

1. **« Aucun paiement ne peut être exécuté sans témoin » — CONFIRMÉ en conditions réelles, pas seulement en test unitaire.** `node scripts/test-isolation.mjs` rejoué contre de vrais conteneurs Docker : la tentative de paiement via le vrai socket Unix retourne **503 `ROLLBACK_PROTECTION_UNAVAILABLE`** (plus 403 comme avant). `walletExposure().reservedAndSpent` reste à `0` après la tentative — confirmé en exécutant moi-même une commande `owner()` additionnelle dans le conteneur réel.
2. **« L'approbation humaine ne peut pas contourner ce blocage » — CONFIRMÉ.** `store.ts` : `approve()` appelle `this.#requireWitness()` après toutes les autres vérifications (ligne équivalente juste avant l'insertion dans `approvals`). Vérifié par lecture **et** par l'exécution réelle de `admin.ts approve` dans le conteneur gateway, qui échoue avec `ROLLBACK_PROTECTION_UNAVAILABLE` dans `stderr`.
3. **« Aucun paramètre/fichier/appel API ne débloque le témoin simulé en production » — CONFIRMÉ, avec une nuance importante (voir §2.3).** Lecture complète de `gateway-process.ts` et `admin-command.ts` : ni l'un ni l'autre ne construit jamais de `PaymentStore` avec un second argument — aucune variable d'environnement, drapeau CLI ou route HTTP n'est même lue pour un témoin. `tests/support/simulation-witness.ts` n'est copié dans aucune image (`deploy/Dockerfile` ne liste pas `tests/` dans ses étapes `gateway`/`agent`), vérifié par lecture du Dockerfile et par l'assertion réelle `existsSync('/opt/atara/tests/support/simulation-witness.ts') === false` exécutée dans le vrai conteneur.
4. **« Une restauration d'ancienne sauvegarde est détectée » — CONFIRMÉ**, rejoué avec succès : sauvegarde complète du répertoire d'état (`independent witness model detects an older whole state-directory backup`), remplacement du seul fichier SQLite, suppression partielle d'une table, restauration de plafonds/révocations seuls — les quatre scénarios lèvent `FINANCIAL_STATE_DIVERGENCE`.
5. **« Une restauration conjointe du témoin ET de SQLite reste une faiblesse identifiée » — CONFIRMÉ, et c'est la bonne conception.** Le test `restoring both simulation witness and DB demonstrates the missing trust root` restaure les deux ensemble et démontre que le modèle de test **ne détecte plus rien** — rejoué avec succès. C'est exactement pourquoi ce modèle est absent des images livrées (point 3) : Codex ne présente pas ce contrôle négatif comme une protection, mais comme la preuve qu'il n'en est pas une.
6. **« Les crashs entre avance du témoin et commit SQLite sont traités sans double paiement » — CONFIRMÉ.** Le test `independent witness commit followed by a crash before DB commit fails closed` force un processus enfant (`tests/support/witness-crash-child.ts`) à appeler `process.exit(0)` **exactement** après que `witness.advance()` ait réussi mais avant le `COMMIT` SQLite. Rejoué avec succès : la transaction SQLite est annulée (aucune double réservation), et la **prochaine** tentative échoue avec `FINANCIAL_STATE_DIVERGENCE` — le registre reste bloqué définitivement sur ce chemin précis plutôt que de retenter aveuglément. Vérifié par lecture précise de `#transaction()` dans `store.ts` : `this.#witness!.advance(before,after)` est appelé **avant** `this.#db.exec('COMMIT')`, donc un crash entre les deux laisse SQLite dans l'état `before` (transaction non validée) alors que le témoin externe est déjà à `after` — c'est exactement la divergence voulue qui bloque tout.
7. **« Aucune réinitialisation automatique des budgets/identifiants » — CONFIRMÉ par lecture.** `setWalletLimit`/`setAgentLimit`/`setRecipientLimit` ne modifient que la colonne `max_total` d'une table de plafonds ; la consommation réelle est **toujours** recalculée par balayage de `payments` (`#sum`, `#agentSpent`), jamais stockée ni réinitialisable. Aucune commande `reset`/`force` n'existe dans `admin-command.ts` (liste exhaustive vérifiée).

### 2.2 Distinction explicite demandée par la mission

| Couche | Statut vérifié |
| --- | --- |
| **Sécurité du protocole simulé** (le mécanisme checkpoint/CAS/avance-avant-commit lui-même) | **Solide et testé.** Fonctionne correctement avec le modèle `TestWitness`, y compris sous concurrence réelle inter-processus (12 processus, plafonds partagés) et sous crash provoqué. |
| **Protection réellement fournie par les binaires livrés** (`npm start`, `npm run admin`, images Docker) | **Blocage total et vérifié en conditions réelles.** Aucun paiement, aucune approbation. Seules les opérations de lecture/configuration (`exposure-all`, `rollback-status`, `set-*-limit`, `install-policy`, etc.) restent possibles — confirmé en exécutant moi-même un `PaymentStore` sans témoin et en observant `rollbackStatus()` → `{paymentsEnabled:false, witness:'unavailable'}` et `walletExposure()` → `stateAssurance:'unverified'` fonctionner normalement en lecture. |
| **Sécurité dépendant d'une future racine matérielle/indépendante** | **Non qualifiée, honnêtement non revendiquée.** Aucun TPM, HSM ou service distant n'a été provisionné ni évalué en conditions réelles dans cette livraison — uniquement une étude documentaire (`CA02_ROLLBACK_DESIGN.md`). |

### 2.3 Constat nouveau — le contrat `witness.ts` ne distingue pas un témoin faible d'un témoin fort

**PoC 10** (`security-audit/counter-audit-pr5/adversarial/10-trivial-witness-acceptance.ts`) : `PaymentStore` accepte n'importe quel objet comme témoin tant que son champ `assurance` est exactement la chaîne `'simulation-only'` :

```ts
if (this.#witness && this.#witness.assurance !== 'simulation-only') fail('UNQUALIFIED_WITNESS', 503);
```

J'ai écrit un témoin `DoNothingWitness` dont `verify()`/`advance()` ne font **strictement rien** (acceptent tout, ne mémorisent rien). `PaymentStore` l'accepte sans broncher, et un paiement complet s'exécute à travers lui. Ce n'est **pas exploitable aujourd'hui** : ni `gateway-process.ts` ni `admin-command.ts` ne construisent jamais de témoin, quelle que soit sa qualité — donc ce chemin n'est atteignable par aucun binaire livré. Mais le fichier `witness.ts` (l'interface) **est** copié dans l'image gateway réelle (`packages/` entier), et rien dans le code n'empêche qu'une future PR « qualifie » un témoin insuffisant en se contentant de satisfaire cette interface. **Recommandation** (voir §6) : avant qu'une future PR ne branche un vrai témoin, exiger une preuve d'attestation plus forte qu'un littéral de type — par exemple une signature vérifiable à l'enrôlement, ou un type `assurance` distinct et non auto-déclarable pour chaque classe de racine de confiance qualifiée.

## 3. Nouvelles failles découvertes

Une seule, de sévérité **informative/architecturale**, pas critique : §2.3 ci-dessus (contrat de témoin trop permissif pour l'avenir). Aucune faille exploitable contre les binaires livrés aujourd'hui.

## 4. Confidentialité

- `tests/sqlcipher-readiness.test.ts` rejoué avec succès : la sonde `requireSqlCipherBackend` rejette bien le vrai backend `node:sqlite` (`PRAGMA cipher_version` renvoie `undefined` sur `node:sqlite`, pas une version SQLCipher), et rejette aussi un booléen/version falsifiée au lieu d'une vraie version `4.x.x` — empêche de confondre « PRAGMA ignoré silencieusement » avec « chiffrement actif ».
- **SQLite reste non chiffré**, confirmé : aucune clé n'est créée ni chargée nulle part dans le diff.
- Aucun nouveau champ d'identité civile. `recipient_id`, `wallet_id`, `witness_sequence` restent des identifiants opaques locaux. Le canal agent n'expose toujours que deux routes HTTP (`POST /v1/payments`, `GET /v1/payments/:id}`) — inchangé, déjà vérifié aux tours précédents.
- Le risque de corrélation déjà documenté (PRIVACY_REVIEW.md, tour PR #2) n'est ni aggravé ni réduit par cette PR.

## 5. Performance — benchmark reproduit, pas seulement lu

**Reproduit intégralement dans cet environnement** (pas Docker Desktop, pas l'environnement CI) :

| Source | Durée totale | Débit | p50/p95/p99 | RSS max |
| --- | --- | --- | --- | --- |
| Logs bruts réels de la CI GitHub (`run 42690116461`, job `benchmark`, tirés via l'API, pas la description de la PR) | 324 988 ms | 15,385 paiements/s | 64,3 / 114,6 / 120,0 ms | 300 MiB |
| **Ma propre exécution, cet environnement** | 323 224 ms | 15,469 paiements/s | 64,3 / 115,7 / 142,7 ms | 295 MiB |
| Rapport local de Codex (Docker Desktop, autres vérifications concurrentes) | 1 049 873 ms | 4,76 paiements/s | 166 / 445 / 1005 ms | 299 MiB |

Les deux mesures indépendantes (CI réelle et la mienne) **concordent à moins de 1 %**, confirmant que le chiffre « environ 325 s / 15,39 paiements/s » cité par la mission est réel et reproductible — et que le chiffre très inférieur du rapport local de Codex s'explique par la contention qu'il décrit lui-même, pas par une mesure fictive.

**Croissance O(n) confirmée avec des chiffres précis**, tirée des points de contrôle intermédiaires (ma propre exécution) :

| Tranche | Temps cumulé | Latence moyenne de la tranche |
| --- | --- | --- |
| 0–1000 | 20,5 s | 20,5 ms/paiement |
| 1000–2000 | 43,4 s | 43,4 ms/paiement |
| 2000–3000 | 65,1 s | 65,1 ms/paiement |
| 3000–4000 | 85,7 s | 85,7 ms/paiement |
| 4000–5000 | 108,5 s | 108,5 ms/paiement |

La latence par paiement croît quasi linéairement avec la taille du registre — cohérent avec le fait que `#usage`, `#agentSpent`, `#sum` et surtout `#checkpoint()` (qui rebalaie **huit tables entières**, pas seulement `payments`) sont tous en O(n) et s'exécutent à **chaque** transaction, y compris les lectures de configuration.

**Optimisations recommandées, sans affaiblir les garanties** :
1. **Compteurs matérialisés incrémentaux.** Remplacer les balayages `#sum`/`#agentSpent`/`#usage` par des colonnes de cumul (`agent_totals`, `recipient_totals`, `wallet_totals`) mises à jour par un simple `UPDATE ... SET total = total + ?` dans la **même** transaction `BEGIN IMMEDIATE` que l'insertion du paiement. La table `payments` reste la source de vérité pour l'audit ; les cumuls ne sont qu'un cache recalculable. Passe les contrôles de plafond de O(n) à O(1).
2. **Empreinte incrémentale pour le témoin.** `#checkpoint()` rehache actuellement l'intégralité de huit tables à chaque transaction, y compris pour une simple lecture de configuration. Remplacer par une empreinte chaînée (`digest_n = H(digest_{n-1} ‖ delta_n)`) mise à jour uniquement sur les lignes modifiées. C'est le gain le plus important mesuré ici, car il touche *toutes* les transactions, pas seulement les paiements.
3. **Réservations par lots pour un futur témoin matériel lent.** Une recherche ciblée confirme que les compteurs NV d'un TPM 2.0 ont historiquement une cadence d'écriture limitée (jusqu'à une fois toutes les 5 secondes dans certaines générations de puces) — bien plus lent que les 15 paiements/s déjà mesurés ici en simulation. `CA02_ROLLBACK_DESIGN.md` anticipe déjà ce problème (« réservations par lots conservatrices ») ; je le confirme avec un chiffre concret et recommande de le traiter comme une contrainte de conception dès le choix du témoin, pas après.
4. Aucune de ces optimisations ne doit retirer le balayage complet comme **vérification de cohérence périodique** (ex. réconciliation offline) : le cache accéléré et le calcul exact doivent pouvoir être comparés.

## 6. Corrections prioritaires à transmettre à Codex

1. **Durcir le contrat de témoin avant toute future qualification** (§2.3) : exiger plus qu'un littéral `assurance` auto-déclaré pour accepter un témoin comme autre chose que `'simulation-only'` — par exemple une preuve d'attestation vérifiable à l'enrôlement.
2. **Implémenter les compteurs matérialisés et l'empreinte incrémentale** (§5) avant d'augmenter l'échelle testée au-delà de 5000 paiements — la croissance linéaire mesurée ici deviendra prohibitive avant d'atteindre un débit financier réel.
3. **Chiffrement SQLCipher actif** reste la condition bloquante déjà identifiée aux tours précédents, non aggravée mais non résolue ici.
4. **Qualification d'une racine non restaurable réelle** (TPM, HSM ou autorité externe) reste le travail central avant stagenet — voir §7 pour une recommandation d'architecture.

## 7. Architecture recommandée pour un témoin opérationnel

Conforme à la vision d'ATARA (confidentialité, fonctionnement local, aucun intermédiaire obligatoire, contrôle des fonds par l'utilisateur), sans affirmer qu'aucune de ces options garantit la non-restauration sans l'avoir démontré par du code exécuté :

| Option | Alignement avec la vision ATARA | Limite concrète (chiffrée quand possible) |
| --- | --- | --- |
| **TPM physique (compteur NV)** | Le plus proche de « local, pas d'intermédiaire » : déjà présent sur la plupart des machines utilisateur, aucun service tiers. | Historiquement limité à une écriture toutes les ~5 s sur certaines générations TPM, et un TPM 1.2 n'offre que 4 compteurs matériels bruts (nécessite une couche de compteurs virtuels au-dessus d'un seul compteur physique). Un vTPM restaurable (ex. dans un snapshot de VM) ne qualifie rien — déjà noté par Codex. À mesurer sur le matériel cible réel avant toute décision, pas déduit d'une fiche technique. |
| **HSM local (ex. YubiHSM)** | Local et sous contrôle utilisateur si l'appareil lui appartient ; pas d'intermédiaire réseau obligatoire. | Mémoire sécurisée limitée par objet/compteur — ne « scale » pas comme une base de données ; une recherche ciblée confirme que le contournement courant est de stocker le compteur dans une base externe et de le lier au HSM par signature, ce qui revient à recréer l'option « autorité externe » ci-dessous avec une étape de plus. Les HSM certifiés n'offrent en général pas d'attestation distante liant la clé au code exact exécuté. |
| **Journal protégé externe (`chattr +a` ou équivalent)** | Simple, local, pas d'intermédiaire. | Déjà noté par Codex : ne résiste pas à un administrateur ou à la restauration d'un volume entier — **confirmé théoriquement cohérent avec le test « restauration conjointe » de ce tour (§2.1 point 5)**, qui montre qu'un second fichier sur le même volume ne protège de rien si les deux sont restaurés ensemble. |
| **Autorité indépendante sur un domaine de panne distinct** (service local sur un second appareil, ou démon séparé avec son propre disque) | Compatible avec « pas d'intermédiaire *obligatoire* » si l'utilisateur héberge lui-même ce second domaine (ex. un Raspberry Pi personnel, pas un service cloud tiers) ; rompt la confidentialité seulement si le second domaine est opéré par un tiers. | Nécessite son propre enrôlement, sa propre sauvegarde indépendante, une politique de récupération testée après panne réseau — rien de tout cela n'est simulé comme acquis dans cette livraison, et c'est exactement l'option que `CA02_ROLLBACK_DESIGN.md` retient comme la plus réaliste à court terme. |

**Recommandation** : prototyper d'abord un compteur NV TPM physique sur le matériel cible réel (le plus conforme à « pas d'intermédiaire obligatoire »), avec une mesure réelle de sa cadence d'écriture et de sa capacité AVANT toute décision — si la cadence mesurée est insuffisante pour le débit visé, basculer vers l'option « autorité indépendante auto-hébergée » plutôt que vers un HSM/service tiers qui réintroduirait une dépendance externe contraire à la vision du produit. Dans tous les cas, appliquer la correction §6.1 (compteur matérialisé) pour que le coût applicatif ne masque pas la mesure de la racine de confiance elle-même.

## 8. Verdict

**GO SOUS CONDITIONS**, avec un périmètre plus précis qu'au tour précédent :

- **Ce que ce verdict autorise** : poursuivre le développement et la qualification d'une racine non restaurable réelle (TPM/autorité externe, §7), et commencer à chiffrer les mesures de performance d'un témoin candidat **en simulation**, toujours sans fonds réels ni connexion Monero. CA-01 est suffisamment solide pour servir de base aux plafonds d'une future intégration stagenet.
- **Ce que ce verdict n'autorise PAS** : connecter quoi que ce soit à un stagenet réel, même expérimental, tant que (a) une racine non restaurable n'est pas qualifiée par une démonstration concrète sur le matériel/service cible réel — pas seulement documentée — et (b) le contrat de témoin n'a pas été durci (§6.1) pour qu'une future qualification ne puisse pas être satisfaite par un objet trivial comme démontré en §2.3.
- Le socle CA-01/CA-02 tel que livré ici est, à ma connaissance indépendamment vérifiée, le plus rigoureux des trois tours d'audit : le blocage CA-02 est réel, vérifié en conditions Docker réelles, pas seulement en test unitaire, et honnêtement non présenté comme plus qu'il n'est.

Preuves : tous les PoC de ce tour sont dans `security-audit/counter-audit-pr5/adversarial/`, exécutés réellement, résultats reproductibles. Limites de cet audit : pas de TPM/HSM physique disponible dans cet environnement pour tester les options du §7 au-delà de la recherche documentaire ; pas de test de charge au-delà de 5000 paiements ; pas de nouvelle vérification de l'isolation OS de bas niveau (déjà faite en détail au tour PR #4, architecture Docker inchangée ici).
