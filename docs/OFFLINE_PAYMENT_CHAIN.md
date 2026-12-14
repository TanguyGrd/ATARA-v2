# Première chaîne Monero entièrement fictive

Cette livraison part de l'audit #8, `ab9040030d1dbaa8fc4a11e5dc6b0fc572107e3e`, lu intégralement. Les anciens rapports et PoC restent inchangés. Le code de production dans `apps/` et `packages/` n'est pas modifié. `PaymentStore` ne reçoit aucun nouveau fournisseur, paramètre ou drapeau ; le gateway livré continue à bloquer les paiements et approbations faute de racine qualifiée.

## Parcours exécuté

```mermaid
flowchart LR
  A[Agent UID 10002] -->|socket public, jeton agent| G[Gateway expérimental UID 10001]
  O[CLI propriétaire et clé de test séparée] -->|digest exact approuvé| G
  G --> L[Registre SQLite et plafonds agent / destinataire / wallet]
  G -->|wallet opaque, séquence, empreinte, défi authentifié| F[Autorité UID 10005]
  G -->|grant HMAC, intention et approbation Ed25519| S[Signataire fictif UID 10004]
  S -->|nouveau défi, CAS de son propre domaine| F
  S -->|preuve Ed25519 de fake-signed, aucune transaction Monero| G
  G --> M[FakeMoneroWalletRpcAdapter sans transport réseau]
  M -->|pending puis confirmations fictives| L
```

Les quatre conteneurs permanents utilisent `network_mode: none`, UID distincts, racines en lecture seule, aucune capacité, aucun socket Docker et des volumes privés séparés. L'agent ne monte que le transport public en lecture seule. Le gateway monte les sockets du signataire et de fraîcheur, pas leurs états ni la clé d'approbation propriétaire. Le signataire n'a ni l'état financier du gateway ni cette clé propriétaire. Les trois groupes de transport sont distincts. L'outil `init` est privilégié uniquement pour créer et attribuer les volumes fictifs ; il n'est pas un service permanent. L'outil propriétaire dispose des seuls volumes nécessaires à son action.

La démonstration CLI lance également l'autorité, le signataire et le gateway dans des processus distincts, mais seule la démonstration Docker exerce la séparation par UID et volumes. Un ensemble de processus du même utilisateur local ne fournit pas l'isolation Docker.

1. L'agent authentifié prépare une demande `mock:merchant`. La préparation ne consulte pas le solde global. Le solde agrégé n'est disponible que côté propriétaire.
2. Le paiement réserve atomiquement le montant **et le plafond de frais**, avec les plafonds existants à trois niveaux. Une politique exigeant une confirmation refuse d'abord `HUMAN_APPROVAL_REQUIRED`.
3. La CLI propriétaire vérifie le digest intégral de la préparation : montant, destination, frais exacts, demande, fenêtre temporelle et seuil de confirmations fictif. Sa clé Ed25519 de test signe cette intention. Le gateway n'a pas cette clé ; l'agent n'a aucun endpoint d'approbation.
4. Le domaine du gateway vérifie son état auprès de l'autorité. Toute transition durable est liée par CAS à une empreinte complète de ses bases : registre, témoin de simulation, journal du parcours et wallet fictif.
5. Le signataire authentifie le grant du gateway, revérifie préparation et approbation, applique sa politique et ses plafonds partagés, vérifie l'expiration/révocation et consomme les identifiants une seule fois. Il engage son propre domaine auprès de l'autorité avant de produire une preuve. Il revérifie ensuite la fraîcheur du gateway et l'expiration après toute attente.
6. Le gateway vérifie la preuve Ed25519, puis exige que le checkpoint d'autorisation soit resté inchangé avant `submit`. Une mutation concurrente invalide conservativement cette soumission. `fake-signed:` n'est jamais accepté comme une authentification par lui-même.
7. L'adaptateur conserve sa soumission fictive en SQLite. Le suivi distingue `pending`, `completed`, `failed`, `unknown`. Un échec après autorisation apparaît `unknown`, garde la réservation et interdit toute nouvelle exécution automatique. `failed` ne libère pas non plus le budget.

Exemple : montant `600`, frais exacts `10`, plafond de frais `100` : débit fictif `610`, exposition financière conservée `700`. Dix confirmations appartiennent à la politique **fictive** de cette démonstration et sont liées au digest ; ce n'est pas une règle universelle de Monero.

