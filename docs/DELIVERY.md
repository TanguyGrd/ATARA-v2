# État de livraison — 8 novembre 2026

> Rapport historique de la première livraison locale. Le dépôt privé est désormais publié et la [PR nº 1](https://github.com/TanguyGrd/ATARA-v2/pull/1) est ouverte en brouillon. Les constats de blocage qui suivent sont conservés pour traçabilité ; l’état courant figure dans [PUBLICATION.md](PUBLICATION.md).

## GitHub : opération bloquée

`gh auth status` confirme le compte actif **TanguyGrd**. La lecture de `TanguyGrd/ATARA-v2` répond 404 / dépôt non résolu. La commande autorisée demandée a été tentée :

```sh
gh repo create TanguyGrd/ATARA-v2 --private \
  --description 'ATARA V2 — local non-custodial payment authorization prototype; simulated payments only' \
  --clone
```

Réponse : **`GraphQL: Resource not accessible by integration (createRepository)`**. L’authentification existante ne donne pas le droit de créer ce dépôt. La vérification ultérieure ne le rend toujours pas accessible. Aucun token ou secret n’a été demandé ou affiché en clair.

**Il n’existe donc aucune URL de nouveau dépôt ou de PR créée à fournir pour cette livraison.** La destination souhaitée est `TanguyGrd/ATARA-v2`, mais elle ne doit pas être annoncée comme un dépôt créé ou vérifié privé. Aucun push n’a été effectué et aucune PR n’a été ouverte. Le blocage ne concerne pas la lecture du dépôt V1.

Le travail est préparé dans `/workspace/work/ATARA-v2`, avec base locale `main` et branche **`dev/local-payment-foundation`**. Le remote prévu est configuré sans identifiant secret. Un bundle Git livré à côté des sources préserve les deux branches.

## Fonctionnalités effectivement livrées

Contrats et validation stricte ; moteur local déterministe ; permissions liées à l’agent, destinataires, dates et plafonds ; confirmation humaine exacte ; révocations ; authentification Bearer ; réservation et anti-rejeu persistants ; adaptateur simulé ; API sur socket Unix ; commandes propriétaire ; démonstration ; tests et documentation de passation. Aucun signataire ni client RPC réel.

Les fichiers sont organisés sous `apps/local-gateway`, les quatre packages de `packages/`, `scripts/`, `tests/` et `docs/`. Le diff de la branche contient le détail exhaustif. Les dépendances sont verrouillées et les fichiers d’état, secrets de simulation et sorties temporaires sont exclus du suivi Git.

## Résultat de l’audit V1

Snapshot `f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699`, lecture seule. La V1 possède des protections de connexion, reçus et minimisation des logs. Son architecture Base/EVM, ses SDK de portefeuille et son registre social PostgreSQL ne correspondent pas à une infrastructure Monero privée locale. Des composants visuels et exigences de test sont des candidats conceptuels à réutilisation, sous réserve des droits. Aucun code n’a été copié. Aucun exploit critique n’est revendiqué ; les risques et niveaux de confiance figurent dans [V1_AUDIT.md](V1_AUDIT.md).

## Architecture et validation

TypeScript/Node et bibliothèque standard, modules séparés, SQLite local transactionnel et socket Unix. Choix motivé par une petite surface de dépendances et une revue simple du prototype. Rust pourra être retenu pour une frontière de signature isolée ultérieure ; aucun circuit ZK spécifique n’a été ajouté.

Commandes : `npm run check`, `npm run demo`, `npm audit --json`, `git diff --check`. Résultats : TypeScript strict réussi, **51 tests réussis**, démo **403 puis 201 puis 409**, **0 vulnérabilité connue signalée par npm audit**. Aucun test V1 ou portefeuille Monero exécuté. Aucun service Render, base de production ou environnement existant modifié.

## Publication à reprendre après résolution des droits

Le propriétaire doit créer le dépôt **privé** via GitHub, ou donner à l’intégration le droit de le créer depuis les paramètres appropriés. Aucun secret n’est nécessaire dans le chat. La publication reste dans le périmètre déjà autorisé de la mission, une fois l’accès effectif.

Si le dépôt est neuf et vide, depuis le checkout local :

```sh
gh auth status
gh repo view TanguyGrd/ATARA-v2 --json nameWithOwner,isPrivate,url
# Vérifier exactement TanguyGrd/ATARA-v2 et isPrivate=true avant de continuer.
git ls-remote origin
# La procédure ci-dessous suppose une destination vide. Ne pas écraser un historique existant.
git push -u origin main
git push -u origin dev/local-payment-foundation
gh pr create --repo TanguyGrd/ATARA-v2 --draft \
  --base main --head dev/local-payment-foundation \
  --title 'ATARA V2: local deterministic payment foundation (simulation only)' \
  --body-file docs/PULL_REQUEST.md
gh repo view TanguyGrd/ATARA-v2 --json nameWithOwner,isPrivate,url
gh pr view --repo TanguyGrd/ATARA-v2 dev/local-payment-foundation \
  --json url,isDraft,baseRefName,headRefName
```

Si le dépôt contient déjà un README ou des commits, examiner et intégrer cet historique sans push forcé avant de reprendre. Ne pas publier dans la V1, ne pas changer la visibilité d’un autre dépôt et ne pas démarrer de workflow facturable.

Pour récupérer le bundle fourni :

```sh
git clone ATARA-v2.bundle ATARA-v2
cd ATARA-v2
git switch dev/local-payment-foundation
git branch main origin/main
git remote set-url origin https://github.com/TanguyGrd/ATARA-v2.git
```

L’archive ZIP contient le snapshot source ; le bundle conserve l’historique. Ni l’un ni l’autre n’inclut `node_modules`, les secrets, l’ancien dépôt ou l’état SQLite des tests.

## Risques et suite

Le socle est une simulation non auditée : stockage en clair, absence de séparation OS, pas de portefeuille Monero, pas d’anti-retour arrière sur sauvegarde, pas de réconciliation automatique, pas de plafond global multi-permissions et droits de distribution à confirmer. Les documents détaillent ces limites sans promesse d’anonymat.

Prochaine mission : revue indépendante par Claude Code selon [CLAUDE_HANDOFF.md](CLAUDE_HANDOFF.md), correction des constats, puis décision sur la séparation de signature et le stockage chiffré. L’intégration stagenet réelle attend cette revue ; le mainnet reste exclu.
