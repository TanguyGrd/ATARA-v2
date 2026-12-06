# Audit de sécurité indépendant — ATARA V2

Auditeur : Claude Code, mandaté comme architecte de sécurité et auditeur indépendant (mission du 8 novembre 2026).
Objet audité : branche `dev/local-payment-foundation`, commit `3de0bca4f20ccced6cfa94cf65e4ecf95b76736a`, dépôt `TanguyGrd/ATARA-v2`.
Développeur principal : Codex.

## 1. Méthodologie

1. **Accès au code.** Le répertoire local `/workspace/work/ATARA-v2` cité dans le rapport Codex n'existait pas dans cet environnement, et le dépôt GitHub `TanguyGrd/ATARA-v2` était initialement vide (aucune branche). L'audit a été bloqué et signalé à l'utilisateur plutôt que simulé ; la branche a ensuite été poussée côté utilisateur/Codex, puis vérifiée (`list_branches`) avant toute lecture de code. Aucune ligne de ce rapport n'a été écrite avant confirmation que le commit `3de0bca` existait réellement sur le dépôt distant.
2. **Lecture intégrale.** Les 36 fichiers suivis par le commit ont été lus dans leur intégralité (pas d'extraits) : contrats (`protocol`), moteur (`engine.ts`), registre (`store.ts`), service, adaptateur, infrastructure de confidentialité, transport HTTP, CLI propriétaire, les 4 fichiers de tests, les scripts et les 9 documents.
3. **Reproduction exacte.** L'environnement par défaut tournait sous Node v22.23.4 ; le projet exige `>=24.22.1 <25`. Node 24.22.1 a été installé via `nvm` pour reproduire fidèlement l'environnement déclaré avant de tirer toute conclusion. `npm ci --ignore-scripts`, `npm run check`, `npm run demo` et `npm audit --json` ont été exécutés réellement, pas supposés.
4. **Tests adversariaux.** Cinq scripts de preuve de concept, séparés de la suite officielle, ont été écrits et exécutés dans `security-audit/adversarial/`. Chacun formule une hypothèse d'attaque, cible une fonction précise, et rapporte un résultat observé réel (succès ou échec de l'attaque), conformément au mandat.
5. **Limites de cet audit.** Pas de fuzzing automatisé, pas d'analyse statique outillée (type Semgrep/CodeQL), pas de revue de l'historique Git complet (un seul commit de fonctionnalités existe), pas de test de charge prolongé, pas d'audit du runtime Node/V8/OpenSSL/SQLite lui-même. Aucun fonds réel, aucune clé réelle, aucun réseau Monero n'a été utilisé — conformément au mandat.

## 2. Vérification des affirmations de Codex

| Affirmation (rapport Codex / docs) | Vérifié indépendamment | Résultat |
| --- | --- | --- |
| 36 fichiers suivis | `git show --stat HEAD` | **Confirmé** (36 fichiers, +1659/-2) |
| 51 tests réussis via `npm run check` | Exécution réelle sous Node 24.22.1 | **Confirmé** (51/51, 0 échec, 0 ignoré) |
| Démonstration `npm run demo` réussie | Exécution réelle | **Confirmé** (`403 HUMAN_APPROVAL_REQUIRED` → `201 completed` → `409 DUPLICATE_PAYMENT`) |
| 0 vulnérabilité `npm audit` | Exécution réelle (`npm audit --json`) | **Confirmé** (0 critical/high/moderate/low, 3 dépendances dev) |
| Provenance `typescript@5.9.3`, `@types/node@24.10.1` | `npm view ... repository.url` | **Confirmé** (microsoft/TypeScript, DefinitelyTyped) |
| Node v24.22.1 / SQLite 3.53.4 / OpenSSL 3.5.9 | `process.versions` sous Node 24.22.1 installé | **Confirmé exactement** |
| « Stockage SQLite non chiffré » | Lecture directe du fichier `.sqlite` avec un second handle | **Confirmé**, et quantifié (PoC 05) |
| « Isolation OS non réalisée » | PoC d'auto-approbation | **Confirmé et démontré de bout en bout** (PoC 01), pas seulement théorique |
| « Pas de plafond global multi-permissions » | PoC dédié | **Confirmé et quantifié** (PoC 03) |

