# CA-01 — limites à trois niveaux réellement appliquées

Un registre correspond à un portefeuille logique unique. Son UUID est créé côté propriétaire et
conservé dans le schéma 3. Les credentials, permissions et paiements de ce registre relèvent tous
de ce portefeuille. Le protocole agent n'a aucun champ `walletId`, `recipientId` ou sélecteur de
base ; les champs inconnus sont refusés. Un agent ne choisit donc pas un autre budget de portefeuille.
La liaison à un portefeuille/signataire réel n'existe pas encore et devra être enrôlée indépendamment.

La réservation vérifie dans le même `BEGIN IMMEDIATE` : permission, plafond agent, plafond portefeuille
et plafond du destinataire résolu par une liaison propriétaire. Montant et maximum de frais sont
consommés au moment de la réservation. `reserved`, `completed` et `unknown` comptent tous ; révocation,
expiration, nouveau token/permission ou alias ne libèrent aucun montant historique. Les plafonds sont
à vie dans les unités atomiques du protocole simulé, en plus des plafonds journaliers par permission.
Une approbation ne réserve pas de budget et n'autorise jamais à ignorer ces vérifications au paiement.

Les alias `mock:` sont liés de façon immuable à des identités opaques de destinataire. Plusieurs alias
d'un même tiers doivent être rattachés à la même identité par le propriétaire. Les dépenses sont
comptées par cette identité stable, pas par l'alias choisi dans la requête. Aucun remappage d'alias
n'est permis ; révoquer puis créer une permission n'efface pas le compte du destinataire. ATARA ne
peut pas deviner que deux identités créées par le propriétaire représentent le même tiers réel :
ce rapprochement et sa future vérification dans le signataire restent une responsabilité propriétaire.

Commandes exclusivement propriétaire (aucune route HTTP) :

```sh
npm run admin -- set-wallet-limit <state-dir> <max-total-atomic>
npm run admin -- set-recipient-limit <state-dir> <recipient-id> <max-total-atomic>
npm run admin -- bind-recipient <state-dir> <mock-alias> <recipient-id>
npm run admin -- set-agent-limit <state-dir> <agent-id> <max-total-atomic>
npm run admin -- exposure-all <state-dir>
npm run admin -- revoke-recipient <state-dir> <recipient-id>
npm run admin -- revoke-wallet <state-dir>
npm run admin -- rollback-status <state-dir>
```

`exposure-all` expose les consommations du portefeuille et de chaque agent/destinataire, y compris
révoqués, avec le total non attribué de migrations. Les chaînes entières ne sont pas arrondies.
Un plafond absent bloque ; `0` gèle les nouveaux paiements. Réduire un plafond sous la consommation
existante ne rembourse rien. Relever un plafond ne réactive pas un destinataire ou portefeuille
révoqué ; aucun rétablissement implicite n'est fourni. Les réservations déjà engagées ne sont pas
annulées par une révocation et conservent leur coût. Le futur signataire devra revalider avant diffusion.

Migration : schémas 1 et 2 vers 3, historique conservé, anciens plafonds agent conservés, aucun plafond
portefeuille/destinataire implicite. Les anciennes lignes ne contiennent pas leur destinataire réel :
`recipient_id` reste NULL. Toute ligne non attribuée provoque
`LEGACY_ACCOUNTING_RECONCILIATION_REQUIRED` ; aucun bénéficiaire n'est déduit arbitrairement d'une liste
autorisée dans une permission. Les identifiants anti-rejeu et les montants sont conservés. Une
réconciliation fondée sur les preuves d'origine sera nécessaire ; aucune commande de reset ou de
migration avec attribution supposée n'est fournie.

Les tests et PoC utilisent des plafonds fictifs et un témoin simulé explicitement injecté.
**Le gateway livré reste bloqué par CA-02**, même avec ces plafonds configurés : voir
[CA02_ROLLBACK_DESIGN.md](CA02_ROLLBACK_DESIGN.md). Le moteur de limites est exécuté et testé ;
le témoin non restaurable n'est pas déclaré acquis. Aucun portefeuille Monero n'est connecté.
