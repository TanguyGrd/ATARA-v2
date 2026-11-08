# Publication GitHub — 8 novembre 2026

## État vérifié

Le socle local existant a été publié dans le dépôt **privé** [TanguyGrd/ATARA-v2](https://github.com/TanguyGrd/ATARA-v2). L’accès GitHub utilisé appartient à `TanguyGrd` et autorise le push. Le refus de création rencontré pendant la mission initiale est résolu par la disponibilité du nouveau dépôt ; aucun dépôt n’a été recréé pendant cette mission de publication.

La Pull Request [ATARA V2 — Local Payment Security Foundation](https://github.com/TanguyGrd/ATARA-v2/pull/1) est ouverte **en brouillon**, depuis `dev/local-payment-foundation` vers `main`. Elle contient les résultats de validation, les liens vers l’audit V1, le modèle de menaces, l’architecture et la passation pour Claude Code.

## Historique préservé

| Référence | Commit d’origine conservé | Rôle |
| --- | --- | --- |
| `main` | `d4980b63ad33c72808963cf464b909779699d5dc` | Initialisation locale, référence commune avant implémentation |
| Socle de livraison | `3de0bca4f20ccced6cfa94cf65e4ecf95b76736a` | Code, 51 tests et documentation de la première livraison |
| `dev/local-payment-foundation` | Descend du socle original | Livraison et mise à jour documentaire de publication |

Le dépôt distant était vide. Les deux branches d’origine ont été poussées ensemble avec `git push --atomic --set-upstream`, sans push forcé, rebase, squash ou remplacement de commit. `main` est l’ancêtre commun de la branche de livraison. Un commit documentaire supplémentaire enregistre la publication et ajoute un avis aux documents historiques ; aucun fichier de code, test, dépendance ou configuration d’exécution n’est modifié.

Les indications de blocage dans [DELIVERY.md](DELIVERY.md) décrivent la première mission locale. Elles sont conservées comme trace historique ; le présent document décrit la publication effective.

## Contrôle préalable des données publiées

Les 38 blobs accessibles dans l’historique initial, les chemins suivis et les métadonnées de commits ont été examinés avant le premier push. Les contrôles ont recherché des clés privées, formats de jetons usuels, secrets littéraux, mots de passe dans les URL, JWT, fichiers d’état et adresses personnelles. Les valeurs sensibles configurées dans l’environnement ont été comparées en mémoire uniquement, sans les afficher ni les enregistrer.

Aucun secret, jeton ou email personnel n’a été détecté. Les auteurs et committers utilisent une adresse GitHub `users.noreply.github.com`. Les fichiers `.env`, jetons, bases SQLite, sockets, logs, `node_modules` et états de simulation ne sont pas suivis. La revue porte sur les objets réellement envoyés à GitHub ; les motifs de détection ne constituent pas une garantie d’exhaustivité.

Le contenu du code, des tests et des dépendances est comparé au snapshot `3de0bca` avant publication de la mise à jour documentaire. L’audit V1 et le modèle de menaces restent inchangés.

## Vérifications réellement relancées

```sh
npm run check
npm run demo
npm --cache /workspace/work/.npm audit --json
git diff --check main...dev/local-payment-foundation
```

- TypeScript strict : réussite.
- Tests automatisés : **51 réussis**, 0 échec, 0 ignoré. Ils incluent les plafonds, expirations, révocations, approbations exactes, rejets, concurrence entre six processus et arrêt brutal après réservation.
- Démonstration sur le transport HTTP Unix réel : **403 sans approbation → 201 simulé après approbation → 409 au rejeu**.
- npm audit : **0 vulnérabilité connue signalée** dans les trois dépendances de développement verrouillées. Ce contrôle ne certifie pas Node, SQLite, OpenSSL ou la logique applicative.
- Contrôle de whitespace du diff : réussite.

Le code n’a pas changé après ces vérifications ; seule la documentation de publication a été ajoutée. Aucun portefeuille Monero, aucun fonds réel, aucune connexion financière ni infrastructure existante n’a été utilisé.

## Revue indépendante par Claude Code

Point d’entrée : [CLAUDE_HANDOFF.md](CLAUDE_HANDOFF.md). Examiner le diff de la PR, puis [l’audit V1](V1_AUDIT.md), [le modèle de menaces](THREAT_MODEL.md) et [l’architecture](ARCHITECTURE.md).

```sh
git clone https://github.com/TanguyGrd/ATARA-v2.git
cd ATARA-v2
git switch --track origin/dev/local-payment-foundation
git log --oneline origin/main..HEAD
git diff --stat origin/main...HEAD
npm ci --ignore-scripts
npm run check
npm run demo
```

La revue doit rechercher des contournements d’autorisations, erreurs de liaison des confirmations, courses sur les budgets, reprises indues après résultat incertain et écarts entre les garanties annoncées et le code. Rapporter sévérité, reproduction, fichier/ligne et niveau de confiance. Cette mission prépare la passation ; elle ne prétend pas qu’une revue indépendante a déjà eu lieu.

Limites connues conservées : base non chiffrée, absence de séparation OS entre programmes du même propriétaire, aucun portefeuille ou signataire Monero, absence d’anti-retour arrière sur sauvegarde, de réconciliation automatique, de plafond global multi-permissions et de quota durable du nombre de demandes. Licence de distribution et droits de réutilisation éventuelle de la V1 à clarifier.

La PR reste en brouillon. Aucun branchement Monero avant revue de sécurité ; aucun mainnet. L’ancienne V1, la production et les infrastructures existantes restent inchangées.

## Récupérer le travail

Le clone GitHub récupère désormais l’historique publié. Le checkout local reste dans `/workspace/work/ATARA-v2`. Les archives initiales `/workspace/work/ATARA-v2.bundle` et `/workspace/work/ATARA-v2-source.zip` restent disponibles et conservent le snapshot original `3de0bca` ; elles ne sont pas réécrites.

Pour récupérer l’archive Git initiale depuis les fichiers de l’environnement :

```sh
git clone ATARA-v2.bundle ATARA-v2-restored
cd ATARA-v2-restored
git switch dev/local-payment-foundation
git remote set-url origin https://github.com/TanguyGrd/ATARA-v2.git
git fetch origin
git merge --ff-only origin/dev/local-payment-foundation
```

La commande finale récupère uniquement la suite de l’historique publié et conserve les commits d’origine.
