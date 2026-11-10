# Livraison de la chaîne de paiement fictive

Branche : `feat/offline-monero-payment-chain`, parent audit #8 `ab9040030d1dbaa8fc4a11e5dc6b0fc572107e3e`. Mission du 10 novembre 2026. Aucune fusion/rebase/force-push, aucune modification V1/production, aucun matériel TPM écrit et aucun Monero contacté. Les accès GitHub et lectures de documentation officielle servent uniquement au développement.

## Modifications exécutées

- `experiments/offline-monero/adapter` : schémas pertinents du wallet RPC officiel, unités atomiques exactes, préparation intégrale, journal SQLite fictif durable, pending/completed/failed/unknown, données manquantes après restauration conservées unknown. Consultation du solde réservée au propriétaire ; aucune lecture du solde dans la préparation agent.
- `signer.ts` : service séparé, politique indépendante, grant HMAC, approbation propriétaire Ed25519 et preuve de test Ed25519, contrôles d'intention/frais/confirmation/expiration/révocation et consommation unique avant preuve. Aucune cryptographie de signature Monero.
- `freshness` : processus indépendant avec enrôlement local explicite, identité opaque, défis et MAC authentifiés, CAS FULL durable, contrôle des copies divergentes et des messages réutilisés. Son stockage reste co-restaurable.
- `domain.ts`, `gateway.ts` : empêchement des retries automatiques, empreintes complètes, verrou persistant après crash, exposition conservée, blocage de soumission si le checkpoint autorisé a changé. Aucun raccordement au constructeur de production.
- `deploy/offline` : quatre conteneurs distincts avec UID/volumes/groupes de transport séparés, sans réseau. Outils init/propriétaire éphémères. `deploy/compose.yaml` historique est préservé.
- CLI reproductible `npm run demo:offline`, isolation réelle `npm run test:offline-isolation`, CI complétée avec ces deux parcours. Actions et runtime restent épinglés.
- Rapports de menaces, confidentialité, RPC, limites, récupération, plan de consolidation et passation indépendante.

## Résultats locaux réellement obtenus

Node24.22.1 Linux dans Docker, `--network none`, capacités supprimées :

| Vérification | Résultat |
| --- | --- |
| TypeScript strict | Succès |
| Suite complète avant deux derniers tests de chaîne | **127/127**, aucun échec, aucune annulation ni omission ; environ176s sous concurrence des builds Docker Desktop |
| Tests ciblés de chaîne après les deux ajouts finaux | **10/10**, dont réponse signer perdue et changement de checkpoint avant soumission |
| Nouvelle suite attendue en CI | 129 tests : les95 existants et34 nouveaux ; les résultats du SHA publié sont vérifiés et liés dans la PR |
| `npm run demo` | 403 → 201 → 409 attendus |
| `npm run demo:offline` | Préparation → approbation exacte → pending → completed ; refus rejeu/frais/route admin/refus propriétaire, exposition finale700 |
| Onze PoC historiques | Rejoués avec résultats attendus, y compris contrôles négatifs et SQLite en clair |
| Isolation production, vrais conteneurs | Succès ; paiements/approbations503, aucun faux témoin injecté, zéro réservation |
| Isolation laboratoire, vrais conteneurs | Succès ; agent/gateway/signer/autorité séparés, approbation hors agent, états pending/completed, rejeu refusé, perte de connexion autorité503 |
| Tests ciblés Windows | Autorité8/8 et adaptateur8/8 ; pas de revendication d'isolation de production Windows |

Un premier lancement Compose a révélé une liste YAML `tmpfs` mal interprétée : les chaînes ont été citées, puis le parcours complet est passé. Les95 tests existants et leurs fichiers n'ont pas été modifiés. Les migrations et les concurrents6/12/20/25 processus du socle restent dans cette suite ; l'autorité ajoute20CAS concurrents et le signataire8 tentatives concurrentes d'une même intention. Les empreintes et le registre existants restent évalués par le benchmark5000 de CI ; ce benchmark n'est ni un débit Monero ni une mesure d'une autorité distante qualifiée.

## Preuves adversariales nouvelles

Les quatre fichiers `tests/offline-*.test.ts` couvrent les montants supérieurs à2^53, les uint64, nombres RPC inexacts, schémas altérés, montant/destination/frais/confirmations incohérents, métadonnées manquantes/contradictoires, approbations absentes/fausses/échangées, grants expirés/révoqués, relecture, horloge reculée, attente de file devenue périmée, réponses autorité forgées/enregistrées, crash réel après CAS autorité, crash réel après réservation gateway, perte de réponse signer, restaurations séparées/partielles et restauration conjointe.

Le contrôle négatif restaure réellement gateway, signataire et autorité, retrouve une exposition ancienne nulle et réexécute l'intention avec une nouvelle revue fictive. Il démontre l'absence de racine non restaurable ; il ne valide pas cette restauration pour de vrais budgets. Aucun test ne garantit l'absence de vulnérabilité.

## Risques et suite

Production toujours bloquée. SQLite n'est pas chiffré, la fraîcheur n'est pas qualifiée, la restauration conjointe reste possible, les clés d'authentification sont jetables sur disque et le wallet/signataire/confirmations ne sont pas Monero. Les pannes peuvent exiger un gel et une réconciliation manuelle ; aucun outil de remise à zéro n'est fourni. La révocation n'est pas une transaction distribuée et ne retire pas rétroactivement une preuve déjà consommée. Les empreintes complètes restent O(n) et le journal de fraîcheur n'a pas de politique bornée de rétention.

La confidentialité transactionnelle, réseau et vis-à-vis d'ATARA est traitée séparément dans [le modèle de menaces](OFFLINE_THREAT_MODEL.md). Les conditions avant stagenet y restent bloquantes, dont SQLCipher actif, domaine indépendant protégé et récupération contrôlée. Ni identité civile obligatoire, ni service commercial imposé, ni achat ou déploiement distant n'ont été ajoutés.

[Procédure de reproduction et diagramme](OFFLINE_PAYMENT_CHAIN.md) — [formes RPC officielles](OFFLINE_MONERO_RPC.md) — [consolidation proposée sans fusion](PR_CONSOLIDATION_PLAN.md) — [prompt complet pour Claude](OFFLINE_CLAUDE_HANDOFF.md).
