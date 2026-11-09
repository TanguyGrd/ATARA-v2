# Livraison — qualification de racine et contrat de témoin

## Conclusion matérielle

Aucune racine anti-restauration matérielle n'a été qualifiée. Le diagnostic réel Windows en lecture
seule renvoie `TBS_E_TPM_NOT_FOUND` (0x8028400F), WMI refuse l'accès et `tpmtool` échoue. WSL Ubuntu
ne démarre pas ; le conteneur isolé ne voit aucun TPM. AMD PSP seul ne permet pas de conclure.
Les capacités NV, version physique, permissions d'écriture, endurance et latence restent inconnues.
Aucun index provisionné/incrémenté, clé lue, BitLocker modifié, firmware changé ou appareil enrôlé.
Le rapport public et la sonde reproductible sont dans [ROOT_QUALIFICATION.md](ROOT_QUALIFICATION.md).

Le contrôle d'approbation automatique a ensuite été indisponible sur une relance de cette sonde,
à cause d'un quota d'usage. Cette relance n'a pas été exécutée et aucun autre chemin n'a été utilisé
pour la contourner. La livraison reprend les observations déjà obtenues et termine les travaux
non affectés. Une future enquête matérielle devra rétablir l'accès de lecture approprié ; aucune
écriture n'est autorisée par cette mission.

## Base et modifications

Branche `fix/witness-qualification-and-incremental-accounting`, depuis PR #6 `3b806035`.
Rapport PR #6, PoC 10/11 et moteur lus intégralement. Arbre Git de base `2f6023b7...` reproduit et
commit original signé vérifié. Les audits PR #2/#4/#6, corrections PR #3/#5 et onze PoC sont conservés.
Le dépôt privé est confirmé ; la récupération utilise le connecteur GitHub, l'authentification Git
HTTPS locale n'étant pas configurée. Aucune ancienne branche ni `main` n'est réécrite ou fusionnée.

- **PoC 10 corrigé** : production `PaymentStore` sans fournisseur injectable, rejet de tout deuxième
  argument avant SQLite ; enrôlement simulé impossible en production. Le moteur interne résout
  uniquement des sessions émises pour le backend concret de test, pas un port no-op ou label.
  Les identités logicielles ne sont jamais qualifiées d'attestation matérielle. Les tests/outils
  de simulation restent hors images. Aucun fournisseur de production qualifié n'existe.
- **Comptabilité schéma 4** : cumuls par portefeuille/agent/destinataire/permission/jour UTC dans la
  transaction de réservation, montants bigint/TEXT, mêmes coûts et mêmes trois niveaux. SAVEPOINT
  préservant l'atomicité même sur erreur métier tardive. Migrations 1/2/3 sans reset et réconciliation
  exacte en lecture seule `verify-accounting`, sans réparation automatique des caches courants.
- **Intégrité** : empreinte complète conservée, couvrant aussi le schéma/triggers et les nouveaux
  cumuls. Les chaînes incrémentales avec simple contrôle périodique et les crédits par lots ne sont
  PAS substitués sans preuve : ils pourraient affaiblir la détection immédiate d'une restauration.
- **Architecture** : processus de diagnostic, accord propriétaire, enrôlement et qualification
  indépendant décrit ; aucun faux statut « matériel qualifié ». Alternative auto-hébergée sur un
  second appareil évaluée avec ses propres limites de restauration ; aucun réseau local scanné.
  Compatibilité mobile étudiée sans supposer un compteur TPM accessible à chaque application.
- **Confidentialité** : aucune identité civile ou historique envoyé à un service tiers, aucune clé
  Windows/TPM lue ou déplacée, aucun nouveau service externe. SQLite reste non chiffré : chantier
  séparé et toujours bloquant avant données financières réelles.

## Tests et reproduction

95/95 tests locaux, aucun ignoré/annulé lors de la validation finale : 86 antérieurs conservés,
9 nouveaux. Refus no-op/faux labels/prototypes/ports directs, garde production avant ouverture,
comptabilité exacte et panne au milieu des cumuls, migration v3 et schéma modifié. Les restaurations,
crashs et courses inter-processus précédents restent verts. Onze PoC rejoués avec originaux inchangés :
PoC 10 refusé (`UNQUALIFIED_WITNESS`), PoC 11 plafond portefeuille valide ; limites des autres scénarios
et du témoin logiciel conservées comme contrôles négatifs explicites.

Une première passe avait 93 succès et un test annulé sur son délai de 10 s pendant une contention
I/O. La validation finale séquence les fichiers de tests (`--test-concurrency=1`) sans changer les
assertions ni supprimer la concurrence des scénarios à 6/12/20/25 processus. Résultat final 95/95.
TypeScript strict réussi. Démo simulée : 403→201→409. Une vérification Docker réelle avait confirmé
le blocage ; la CI vérifie en plus, sur le code final, l'indisponibilité de l'émission de sessions
sans les outils de test. Aucune mesure de performance d'écriture matérielle n'a été faite.

```sh
npm ci --ignore-scripts
npm run check
npm run demo
npm run test:adversarial
node scripts/test-isolation.mjs
npm run benchmark -- 5000
npm run admin -- verify-accounting <state-dir>
```

Sous Windows, utiliser les tests Linux du Dockerfile comme aux livraisons précédentes ; la sonde
TPM est Windows uniquement et ne requiert aucune écriture. Le benchmark CI 5000 mesure le moteur
simulé avec les empreintes intégrales et vérifie désormais aussi la réconciliation finale. Comparer
ses logs réels à la référence PR #6/PR #5 (~325 s / 15,4/s). Les résultats CI de cette branche sont
consultables dans sa PR ; ils ne constituent pas une qualification de TPM ni un débit financier réel.
Voir [INCREMENTAL_ACCOUNTING.md](INCREMENTAL_ACCOUNTING.md) pour les limites de cette optimisation.

## Risques et suite

Le coût global reste O(n) à cause des contrôles complets ; les cumuls accélèrent seulement le calcul
des plafonds. Racine réelle non enrôlée/non qualifiée, chiffrement absent, témoin logiciel restaurable,
signataire et récupération outillée encore manquants. Une session interne ou un typage ne résiste pas
à un propriétaire modifiant le code et ne remplace jamais une preuve de racine matérielle.

Gateway et approbations restent bloqués avec `ROLLBACK_PROTECTION_UNAVAILABLE`. Aucune connexion
Monero, même stagenet, aucun fonds ou clé réelle, aucune V1/production, aucune dépense ou service
payant créé. Passation : [ROOT_CLAUDE_HANDOFF.md](ROOT_CLAUDE_HANDOFF.md). Ne rien fusionner ou enrôler
automatiquement ; toute écriture matérielle future exige un accord propriétaire explicite séparé.
