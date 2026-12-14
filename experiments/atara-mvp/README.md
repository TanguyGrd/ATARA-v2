# ATARA Lab · MVP web en français

**STATUT : MVP de démonstration locale, sans fonds réels.** Le parcours humain → agent IA fonctionne via une API REST locale et des opérations **simulées**, pas encore via la blockchain.

**Expérience MetaMask distincte :** [../phase0-base-sepolia/](../phase0-base-sepolia/).

## Démarrer en local sur Windows

Prérequis : **Node.js 22+**, Git.

```powershell
git clone https://github.com/TanguyGrd/ATARA-v2.git
cd ATARA-v2\experiments\atara-mvp
npm install
npm run check
npm start
```

L'app démarre à **http://127.0.0.1:4173**. **Connectez directement votre wallet EVM existant** dans un navigateur avec un wallet injecté (MetaMask, Rabby, etc.), puis signez un message de connexion EIP-4361. Cette signature n'est ni un paiement ni une délégation. Pour la démonstration sans wallet, le terminal affiche toujours un **code local** donnant accès à un espace distinct. Ne le publiez pas.

Le MVP requiert **viem** (vérification cryptographique des signatures SIWE). Le serveur reste local, sans fond réel et sans connexion blockchain pour ses paiements simulés. Le wallet externe est utilisé **uniquement pour prouver le contrôle de l'adresse**, jamais pour signer les paiements du simulateur.

### Faire un parcours complet

1. Connectez-vous avec **un wallet existant** via « Connecter mon wallet ». Pour une démonstration sans extension, utilisez le code local (autre espace, sans identité wallet).
2. Créez un agent avec un budget de **10 USDC fictifs**, un plafond de 3 par opération, une approbation humaine au-dessus de 2 et le destinataire de démonstration `0x1111111111111111111111111111111111111111`.
3. Copiez le **jeton d'agent affiché une seule fois**. Il n'est pas conservé en clair par le serveur.
4. Dans l'onglet **Développeurs**, testez un paiement fictif de 2 : il est accepté et journalisé.
5. Testez un paiement de 3 : il attend votre approbation. Rendez-vous dans **Activité** pour accepter ou refuser.
6. Tentez un mauvais destinataire, un dépassement du plafond ou un total supérieur au budget : le serveur refuse.
7. Révoquez l'agent depuis sa carte. Les nouveaux paiements sont refusés ; les demandes en attente sont rejetées.

## API REST pour un agent externe

D'abord, créez un agent dans l'interface. **Ne mettez jamais votre jeton dans GitHub, une capture d'écran ou un prompt partagé.**

```bash
curl -X POST http://127.0.0.1:4173/v1/payments \
  -H "Authorization: Bearer LE_JETON_AGENT" \
  -H "Content-Type: application/json" \
  -d '{"recipient":"0x1111111111111111111111111111111111111111","amount":"2","idempotencyKey":"operation-0001"}'
```

