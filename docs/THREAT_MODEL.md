# Modèle de menaces

> État courant CA-01/CA-02 : plafonds partagés implémentés ; exécution et approbation du gateway
> bloquées faute de témoin non restaurable qualifié. Les exemples de paiement positifs sont des
> simulations de test. Voir [CA01](CA01_SHARED_LIMITS.md) et [CA02](CA02_ROLLBACK_DESIGN.md).

## Périmètre, actifs et hypothèses

Les actifs actuels sont les permissions locales, jetons d’agents, budgets, confirmations et preuves anti-rejeu. Tous les paiements sont fictifs. Le futur portefeuille ajoutera des secrets et un pouvoir de signature qui ne sont pas présents ici.

L’agent peut envoyer des requêtes malveillantes, être victime d’une injection de prompt, divulguer son jeton ou répéter des appels. Il ne dispose pas d’un terminal du propriétaire, de son accès fichiers ni des commandes d’administration. Le propriétaire, l’OS, Node, SQLite, les fichiers du programme et le stockage local sont supposés de confiance. Le journal n’est ni effacé ni restauré à une version antérieure. Aucun partage réseau du fichier SQLite.

Un agent exécutant du code sous le même compte OS que la CLI sort de ce modèle : il pourrait créer une permission, lire les jetons ou modifier la base. Le socket privé et Bearer ne corrigent pas ce problème. L’administration est isolée de l’agent dans le profil [Compose](ISOLATED_DEPLOYMENT.md) livré et testé. Le signataire futur reste à isoler séparément.

## Cas distinct du Lab web

Dans le simulateur, une panne d’écriture ne doit laisser ni dépense fictive, ni décision,
ni révocation visible qui disparaîtrait au redémarrage. Les [tests HTTP](../experiments/atara-mvp/test/mvp.test.mjs)
forcent un échec du renommage et un changement de permission pendant la lecture de la requête.
Le [test du stockage](../experiments/atara-mvp/test/state-store.test.mjs) interrompt une mutation
pendant une lecture et une écriture concurrentes.

La garantie suppose une seule instance et un système de fichiers local de confiance avec renommage atomique.
Une révocation en erreur laisse l’autorisation précédente en vigueur. Arrêter le simulateur en cas
de doute. Ni verrou interprocessus, ni chiffrement du journal, ni protection contre une restauration
ou une coupure électrique. Une interruption brutale peut laisser un fichier temporaire privé.

## Menaces et contrôles vérifiés

| Menace | Contrôle actuel | Preuve automatisée / limite |
| --- | --- | --- |
| Agent modifie montant, destinataire ou réseau | Schéma exact, liste autorisée, contrôle réseau/actif, plafonds incluant frais | `protocol.test.ts`, `payments.test.ts` ; destinations fictives seulement |
| Agent affirme avoir reçu une approbation | Champ supplémentaire refusé ; approbation hors API, condensat exact | Tests de `humanApproved` et de mutation après approbation |
| Jeton d’un autre agent | Jeton lié à l’agent puis permission liée au même agent | Tests de liaison et de lecture du statut |
| Permission expirée ou révoquée | Vérification dans la transaction de réservation | Tests des dates limites et révocations ; réservation déjà commencée non annulée |
| Réutilisation demande/nonce/intention | Unicité globale durable | Tests séparés des trois identifiants et rejeu HTTP |
| Course sur le budget | Lecture + décision + réservation sous verrou d’écriture | Test de six processus indépendants : une réservation, cinq refus |
| Crash après décision | Réservation durable avant adaptateur ; aucune reprise | Test avec sortie brutale d’un processus enfant |
| Réponse perdue ou adaptateur défaillant | État inconnu et budget conservé | Test d’erreur après invocation ; pas de garantie exactement une fois |
| Mutation d’objet pendant une attente async | Copie figée de tous les champs primitifs | Test avec adaptateur suspendu puis mutation de l’objet appelant |
| Régression de l’horloge | Plus grand temps observé conservé | Test d’expiration suivie d’un retour en arrière ; pas de défense contre restauration disque |
| Entrées invalides / très grandes | Schéma strict, taille corps 8 KiB, entêtes 4 KiB | Tests JSON, types, encodage, tailles, limites uint64 |
| Appel navigateur / exposition réseau | Socket Unix seul, refus Origin/Sec-Fetch, Bearer obligatoire | Tests sur le vrai transport local, aucune écoute TCP |
| Lecture accidentelle des fichiers par un autre compte | Répertoires `0700`, fichiers/socket `0600`, refus symlinks et hardlinks pour la base | Tests de modes et symlinks ; ne protège pas root ou le même UID |
| Fuite par erreur ou logs applicatifs | Codes d’erreur constants, pas de corps/headers/token dans les événements | Tests des réponses ; événements de démarrage/arrêt à champs fixes |

