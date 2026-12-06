# Décision de confidentialité locale — avant données réelles

État livré : SQLite en clair, tests sur données fictives uniquement. Aucun signataire,
portefeuille, clé privée ni connexion Monero n'existe dans cette correction. Le PoC 05
reste un contrôle de cette limite, pas un test que nous prétendons avoir rendu négatif.

## Stockage et gestion de clés proposées

1. Protéger le disque/volume et le swap avec le chiffrement standard de l'OS (BitLocker/LUKS
   suivant la cible), avec récupération détenue par le propriétaire. Cela protège un disque
   éteint ; cela ne sépare pas les processus d'une session déverrouillée.
2. Évaluer un binding SQLCipher maintenu et compatible avec le runtime imposé pour chiffrer
   la base et ses journaux. Le `node:sqlite` actuel ne devient pas SQLCipher avec un simple
   `PRAGMA key` : ne jamais accepter un pragma ignoré comme preuve de chiffrement.
   SQLCipher fournit un chiffrement de pages et une vérification d'intégrité éprouvés ;
   ne pas écrire d'algorithme, format cryptographique ou dérivation maison.
3. Une clé de base aléatoire proviendra de l'API cryptographique standard du système et
   sera enveloppée par un coffre OS, délivrée au seul service d'état après déverrouillage
   propriétaire. Aucun secret dans argv, `.env`, dépôt, logs, image Docker, fichier voisin
   de la base ou volume transport. Ne pas confondre keyring partagé et identité de service.
   Le choix précis du binding/coffre et les licences restent à valider avant implémentation.
4. Séparer la clé de base des clés de dépense et de vue du futur portefeuille. Le futur
   signataire devra avoir une troisième identité OS et revalider l'intention autorisée.
   L'agent et le fournisseur du modèle ne recevront ni clé, ni seed, ni solde, historique,
   correspondance alias/adresse, identifiant de transaction réel ou réponse RPC brute.
5. Chiffrer les sauvegardes avec un outil maintenu et une clé distincte récupérable hors
   ligne. Vérifier copie/restauration après checkpoint cohérent ; inclure journaux, snapshots,
   crash dumps, swap et copies temporaires dans le périmètre. Une rotation et une restauration
   devront être testées avant déploiement. Le chiffrement ne résout pas le retour arrière :
   une ancienne base peut réactiver un budget ou un identifiant déjà dépensé.

SQLCipher ne protège pas contre le service légitime compromis pendant que sa clé est chargée,
root, un débogueur privilégié ou une lecture mémoire autorisée. L'isolation de l'agent reste
obligatoire avec ou sans chiffrement.

## Migration et critères vérifiables

Faire la migration arrêtée, depuis un snapshot cohérent, vers une nouvelle base chiffrée.
Vérifier schéma, montants exacts, plafonds, révocations, approbations, horloge et anti-rejeu avant
bascule atomique. Conserver les budgets et les états `reserved`/`unknown` ; ne jamais purger
l'historique financier pour gagner en confidentialité sans un remplacement durable anti-rejeu
et des compteurs cumulatifs fiables. Ne pas promettre l'effacement physique sur SSD/snapshots.

Tests requis : mauvaise clé/absence de clé/corruption échouent sans repli en clair ; toutes les
pages et journaux sont illisibles sans clé ; aucun fichier temporaire/log ne contient de secret ;
rotation et restauration fonctionnent ; l'agent ne peut pas ouvrir le coffre, la mémoire du
service ou le portefeuille ; la concurrence et les crashs conservent les réservations.
Le chiffrement effectif et l'anti-retour arrière restent des conditions avant données réelles.

## Corrélation et métadonnées

Le registre actuel relie agent, permission, coût et horodatage ; les politiques donnent les
alias de destinataires. Les identifiants pseudonymes ne garantissent pas l'anonymat. Préférer
des identifiants opaques, garder les associations hors des outils d'agent, interdire corps de
requêtes/jetons dans les logs et exclure l'état des synchronisations cloud. Définir une rétention
sans affaiblir les compteurs et le rejeu. Les traces CI contiennent uniquement des fixtures.

Une future transaction peut être corrélée par heure, montant, facture, marchand, nœud distant,
adresse IP ou compte fournisseur IA. Monero ne masque pas ces métadonnées applicatives et réseau.
Évaluer séparément nœud contrôlé, transport réseau privé, sous-adresses et séparation des contextes
au moment de l'intégration ; Tor et le chiffrement local ne garantissent pas l'anonymat.
Ne publier ni soldes/historique ni exposition agrégée sur l'API agent : la commande `exposure`
reste propriétaire. Aucun nœud/RPC Monero n'a été contacté pour cette évaluation.

Sources primaires consultées le 9 novembre 2026 : [conception SQLCipher](https://www.zetetic.net/sqlcipher/design/),
[gestion des clés SQLCipher](https://www.zetetic.net/sqlcipher/database-key-material/).

## Préparation exécutable après CA-01 / CA-02

`packages/privacy-infrastructure/src/sqlcipher-readiness.ts` refuse effectivement le backend
`node:sqlite` courant : celui-ci ignore `PRAGMA cipher_version` et ne devient pas chiffré parce
qu'un paramètre « encryption=true » est déclaré. Les tests vérifient ce refus. Cette sonde n'est
pas une implémentation du chiffrement et une version SQLCipher annoncée ne prouve pas qu'une
base a reçu une clé. Aucun binding SQLCipher ni coffre OS n'a été qualifié ou connecté ici.

Prochaine étape séparée : choisir un binding natif maintenu, conserver la clé dans une identité
OS propriétaire distincte des agents, ouvrir une nouvelle base chiffrée avec la clé avant tout
accès aux pages, vérifier `cipher_integrity_check` et l'échec avec mauvaise clé/absence de clé,
puis effectuer la migration arrêtée avec budgets et anti-rejeu inchangés. Tester aussi les
journaux, fichiers temporaires, sauvegardes et restaurations partielles. Ne jamais rétrograder
automatiquement vers SQLite en clair. La clé ne sera fournie ni via argv/env ni via le socket agent.
Aucune cryptographie, dérivation de clé ou enveloppe de chiffrement maison ne sera ajoutée.

Un coffre OS ne constitue pas un témoin de fraîcheur ; une base chiffrée ancienne peut encore
ressusciter un budget. Voir [CA02_ROLLBACK_DESIGN.md](CA02_ROLLBACK_DESIGN.md).

Les schémas actuels exigent seulement des identifiants opaques et des alias simulés, aucun nom,
email ou document d'identité civile. ATARA n'ajoute pas d'identification pour des fonctions pouvant
fonctionner sans elle ; les obligations éventuelles d'une future intégration relèvent d'une
évaluation distincte. Le besoin de confidentialité ne doit pas être présenté comme une garantie
d'anonymat : identifiants, destinataires, coûts et horaires permettent des corrélations.

Le journal financier est actuellement conservé pour les plafonds et l'anti-rejeu. Il ne doit pas
être purgé arbitrairement. Une future politique de rétention devra préserver des compteurs et
preuves anti-rejeu durables. Les logs opérationnels restent des événements fixes ; ni clés,
jetons, corps de requêtes, empreintes du témoin, soldes ni données de portefeuille n'y figurent.
Le démarrage livré affiche `gateway_started_blocked`, ce qui indique l'état bloqué sans publier
l'historique ou les limites. Les traces des PoC contiennent uniquement des données fictives.

Référence complémentaire : [API officielle SQLCipher](https://www.zetetic.net/sqlcipher/sqlcipher-api/).
