# Préparer Monero stagenet — intégration différée

## État actuel

Aucun binaire Monero installé, aucun daemon ou wallet RPC démarré, aucun portefeuille ouvert, aucune seed générée et aucune transaction diffusée. Les alias `mock:` ne sont pas des adresses Monero. Aucun adaptateur réel n’est livré ou activable par un changement de variable d’environnement.

## Décisions pour la prochaine étape

La documentation officielle recommande stagenet pour le développement ; le wallet et le daemon doivent être configurés pour ce même réseau. Il faut vérifier le réseau effectif, pas seulement le nom d’un port ou d’une variable. Références : [réseaux](https://docs.getmonero.org/infrastructure/networks/) et [wallet RPC](https://docs.getmonero.org/interacting/monero-wallet-rpc-reference/).

Le futur composant doit réutiliser l’implémentation officielle Monero et ses primitives existantes, sans dériver, stocker ou manipuler les clés privées dans le gateway TypeScript ou le contexte d’un modèle. Le portefeuille et ses fichiers appartiennent à l’utilisateur. Le mode de signature local, matériel ou hors ligne sera choisi après revue ; Rust est un candidat pour la frontière restreinte, pas une exigence de réécriture de Monero.

Un wallet RPC possédant les clés de dépense est un pouvoir de paiement : il ne doit être joignable ni par l’agent ni par le transport agent. Le bridge aura une surface de commandes fermée et sa propre identité OS. La CLI propriétaire, le registre d’autorisations et le client agent doivent avoir des droits distincts. Aucun proxy générique de méthodes JSON-RPC.

## Contrôles à spécifier puis tester avec un faux RPC

1. Vérifier distribution, provenance, signature de release et version supportée ; ne pas télécharger une version arbitraire ou un wrapper non audité.
2. Refuser mainnet et testnet, RPC non authentifié, redirection vers une autre destination, réponse ambiguë, synchronisation insuffisante ou réseau incohérent.
3. Vérifier l’adresse avec `validate_address`, `any_net_type=false`, `allow_openalias=false`, puis exiger explicitement `nettype=stagenet`. Ne pas implémenter un parseur cryptographique d’adresse maison. La [référence officielle](https://docs.getmonero.org/rpc-library/wallet-rpc/) décrit ces options.
4. Transporter les montants uint64 sans conversion par `Number` : les nombres JSON du RPC peuvent dépasser la précision sûre de JavaScript. Choisir un codec éprouvé et le vérifier avant intégration.
5. Préparer le paiement sans diffusion, vérifier destinataires et frais effectifs contre l’autorisation, conserver une réservation durable et effectuer une confirmation humaine sur la transaction exacte si nécessaire. `transfer` documente `do_not_relay`; ce réglage ne constitue pas à lui seul une frontière de signature. [Méthodes wallet RPC](https://docs.getmonero.org/rpc-library/wallet-rpc/).
6. Revalider autorité et expiration au dernier point possible avant signature/diffusion ; l’agent ne peut fournir ni blob arbitraire à signer, ni paramètres de balayage, ni destinataires additionnels.
7. Lier journal local, transaction préparée et réponse réseau avant toute gestion de reprise. Une réponse perdue exige une réconciliation avec le portefeuille ; ne jamais recréer et envoyer aveuglément un autre paiement. Définir les états préparé, signé, diffusé, confirmé, échoué et inconnu.
8. Tester les frais supérieurs au maximum, doublons concurrents, double diffusion, révocation entre préparation et signature, arrêt à chaque transition, changement de réseau et restauration de sauvegarde.

Ces éléments sont des exigences de conception. Ils ne sont pas implémentés dans la livraison simulée.

## Confidentialité et stockage

Utiliser un nœud contrôlé par l’utilisateur lorsque possible. Les nœuds distants peuvent corréler IP et transactions : [documentation officielle sur les remote nodes](https://www.getmonero.org/resources/moneropedia/remote-node.html). Un transport Tor correctement configuré peut réduire certaines expositions ; il ne garantit pas l’absence de corrélation, de fuite DNS, de journal fournisseur ou de lien commerçant : [guide officiel Tor](https://www.getmonero.org/resources/user-guides/tor_wallet.html).

Avant toute donnée réelle, choisir un stockage chiffré éprouvé, un coffre OS pour les secrets et une stratégie de sauvegarde sans retour arrière des budgets. Les view keys et preuves de paiement sont sensibles. Toute divulgation sélective doit faire l’objet d’une permission distincte, précise et révocable lorsque c’est techniquement possible.

## Critère de passage

Une revue de sécurité indépendante examine le socle et ses limites, les constats bloquants sont corrigés, puis une décision de revue autorise explicitement le raccordement d’un environnement **stagenet isolé**. L’étape suivante commence par des doubles RPC et des tests négatifs ; elle ne nécessite ni fonds réels ni infrastructure payante. Le mainnet reste hors périmètre.

Les éventuels besoins ZK supplémentaires devront avoir un objectif mesurable et une bibliothèque auditée identifiée ; aucun circuit, protocole maison ou promesse d’anonymat n’est nécessaire pour cette étape. Zcash, stablecoins natifs et smart contracts Monero ne font pas partie de cette architecture initiale.
