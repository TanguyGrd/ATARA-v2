# Contre-audit indépendant — PR #3 (`fix/security-agent-isolation-global-caps`, `cd9ef5c`)

Auditeur : Claude Code, auditeur de sécurité indépendant d'ATARA V2.
Objet : vérifier indépendamment les corrections que Codex affirme avoir apportées à SA-01…SA-04 (constats de mon audit initial, `security-audit/SECURITY_AUDIT.md`, PR #2), pas confirmer son rapport.

## Méthodologie — ce qui a été réellement exécuté

Tout ce qui suit a été **exécuté pour de vrai** dans cette session, pas déduit de la lecture seule :

- `git fetch` + lecture intégrale du diff (892e518 → cd9ef5c : 30 fichiers, +812/-93) et des deux documents de passation (`docs/SECURITY_FIX_HANDOFF.md`, `docs/SECURITY_FIX_DELIVERY.md`).
- `npm ci --ignore-scripts`, `npm run check`, `npm run demo`, `npm run test:adversarial` sous Node **24.22.1** installé via `nvm` (checkout séparé dans un *worktree* dédié, sans toucher à ma branche d'audit initiale).
- La même suite rejouée sous Node **22.23.4** (le défaut de cet environnement) pour vérifier le refus.
- Le démon Docker a été démarré dans cet environnement et **`node scripts/test-isolation.mjs` a été exécuté contre de vrais conteneurs**, puis j'ai relancé `docker compose up` **moi-même**, séparément de leur script, pour sonder à la main le conteneur agent (filesystem, réseau, capacités Linux, espace de PID, permissions du volume partagé) au-delà de ce que leur script vérifie.
- 4 nouveaux scripts de preuve de concept (`security-audit/counter-audit-pr3/adversarial/06-*.ts` à `09-*.ts`), écrits et exécutés pour cette contre-revue, en plus des 5 PoC historiques rejoués via leur harness.
- Vérification des checks GitHub Actions réels de la PR #3 (pas seulement la présence du fichier de workflow).

**Ce qui n'a pas été testé** (hypothèses non vérifiées, à distinguer explicitement des garanties vérifiées) : résistance à une panne disque physique, comportement sous charge prolongée (milliers de paiements), fuzzing automatisé, l'image Docker figée par digest n'a pas été comparée à une build officielle Node indépendante autre que celle récupérée par `docker pull`, et aucun second utilisateur OS réel n'a été créé pour re-tester la frontière `0700`/`0750` avec un UID tiers (la preuve repose ici sur les conteneurs, qui sont l'isolation réellement livrée).

## 1. Corrections SA-01 à SA-04 — validées ou rejetées

### SA-01 — **VALIDÉE**, avec une nuance de méthode importante

Codex ne corrige pas SA-01 par un garde-fou logiciel à l'intérieur du processus Node — il fournit un **profil de déploiement de référence réel** (`deploy/Dockerfile`, `deploy/compose.yaml`) qui sépare physiquement propriétaire et agent : deux images, deux UID (10001/10002), un seul groupe partagé (10003) limité au socket de transport, et surtout **l'image agent ne contient ni le code propriétaire ni le volume d'état** — pas par permission refusée, mais par absence structurelle.

Preuve indépendante, pas seulement la leur :
- `node scripts/test-isolation.mjs` exécuté avec de vrais conteneurs : **PASS**.
- J'ai ensuite relancé la stack moi-même (`docker compose -p atara-manual-check ... up`) et sondé indépendamment le conteneur agent :
  - `/var/lib/atara` et `/opt/atara` **n'existent pas du tout** dans le conteneur agent (`No such file or directory`, pas un refus de permission).
  - Résolution DNS échoue (`network_mode: none` réel, pas seulement déclaré).
  - Aucun socket Docker visible.
  - `id` confirme `uid=10002(atara-agent) gid=10003(atara-transport)`.
  - `/proc` ne montre que les PID du conteneur agent lui-même — pas d'espace de PID partagé avec la passerelle.
  - Écriture dans le volume `transport` monté `:ro` refusée (`Read-only file system`), y compris une tentative de remplacer le fichier socket lui-même — **tout en confirmant par ailleurs que le `connect()` applicatif réel au travers de ce même socket fonctionne** (le flux complet 403→201 de leur script le prouve) : la nuance technique « un montage `:ro` bloque l'écriture fichier mais n'empêche pas un `connect()` applicatif à un socket existant » tient, et c'est exactement le comportement voulu.
  - `cat /proc/self/status` dans le conteneur agent : `CapEff`/`CapPrm`/`CapBnd`/`CapAmb` tous à zéro — `cap_drop: [ALL]` est réellement appliqué, pas seulement déclaré dans le compose.
  - J'ai rejoué moi-même le PoC 01 original (self-approval bypass) **à l'intérieur du conteneur agent** : impossible, parce qu'`admin.ts` et `payments.sqlite` n'y existent tout simplement pas — ce n'est pas une vérification d'autorisation qui échoue, c'est l'attaque qui n'a plus de cible.

**Nuance** : Codex le dit lui-même, honnêtement, dans `docs/ISOLATED_DEPLOYMENT.md` — « Un agent sous le compte propriétaire reste capable de contourner la confirmation : aucun test ni marqueur d'environnement ne transforme ce compte en sandbox. » Le PoC 01 original, rejoué **sans** ce profil, réussit toujours (`scripts/adversarial-regressions.ts` l'attend explicitement comme un « contrôle négatif »). SA-01 n'est donc pas corrigée « dans le code » au sens où tout déploiement serait automatiquement sûr — elle est corrigée en ce qu'**un artefact de déploiement réel et testé existe désormais et impose la séparation**, exactement ce que REQ-01 demandait. C'est une correction légitime et vérifiée, à condition que ce profil soit effectivement celui qui est utilisé en pratique — ce qui reste une décision opérationnelle, pas une garantie automatique du dépôt.

### SA-02 — **VALIDÉE**

Un plafond global obligatoire par agent (`agent_limits`, `setAgentLimit`, `#agentBudget`) s'applique maintenant en plus des plafonds par permission, vérifié dans la même transaction `BEGIN IMMEDIATE` que la réservation. Absence de plafond = `AGENT_LIMIT_REQUIRED` (fail-closed, y compris pour les identifiants migrés depuis le schéma 1 — testé et confirmé, voir §2).

Preuve indépendante au-delà de leurs 11 nouveaux tests (tous rejoués et passés, voir §2) : mon PoC original `03-multi-policy-aggregate-overspend.ts`, rejoué sans modification de ma part via leur harness `test:adversarial`, échoue maintenant avec `AGENT_TOTAL_LIMIT` — exactement le comportement attendu d'une correction réelle (voir §2).

**Nuance découverte, pas corrigée, et c'est normal** : le plafond est par **agent_id**, pas par portefeuille partagé entre agents distincts. Mon nouveau PoC 06 démontre concrètement que deux agents différents, chacun individuellement et correctement plafonné, peuvent ensemble transférer le double vers le même destinataire réel, sans qu'aucune donnée du système ne permette au propriétaire de voir ce total combiné. Codex le disclosed déjà explicitement dans `docs/ARCHITECTURE.md` et `docs/THREAT_MODEL.md` (« Un plafond commun entre agents distincts... reste absent ») — ce n'est donc pas une régression ni un mensonge, mais un risque réel, maintenant démontré avec preuve plutôt que seulement affirmé. Voir §3.

### SA-03 — **VALIDÉE**

Double couche vérifiée indépendamment :
1. `npm ci --ignore-scripts` sous Node 22.23.4 → `npm error code EBADENGINE`, installation refusée avant même d'atteindre le code applicatif.
2. `node scripts/runtime-guard.mjs` importé en tête de `store.ts` lui-même (pas seulement `admin.ts`/`main.ts`) — j'ai testé en important `packages/agent-payment-security/src/store.ts` **directement** sous Node 22 (exactement le chemin que mes PoC originaux utilisent, en contournant volontairement la CLI) : refus immédiat `UNSUPPORTED_NODE_VERSION`, avant tout accès SQLite.

C'est une correction plus large que ce que REQ-03 demandait (qui ne visait que les points d'entrée CLI) : elle couvre aussi l'import direct de la bibliothèque, comblant exactement le chemin par lequel mes propres scripts adversariaux auraient pu silencieusement tourner sur un runtime non garanti.

### SA-04 — **VALIDÉE**

`INSERT ... ON CONFLICT(digest) DO NOTHING` + vérification `result.changes !== 1 → fail('APPROVAL_ALREADY_PENDING', 409)`. Testé :
- Leur test unitaire séquentiel : passe (vu dans les 62/62).
- **Mon nouveau PoC 09** : 20 processus indépendants approuvent le même condensat exactement au même instant → 1 succès, 19 `APPROVAL_ALREADY_PENDING` propres, **aucune erreur SQLite brute n'a fuité sous concurrence réelle**. La correction tient sous une charge plus dure que leur propre test.

## 2. Tests exécutés et résultats (synthèse)

| Test | Commande/méthode | Résultat observé |
| --- | --- | --- |
| Suite complète sous Node 24.22.1 pinné | `npm run check` | **62/62**, 0 échec (51 historiques + 11 nouveaux) |
| Démo | `npm run demo` | `403 → 201 → 409` conforme |
| Rejeu des 5 PoC historiques | `npm run test:adversarial` | PoC 01 : contrôle négatif confirmé exploitable hors isolation (attendu) ; PoC 02 : 1 réservation/24 rejets ; PoC 03 : bloqué par `AGENT_TOTAL_LIMIT` ; PoC 04 : erreur propre ; PoC 05 : SQLite toujours en clair (attendu, non corrigé, documenté) |
| Isolation Docker réelle | `node scripts/test-isolation.mjs` + sondage manuel indépendant | **PASS**, confirmé par sondage manuel indépendant (voir §1 SA-01) |
| Refus Node 22 | `npm ci` + import direct de `store.ts` | `EBADENGINE` puis `UNSUPPORTED_NODE_VERSION` |
| CI GitHub réelle de la PR #3 | lecture des check runs réels (pas seulement le fichier workflow) | 10/10 jobs `success` (tests, isolation, 3× incompatible-runtime × 2 runs) |
| PoC 06 (nouveau) — agents multiples, même destinataire | exécution directe | 2000 unités cumulées vers un même destinataire réel via deux agents correctement plafonnés à 1000 chacun — aucune visibilité système sur le total |
| PoC 07 (nouveau) — restauration de sauvegarde | exécution directe | budget épuisé (1000/1000) **ressuscité intégralement** après restauration d'une copie antérieure du répertoire d'état ; second paiement de 1000 accepté |
| PoC 08 (nouveau) — routes admin non exposées en HTTP | exécution directe contre le vrai transport | `exposure`/`set-agent-limit` : aucune des 6 routes devinées n'est atteignable (404 partout) |
| PoC 09 (nouveau) — course sur `approve()` | 20 processus indépendants | 1 succès, 19 `APPROVAL_ALREADY_PENDING`, 0 erreur brute |

## 3. Nouvelles vulnérabilités découvertes

Aucune vulnérabilité **nouvelle et non disclosée** n'a été trouvée. Les deux scénarios ci-dessous (PoC 06 et 07) sont des **démonstrations concrètes de risques que Codex avait déjà explicitement documentés** sans les avoir prouvés par du code exécuté — ce qui est exactement la valeur ajoutée attendue d'un contre-audit indépendant plutôt qu'une nouvelle découverte à charge contre Codex :

- **CA-01 — Pas de plafond partagé entre agents distincts sur un même destinataire/portefeuille** (sévérité : ÉLEVÉE si plusieurs agents IA sont déployés pour le même propriétaire). Démontré par PoC 06. Déjà disclosed dans `docs/ARCHITECTURE.md`/`docs/THREAT_MODEL.md`.
- **CA-02 — Une restauration de sauvegarde ressuscite intégralement un budget épuisé** (sévérité : ÉLEVÉE si des sauvegardes non protégées existent). Démontré par PoC 07. Déjà disclosed (`docs/THREAT_MODEL.md` risque #4, `docs/UNKNOWN_RECONCILIATION.md`, `docs/LOCAL_API.md`).

## 4. Risques restant ouverts (confirmés toujours présents, pas de régression)

1. Stockage SQLite non chiffré — confirmé toujours en clair par le PoC 05 rejoué (`magic bytes: SQLite format 3`). Un plan de chiffrement (`docs/LOCAL_ENCRYPTION_PLAN.md`) est écrit mais **explicitement non implémenté** — le document le dit lui-même, je le confirme.
2. CA-01 et CA-02 ci-dessus.
3. Aucun signataire Monero, aucun adaptateur réel — hors périmètre de cette PR, confirmé non implémenté.
4. Aucun quota durable sur le *nombre* de requêtes (seul le montant cumulé est désormais plafonné deux fois — par permission et par agent).
5. Le balayage complet de l'historique sous verrou (`#usage`, `#agentSpent`) reste en O(n) par réservation ; non mesuré sous forte charge dans cette contre-revue (hypothèse non testée, signalée comme telle dans `docs/SECURITY_FIX_DELIVERY.md` lui-même : « Le balayage des historiques sous verrou nécessite une évaluation de charge »).
6. La dépendance à `deploy/compose.yaml` pour que SA-01 soit effective est **opérationnelle, pas garantie par le dépôt** : rien n'empêche un déploiement futur de lancer `main.ts`/`admin.ts` hors de ce profil, hors conteneur, sous le même compte OS que l'agent — exactement le scénario du PoC 01 original, toujours exploitable tel quel.

## 5. Modifications à demander à Codex

1. **Documenter/vérifier explicitement, avant stagenet, un seuil d'exposition multi-agents** répondant à CA-01 : au minimum une commande `exposure-all` ou équivalent sommant `reservedAndSpent` de tous les agents actifs partageant un même `recipient`/portefeuille réel, pour que le propriétaire ait au moins une vue consolidée avant d'autoriser plusieurs agents à payer le même tiers.
2. **CA-02 reste bloquant avant toute donnée réelle**, pas seulement avant stagenet : tant qu'aucun témoin anti-retour-arrière externe au fichier SQLite lui-même n'existe (horodatage signé externe, compteur monotone matériel, ou export régulier vers un journal append-only hors de portée d'une restauration), toute sauvegarde non protégée est un vecteur de double-dépense pour de vrais fonds. Demander une conception explicite avant la décision stagenet, pas seulement une mise en garde documentaire.
3. Clarifier dans `docs/ISOLATED_DEPLOYMENT.md` **qui est responsable de vérifier, au démarrage, que le processus `main.ts` tourne bien dans le profil isolé** (aujourd'hui, rien ne le vérifie activement — `owner-context.ts` ne détecte que la présence du marqueur `ATARA_AGENT_SANDBOX`, qui protège l'agent, pas l'inverse). Un contrôle simple serait utile : refuser de démarrer la passerelle si elle détecte qu'elle tourne avec un UID inattendu par rapport à une valeur attendue déclarée dans l'environnement du profil Compose.
4. Mesurer la charge de `#usage`/`#agentSpent` (balayage complet par réservation) au-delà de quelques milliers de lignes, comme `docs/SECURITY_FIX_DELIVERY.md` le demande déjà à lui-même.

## 6. Verdict

**GO SOUS CONDITIONS** pour une intégration Monero **stagenet strictement expérimentale**, avec les conditions suivantes :

- SA-01 à SA-04 sont validées par une exécution réelle et indépendante, pas seulement par la lecture du rapport de Codex. Le socle déterministe est maintenant sensiblement plus solide qu'au moment de mon premier audit (PR #2), avec un artefact de déploiement réel plutôt qu'une simple recommandation.
- **CA-01 (plafond multi-agents) et CA-02 (résurrection par restauration) doivent être traités au moins par une conception documentée et testée** — pas nécessairement implémentés dans leur totalité — avant qu'un stagenet avec des unités Monero réelles (même sans valeur) ne soit connecté, car l'un comme l'autre se transposeraient directement à un vrai portefeuille sans aucune friction supplémentaire.
- Le chiffrement au repos reste absent, documenté comme tel, et reste une condition déjà connue avant toute donnée réelle (pas seulement stagenet).
- Le profil d'isolation Docker fonctionne et est vérifié de manière indépendante, mais son usage reste une discipline opérationnelle, pas une garantie automatique du dépôt : la décision stagenet doit explicitement exiger ce profil comme condition de déploiement, pas comme option.

Preuves : tous les PoC listés en §2 sont dans `security-audit/counter-audit-pr3/adversarial/`, exécutés réellement dans cette session, résultats reproductibles. Limites de cet audit : voir la liste « ce qui n'a pas été testé » en introduction — notamment aucune panne disque physique, aucun test de charge prolongé, aucune frontière OS réelle entre deux comptes utilisateurs distincts (la preuve d'isolation repose sur les conteneurs Docker réellement exécutés, qui sont l'architecture effectivement livrée).