## Plafonds partagés du signataire fictif

Le registre du gateway applique déjà [CA-01](CA01_SHARED_LIMITS.md). Le
[signataire](../experiments/offline-monero/signer-limits.ts) recalcule ses propres cumuls avant
d’émettre une preuve, y compris si une approbation humaine est valide. Chaque domaine signataire
correspond à un seul portefeuille logique. Le client de fraîcheur est lié au gateway à l’enrôlement.
Le propriétaire fixe les limites et regroupe les alias par bénéficiaire dans le domaine du signataire.
L’agent et le gateway ne fournissent ni plafonds ni identifiants de bénéficiaire.

Après vérification de la politique, le même `BEGIN IMMEDIATE` contrôle les trois plafonds à vie.
Chaque entrée de `used` réserve le montant et les frais maximaux en unités entières, même si les
frais simulés sont plus faibles. Une insertion unique lie les identifiants anti-rejeu, l’agent,
le bénéficiaire, la politique et ce coût. Un point de sauvegarde SQLite annule une insertion
interrompue sans annuler l’avancement de l’horloge de sécurité. Après consommation, une erreur
de confirmation, une révocation ou une réponse perdue ne rendent pas le budget disponible.
Le recalcul parcourt tout le journal. Ce choix privilégie la vérifiabilité pour le prototype.

### État existant

Pour une nouvelle expérience, `setupLab` installe les limites avant la première empreinte.
Pour une ancienne base, la signature reste bloquée avec `SIGNER_LIMITS_REQUIRED`. Ne pas effacer
les données ni réenrôler le domaine. L’opération de migration interne, réservée au propriétaire,
s’exécute dans le domaine existant avec l’autorité active.

```ts
await domain.run(() => installSignerLimits(domain.db, ownerLimits, originalPreparations));
```

Il faut fournir toutes les préparations originales, même celles des politiques révoquées.
La migration vérifie les empreintes, identifiants, coûts, politiques et alias. Un élément manquant,
dupliqué ou incohérent annule l’ensemble de la migration et laisse l’ancienne base bloquée.
Les dépenses antérieures et les protections anti-rejeu sont conservées. Aucune migration
automatique ni route d’administration n’est ajoutée. Aucune synchronisation ultérieure des
limites entre processus n’est supposée.

### Validation ciblée

```sh
node --test tests/offline-signer-limits.test.ts
node --test tests/offline-signer.test.ts
npm run check
```

La première suite simule le transport de fraîcheur et utilise le vrai journal SQLite du prototype.
La seconde démarre les services de fraîcheur par socket et vérifie aussi le cas de deux accords
propriétaires valides au-delà du plafond commun. Les deux utilisent exclusivement des données fictives.

## Autorité expérimentale et crashs

L'enrôlement est une opération locale du propriétaire, sur un fichier inexistant et une séquence initiale zéro. Aucun endpoint ne réenrôle, ne répare ou ne réinitialise. Un domaine opaque est enrôlé par instance ; le processus autorité héberge deux instances, pour gateway et signataire. Aucun montant, destination, historique financier ou identité civile n'est envoyé : uniquement identifiant aléatoire, séquence, empreinte SHA-256, identifiants de requête et défis.

Le protocole utilise HMAC-SHA256 standard, authentification des réponses et des demandes, défis aléatoires éphémères à usage unique, identifiants de requête durablement consommés, CAS SQLite `BEGIN IMMEDIATE`, `journal_mode=DELETE`, `synchronous=FULL`. Un ancien reçu authentique ne prouve pas la fraîcheur : chaque action exige un nouveau défi et un nouveau contrôle. Un secret ou wallet incorrect, une réponse forgée/enregistrée, une panne, une divergence, un fichier manquant ou un timeout bloque l'action.

`GuardedDomain` verrouille les opérations du même répertoire et recalcule les schémas et toutes les lignes de toutes ses bases. Les empreintes sont logiques : les changements de disposition interne de SQLite après réouverture ne les invalident pas. Les transactions des différentes bases ne sont pas une transaction distribuée : les fichiers sont engagés localement, puis le checkpoint est avancé. Un crash dans cet intervalle produit une divergence et bloque. Un crash peut aussi laisser un verrou ; il n'est jamais supprimé automatiquement. Une avance de l'autorité sans réponse bloque la reprise de l'ancien état. Les copies divergentes peuvent passer un contrôle simultané, mais une seule peut réussir le prochain CAS. Aucune preuve de signature n'est rendue avant l'engagement de sa consommation.