Aucune affirmation vérifiable de Codex ne s'est révélée fausse. La documentation livrée est inhabituellement honnête : la plupart des limites structurelles majeures étaient déjà déclarées dans `docs/THREAT_MODEL.md` avant cet audit. Le rôle de cet audit est donc moins de découvrir des mensonges que de **transformer des limites déclarées en preuves d'exploitation reproductibles**, d'en mesurer l'ampleur réelle, et de chercher ce qui n'était *pas* déclaré.

## 3. Constats classés par sévérité

### SA-01 — CRITIQUE — La confirmation humaine n'a aucune frontière technique face à un agent co-localisé

- **Fichiers** : `apps/local-gateway/src/admin.ts` (commande `approve`, ligne 32, exécutable par quiconque a `node` + accès au répertoire d'état) ; `packages/agent-payment-security/src/store.ts:119-131` (`approve()`) ; `packages/privacy-infrastructure/src/index.ts:17-19` (`paymentDigest`, fonction pure et non secrète).
- **Hypothèse d'attaque** : un agent IA déployé sur le même compte OS que l'outillage propriétaire (configuration par défaut la plus simple à mettre en place — un seul conteneur, un seul utilisateur Linux) peut calculer lui-même le `reviewedDigest` de son propre paiement (il connaît déjà tous les champs, puisqu'il les a rédigés) et invoquer directement la commande CLI `approve`, normalement réservée au propriétaire.
- **Preuve** : `security-audit/adversarial/01-self-approval-bypass.ts`. Résultat observé réellement :
  1. Paiement sans approbation → `403 HUMAN_APPROVAL_REQUIRED` (le contrôle existe bien).
  2. L'agent exécute `node admin.ts approve <stateDir> <requête> <condensat auto-calculé>` → `Owner operation completed.`
  3. Le même paiement, rejoué → **`201 completed`, aucune intervention humaine réelle n'a eu lieu.**
- **Impact** : contournement total de la seule garantie financière « déterministe et non probabiliste » que la mission exige explicitement (« Aucune décision probabiliste d'un modèle IA ne doit pouvoir remplacer une autorisation financière déterministe »). Avec une politique `humanApprovalAboveAtomic` à 0 (la configuration la plus stricte possible), l'agent dépense jusqu'au plafond `maxPerPaymentAtomic`/`maxTotalAtomic`/`maxDailyAtomic` sans aucune revue humaine effective.
- **Confiance** : **démontrée**, pas théorique. Reproductible à volonté.
- **Nuance importante** : Codex a *déjà documenté* cette limite en détail (`docs/THREAT_MODEL.md` risque #2, `README.md` « Limites à connaître », `SECURITY.md`) et met en garde explicitement contre le fait de donner un shell à l'agent. Ce n'est donc pas un mensonge ni un angle mort de conception — c'est l'absence de **toute barrière technique ou filet de sécurité** autour d'une précondition qui n'est aujourd'hui garantie que par la discipline opérationnelle du déployeur. Rien dans le code ne vérifie, n'avertit, ni ne refuse de démarrer si cette précondition n'est pas respectée.
- **Correction proposée** (voir aussi CODEX_FIX_REQUESTS.md REQ-01) : ne pas se contenter de documenter l'exigence d'isolation OS — fournir un artefact de déploiement de référence qui l'impose (profil conteneur/systemd séparant réellement l'UID de l'agent de celui du propriétaire, avec le socket comme unique canal partagé) et ajouter un contrôle de vraisemblance au démarrage de `main.ts`/`admin.ts` (ex. refuser `approve` si la variable d'environnement qui signale un bac à sable agent est présente). Évaluer à terme un second facteur hors du système de fichiers partagé (ex. code à usage unique affiché sur un canal distinct) pour que « propriétaire » ne soit plus strictement équivalent à « accès lecture/écriture au répertoire d'état ».

### SA-02 — ÉLEVÉE — Aucun plafond global par agent ou par portefeuille : les plafonds de plusieurs permissions s'additionnent silencieusement

- **Fichiers** : `packages/agent-payment-security/src/store.ts:103-112` (`#usage`, agrégation strictement scoped par `policy_id`) ; `packages/agent-payment-security/src/engine.ts:27-28` (`authorize`, ne reçoit que des totaux déjà filtrés par permission).
- **Hypothèse** : un propriétaire qui installe deux permissions de 1000 unités chacune pour le même agent (par exemple une permission « courses » et une permission « hébergement VPS ») suppose intuitivement une exposition maximale de 1000 unités à cet agent. Rien dans l'API ou la documentation n'affiche l'exposition agrégée.
- **Preuve** : `security-audit/adversarial/03-multi-policy-aggregate-overspend.ts`. Résultat observé : exposition réelle = **2000 unités**, soit exactement la somme des deux plafonds individuels, sans aucun message d'avertissement.
- **Impact** : risque de sur-estimation de la sécurité par le propriétaire, surtout si une interface future permet d'empiler des permissions au fil du temps sans vue consolidée. Documenté comme limite connue (`ARCHITECTURE.md` CORE 2), mais sans aucune mesure d'atténuation ni API de consultation de l'exposition totale.
- **Confiance** : démontrée.
- **Correction proposée** : voir CODEX_FIX_REQUESTS.md REQ-02 — au minimum une fonction `totalExposure(agentId)` sommant toutes les permissions actives non révoquées d'un agent, exposée à la CLI propriétaire ; à terme, un plafond optionnel au niveau agent appliqué en plus des plafonds par permission.

### SA-03 — MOYENNE — `engines` n'est pas appliqué : tout le modèle de durabilité repose sur une version de `node:sqlite` non expérimentale, mais rien ne l'impose

- **Fichiers** : `package.json:7` (`"engines": {"node": ">=24.22.1 <25"}`) ; `.npmrc` (aucun `engine-strict=true`).
- **Hypothèse** : `npm` n'applique `engines` par défaut qu'à titre d'avertissement, sauf si `engine-strict=true` est positionné. Un contributeur, une CI, ou un futur environnement de production pourrait exécuter le projet sur une version de Node hors de la plage déclarée sans qu'aucune commande ne le bloque.
- **Preuve** : exécution réelle de `npm run check` sous Node **22.23.4** (hors plage déclarée, c'est la version par défaut de cet environnement) : **les 51 tests passent quand même**, avec seulement un avertissement `ExperimentalWarning: SQLite is an experimental feature and might change at any time` imprimé par le runtime lui-même — pas par le projet.
- **Impact** : toutes les garanties de durabilité/concurrence vérifiées dans cet audit (verrouillage `BEGIN IMMEDIATE`, `busy_timeout`, `synchronous=FULL`) reposent sur le comportement de `node:sqlite`. Node lui-même qualifie encore cette API d'expérimentale et « susceptible de changer à tout moment » sur des versions antérieures à celle ciblée. Faire tourner silencieusement ce socle financier sur une version non testée revient à invalider la preuve de durabilité sans qu'aucun signal fort n'alerte l'opérateur.
- **Confiance** : démontrée.
- **Correction proposée** : ajouter `engine-strict=true` à `.npmrc` **et** une assertion explicite au démarrage de `apps/local-gateway/src/main.ts` qui refuse de démarrer hors de la plage `engines` (fail-closed, cohérent avec le reste du code).

### SA-04 — FAIBLE/MOYENNE — Une double approbation sur un condensat non consommé fait fuiter une erreur SQLite brute, non enveloppée en `PaymentError`

- **Fichiers** : `packages/agent-payment-security/src/store.ts:129` (`INSERT INTO approvals(digest,expires_at) VALUES (?,?)`, `digest` étant `PRIMARY KEY`).
- **Hypothèse** : si le propriétaire (ou un script d'automatisation de son côté) appelle `approve` deux fois sur la même demande avant qu'elle soit consommée par `reserve()`, l'insertion échoue sur une contrainte `UNIQUE`.
- **Preuve** : `security-audit/adversarial/04-double-approve-robustness.ts`. Résultat observé : **`Error: UNIQUE constraint failed: approvals.digest`**, une exception native non instance de `PaymentError` — contrairement à tous les autres chemins d'échec du projet, qui passent systématiquement par `fail(code, status)`.
- **Impact réel** : limité. Cette commande n'est **jamais** exposée à l'agent (le serveur HTTP n'expose que `POST /v1/payments` et `GET /v1/payments/:id` — `apps/local-gateway/src/server.ts:38-45`), donc aucune exploitation à distance. Le point d'entrée CLI (`admin.ts`) intercepte déjà toute exception au niveau supérieur (`catch` final, ligne 40-42) et affiche un message générique `OWNER_OPERATION_FAILED` au lieu de planter brutalement. L'impact est donc une incohérence de qualité/diagnostic (le propriétaire ne sait pas que la cause est « déjà approuvé », pas un problème de sûreté des fonds.
- **Confiance** : démontrée.
- **Correction proposée** : capturer la violation de contrainte dans `approve()` et la traduire en `fail('APPROVAL_ALREADY_PENDING', 409)`, cohérent avec le reste du style du fichier.

## 4. Contrôles vérifiés qui résistent effectivement à l'attaque adversariale

À l'inverse d'un audit qui ne chercherait que des failles, voici ce qui a été spécifiquement attaqué et n'a **pas** cédé :

- **Anti-double-paiement sous concurrence inter-processus réelle.** `security-audit/adversarial/02-cross-process-duplicate-race.ts` fait concourir **25 processus Node indépendants** sur une requête strictement identique (même `requestId`/`paymentId`/`nonce`) au même instant — un scénario plus dur que le test existant `durability.test.ts` (qui fait concourir 6 processus sur des paiements *distincts*). Résultat : exactement 1 réservation, 24 `DUPLICATE_PAYMENT`, 0 double exécution. Le verrouillage `BEGIN IMMEDIATE` + les contraintes `UNIQUE` tiennent.
- **Confidentialité du jeton.** Le PoC 05 confirme par lecture directe du fichier SQLite que le jeton Bearer n'est jamais récupérable (seul son condensat SHA-256 est stocké), même avec un accès disque complet et indépendant de l'application.
- **Ordre de création socket/répertoire.** `apps/local-gateway/src/server.ts:23` appelle `privateDirectory()` (qui impose `0700` et refuse les liens symboliques) **avant** `server.listen()` ; la fenêtre de race classique sur les permissions d'un socket Unix nouvellement créé est donc neutralisée par la restriction du répertoire parent, pas seulement par le `chmodSync` a posteriori sur le socket lui-même.
- **Rigueur du schéma.** Aucun flottant, aucun champ supplémentaire, aucune valeur `NaN`/négative/dépassant uint64 n'est acceptée (`packages/protocol/src/index.ts`), vérifié par lecture et par les tests existants.
- **Comparaison en temps constant.** `equalHash` utilise `timingSafeEqual` (`privacy-infrastructure/src/index.ts:12-14`), approprié pour la comparaison de condensats d'authentification/d'approbation.

## 5. Risques déjà documentés par Codex et confirmés comme toujours ouverts

Ces points ne sont pas de nouveaux constats : ils figurent déjà dans `docs/THREAT_MODEL.md`. Cet audit confirme qu'ils restent non corrigés dans le commit audité et doivent bloquer tout raccordement à des fonds réels :

1. Stockage SQLite non chiffré au repos (confirmé et quantifié par PoC 05 — voir PRIVACY_REVIEW.md).
2. Aucune protection anti-retour-arrière en cas de restauration de sauvegarde ou de clonage du fichier d'état.
3. Aucun quota durable sur le *nombre* de requêtes (seul le montant cumulé est plafonné) — un agent autorisé peut toujours faire croître indéfiniment la table `payments` avec des micro-paiements légitimes.
4. Pas de réconciliation automatique d'un paiement `unknown` — le budget reste bloqué indéfiniment sans procédure de levée.

## 6. Verdict

Voir la conclusion commune dans `THREAT_MODEL_REVIEW.md` et le résumé final transmis à l'utilisateur. En bref : **GO SOUS CONDITIONS**, avec SA-01 et SA-02 comme conditions bloquantes avant tout raccordement, même à un stagenet isolé.
