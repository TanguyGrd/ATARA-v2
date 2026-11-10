# Passation à Claude Code — revue indépendante de la chaîne fictive

Tu es l'auditeur indépendant d'ATARA V2. Relis la nouvelle branche `feat/offline-monero-payment-chain`, empilée sur ton audit #8 (`ab9040030d1dbaa8fc4a11e5dc6b0fc572107e3e`). Ne fusionne rien, ne modifie pas les anciens rapports, ne contacte aucun Monero même stagenet et n'utilise aucune donnée financière ou clé réelle.

Lis `docs/OFFLINE_PAYMENT_CHAIN.md`, `OFFLINE_THREAT_MODEL.md`, `OFFLINE_MONERO_RPC.md`, `PR_CONSOLIDATION_PLAN.md`, puis tout `experiments/offline-monero/`, les deux artefacts Docker et les nouveaux tests. Les clés Ed25519/HMAC sont jetables et authentifient uniquement des objets de simulation ; aucun composant ne sait signer Monero.

Exécute sous Node24.22.1 :

```sh
npm ci --ignore-scripts
npm run check
npm run demo
npm run demo:offline
npm run test:adversarial
node scripts/test-isolation.mjs
npm run test:offline-isolation
npm run benchmark -- 5000
```

La démonstration doit parcourir agent→confirmation exacte du propriétaire→réservation financière→fraîcheur→signataire séparé→soumission fictive→pending/completed, puis refuser rejeu, frais dépassés, route admin agent et paiement refusé par le propriétaire. Vérifie dans les conteneurs réels les UID, mounts, capacités et réseau, pas seulement les classes.

Cherche indépendamment :

- Une divergence entre intention affichée/approuvée, objet réservé, frais exacts/plafond, destination, confirmations, grant et preuve. Reproduis les altérations après création d'une approbation authentique.
- Un grant HMAC seul pouvant contourner l'approbation Ed25519, la politique indépendante, l'expiration ou l'usage unique du signataire. Teste files d'attente, autorité lente/déconnectée et révocation concurrente. Délimite le point de consommation et l'absence d'atomicité distribuée.
- Un accès de l'agent à une clé privée, un état confidentiel, le solde agrégé ou aux sockets signer/autorité. Essaie sans les variables d'environnement de défense.
- Une preuve renvoyée avant le CAS durable, une double soumission après perte de réponse ou crash, une réservation oubliée/libérée après failed/unknown. Une exécution interrompue doit rester comptabilisée et ne pas être retentée automatiquement.
- Un rollback de gateway, signataire, autorité, tables partielles et copies concurrentes. Le contrôle négatif de restauration de **tous** les domaines doit démontrer que le prototype reste vulnérable ; ne le qualifier pas comme racine réelle.
- Une relecture de reçu ou de défi, un faux service autorité, un autre wallet/secret, un réenrôlement ou une création silencieuse de budget. Teste le crash réel après COMMIT autorité et celui après réservation gateway.
- Une fuite de destination/montants vers l'autorité ou une prétendue anonymisation par identifiant opaque. Distingue confidentialité transactionnelle, réseau et vis-à-vis d'ATARA.
- Une entrée dans le gateway de production depuis les expériences : son image ne doit pas embarquer ces outils, ses paiements/approbations restent503 et son constructeur rejette tout faux témoin avant ouverture SQLite.

Vérifie tous les anciens tests et les onze PoC, l'absence de modification des fichiers historiques `security-audit`, et le plan de consolidation. Le commit latéral `011a14b` de #1 n'est pas ancêtre de #8 ; ne le perdre pas lors d'une future intégration. Aucune fusion n'est autorisée par cette mission.

Rapporte ce qui a été réellement exécuté, les nouveaux PoC avec conséquences précises, les limites encore présentes et les blocages avant stagenet. Toute validation doit rester conditionnelle : autorité co-restaurable, SQLite non chiffré, signataire/RPC/confirmations simulés et récupération financière non qualifiée.