**Limite démontrée par un contrôle négatif** : restaurer ensemble gateway, signataire et autorité permet de retrouver un ancien état cohérent et de réexécuter la même intention. Les volumes sont sur la même machine ; ils ne constituent pas une racine non restaurable. Une restauration de chaque domaine séparément est détectée. Le prototype ne qualifie pas un appareil indépendant, TPM, WORM, service distant ou disque chiffré. Il n'existe aucun raccordement de cette autorité à `PaymentStore` de production.

La révocation du signataire est vérifiée au moment de sa consommation durable. Une révocation postérieure ne retire pas une preuve déjà produite. Les contrôles avant/après attente et avant soumission rendent les états périmés bloquants, mais ne constituent pas une atomicité distribuée de révocation. L'intégration réelle devra définir précisément le point de décision et le traitement des opérations déjà engagées.

## Reproduire

Sous Linux ou Docker, avec Node **24.22.1** :

```sh
npm ci --ignore-scripts
npm run check
npm run demo
npm run demo:offline
npm run test:adversarial
npm run test:offline-isolation
node scripts/test-isolation.mjs
```

La démo crée uniquement des fixtures temporaires dans `work/`, génère des clés **d'authentification de test sans pouvoir de dépense**, lance trois processus séparés, affiche une sortie JSON par étape, puis nettoie ses propres fixtures. Résultats attendus : `HUMAN_APPROVAL_REQUIRED`, revue exacte, `pending`, `completed`, `EXECUTION_ALREADY_ATTEMPTED`, `FEE_LIMIT_EXCEEDED`, refus propriétaire sans réservation, exposition finale `700`, `productionEnabled:false`. Les assertions rendent l'échec visible via le code de sortie.

Pour Windows, la reproduction complète supportée est le conteneur Linux :

```sh
docker build --target tests -t atara-offline-tests -f deploy/Dockerfile .
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges atara-offline-tests sh -c 'npm run check && npm run demo:offline && npm run test:adversarial'
```

Les tests d'autorité et d'adaptateur seuls fonctionnent aussi en Node Windows natif ; les contrôles POSIX de stockage du socle nécessitent Linux pour la chaîne complète. Les pipes Windows ne sont pas qualifiés ici comme isolation de production.

Pour observer manuellement les quatre conteneurs (projet de laboratoire distinct, jamais un volume utilisateur) :

```sh
docker compose -p atara-offline-lab -f deploy/offline/compose.yaml build
docker compose -p atara-offline-lab -f deploy/offline/compose.yaml run --rm --no-deps init
docker compose -p atara-offline-lab -f deploy/offline/compose.yaml up -d
```

Le script `test-offline-isolation.mjs` est l'exemple automatisé complet des demandes via l'agent, de la revue hors agent et de la confirmation. Le propriétaire peut inspecter le solde avec `run --rm --no-deps owner balance /lab` ou l'exposition avec `owner exposure /lab`. La revue exige `owner review /lab <requestId> <intentDigest> accept|deny` ; la confirmation est `owner confirm /lab <requestId>`. `init` refuse un laboratoire existant, jamais de remise à zéro silencieuse.

## Réconciliation et récupération

En cas de divergence, conserver tous les fichiers des domaines et journaux, arrêter les demandes, relever les checkpoints sans les modifier et identifier quelles opérations ont pu être consommées/signées/soumises. Ne supprimer ni verrou, ni ligne `used`, ni réservation, ni tip pour débloquer. Le prototype ne fournit aucune commande de réparation financière. Avec uniquement les fixtures jetables de cette démonstration, le propriétaire peut choisir de créer **un nouveau laboratoire distinct** ; cela ne réconcilie pas le précédent.

Avant une intégration réelle, la récupération devra établir un état de référence depuis un domaine réellement indépendant et, ultérieurement, des observations du wallet/nœud contrôlées. Toute opération incertaine reste comptabilisée. Une migration d'identité doit invalider les anciennes instances sans réinitialiser l'exposition. Rien de cela n'est présenté ici comme implémenté.

Voir [les formes RPC et les unités](OFFLINE_MONERO_RPC.md), [le modèle de menaces](OFFLINE_THREAT_MODEL.md) et [le modèle de menaces général](THREAT_MODEL.md).
