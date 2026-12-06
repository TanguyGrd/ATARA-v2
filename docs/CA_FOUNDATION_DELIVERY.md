# Livraison CA-01 / CA-02 — 9 novembre 2026

## Base vérifiée et dépendances

Dépôt privé `TanguyGrd/ATARA-v2`, distant local identique, état initial propre. Git HTTPS local
ne disposait toujours pas des identifiants ; les dernières références et les fichiers ont été
récupérés via le connecteur GitHub, puis l'arbre et l'objet commit de PR #4 vérifiés par SHA.
La branche locale est `fix/shared-wallet-limits-rollback-guard`, issue de `d4fccfe058b53e85b7644dfc3280fe528d841a25`.
Le contre-audit complet et ses quatre nouveaux PoC/support ont été lus intégralement avant modification.

Dépendances conservées : audit #2 (`892e518`) → corrections #3 (`cd9ef5c`) → contre-audit #4
(`d4fccfe`) → nouvelle branche. La nouvelle PR est destinée à la branche de la PR #4 pour
isoler le diff à réexaminer. Les rapports et neuf PoC d'origine restent intacts. Aucune PR n'a
été fusionnée et aucune référence `main` n'a été déplacée. Le checkout local reste une récupération
partielle de l'historique ; utiliser un clone authentifié pour obtenir tous les ancêtres.

## Ce qui fonctionne et ce qui reste bloqué

CA-01 : limites agent, destinataire canonique et portefeuille, vérifiées/réservées dans le même
`BEGIN IMMEDIATE`. Identité de portefeuille créée côté propriétaire, aucun sélecteur agent.
Alias immuables ; coût montant+frais, tous statuts et permissions historiques inclus. Exposition
consolidée propriétaire, baisse et révocation sans reset. Schéma 3 : historique préservé,
plafonds nouveaux absents par défaut, destinataires historiques non devinés et gel explicite.

CA-02 : empreinte complète des tables, comparaison à un témoin indépendant et avance CAS avant
commit SQLite implémentées pour les simulations. Les restaurations partielles, copies et crashs
sont testés. **Aucun fournisseur non restaurable n'est qualifié. Le gateway livré et l'approbation
CLI bloquent donc les opérations financières avec `ROLLBACK_PROTECTION_UNAVAILABLE` (503).**
Le modèle de témoin logiciel se trouve uniquement dans les outils de test, hors des images livrées.
Restaurer ce modèle avec la base peut le tromper : ce contrôle négatif est volontairement exécuté.
Voir [CA02_ROLLBACK_DESIGN.md](CA02_ROLLBACK_DESIGN.md) pour garanties, limites et réconciliation.

Confidentialité : aucune clé réelle, aucun champ d'identité civile exigé, logs opérationnels fixes.
Une sonde SQLCipher échoue explicitement sur `node:sqlite` ; le choix du binding, la gestion de
clé OS et la migration chiffrée sont préparés dans [LOCAL_ENCRYPTION_PLAN.md](LOCAL_ENCRYPTION_PLAN.md).
**SQLite n'est toujours pas chiffré.** Les timestamps, coûts et identifiants restent corrélables
pour un lecteur autorisé. Aucun composant documentaire n'est présenté comme une protection active.

## Vérifications exécutées

- TypeScript strict : réussite.
- **86/86 tests**, aucun ignoré : 62 existants conservés avec mêmes assertions ; seules deux
  réouvertures de registre et le setup de test reçoivent explicitement le modèle de témoin.
  24 tests supplémentaires couvrent limites partagées, migrations 1/2, crashs, restaurations,
  copies concurrentes, blocage sans témoin et refus du backend SQLite non chiffré.
- Démo explicitement simulée : `403 → 201 → 409`.
- Neuf PoC rejoués ; originaux intacts. Le harness adapte uniquement la configuration propriétaire
  (plafonds et témoin de simulation) et ses sous-processus. Résultats :
  01 contrôle négatif sous UID propriétaire ; 02 une réservation/24 rejets ; 03 plafond agent ;
  04 erreur d'approbation explicite ; 05 SQLite encore en clair ; 06 second agent bloqué par
  plafond destinataire ; 07 ancienne base détectée dans le modèle ; 08 routes propriétaire 404 ;
  09 une approbation/19 rejets propres. Aucune preuve de témoin matériel n'est déduite de PoC 07.