## Risques ouverts

1. **Stockage en clair.** Montants, horaires, pseudonymes et permissions sont lisibles par le propriétaire de la base et dans une copie du disque. Chiffrement authentifié du stockage par composant éprouvé et gestion OS des secrets à définir avant données réelles.
2. **Déploiement hors profil et pouvoirs privilégiés.** Le profil Compose sépare désormais techniquement l’agent de l’administration. Un programme exécuté hors de ce profil avec les droits du propriétaire peut encore contourner toutes les règles locales. Ne pas donner ces droits ou le contrôle de Docker au modèle. Le signataire et son protocole contraint restent à concevoir.
3. **Compromission du runtime.** Aucun mécanisme ne protège d’une modification du code, d’une dépendance runtime compromise, d’un débogueur privilégié ou d’une base modifiée par son propriétaire.
4. **Restauration, clonage ou suppression du journal.** Les garanties anti-rejeu et plafonds ne traversent pas deux bases divergentes. Anti-retour arrière et sauvegardes chiffrées restent à traiter ; aucune commande de remise à zéro n’est fournie.
5. **Disponibilité.** Une réservation abandonnée bloque du budget. Nombre de connexions et tailles sont bornés, mais il n’existe ni quota durable du nombre de demandes, ni mécanisme d’expiration du journal. Un agent autorisé peut épuiser son propre budget ou le disque avec des données valides. Pas de résistance démontrée au déni de service prolongé.
6. **Identifiants d’intention mensongers.** Deux demandes pour la même facture avec des `paymentId` différents peuvent être considérées comme deux intentions. L’agent ne peut pas dépasser son budget, mais l’unicité sémantique nécessite à terme des factures authentifiées et une décision propriétaire.
7. **Fuite au fournisseur IA.** Aucune API IA n’est appelée ici. Le client ne doit transmettre au modèle que le minimum nécessaire ; un jeton injecté dans un prompt peut être exfiltré. Un outil local détenu par l’utilisateur devrait attacher le jeton en dehors du contexte du modèle.
8. **Montants et frais réels inconnus.** Le simulateur ne valide ni solde, ni frais de réseau, ni adresse Monero, ni construction/diffusion de transaction. Le futur signataire devra lier les valeurs effectives au consentement et vérifier le réseau.
9. **Corrélation réseau et commerçante future.** IP, horaires, nœud RPC, DNS, commandes et factures peuvent identifier les parties même si le protocole protège les données de chaîne. Aucun Tor, nœud Monero ou test d’observation réseau n’a été configuré.
10. **Clés de lecture.** Une view key Monero reste sensible ; elle ne doit pas être donnée par défaut à ATARA, au modèle ou à un opérateur RPC. Le modèle de divulgation sélective reste à étudier.

## Critères avant portefeuille stagenet

Revue indépendante des autorisations, du journal, de l’administration et des erreurs ; correction des constats bloquants ; décision documentée sur le chiffrement et la séparation des privilèges ; vérification des distributions Monero ; tests avec faux RPC puis environnement stagenet isolé et secrets exclusivement de test. Le branchement d’un portefeuille reste interdit tant que cette revue n’est pas terminée.

## Révision après SA-01 à SA-04

Le profil conteneur impose la séparation agent/propriétaire ; le PoC 01 exécuté sans cette séparation reste un contrôle négatif exploitable. Les limites globales par agent sont obligatoires et transactionnelles : elles incluent toutes les permissions et tous les états, sans libération sur révocation ou expiration. Le plafond portefeuille partagé et le plafond destinataire canonique sont désormais appliqués.

## CA-02 : politique effective de blocage

Aucun fournisseur non restaurable n'est qualifié. Le gateway bloque donc tous les paiements ; les
preuves du protocole anti-retour-arrière utilisent un modèle de témoin de test explicitement nommé.
Restaurer ensemble ce modèle et SQLite reste indétectable : ce contrôle négatif est exécuté, pas caché.
Le chiffrement ne résout pas la fraîcheur. Voir [CA02_ROLLBACK_DESIGN.md](CA02_ROLLBACK_DESIGN.md) pour
les conditions d'une future autorité, les crashs, copies, restaurations partielles et la réconciliation.
Le gateway ne contient ni modèle de témoin ni moyen d'activation par l'agent. Les administrateurs/OS
privilégiés restent de confiance ; un contrôle d'UID n'est pas une attestation du profil Docker.
