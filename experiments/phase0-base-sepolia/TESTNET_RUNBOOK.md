# ATARA — Guide de passage Anvil → Base Sepolia (sans fonds réels)

**Objectif :** tester les mêmes restrictions sur Base Sepolia avec des portefeuilles de test séparés des comptes personnels.

**Statut actuel (22 novembre 2026) :** la CI teste la signature de révocation du propriétaire via ERC-4337 sur Anvil. Le déploiement et les transactions publiques Base Sepolia ne sont pas encore validés. Le pilote web et Privy restent à construire.

## Ce qui peut être fait sans intervention humaine

- Tester et corriger le code sur la branche expérimentale de la PR #10.
- Tester localement les contrats MetaMask et les refus EVM avec Anvil.
- Faire un précontrôle **strictement en lecture seule** de Base Sepolia et du contrat USDC de test.
- Vérifier que le projet compile et que la documentation est exacte.

## Intervention humaine requise avant le premier paiement public de test

1. **Sur ton propre PC**, installe Node.js 22+ et récupère la branche expérimentale du dépôt GitHub privé ATARA-v2. Ne lance pas ces scripts dans Codespaces, un PC partagé ou un service public.
2. Dans \`experiments/phase0-base-sepolia\`, exécute :
   \`\`\`powershell
   npm install
   npm run preflight:base-sepolia
   npm run prepare:wallets
   \`\`\`
3. \`prepare:wallets\` crée **localement** trois comptes EOA temporaires (propriétaire, exécuteur, destinataire), conserve leurs clés dans le fichier \`.env\` ignoré par Git, et affiche **uniquement leurs adresses publiques**. Il refuse d'écraser un \`.env\` existant.
4. Accède à [Alchemy — application ATARA](https://dashboard.alchemy.com/apps/cfofjbzrqydadqwk). Configure une **URL RPC Base Sepolia** et une **URL de bundler/ERC-4337** compatible avec les comptes MetaMask. Inscris-les **localement dans le fichier \`.env\`**. N'envoie jamais les URL contenant une clé API dans le chat ou dans une PR publique.
5. Pour pouvoir payer les frais, obtiens de l'ETH **de test** pour l'exécuteur et, si aucun paymaster n'est configuré, pour le compte intelligent. Les faucets donnent des fonds **sans valeur économique** :
   - https://www.alchemy.com/faucets/base-sepolia
   - https://faucet.circle.com/
6. Le script affiche l'adresse du **compte intelligent** lors de son premier déploiement. Il doit disposer d'au moins **12 USDC fictifs** (l'expérience signe une limite de 10, transfère 2, et vérifie qu'une nouvelle tentative de 9 est refusée pour cause de plafond, pas faute de solde). Des limitations de faucet peuvent imposer plusieurs demandes.
7. **Avant tout envoi**, relis les variables et le code. Le fichier \`.env\` doit rester privé. La valeur \`RUN_TESTNET_TX=false\` évite tout broadcast involontaire. Mettre explicitement \`RUN_TESTNET_TX=true\` autorisera les transactions **Base Sepolia uniquement** :
   \`\`\`powershell
   npm run phase0
   \`\`\`

**IMPORTANT :** le script actuel utilise deux clés EOA temporaires et non Privy. Il ne démontre donc pas encore une connexion utilisateur autonome dans l'application ATARA.

## Ce qu'il est acceptable de partager

- Les **adresses publiques** des portefeuilles de test, si nécessaire.
- Les **hashs publics** de transactions de test.
- La sortie de tests **après suppression des liens RPC, jetons et données sensibles**.

**Ne partage jamais** les clés privées, la phrase de récupération, le fichier \`.env\`, des captures montrant des secrets ou l'URL complète d'un endpoint Alchemy avec clé API.

## Critères d'acceptation Base Sepolia

- [ ] Le compte MetaMask Smart Account est réellement déployé sur Base Sepolia.
- [ ] Un paiement de **2 USDC fictifs** vers le destinataire autorisé est inclus et réussi.
- [ ] Un dépassement de plafond (**2 + 9 > 10**) est refusé par **le contrat**, dans \`eth_call\` (pas de hash de transaction).
- [ ] Un destinataire différent est refusé par **le contrat**.
- [ ] Une révocation depuis le compte de l'humain, **via une UserOperation signée**, est incluse avec succès.
- [ ] Le paiement après révocation est refusé par le contrat.

Les résultats d'Anvil ne remplacent aucun de ces critères.

## Après les tests publics

- Intégrer le **signataire Privy web** sans jamais transmettre la clé de l'humain au serveur ATARA.
- Confirmer le parcours de déploiement, d'autorisation et de révocation depuis l'interface.
- Étendre les tests aux délégations multiples, aux signatures trompeuses et à la concurrence avec la révocation.
- Ne jamais tester avec de vrais fonds sans audit externe, qualification réglementaire et mécanisme de récupération éprouvé.

**Aucun merge automatique de la PR #10.**
