# Modèle de menaces de la chaîne hors ligne

Périmètre : `experiments/offline-monero`, fixtures exclusivement, aucune seed, transaction, clé de dépense ou connexion Monero, y compris stagenet. Ni la V1 ni la production ne sont modifiées. L'audit #8 reste une preuve historique intacte ; ce prototype nécessite sa propre revue indépendante.

| Adversaire ou événement | Protection exécutée | Limite |
| --- | --- | --- |
| Agent hostile, même après suppression des variables d'environnement | Conteneur/UID sans état propriétaire ni signataire, volumes/sockets privés absents, API fermée, jeton lié à l'agent | Administrateur hôte/Docker, noyau ou orchestrateur compromis hors garantie |
| Montant/destination/frais/confirmations altérés | Schémas fermés, bigint, préparation canonique, digest complet, MAC de grant, approbation et preuve Ed25519 | Ces signatures authentifient des objets de **test**, pas Monero |
| Contournement de confirmation | Clé privée propriétaire hors gateway/agent ; vérification propriétaire indépendante côté signataire ; aucun endpoint admin | Un propriétaire compromis peut changer ses politiques ; les clés de test sur disque ne sont pas une solution de gestion de secrets réelle |
| Dépenses concurrentes ou réparties sur plusieurs politiques | Le registre et le signataire vérifient chacun les plafonds agent, bénéficiaire et portefeuille. Le signataire réserve les frais maximaux et conserve les consommations antérieures. | Un seul portefeuille par domaine signataire. Le propriétaire doit associer correctement les alias d’un même bénéficiaire. Aucun rapprochement entre domaines distincts. |
| Ancienne base ou historique incomplet | [Migration contrôlée](OFFLINE_PAYMENT_CHAIN.md#état-existant) à partir des préparations dont les empreintes sont déjà enregistrées. Refus de signer sans limites. | Une préparation indisponible bloque la migration. Les deux identifiants opaques par consommation restent en clair dans le domaine local. |
| Rejeu de grant, nonce ou preuve | Identifiants uniques durables, contrôle de fraîcheur neuf avant et après consommation, contrôle de checkpoint avant soumission, journal d'adaptateur | Restauration simultanée de tous les domaines annule ces historiques : démontrée vulnérable |
| Restauration/copiedivergence d'un seul domaine | Empreintes complètes et CAS indépendant ; tests gateway/signataire/autorité, restauration partielle et copies concurrentes | Aucun stockage anti-rollback qualifié, aucune garantie contre restauration conjointe |
| Crash, panne de disque, réponse perdue, autorité indisponible | FULL, consommation avant preuve, réservation conservée, `unknown`, verrou persistant, aucune reprise automatique | Pas de disponibilité garantie ni récupération automatique ; tous les intermédiaires ne partagent pas une transaction distribuée |
| Révocation/expiration pendant une attente | Politiques signataire sous transaction, fraîcheur revérifiée après file d'attente et avant preuve ; revalidation du checkpoint avant submit | Pas d'annulation rétroactive ni de révocation distribuée atomique après décision/consommation |
| Wallet restauré privé de destinations/frais ou RPC contradictoire | `unknown`, aucune inférence depuis txid seul, aucun retry/refund automatique | Les données fictives ne démontrent pas la fiabilité d'un wallet/nœud réel |

## Trois plans de confidentialité

**Transactions** : aucune confidentialité cryptographique Monero n'est implémentée ni testée. Le wallet fictif contient des alias lisibles, montants et frais en clair. Un véritable Monero devra être utilisé par ses composants officiels, sans cryptographie maison. La prévention de double dépense sur chaîne ne protège pas les plafonds ATARA contre la restauration d'une autorisation locale différente.

**Réseau** : les conteneurs permanents n'ont aucun réseau. Cela démontre l'absence de connexion dans cette expérience, pas l'anonymat d'une future diffusion Monero. Un futur nœud distant peut observer l'adresse réseau source et les horaires de soumission ; les rapprochements avec des informations externes, le choix du nœud et le transport devront être évalués séparément. Ne pas attribuer au nœud une visibilité générale sur les montants confidentiels de la chaîne Monero.

**Vis-à-vis d'ATARA et de l'autorité** : aucun compte civil, identité légale ou intermédiaire commercial n'est imposé par le prototype. Le gateway et le signataire connaissent les intentions qu'ils doivent contrôler. L'autorité ne reçoit que des identifiants opaques, séquences, empreintes et défis ; elle peut tout de même corréler les horaires, fréquence des contrôles, taille des séquences, adresse du client en cas d'hébergement distant et continuité d'un identifiant. Un identifiant opaque est pseudonyme, pas anonyme. Les journaux de requêtes consommées augmentent : leur rétention et une stratégie bornée sans réintroduire le rejeu restent à concevoir avant service réel. Aucun historique financier ne doit être ajouté au protocole d'autorité.

L'agent ne reçoit ni le solde agrégé ni de clé privée. Les sorties d'erreur IPC n'exposent pas les traces internes. Les événements permanents sont limités au démarrage des services ; les sorties détaillées de la démo sont des fixtures publiques jetables. Le journal financier nécessaire aux plafonds/rejeux reste local ; il n'est pas un journal de télémétrie. Aucune collecte centrale n'est implémentée.

## Protections actives, simulées et absentes

Actives dans le laboratoire : isolation OS Docker, schémas et arithmétique exacts, approbation hors agent, primitives cryptographiques standard d'authentification, CAS durable, détection de restaurations séparées, réservations et rejets de rejeu tant que les domaines indépendants restent actuels. Le blocage de production existant est conservé et testé dans son image réelle.

Simulées : RPC, solde, transaction, signature de transaction, diffusion, confirmations, destinataires `mock:`, clés de protocole jetables, autorité comme racine de fraîcheur. Le protocole d'authentification fonctionne, mais ses clés ne protègent aucune dépense Monero et ne démontrent aucune attestation matérielle.

Absentes : chiffrement SQLCipher actif, coffre de clés de production, stockage non restaurable qualifié, qualification d'un second appareil, récupération financière sûre, Monero réel et confidentialité réseau. Les bases et fichiers de test ne doivent contenir aucune donnée personnelle réelle. Le plan SQLCipher existant reste une préparation ; une API `PRAGMA key` ou un document ne constitue pas une activation du chiffrement. Il faudra vérifier le backend reconnu, la provenance du binaire, les migrations, WAL/journaux/sauvegardes, l'effacement et l'inaccessibilité de la clé aux agents.

## Blocages avant stagenet

1. Revue indépendante de cette PR et résolution des constats : ni tests verts ni audit précédent ne suffisent.
2. Autorité placée dans un domaine réellement indépendant, protection propre contre le rollback évaluée, enrôlement/authentification/révocation et restauration conjointe traités explicitement. Le propriétaire garde le choix d'auto-héberger, sans achat ni service imposé.
3. Réconciliation propriétaire, transfert/remplacement d'appareil et opérations incertaines conçus puis testés, sans réinitialisation de dépenses.
4. SQLCipher réellement actif et gestion de clés indépendante des agents ; aucune donnée personnelle réelle avant cela.
5. Remplacement du faux signataire et du faux adaptateur par composants officiels reconnus, analyse des réponses de transaction et des métadonnées restaurées, plafonds de frais et relecture de l'intention exacte avant toute vraie signature.
6. Décision explicite sur les opérations en cours et la révocation entre domaines, tests de panne/charge, gestion bornée des journaux et verrouillages.
7. Revue spécifique du nœud, du transport et de la corrélation réseau, puis autorisation explicite du propriétaire avant la moindre connexion stagenet. Aucune de ces étapes ne lève automatiquement le blocage de production.
