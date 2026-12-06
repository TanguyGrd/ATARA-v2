# Révision du modèle de menaces — ATARA V2

Ce document complète `docs/THREAT_MODEL.md` (Codex) ; il ne le remplace pas. Les preuves détaillées de chaque constat sont dans `SECURITY_AUDIT.md`. Les numéros de preuve renvoient aux scripts de `security-audit/adversarial/`.

## 1. Acteurs et actifs — complété

Le modèle de Codex identifie correctement : l'agent (non fiable), le propriétaire/OS/Node/SQLite (fiables), et exclut explicitement l'agent disposant d'un shell du propriétaire. Cet audit ajoute les acteurs suivants, pertinents dès la prochaine étape (stagenet) même s'ils ne sont pas encore exploitables aujourd'hui :

| Acteur ajouté | Pourquoi il compte | Statut dans ce commit |
| --- | --- | --- |
| **Processus tiers sous le même UID que la passerelle, mais qui n'est *pas* l'agent lui-même** (ex. un outil de supervision, un gestionnaire de paquets compromis exécuté par le propriétaire, un script de sauvegarde) | A exactement les mêmes pouvoirs que l'agent colocalisé démontrés en SA-01 — l'attaque ne nécessite pas que ce soit l'agent qui l'exécute, seulement un processus avec accès fichier | Hors périmètre actuel, mais la frontière « propriétaire = accès OS » (ARCHITECTURE.md) l'inclut de fait |
| **Un second agent, ou une seconde instance du même agent, redémarrée après un crash** | Peut tenter de rejouer une intention déjà réservée en pensant qu'elle a échoué | Couvert : `DUPLICATE_PAYMENT` bloque, vérifié sous vraie concurrence inter-processus (preuve 02) |
| **Un opérateur de dépôt/sauvegarde** ayant accès à une copie disque du répertoire d'état | Peut lire l'intégralité du registre en clair hors ligne, sans jamais toucher le processus vivant | Nouveau constat quantifié — voir `PRIVACY_REVIEW.md` et preuve 05 |
| **Le mainteneur du `package.json`/CI** qui exécute le projet sur une version de Node hors de la plage déclarée | Invalide silencieusement les garanties de durabilité SQLite sans aucun signal fort (SA-03) | Nouveau constat, démontré |

## 2. Hypothèses de confiance — ce qui change

Codex écrit : « Un agent exécutant du code sous le même compte OS que la CLI sort de ce modèle ». Cette hypothèse reste raisonnable *en tant que définition*, mais cet audit établit un point que `docs/THREAT_MODEL.md` ne dit pas explicitement : **rien dans le code ne détecte ni n'empêche cette configuration**. Le modèle de menace suppose une précondition opérationnelle qu'aucun mécanisme ne vérifie. Deux modèles de menace peuvent coexister :

- **Modèle « déploiement idéal »** (celui de Codex) : agent et propriétaire sont deux identités OS distinctes. Dans ce modèle, les contrôles de fichiers (`0700`/`0600`, refus de liens symboliques, refus de hardlinks) sont pertinents et suffisants pour ce qu'ils visent.
- **Modèle « déploiement réel le plus probable aujourd'hui »** : un développeur ou un premier utilisateur clone le dépôt, lance `npm start` et donne à son agent IA un accès au même shell/conteneur pour « essayer ». C'est le chemin de moindre résistance, et c'est précisément la configuration que SA-01 démontre comme totalement non protégée. Un modèle de menace doit refléter le déploiement *probable*, pas seulement le déploiement *recommandé*.

**Recommandation de modélisation** : tant qu'aucun artefact de déploiement n'impose la séparation (voir CODEX_FIX_REQUESTS.md REQ-01), le modèle de menace doit traiter la confirmation humaine comme **non garantie par défaut**, et non comme une garantie assortie d'une mise en garde documentaire.

## 3. Matrice menaces × preuve, mise à jour

En plus de la matrice déjà solide de `docs/THREAT_MODEL.md` (non reproduite ici), les lignes suivantes sont ajoutées ou renforcées par cet audit :

