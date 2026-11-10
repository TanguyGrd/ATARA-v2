# ATARA V2

> Après l'audit #8 : [première chaîne Monero entièrement fictive](docs/OFFLINE_PAYMENT_CHAIN.md),
> `npm run demo:offline`, signataire Docker séparé et autorité de fraîcheur expérimentale.
> [Menaces et blocages avant stagenet](docs/OFFLINE_THREAT_MODEL.md) ;
> [plan de consolidation soumis, aucune fusion exécutée](docs/PR_CONSOLIDATION_PLAN.md).
> Production toujours bloquée : ni racine anti-restauration qualifiée ni SQLCipher actif.

> Après PR #6 : [diagnostic/qualification non acquise](docs/ROOT_QUALIFICATION.md) et
> [compteurs transactionnels](docs/INCREMENTAL_ACCOUNTING.md). Production toujours bloquée,
> aucun TPM enrôlé ni chiffrement actif. Les rapports antérieurs décrivent leur propre snapshot.

ATARA vise une infrastructure financière locale, non custodiale et modulaire : l’utilisateur garde ses clés, un agent propose un paiement et un moteur déterministe applique les permissions du propriétaire.

**Cette livraison est un prototype de simulation. Aucun portefeuille Monero, aucune clé de portefeuille, aucun fonds et aucune diffusion réseau de transaction.** `monero-stagenet` désigne le réseau cible du protocole ; les destinataires actuels sont exclusivement des alias `mock:…`.

## État après le contre-audit CA-01 / CA-02

Les plafonds partagés agent/destinataire/portefeuille sont implémentés. **Le gateway livré bloque
les paiements et l'approbation avec `ROLLBACK_PROTECTION_UNAVAILABLE`**, faute de témoin non
restaurable qualifié. Les tests et `npm run demo` utilisent explicitement un témoin logiciel de
simulation, absent des images gateway et agent. Ils ne démontrent pas une protection matérielle.
Voir [les limites partagées](docs/CA01_SHARED_LIMITS.md) et [la conception anti-retour-arrière](docs/CA02_ROLLBACK_DESIGN.md).
Le point d'entrée gateway exige l'UID:GID du profil Docker ; le mode direct hors profil est refusé.
Les instructions historiques de démonstration ci-dessous ne débloquent aucun portefeuille.

## Essayer le socle

Prérequis : Linux ou macOS, Node.js **24.22.1** (branche 24), npm. Les tests ont été exécutés sur Linux. Windows n’est pas pris en charge par le transport Unix de cette livraison.

```sh
npm ci --ignore-scripts
npm run check
npm run demo
```

La démonstration utilise un état temporaire sous `work/`, émet une permission fictive, vérifie le refus sans confirmation humaine, simule l’action du propriétaire, obtient un paiement simulé et refuse son rejeu. Elle ne contacte aucun fournisseur IA ou de paiement. Ses jetons restent en mémoire.

## Fonctionnalités livrées

- Demandes de paiement strictement validées ; montants entiers `bigint` exprimés en unités atomiques XMR.
- Permissions immuables, propres à un agent, avec destinataires autorisés, dates de validité, plafond par paiement, plafond quotidien UTC et plafond sur toute la permission.
- Réservation conservatrice du montant **et du maximum des frais** ; aucune restitution automatique du budget dans cette version.
- Confirmation humaine hors de l’API agent, liée par SHA-256 à l’intégralité de la demande et à son expiration.
- Authentification par jeton aléatoire, conservé uniquement sous forme de condensat dans le registre ; révocation du jeton ou de la permission.
- Unicité persistante de `requestId`, `paymentId` et du condensat du nonce ; réservation SQLite avant toute invocation de l’adaptateur.
- API HTTP sur **socket Unix seulement** : `0600`/`0700` par défaut ; le profil isolé utilise un groupe de transport dédié (`0660`/`0750`). Aucun port TCP ni accès navigateur.
- Refus des nouvelles tentatives lorsque le résultat d’un paiement est incertain, y compris après un arrêt du processus.

## Modules

| Répertoire | Responsabilité |
| --- | --- |
| `packages/private-wallet` | CORE 1 : contrat d’adaptation et adaptateur simulé ; aucun portefeuille réel |
| `packages/agent-payment-security` | CORE 2 : décision pure, registre durable, orchestration |
| `packages/privacy-infrastructure` | CORE 3 : minimisation, condensats standards, restrictions des fichiers et événements fixes |
| `packages/protocol` | Contrats TypeScript et validation stricte partagés |
| `apps/local-gateway` | Transport local et commandes réservées au propriétaire |
| `tests` | Tests du protocole, permissions, transport, concurrence et reprise |

## Documentation et revue

- [Architecture et décisions](docs/ARCHITECTURE.md)
- [Modèle de menaces et limites](docs/THREAT_MODEL.md)
- [Audit V1 avec preuves au commit examiné](docs/V1_AUDIT.md)
- [API locale et commandes du propriétaire](docs/LOCAL_API.md)
- [Prochaine intégration Monero stagenet](docs/MONERO_STAGENET_PLAN.md)
- [Confidentialité et périmètre réglementaire](docs/PRIVACY_AND_COMPLIANCE.md)
- [Dépendances et vérifications](docs/DEPENDENCIES.md)
- [Passation pour Claude Code](docs/CLAUDE_HANDOFF.md)
- [État de livraison et publication GitHub](docs/DELIVERY.md)

## Limites à connaître

Ce prototype n’offre aucune garantie d’anonymat. Le journal SQLite et les permissions ne sont **pas chiffrés au repos** ; ils ne doivent contenir que des données fictives. Les permissions de fichiers ne protègent pas d’un logiciel capable d’agir sous le même compte OS, ni de root. Un modèle auquel on donne un terminal ayant ces droits peut contourner la séparation propriétaire/agent : cette configuration est exclue du modèle de sécurité.

Les trois CORE sont séparés par des contrats, mais s’exécutent encore dans le même processus. Le futur signataire devra disposer d’une isolation effective et vérifier lui-même les autorisations. L’adaptateur Monero reste désactivé jusqu’à la revue indépendante. Aucune construction ZK spécifique, smart contract Monero, stablecoin natif ou intégration Zcash n’est incluse.

La cible est un logiciel ouvert ; la licence de distribution reste à décider par les ayants droit. Le package est provisoirement `UNLICENSED`. Aucun code V1 n’a été copié. Aucun workflow de déploiement ou d’Actions payantes n’est activé.

## Corrections de sécurité après audit indépendant

Avant tout agent exécuteur, utiliser le [profil isolé](docs/ISOLATED_DEPLOYMENT.md). Un plafond global propriétaire est désormais obligatoire pour chaque agent ; les anciens jetons sont bloqués tant que ce plafond n’est pas défini. Voir [LOCAL_API.md](docs/LOCAL_API.md), [le plan de chiffrement](docs/LOCAL_ENCRYPTION_PLAN.md) et [la livraison des corrections](docs/SECURITY_FIX_DELIVERY.md). Le chiffrement n’est pas encore implémenté ; aucune intégration Monero n’est activée.
