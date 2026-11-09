# Corrections de sécurité — 9 novembre 2026

## Projet vérifié avant modification

Dossier initial `C:\Users\tangu\ATARAv2` vide et sans Git. Projet récupéré dans son sous-dossier
`ATARA-v2`, distant `https://github.com/TanguyGrd/ATARA-v2.git`, dépôt privé confirmé par le connecteur.
Le clonage Git HTTPS sans identifiants locaux n'était pas possible. Les fichiers et le commit signé
ont été récupérés via GitHub ; `git write-tree` a reproduit exactement l'arbre `33a50ab0...` du commit
`892e51887480be01fa96fca13df09c4069edad0b`. L'objet commit original a été vérifié par son SHA Git.
Le checkout est une récupération partielle de l'historique ; un clone GitHub authentifié complet
reste la méthode recommandée pour récupérer tous les ancêtres. Aucun fichier de V1 n'a été modifié.

Branches distantes lues : `main`, `dev/local-payment-foundation`, `claude/gifted-ride-1xn44x`.
Nouvelle branche : `fix/security-agent-isolation-global-caps`, depuis le commit d'audit de la PR #2.
Les cinq documents demandés et les cinq scripts adversariaux ont été lus. Le dossier `security-audit/`
reste inchangé comme preuve historique. La nouvelle PR vise `dev/local-payment-foundation` ; elle
inclut l'audit existant et les corrections, sans fusion automatique de la PR #2 ou vers `main`.

## Modifications livrées

- SA-01 : images gateway et agent distinctes, UID 10001/10002, seuls socket et groupe de transport
  partagés ; état/code propriétaire absents de l'agent. Pas de réseau, capabilities ou Docker socket.
  Test sur l'artefact réel avec suppression du marqueur d'environnement et tentative SQLite directe.
- SA-02 : plafond global propriétaire obligatoire par agent, vérifié sous `BEGIN IMMEDIATE` avec
  l'insertion de réservation. Toutes permissions et tous états comptent, y compris frais, révocation,
  expiration et crash. Zéro bloque, absence de plafond bloque. Commandes `set-agent-limit` et `exposure`.
- Schéma 2 : migration additive, historique conservé, pas de plafond implicite pour les anciens agents ;
  le binaire schéma 1 refuse le registre migré. Ne jamais restaurer une ancienne copie pour libérer du budget.
- SA-03 : `engine-strict`, garde de version issue de `package.json`, chargement différé de l'application
  après garde, contrôle aussi dans la bibliothèque de stockage et les entrées internes.
- SA-04 : conflit d'approbation traité précisément avec `ON CONFLICT(digest) DO NOTHING` et
  `PaymentError: APPROVAL_ALREADY_PENDING` (409), sans masquer les autres erreurs de stockage.
- Confidentialité : plan SQLCipher/coffre OS/volumes et sauvegardes, sans cryptographie maison et sans
  prétendre que SQLite est déjà chiffré. Procédure explicite pour les paiements incertains.
- CI : Ubuntu 24.04, Node épinglé, actions épinglées par SHA, permission `contents: read`, sans secrets,
  vérification TypeScript/tests/démo/PoC/dépendances, isolation Docker et refus Node 22/24.22.0/25.

## Vérifications exécutées localement

| Vérification | Résultat observé |
| --- | --- |
| Node 24.22.1, installation verrouillée sans scripts | réussite, 3 dépendances dev, SHA-256 de l'archive Node vérifié |
| `npm run check` en conteneur Linux | TypeScript strict et **62/62 tests**, 0 échec, 0 ignoré |
| Préservation des 51 tests d'origine | quatre fichiers `.test.ts` inchangés ; seul le setup commun reçoit un plafond explicite |
| Nouveaux tests | 11, dont concurrence de 12 processus entre permissions, migration v1, crash/unknown, uint64 et modes de transport |
| `npm run demo` | 403 sans confirmation → 201 simulé après approbation → 409 rejeu |
| `npm run test:adversarial` | cinq scénarios rejoués, limites explicites ci-dessous |
| `node scripts/test-isolation.mjs` | succès sur vrais conteneurs ; auto-approbation inaccessible, 403 puis 201 via action propriétaire séparée ; volumes jetables retirés |
| Node réel 22.23.4 | `npm ci` refuse EBADENGINE ; `check`, `admin` et démarrage direct refusent UNSUPPORTED_NODE_VERSION |
| Node système 24.13.0 | installation refusée EBADENGINE, runtime système inchangé |
| `npm audit --audit-level=low` | 0 vulnérabilité signalée |
| Diff et audit historiques | `git diff --check` réussi ; scripts/rapports Claude et quatre suites historiques inchangés |

La CI est configurée pour reproduire ces vérifications sur GitHub ; consulter ses checks réels dans
la PR, ne pas confondre configuration et exécution. Aucune garantie absolue n'est déduite de ces tests.

Les PoC originaux restent inchangés. Le harness injecte seulement le nouveau plafond explicite dans
des copies temporaires : PoC 01 reste exploitable SANS isolation (contrôle négatif), PoC 02 donne une
réservation et 24 rejets, PoC 03 bloque la seconde permission, PoC 04 donne l'erreur métier, PoC 05
confirme encore le registre en clair. Le blocage physique de PoC 01 est validé séparément avec le profil
livré, le vrai socket, les mêmes champs/digest et la tentative de CLI/SQLite depuis l'agent isolé.

## Risques et conditions restantes

SQLite, journaux et volumes restent non chiffrés. Le chiffrement et l'anti-retour arrière doivent
être implémentés et audités avant données réelles. Root, Docker, OS et gateway compromis restent
privilégiés ; l'agent ne doit jamais les contrôler. Pas de plafond portefeuille partagé entre agents,
quota durable du nombre de demandes, résolution/libération d'un `unknown`, signataire isolé ou
adaptateur Monero. Le balayage des historiques sous verrou nécessite une évaluation de charge.
La corrélation par montants, temps, destinataires et métadonnées réseau demeure un risque.

Tout stagenet reste désactivé en attente de la contre-revue indépendante et d'une décision explicite.
Aucun portefeuille/nœud/RPC Monero contacté, aucun fonds, clé privée réelle ou service payant créé,
aucune infrastructure de production changée et aucune fusion dans `main`.