Routes :
- `GET /v1/permissions` : permissions et budget restant (**jeton d'agent**).
- `POST /v1/payments` : demande de paiement **simulé** (**jeton d'agent**).
- `POST /api/auth/wallet/challenge` : obtenir un défi SIWE lié à l'adresse et au réseau (aucun transfert).
- `POST /api/auth/wallet/verify` : vérifier la signature EOA et ouvrir une session propre au wallet.
- `POST /api/auth/login` : session locale alternative de démonstration (code, espace distinct).
- `GET /api/dashboard` : agents et journal (session propriétaire).
- `POST /api/agents` : création et jeton (session propriétaire).
- `POST /api/agents/:id/revoke` : révocation côté serveur (session propriétaire).
- `POST /api/requests/:id/approve|reject` : décision humaine (session propriétaire).

L'API retourne 200 pour une demande acceptée, 202 si validation humaine, 403 si refus. Toute demande acceptée signifie **un événement enregistré localement, et non un paiement exécuté**. L'identifiant de transaction est toujours `null`.

**Après révocation ou expiration, le jeton est entièrement invalidé :** les deux routes d'agent retournent 401. Les demandes effectuées avant la révocation restent consultables par le propriétaire.

### Exemple d'agent externe en Node.js

Dans PowerShell, depuis ce dossier après avoir copié le jeton privé affiché par ATARA :

```powershell
$env:ATARA_AGENT_TOKEN="votre-jeton-agent"
node examples/agent-client.mjs
Remove-Item Env:ATARA_AGENT_TOKEN
```

Ce script effectue une requête vers `/v1/permissions`, puis un paiement fictif via `/v1/payments`. Il n'embarque aucune intelligence artificielle ni clé privée : il montre exactement le contrat d'intégration d'un agent externe.

## Mécanismes réellement testés

- Contrôle du destinataire, plafond cumulé, plafond par paiement et expiration **côté serveur uniquement**.
- Approvals et réservation du budget en attente.
- Jetons d'agents aléatoires avec hash SHA-256 au repos.
- Révocation côté serveur (n'empêche pas une transaction en dehors d'ATARA).
- Idempotence : même clé + mêmes paramètres = même demande ; clé réutilisée pour une autre demande = 409.
- Sérialisation des opérations sur un seul processus pour empêcher la double dépense simultanée dans le simulateur.
- Écriture atomique du journal JSON local, restauration après redémarrage.
- Authentification par wallet externe EIP-1193 + signature SIWE EIP-4361 avec nonce à usage unique et expiration ; vérification EOA côté serveur, sans clé privée.
- Isolation des agents et approbations par adresse de wallet propriétaire, y compris après déconnexion/reconnexion.
- Code local alternatif, espace distinct, session éphémère, blocage temporaire après 6 codes incorrects.
- CSP et vérification d'origine HTTP pour le navigateur.

Tests : `npm run check`. La CI GitHub lance également un serveur et effectue un smoke test.

## Architecture

```
Navigateur (HTML/CSS/JS natif)
    │ HTTP local + signature SIWE avec wallet externe (ou code démo)
    ▼
Node 22 / server.mjs
  ├── /api/...         propriétaire : créer, approuver, révoquer
  ├── /v1/...          agent : consulter, demander
  ├── contrôles serveur / idempotence
  └── .data/state.json (fichier local, mono-processus)
```

Une seule instance doit utiliser le fichier JSON. Pour isoler un test, définir `ATARA_DATA_FILE`
vers un fichier dédié dans un répertoire privé. Après une erreur de sauvegarde (HTTP 500), vérifier
le tableau de bord. Une révocation non enregistrée laisse le jeton actif. Pour reprendre une demande
de paiement après perte de réponse, renvoyer exactement les mêmes paramètres et la même clé
d’idempotence. Une modification du montant ou du destinataire avec cette clé retourne 409.

Le [stockage du Lab](../../docs/ARCHITECTURE.md) ne garantit ni la résistance aux coupures électriques
ni les plafonds partagés du Core. Seuls les budgets individuels sont appliqués ici.

Dans le dépôt, la PR #10 démontre séparément les limites MetaMask et la révocation via ERC-4337 sur une blockchain Anvil locale. Cette interface **ne les invoque pas encore**.

## Limitations bloquantes pour la production et un MVP financier réel

- Les opérations ne sont pas signées sur Base Sepolia ni sur mainnet.
- La signature de **connexion EOA externe fonctionne**. Pas encore de prise en charge EIP-1271, WalletConnect sur mobile ou signature de délégation financière depuis l'interface. Privy reste facultatif pour ceux qui n'ont pas de wallet.
- Pas de KYC/KYB, ni de partenaires bancaires, ni d'évaluation de conformité MiCA/DSP2.
- Les espaces de plusieurs adresses de wallets EOA sont isolés dans le prototype, mais ce n'est **pas** une plateforme multi-utilisateurs prête pour une exposition publique (stockage, sessions, authentification, audit).
- Les règles ne résistent pas à une compromission du serveur.
- Le stockage JSON doit rester sur un seul processus avec disque persistant ; **ne pas déployer sur Render Free**, où les fichiers sont perdus après veille ou redéploiement.
- Pas de chiffrement au repos, d'audit de sécurité indépendant, de journal de conformité ni de récupération.
- Les décisions affichées `accepted` sont des **décisions simulées**, pas des paiements.

## Pour passer à un MVP Base Sepolia réellement utilisable

1. Finaliser le parcours **wallet externe** avec EIP-6963/WalletConnect et EIP-1271 pour smart wallets ; Privy pourra être une option pour les utilisateurs sans wallet.
2. Faire signer une autorisation distincte par le wallet de l'utilisateur ; déployer ou connecter un smart account compatible sur Base Sepolia. Aucun wallet ATARA obligatoire.
3. Signer une délégation ERC-7710 avec plafond cumulé, destinataire, expiration et exécuteur dédiés.
4. Faire appeler `DelegationManager` par le véritable exécuteur testnet, sans jamais exposer la clé du propriétaire.
5. Synchroniser le journal avec les reçus des transactions on-chain.
6. Effectuer les tests de dépassement, révocation et tentative de contournement sur le **réseau public**, documenter les adresses et hashes.
7. Faire tester par un développeur externe, puis décider du déploiement privé.

**Aucun passage aux fonds réels sans audit indépendant et qualification réglementaire.**

## Décision produit : ATARA n'est pas un wallet obligatoire

Lire [WALLET_ARCHITECTURE.md](./WALLET_ARCHITECTURE.md). La signature de connexion EIP-4361 **ne doit jamais** être réutilisée comme consentement financier. Wallet externe en priorité, BYOW (« Bring Your Own Wallet »), connexion sans compte traditionnel, jetons d'agent ne donnant aucun accès à la clé principale, et capacités financières limitées par contrat à terme.
