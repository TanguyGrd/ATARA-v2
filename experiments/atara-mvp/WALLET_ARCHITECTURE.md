# Architecture ATARA : Bring Your Own Wallet (BYOW)

**Décision : ATARA n'est pas un wallet obligatoire.**
L'utilisateur peut garder son wallet EVM existant (MetaMask, Rabby, ou tout fournisseur qui expose EIP-1193 dans le navigateur). Il ne transfère jamais sa clé privée à ATARA.

## Valeur ajoutée d'ATARA

ATARA est une **couche de confiance financière** entre :
- une identité crypto contrôlée par l'utilisateur (wallet personnel) ;
- des applications et agents IA indépendants ;
- les réseaux de paiement et contrats capables de faire appliquer les autorisations.

La proposition unique : un seul endroit pour **voir, limiter, approuver et révoquer** les pouvoirs financiers d'agents, indépendamment du modèle IA ou de l'application d'origine. Un wallet classique garde les clés ; ATARA orchestre des permissions.

Le wallet reste utilisable si ATARA disparaît. Inversement, ATARA doit pouvoir changer de fournisseur de wallet / smart account sans imposer un changement de clé principale ou d'identité à l'utilisateur.

## Deux signatures radicalement différentes

### 1. Connexion à l'application (EIP-4361, implémentée dans ATARA Lab)

1. Le navigateur demande l'adresse au wallet installé via EIP-1193.
2. Le serveur génère un défi SIWE lié au domaine, à la chaîne, à l'adresse, à l'heure et à un nonce à usage unique.
3. Le wallet signe **un message** avec `personal_sign`.
4. Le serveur vérifie cryptographiquement la signature de l'EOA, puis ouvre une session de consultation.
5. Les agents, approbations et révocations gérés dans l'application sont isolés par l'adresse du propriétaire.

Cette signature **ne donne aucun accès à des fonds**. Elle n'est ni une transaction, ni une approbation ERC-20, ni une délégation. La clé privée reste dans le wallet.

**Limitations actuelles :** authentification EOA uniquement (pas encore ERC-1271 pour smart contract wallets), wallet injecté en navigateur (pas encore WalletConnect mobile/EIP-6963 multi-providers). L'application fonctionne localement et simule toutes les opérations.

### 2. Autorisation de dépenses (pas encore reliée à l'interface)

L'utilisateur devrait ensuite confirmer une opération **distincte et explicite** :
- chaîne et jeton autorisés ;
- plafond total et plafond par paiement ;
- destinataires, méthodes, expiration ;
- identité du délégué/exécuteur ;
- procédure et capacité de révocation indépendante.

Ces restrictions doivent être **vérifiées par un contrat ou un système d'exécution non contournable**, pas seulement par la base de données du serveur ATARA.

Un wallet EOA ordinaire ne fait pas appliquer un budget on-chain à lui seul. Pour Base, on peut utiliser un **smart account** contrôlé par l'EOA, ou étudier EIP-7702/permissions avancées lorsque le wallet et le réseau les supportent. La compatibilité exacte se teste wallet par wallet. En particulier, il ne faut pas promettre un débit automatique depuis un wallet EOA quelconque sans consentement ni mécanisme de délégation validé.

**La PR #10 démontre une délégation signée + révocation via ERC-4337 sur Anvil**, mais elle n'est pas encore reliée à la webapp. Aucun dépôt réel, aucune transaction Base Sepolia depuis l'interface.

## Schéma

```text
Utilisateur ──> wallet EVM qu'il possède ──(signature SIWE)──> ATARA UI
      │                                                  │
      │                    (futur)                       ├──> Inventaire agents / journaux
      └──(signature distincte de délégation limitée)─────┤
                                                         │
Agent IA externe ──(jeton d'accès limité)──> ATARA API ──┴──> Exécuteur
                                                               │
                                                               v
                                           Contrat Smart Account / permissions
                                                               │
                                                           Paiement
```

**Important :** l'authentification ne doit pas se transformer en permission de paiement. Un jeton API d'agent ne peut pas détenir la clé principale du propriétaire et ne doit pas lui révéler le solde complet ou l'historique du wallet.

## Risques / conditions de sécurité

- Ne jamais demander, importer ni conserver une phrase de récupération ou une clé privée utilisateur.
- Ne jamais présenter une signature SIWE comme une délégation financière.
- Les sessions doivent être liées au propriétaire ; les opérations d'autres propriétaires doivent être rejetées.
- Éviter la délégation ouverte à toute adresse ; vérifier les caveats réellement déployés et supportés.
- Pour révoquer même si ATARA est hors ligne, offrir une voie indépendante via le wallet et les contrats, pas un simple bouton serveur.
- La blockchain Base n'est pas privée : adresses, transfers et historiques associés peuvent être observés publiquement. Ne pas promettre confidentialité financière totale.
- Les obligations MiCA/DSP2/GDPR et l'audit indépendant sont à étudier avant tout déploiement avec fonds réels.

## Démonstration déjà testée (26 novembre 2026)

`npm run check` + GitHub Actions : 5 tests API, et scénario navigateur Chrome incluant signature EIP-4361 réelle d'un EOA de test. Le provider EIP-1193 est simulé par le navigateur de test, **pas un wallet MetaMask/Rabby de production**. Le code et l'identité de connexion sont réellement vérifiés, mais toutes les dépenses de la webapp sont **fictives**.

## Étapes avant MVP financier sur Base Sepolia

1. Mettre en place le choix explicite de fournisseurs EIP-1193/EIP-6963 + WalletConnect mobile, puis EIP-1271 pour smart contract wallets.
2. Faire signer une vraie délégation limitée par le wallet externe, via une UI transparente (non intégrée au défi SIWE).
3. Déployer ou connecter le smart account contrôlé par le wallet choisi.
4. Tester l'exécuteur, le budget on-chain, les mauvais destinataires et la révocation sur Base Sepolia.
5. Vérifier la conformité des reçus, le journal, les approbations humaines et un chemin de révocation indépendant.
6. Passer ensuite à une version multi-utilisateurs sécurisée avec stockage persistant, supervision et revue indépendante.

**Aucun token réel avant audit et validation réglementaire.**