| Menace | Contrôle actuel | Preuve de cet audit |
| --- | --- | --- |
| Agent co-localisé s'auto-approuve | Aucun — documentation seulement | **Démontré en échec** : preuve 01 (SA-01, critique) |
| Propriétaire sous-estime son exposition totale à un agent multi-permissions | Aucun | **Démontré en échec** : preuve 03 (SA-02, élevée) |
| Double-paiement sous concurrence *inter-processus* sur une requête identique (pas seulement des requêtes distinctes contre un même plafond) | `BEGIN IMMEDIATE` + contraintes `UNIQUE` | **Démontré en succès** : preuve 02, 25 processus, 1 seule réservation |
| Déploiement sur un runtime Node non testé | `engines` dans `package.json` | **Démontré en échec d'application** : SA-03, les tests passent quand même sous Node 22 avec `node:sqlite` encore expérimental |
| Lecture de l'état par un tiers avec accès disque | Permissions `0700`/`0600` | Protège contre un autre UID ; ne protège pas un accès fichier légitime (sauvegarde, même UID) — **quantifié** par preuve 05 |

## 4. Vecteurs explicitement hors périmètre de cet audit, à surveiller plus tard

- **Chaîne d'approvisionnement du runtime.** Node 24.22.1, SQLite 3.53.4 et OpenSSL 3.5.9 sont supposés fiables (hypothèse de Codex, reprise ici). Aucun audit de leur code n'a été fait. Une CVE connue dans l'écosystème Monero adjacent (`CVE-2025-26819`, dépassement de limite de réponse HTTP dans le serveur RPC de Monero, sévérité 8.6) illustre que ce type d'hypothèse ne doit pas être permanent une fois un vrai `monero-wallet-rpc` connecté — voir `MONERO_INTEGRATION_REVIEW.md`.
- **Injection de prompt côté agent.** Le modèle de menace de Codex la mentionne pour le vol de jeton, mais pas pour la manipulation du *contenu* d'un paiement avant sa mise en forme. Dans ce commit, ce n'est pas exploitable : tout champ est revalidé strictement côté serveur (`protocol/src/index.ts`), et aucune confiance n'est faite à ce que l'agent affirme (ex. `humanApproved` est explicitement rejeté comme champ inconnu). Ce vecteur redeviendra pertinent si un futur outil résume/traduit une facture pour l'agent avant construction de la requête : la validation stricte actuelle protège le protocole, pas le jugement de l'agent en amont.
- **Déni de service prolongé par micro-paiements légitimes.** Déjà documenté par Codex (risque #5) ; cet audit n'a pas mesuré empiriquement la dégradation de performance de `#usage()` (balayage complet de l'historique d'une permission à chaque réservation) sur un grand nombre de lignes, par manque de temps dans ce passage. Recommandé pour un prochain audit : mesurer le temps de `reserve()` après 10 000+ paiements sur une même permission.

## 5. Critères avant stagenet — version révisée

Codex propose (`docs/MONERO_STAGENET_PLAN.md`) : revue indépendante, correction des constats bloquants, décision documentée sur chiffrement/séparation, vérification des distributions Monero, tests avec faux RPC. Cet audit précise ces critères en termes vérifiables :

1. **Bloquant — SA-01.** Un artefact de déploiement de référence (pas seulement un paragraphe de documentation) doit imposer la séparation d'identité OS agent/propriétaire avant qu'un signataire réel ne soit branché, même en stagenet. Critère de validation : un test d'intégration qui démarre l'agent dans son bac à sable prévu et vérifie qu'il ne peut *physiquement pas* atteindre `admin.ts` ni le répertoire d'état.
2. **Bloquant — SA-02.** Avant de connecter un portefeuille avec de la valeur même fictive mais traçable (stagenet), le propriétaire doit disposer d'un moyen de consulter l'exposition totale réelle par agent, agrégée sur toutes ses permissions actives.
3. **Recommandé avant stagenet — SA-03.** `engine-strict=true` et une vérification explicite de version au démarrage, pour que la preuve de durabilité de cet audit (obtenue sous Node 24.22.1) reste valable en production.
4. **Non bloquant mais à corriger — SA-04.** Cohérence des erreurs de `approve()`.
5. Les critères déjà listés par Codex (chiffrement au repos, anti-retour-arrière, qualification juridique) restent valides et ne sont pas affaiblis par cet audit — voir `PRIVACY_REVIEW.md`.

## 6. Conclusion de cette révision

Le modèle de menaces de Codex était déjà au-dessus du standard habituel d'un prototype v1 : il nomme ses propres limites sans les minimiser. La contribution de cet audit est de **mesurer** ces limites (ampleur de l'auto-approbation, ampleur du dépassement multi-permissions, non-application réelle de `engines`) plutôt que de les laisser à l'état d'affirmation. Le verdict global (GO sous conditions) est détaillé dans `SECURITY_AUDIT.md` §6 et dans le résumé final transmis à l'utilisateur.
