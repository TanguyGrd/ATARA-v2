# Demandes de correction pour Codex — priorisées

Chaque demande cite fichier/ligne, sévérité, impact, correction proposée et **critère de validation** vérifiable (ce que je revérifierai). Référez-vous à `SECURITY_AUDIT.md` pour les preuves complètes (`security-audit/adversarial/0X-*.ts`).

---

## REQ-01 — CRITIQUE — Imposer techniquement la séparation agent/propriétaire, pas seulement la documenter

**Constat** : SA-01. `apps/local-gateway/src/admin.ts` (commande `approve`) + `packages/agent-payment-security/src/store.ts:119-131`. Démontré par `security-audit/adversarial/01-self-approval-bypass.ts` : un processus avec accès `node` + lecture/écriture du répertoire d'état peut s'auto-approuver, sans aucune information qu'il ne possède pas déjà.

**Impact** : contournement total de la garantie de confirmation humaine dès que l'agent et la passerelle partagent le même compte OS — configuration la plus simple à déployer par erreur.

**Demande** :
1. Fournir au moins un artefact de déploiement de référence (Dockerfile multi-utilisateur, unité systemd avec `User=`/`DynamicUser=`, ou profil de conteneur équivalent) dans lequel l'agent n'a *physiquement* accès qu'au socket Unix de la passerelle — jamais au code source d'`admin.ts`, jamais au répertoire d'état.
2. Ajouter un contrôle de vraisemblance fail-closed au démarrage (`main.ts` et/ou `admin.ts`) : si un signal d'exécution en bac à sable agent est détecté (variable d'environnement dédiée, à définir), refuser de démarrer la CLI propriétaire dans ce contexte.
3. Documenter dans `docs/ARCHITECTURE.md` que « propriétaire » reste défini comme « accès OS à ce répertoire », mais que cet accès doit désormais être *techniquement* restreint par l'artefact de déploiement fourni, pas seulement par une recommandation.

**Critère de validation** : un test d'intégration qui lance l'agent dans le bac à sable prévu par l'artefact livré, tente de rejouer `security-audit/adversarial/01-self-approval-bypass.ts` depuis ce bac à sable, et observe un échec (permission refusée au niveau OS avant même d'atteindre `admin.ts`). Je rejouerai ce PoC moi-même contre l'artefact fourni.

---

## REQ-02 — ÉLEVÉE — Exposer l'exposition totale réelle d'un agent sur toutes ses permissions

**Constat** : SA-02. `packages/agent-payment-security/src/store.ts:103-112` (`#usage`, agrégation strictement par `policy_id`). Démontré par `security-audit/adversarial/03-multi-policy-aggregate-overspend.ts` : deux permissions de 1000 unités chacune pour le même agent donnent une exposition réelle de 2000, sans signal.

**Impact** : le propriétaire peut sous-estimer son exposition réelle à un agent en empilant des permissions au fil du temps.

**Demande** :
1. Ajouter une méthode `PaymentStore.totalExposure(agentId: string): { maxPossible: bigint; spentTotal: bigint }` sommant `maxTotalAtomic` et la dépense réelle sur toutes les permissions **actives et non révoquées** de cet agent.
2. Exposer cette méthode via une nouvelle commande `admin.ts exposure <stateDir> <agentId>` (owner-only, pas de nouvelle route HTTP agent).
3. Documenter dans `docs/LOCAL_API.md` que les plafonds restent par permission, et que cette commande est le seul moyen actuel de connaître l'exposition agrégée avant d'installer une nouvelle permission pour un agent qui en a déjà une.

**Critère de validation** : rejouer `security-audit/adversarial/03-multi-policy-aggregate-overspend.ts` modifié pour appeler `totalExposure` après chaque permission installée, et vérifier que la valeur retournée croît bien de façon visible (2000 après les deux installations), permettant au propriétaire de la consulter *avant* d'autoriser une dépense.

---

## REQ-03 — MOYENNE — Appliquer réellement la contrainte `engines`

**Constat** : SA-03. `package.json:7` et `.npmrc`. Démontré : `npm run check` réussit intégralement sous Node 22.23.4, hors de la plage déclarée `>=24.22.1 <25`, avec seulement un avertissement `ExperimentalWarning` émis par Node lui-même concernant `node:sqlite`.

**Impact** : toute garantie de durabilité vérifiée dans cet audit (verrouillage, `busy_timeout`, `synchronous=FULL`) est obtenue sous une version précise de `node:sqlite`. Rien n'empêche une exécution silencieuse sur une version où cette API est encore qualifiée d'expérimentale par Node lui-même.

**Demande** :
1. Ajouter `engine-strict=true` dans `.npmrc`.
2. Ajouter, au tout début de `apps/local-gateway/src/main.ts` et `apps/local-gateway/src/admin.ts`, une vérification explicite de `process.version` contre la plage déclarée, avec sortie fail-closed (code de sortie non nul, message clair) si hors plage — cohérent avec le style fail-closed déjà appliqué partout ailleurs dans le projet.

**Critère de validation** : relancer `npm run check` et `npm run admin -- ...` sous Node 22.x après le correctif et observer un refus explicite et immédiat, au lieu d'une exécution silencieuse.

---

## REQ-04 — FAIBLE — Traduire la violation de contrainte sur double approbation en `PaymentError`

**Constat** : SA-04. `packages/agent-payment-security/src/store.ts:129`. Démontré par `security-audit/adversarial/04-double-approve-robustness.ts` : `Error: UNIQUE constraint failed: approvals.digest`, non instance de `PaymentError`, s'échappe de `approve()` si appelée deux fois sur le même condensat non consommé.

**Impact** : faible (chemin owner-only, jamais exposé à l'agent, déjà intercepté proprement par le `catch` final d'`admin.ts`). Incohérence de style et de diagnostic uniquement.

**Demande** : envelopper l'`INSERT` dans `approve()` (ligne 129) pour intercepter la violation de contrainte et appeler `fail('APPROVAL_ALREADY_PENDING', 409)`, cohérent avec le reste du fichier.

**Critère de validation** : rejouer `security-audit/adversarial/04-double-approve-robustness.ts` et observer `PaymentError: APPROVAL_ALREADY_PENDING` au lieu de l'erreur SQLite brute.

---

## REQ-05 — INFORMATIF, NON BLOQUANT — Documenter explicitement la non-garantie de réconciliation `unknown`

**Constat** : déjà documenté (`docs/THREAT_MODEL.md` risque ouvert, `SECURITY.md`). Pas une régression à corriger dans ce commit, mais une demande de suivi avant la prochaine étape : fournir, dans `docs/LOCAL_API.md` ou un nouveau document, une procédure manuelle *explicite* que le propriétaire doit suivre pour décider du sort d'un paiement `unknown` (vérifier l'état réel côté adaptateur/futur wallet avant toute décision), plutôt que de laisser cette procédure implicite.

**Critère de validation** : revue de la procédure ajoutée, pas de test automatisé requis à ce stade (aucun adaptateur réel n'existe encore).

---

## Ordre de traitement recommandé

**REQ-01 et REQ-02 sont bloquants avant tout raccordement, même à un stagenet isolé** (voir `THREAT_MODEL_REVIEW.md` §5 et `MONERO_INTEGRATION_REVIEW.md`). REQ-03 est fortement recommandé avant REQ-01/02 pour ne pas valider une correction sur un runtime non garanti. REQ-04 et REQ-05 peuvent suivre sans bloquer la suite.