- Docker réel : isolation conservée, simulateur absent du gateway et de l'agent, approbation
  propriétaire et paiement refusés sans témoin qualifié, zéro réservation ; volumes de test supprimés.
- CI mise à jour : mêmes tests/runtimes refusés, isolation réelle, benchmark 5000, actions épinglées,
  droits de lecture seuls, pas de secrets. Les résultats GitHub réels sont à consulter dans la PR.
- `git diff --check` réussi ; `security-audit/` inchangé.

## Reproduction

Prérequis Node 24.22.1 de `.nvmrc`, npm et Docker Linux. Images figées par digest, réseau financier absent.

```sh
npm ci --ignore-scripts
npm run check
npm run demo
npm run test:adversarial
node scripts/test-isolation.mjs
npm run benchmark -- 5000
```

Depuis Windows, les tests POSIX sont exécutés dans une copie Linux jetable, sans monter l'état hôte :

```sh
docker build -f deploy/Dockerfile --target tests -t atara-ca-tests .
docker run --rm --network none atara-ca-tests
docker run --rm --network none atara-ca-tests npm run benchmark -- 5000
```

Le benchmark inclut les transactions SQLite `FULL`, les mises à jour du témoin logiciel indépendant
et les empreintes. Les fixtures n'ont aucune valeur réelle. L'environnement Docker Desktop peut être
ralenti par d'autres conteneurs ; les valeurs ne sont pas une promesse de débit matériel ou Monero.
Les balayages `#usage`, `#agentSpent`, sommes partagées et empreintes restent en O(n) par opération.
Mesure terminée et contrôlée : 5 000 paiements `completed`, coût total exact `10000`, aucune
perte de comptabilisation. Node v24.22.1 / SQLite 3.53.4, conteneur Linux Docker Desktop,
`FULL`, témoin logiciel simulé sur un fichier indépendant. Les autres vérifications ont tourné
sur le même hôte pendant une partie de la mesure ; ce n'est pas une mesure isolée de production.

| Mesure | Résultat observé |
| --- | --- |
| Durée totale | 1 049 873 ms, environ 17 min 30 s |
| Débit moyen | 4,76 paiements/s |
| Latence p50 / p95 / p99 | 166 / 445 / 1 005 ms |
| RSS maximum | 299 MiB |
| Temps cumulé à 1k / 2k / 3k / 4k / 5k | 122 / 301 / 469 / 752 / 1 050 s |

Le coût reste croissant avec la taille du registre et les synchronisations durables. Le protocole
de référence recalcule des empreintes complètes ; un fournisseur qualifié nécessitera une étude
de performance et une conception de journal/cumuls vérifiables. Aucun seuil de débit financier réel
n'est certifié. La CI rejoue séparément ce benchmark, sans seuil de latence fragile. L'audit npm
final ne signale aucune vulnérabilité dans les dépendances verrouillées.

## Limites restantes et décision stagenet

Témoin non restaurable, chiffrement effectif, protection des clés, signataire isolé et sa liaison au
portefeuille, récupération d'un journal perdu et réconciliation outillée restent à qualifier. Un
propriétaire peut mal rattacher deux alias réels à des identités différentes ; le moteur ne fait pas
de rapprochement sémantique, mais le plafond portefeuille reste partagé. Pas de quota durable du
nombre de demandes ni de purge de l'historique ; charge longue et panne disque physique non certifiées.
Le noyau, Docker et le terminal propriétaire restent de confiance. Le contrôle d'UID ne les atteste pas.

**Stagenet demeure interdit.** Aucune V1 ni production modifiée, aucun fonds, clé réelle ou service
payant créé, aucun nœud/wallet/RPC Monero contacté. La passation indépendante est dans
[CA_CLAUDE_HANDOFF.md](CA_CLAUDE_HANDOFF.md). Les tests ne constituent pas une garantie absolue.
