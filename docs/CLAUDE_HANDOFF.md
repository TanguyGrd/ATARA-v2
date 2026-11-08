# Passation — revue indépendante par Claude Code

> Mise à jour de publication : dépôt privé [TanguyGrd/ATARA-v2](https://github.com/TanguyGrd/ATARA-v2), [PR nº 1 en brouillon](https://github.com/TanguyGrd/ATARA-v2/pull/1), branche `dev/local-payment-foundation` vers `main`. Le socle original `3de0bca` et les 51 tests sont préservés. Les mentions de blocage ci-dessous décrivent la mission initiale ; voir [PUBLICATION.md](PUBLICATION.md) pour l’état courant et les vérifications relancées.

## Mandat

Examiner indépendamment cette première livraison. Chercher les contournements de la frontière d’autorisation, les erreurs de persistance et les garanties excessives dans les documents. Ne pas supposer que les tests prouvent la sécurité globale. Ne pas connecter de portefeuille, ne pas déployer et ne pas utiliser de clé ou fonds réel pendant cette revue.

Branche locale : `dev/local-payment-foundation`. Base : `main`, commit d’initialisation `d4980b6`. Le dépôt distant demandé et la PR restent bloqués par les droits de création GitHub au moment de cette passation ; consulter [DELIVERY.md](DELIVERY.md) pour l’état vérifié.

L’ancien dépôt `KnappHQ/ATARA-phase1-mvp` doit rester strictement en lecture seule. Son snapshot examiné est `f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699`. Aucun code V1 n’a été repris. Aucun service Render, base ou environnement de production n’a été modifié.

## Lecture recommandée

1. `README.md`, `SECURITY.md`, `docs/THREAT_MODEL.md` : comprendre les limites avant de lire le code.
2. `packages/protocol/src/index.ts` et `packages/agent-payment-security/src/engine.ts` : validation et décisions.
3. `packages/agent-payment-security/src/store.ts` : transaction, quotas, confirmations, révocations et horloge.
4. `packages/agent-payment-security/src/service.ts` et `packages/private-wallet/src/adapter.ts` : réservation avant invocation et issue incertaine.
5. `packages/privacy-infrastructure/src/index.ts`, `apps/local-gateway/src/server.ts` et `admin.ts` : exposition, permissions des fichiers et séparation des pouvoirs.
6. Tests, puis audit V1 et plan stagenet. Vérifier que les affirmations documentaires correspondent au code.

## Vérification reproductible

```sh
node --version
npm ci --ignore-scripts
npm run check
npm run demo
npm audit --json
git diff --check main...dev/local-payment-foundation
```

Résultat de départ : Node v24.22.1, vérification TypeScript réussie, 51 tests réussis, aucun test ignoré ; démo `403 HUMAN_APPROVAL_REQUIRED`, `201 completed / simulation`, `409 DUPLICATE_PAYMENT`. npm audit ne signale aucune vulnérabilité connue dans les trois dépendances de développement verrouillées. Ces résultats ne concernent pas la V1 ni une intégration Monero réelle.

Les tests de concurrence utilisent six processus et un même fichier SQLite. Le test de crash quitte un processus après commit d’une réservation ; aucun second adaptateur ne peut être invoqué pour la même identité. Ils ne simulent pas une panne matérielle du disque, un système de fichiers réseau ou une restauration de sauvegarde.

## Questions prioritaires de revue

- Les schémas refusent-ils toute entrée ambiguë, champ de privilège ou valeur numérique mal formée ? Le contexte du moteur est-il validé, sans `NaN` ou montants négatifs ?
- Les plafonds couvrent-ils montant et frais, toutes les issues incertaines, les redémarrages et la concurrence entre processus ? Une permission existante peut-elle être remplacée pour remettre les quotas à zéro ?
- Tous les champs de paiement sont-ils liés à la confirmation ? Peut-on réutiliser une confirmation sur un autre agent, montant, destinataire, nonce, réseau ou expiration ?
- Quelle est la sémantique exacte d’une révocation concurrente ? Elle bloque les réservations futures ; aucune annulation d’une opération déjà réservée n’est promise.
- Une erreur d’adaptateur, une sortie de processus, une erreur de stockage ou une réponse perdue permettent-elles une reprise aveugle ? Les états `reserved` et `unknown` doivent rester bloquants.
- L’API donne-t-elle accès à une administration, une signature générique, une route navigateur ou un port réseau ? Les réponses peuvent-elles divulguer un jeton ou une exception interne ?
- Le modèle de confiance exclut-il clairement l’agent avec shell du propriétaire ? Les règles de fichiers ne doivent pas être présentées comme un confinement de deux programmes au même UID.
- Que faudrait-il changer pour isoler réellement le futur signataire et l’administration ? Ne pas simplement exposer `monero-wallet-rpc` derrière le jeton agent.
- Les identifiants globaux, horaires, condensats et permissions créent-ils des canaux de corrélation ? Le journal en clair doit rester limité à la simulation.

## Constats ouverts connus

Chiffrement au repos absent ; séparation OS absente ; absence de portefeuille et validation d’adresse Monero ; adaptateur réel impossible dans cette livraison ; pas de réconciliation d’issue inconnue ; pas d’anti-retour arrière contre restauration/clonage ; pas de plafond global multi-permissions ; pas de quota durable du nombre de requêtes ; licence V2 et droits éventuels V1 à clarifier ; qualification juridique des services futurs non réalisée.

La signature, le RPC, Tor et les mécanismes ZK supplémentaires sont des sujets de conception pour une mission ultérieure. Aucun protocole cryptographique maison n’est proposé.

## Résultat attendu de la revue

Produire des constats classés par sévérité, avec fichier/ligne, chemin d’attaque ou reproduction, portée, niveau de confiance et correction proposée. Marquer les points bloquants pour un raccordement stagenet. Réexaminer les tests indépendamment et ajouter seulement les cas qui vérifient une propriété réelle manquante.

La prochaine mission recommandée est cette revue et la correction des points bloquants. Le branchement stagenet vient ensuite, après décision explicite fondée sur la revue, d’abord avec un faux RPC et sans données réelles.
