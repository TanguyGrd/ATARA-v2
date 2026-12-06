# Compteurs transactionnels et limites de l'optimisation

## Implémenté : schéma 4

`usage_totals(scope,subject,period,cost)` contient les cumuls portefeuille, agent, destinataire,
permission et jour UTC de permission. Le nombre de requêtes indexées par réservation est borné ;
le calcul des limites ne rebalaie plus tout l'historique. Les sommes sont calculées en `bigint` et
stockées en TEXT : ne pas utiliser SUM ou `cost + ?` dans SQLite, dont l'entier signé int64 ne
couvre pas uint64. Les plafonds continuent à inclure montant + frais réservés et tous les statuts.

Insertion du paiement et mise à jour des cinq cumuls se font dans le même `BEGIN IMMEDIATE`, avant
le témoin et le COMMIT. Un SAVEPOINT couvre la décision financière : même une erreur métier après
une écriture partielle annule toutes les mutations financières, sans empêcher la conservation de
l'horloge de rejet. Une erreur SQL ou un crash annule la transaction ; un témoin déjà avancé conserve
son avance et impose le gel, comme précédemment. Compléter ou marquer `unknown` ne diminue aucun cumul.

La migration 1/2/3→4 reconstruit les cumuls à partir des lignes existantes, sans modifier montants,
statuts ou identifiants anti-rejeu. Une ligne ancienne non attribuée garde son gel CA-01. Une base
déjà en schéma 4 n'est JAMAIS auto-réparée : compteur supprimé ou faux = divergence à examiner.
Une liaison de témoin antérieure ne se migre pas silencieusement ; la modification de schéma et de
son empreinte exige une réconciliation/enrôlement futur contrôlé. Les binaires antérieurs refusent
la version 4. Cela ne constitue pas un mécanisme anti-retour-arrière indépendant de SQLite.

`verify-accounting <state-dir>` recalcule exactement l'ensemble des cumuls depuis les paiements dans
une transaction cohérente. Il compare clés, valeurs, lignes manquantes et lignes supplémentaires,
sans réparer ni effacer quoi que ce soit. Une base ancienne peut être cohérente en interne : cette
commande ne prouve PAS sa fraîcheur. Les diagnostics sans racine restent marqués non vérifiés.

## Conservé : contrôle intégral à chaque transaction

Le témoin de test vérifie toujours l'empreinte complète des données, des nouveaux cumuls ET du schéma
SQLite, y compris les triggers. Les tests de restauration de tables et de schéma restent des refus
immédiats. Le coût global du paiement reste O(n) : les compteurs ne changent pas ce fait puisque les
empreintes complètes restent sur le chemin critique. Les mesures avant/après doivent garder cette
limite explicite ; il ne faut pas annoncer un moteur global en O(1).

## Chaînage et vérification périodique : proposés, non substitués

Une chaîne standard `H(domaine || empreinte_précédente || delta_canonique)` liée à la racine indépendante
peut accélérer le contrôle d'un journal d'écritures autorisées. Elle doit couvrir limites, révocations,
réservations, identifiants anti-rejeu, coûts et états, pas seulement un nombre de paiements. Un audit
intégral périodique devra comparer exactement historique, cumuls et racine. Aucune crypto maison.

Mais une chaîne stockée dans la même base n'empêche pas sa restauration. Remplacer maintenant le
contrôle intégral par des seuls deltas et un audit occasionnel permettrait à une restauration partielle
entre deux audits de rester invisible avant une nouvelle dépense. Nous ne faisons PAS ce remplacement.
Il nécessite un stockage authentifié/merklisé ou un composant de confiance prouvant qu'aucune page ne
peut être remplacée entre contrôles, puis des preuves de crash, rollback, copies et journal complet.
Cette optimisation est donc différée, plutôt que d'affaiblir les garanties pour obtenir un benchmark.

## Lots matériels : contraintes de conception, aucun lot activé

Un compteur NV lent ne doit pas être incrémenté aveuglément pour suivre un débit mesuré en simulation.
Une future racine pourrait ancrer un ensemble IMMUTABLE d'intentions, débité intégralement sur les trois
niveaux avant toute diffusion. La preuve devra empêcher une seconde exécution d'un membre du lot et
une reprise des crédits après snapshot de la mémoire ou de SQLite. Un simple « crédit restant du lot »
local, même pré-réservé, peut être rejoué après restauration : ce n'est pas une optimisation sûre.
Les restes incertains restent consommés ; aucun remboursement automatique. Si le signataire ou la
racine n'offre pas de preuve anti-rejeu par intention, les lots restent désactivés. Aucune cadence ou
endurance du TPM de ce poste n'a été mesurée, aucun index n'a été écrit et aucun lot n'est implémenté.

## Reproduction

```sh
npm ci --ignore-scripts
npm run check
npm run test:adversarial
npm run benchmark -- 5000
npm run admin -- verify-accounting <state-dir>
```

Les tests conservent les 86 cas antérieurs ; nouveaux cas de cache, migration v3, panne au milieu
d'une mise à jour et schéma modifié, en plus des restaurations/crashs/concurrences existants.
Le benchmark utilise le backend concret de test, absent du gateway, et n'inclut aucune écriture TPM.
Sa mesure de fin doit confirmer les coûts exacts et la réconciliation. Le chiffrement reste distinct.
