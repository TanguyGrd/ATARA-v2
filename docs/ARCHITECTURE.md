# Architecture retenue — première livraison

> Après PR #6 : [diagnostic/qualification non acquise](ROOT_QUALIFICATION.md) et
> [compteurs transactionnels](INCREMENTAL_ACCOUNTING.md). Production toujours bloquée,
> aucun TPM enrôlé ni chiffrement actif. Les rapports antérieurs décrivent leur propre snapshot.

> État courant CA-01/CA-02 : plafonds partagés implémentés ; exécution et approbation du gateway
> bloquées faute de témoin non restaurable qualifié. Les exemples de paiement positifs sont des
> simulations de test. Voir [CA01](CA01_SHARED_LIMITS.md) et [CA02](CA02_ROLLBACK_DESIGN.md).

## Objectif et état réel

La cible est une infrastructure de paiement privé non custodiale. La livraison actuelle fournit uniquement la frontière de contrôle d’un paiement simulé. Elle ne crée ni portefeuille, ni identité, ni compte distant. Un identifiant d’agent est un pseudonyme local, pas une identité civile.

Flux actuel : client agent → API sur socket Unix → authentification → validation stricte → transaction SQLite avec décision déterministe et réservation → adaptateur simulé → résultat durable. L’administration propriétaire emprunte une CLI distincte ; il n’existe aucune route de création de permissions ou de confirmation humaine.

## Décision de persistance du Lab web

Le [Lab](../experiments/atara-mvp/README.md) est une simulation distincte du registre SQLite.
Son [stockage](../experiments/atara-mvp/state-store.mjs) conserve le format JSON v1.
Chaque écriture attend la précédente et travaille sur une copie de la dernière version validée.
Le serveur revérifie les droits dans la file. Il publie la copie en mémoire seulement après
remplacement du fichier par renommage dans le même répertoire. Une exception abandonne la copie.
Les lectures n’attendent pas une écriture et voient la dernière version publiée.

Les cumuls utilisent des micro-unités entières avec `BigInt`. Chaque montant stocké en JSON est
borné à 10 milliards de micro-unités. Dans le Lab, une demande en attente réserve déjà le montant.
Son approbation le déplace vers le cumul accepté sans le compter deux fois. Dans le Core, la
[réservation](CA01_SHARED_LIMITS.md) intervient lors de la demande d’exécution.

## CORE 1 — Private Wallet

`PaymentAdapter` définit le contrat. `MockPaymentAdapter` accepte uniquement le protocole `monero-stagenet` et des destinataires `mock:`. Il renvoie `mock:<requestId>`, jamais un hash de transaction présenté comme réel. Le service refuse tout autre type d’adaptateur.

Le portefeuille futur appartient à l’utilisateur et s’exécute localement sous son contrôle. ATARA ne recevra ni ne conservera sa seed ou sa clé de dépense. Le composant applicatif et le modèle ne pourront pas invoquer directement un wallet RPC possédant un pouvoir de signature. Une passerelle de signature séparée devra vérifier les destinations, montants, frais et permissions effectifs. Son implémentation est différée.

## CORE 2 — Agent Payment Security

Le moteur `authorize` est une fonction pure : demande validée, permission validée, temps de confiance et état de consommation donnent une décision déterministe. Aucune décision d’un modèle n’est consultée.

Une permission lie un agent, un réseau, un actif, une liste de destinataires exacts et une fenêtre `[startsAt, expiresAt)`. Les montants sont des chaînes décimales canoniques, converties en `bigint`, avec borne uint64. Aucun flottant ne participe aux décisions. Le coût réservé est `amountAtomic + maxFeeAtomic`.

Les plafonds s’appliquent **par permission** : coût unitaire, somme totale et somme des réservations du jour UTC calculé par le serveur. Toutes les lignes, y compris celles dont l’issue est inconnue, comptent dans les plafonds. Un plafond global obligatoire par agent borne aussi la somme de toutes ses permissions. Il compte frais et réservations de tous statuts, même après révocation/expiration ; aucune remise à zéro automatique. Les plafonds partagés entre agents sont désormais appliqués par portefeuille et destinataire canonique, en plus du plafond agent.

`humanApprovalAboveAtomic = 0` impose une confirmation pour tout coût positif. Une confirmation ne dispense jamais des autres contrôles. Le propriétaire inspecte une demande puis confirme son condensat exact via la CLI. Le condensat inclut version, réseau, actif, agent, permission, intention de paiement, identifiant de demande, nonce, destinataire, montant, frais et dates. La confirmation est consommée dans la même transaction que la réservation et expire au plus tard avec la demande ou la permission. SHA-256 n’est pas une signature : la preuve d’autorité repose actuellement sur l’accès OS réservé au propriétaire.

## Journal et doubles paiements

SQLite utilise `BEGIN IMMEDIATE`, contraintes `UNIQUE`, mode de journal `DELETE`, `synchronous=FULL` et un délai de verrou de trois secondes. Les décisions et la réservation sont atomiques entre processus utilisant **le même fichier local**. Les montants restent en texte pour éviter un dépassement des entiers SQLite ; les sommes utilisent `bigint`.

`requestId`, `paymentId` et le condensat du nonce sont uniques dans tout le registre. La réservation est validée avant l’invocation de l’adaptateur. Un rejeu ne renvoie pas un second succès : il reçoit `DUPLICATE_PAYMENT` et peut lire le statut de la demande initiale avec son propre jeton.

Transitions : `reserved → completed`, ou `reserved → unknown`. Après un arrêt, `reserved` reste bloquant et signifie issue non réconciliée ; il n’est jamais repris automatiquement. Une erreur d’adaptateur ne libère pas le budget. Cette politique donne au plus une tentative d’invocation par identité dans ce journal, au prix de paiements éventuellement non exécutés. Elle ne garantit pas exactement une exécution réseau.

La révocation bloque les réservations suivantes dès que son écriture est effective. Elle n’annule pas une réservation déjà autorisée ou une opération déjà en cours. La fenêtre temporelle est vérifiée au point de réservation. Un futur signataire doit définir et contrôler sa propre dernière frontière d’autorisation avant diffusion.

Le temps maximal observé est conservé, y compris lors d’un refus attendu. Une régression d’horloge provoque `CLOCK_REGRESSION`. Le rétablissement se fait en corrigeant l’horloge ; aucun mécanisme de réinitialisation du registre n’est livré. Une restauration de sauvegarde pourrait supprimer ce témoin : elle reste hors garantie.

## CORE 3 — Privacy Infrastructure

La V2 évite les comptes civils, données commerçantes libres, mémos, outils d’analytics et appels fournisseur IA. Le registre contient des pseudonymes, identifiants opaques, coûts, horaires, statuts et condensats. Le document de permission conserve les alias de destinataires. Les corps de demandes et jetons ne sont jamais journalisés ; le jeton est conservé sous forme de condensat SHA-256 d’un secret aléatoire de 256 bits.

La base n’est pas chiffrée ; le condensat d’une valeur n’est pas du chiffrement et ne cache pas nécessairement une valeur devinable. Pour des données réelles, un stockage local chiffré éprouvé et une gestion de clé via l’OS sont requis, avec protection des sauvegardes et journaux SQLite. Aucun schéma de chiffrement maison n’est ajouté.

L’API n’écoute pas en TCP. Elle exige un jeton Bearer et refuse les contextes navigateur. Fichiers et répertoires doivent appartenir à l’utilisateur courant, être privés et ne pas être des liens symboliques. Le socket n’est pas supprimé automatiquement s’il existe, afin de ne pas déconnecter un autre processus. Ces contrôles n’isolent pas deux programmes disposant du même compte OS.

## Choix techniques

| Décision | Justification et contrepartie |
| --- | --- |
| TypeScript + Node 24 | Contrats lisibles, tests natifs, bibliothèque standard HTTP/crypto/SQLite, pas de dépendance d’exécution npm ; Node et SQLite restent dans la base de confiance |
| Rust différé | Aucun composant de signature sensible n’est livré ; décider Rust pour la future frontière de signature après revue et mesure de la surface RPC |
| SQLite local | Verrouillage et unicité éprouvés, état persistant sans serveur de base ; pas de partage NFS, cluster ou restauration non contrôlée |
| Socket Unix | Réduit l’exposition locale et navigateur ; clients Windows et agents distants non pris en charge |
| Aucun nouveau circuit ZK | Aucun besoin démontré dans ce périmètre ; seuls des composants existants audités pourront être retenus pour un besoin justifié |
| Zcash exclu | Conforme au périmètre initial |
| Pas d’UI ni de fournisseur IA | L’agent est un client du protocole, quel que soit son moteur ; un LLM ne doit jamais autoriser lui-même un paiement |

Voir [le plan stagenet](MONERO_STAGENET_PLAN.md) et [les menaces résiduelles](THREAT_MODEL.md). Aucune de ces décisions n’autorise un passage mainnet.

## Séparation exécutable après audit SA-01

Voir [ISOLATED_DEPLOYMENT.md](ISOLATED_DEPLOYMENT.md) : conteneurs et UID distincts, sans état ni CLI propriétaire dans le conteneur agent, seul le socket est partagé. Le propriétaire reste défini par son accès OS à l’état, désormais restreint techniquement dans ce profil. Un lancement sous le même compte hors de ce profil ne garantit aucune confirmation humaine. Le futur signataire devra encore être séparé du gateway.

## Révision de la fondation après le contre-audit

[CA01_SHARED_LIMITS.md](CA01_SHARED_LIMITS.md) décrit le schéma 3, l'identité de portefeuille locale,
les alias propriétaires immuables et les limites atomiques. [CA02_ROLLBACK_DESIGN.md](CA02_ROLLBACK_DESIGN.md)
distingue le protocole testé avec un témoin simulé et la racine non restaurable encore absente.
Sans fournisseur qualifié, le gateway et l'approbation sont bloqués ; documenter une architecture
ne suffit pas à autoriser un paiement. Le simulateur du témoin n'est pas livré dans les images.
