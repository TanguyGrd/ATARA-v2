# Déploiement de référence isolé — simulation seulement

Le profil supporté pour un agent capable d'exécuter du code est `deploy/compose.yaml`.
Ne donner à cet agent ni le shell du propriétaire, ni l'accès à Docker/WSL, ni le dépôt hôte,
ni les volumes d'état. Un agent sous le compte propriétaire reste capable de contourner
la confirmation : aucun test ni marqueur d'environnement ne transforme ce compte en sandbox.

```sh
docker compose -f deploy/compose.yaml up --build -d
# Administration depuis le terminal humain uniquement :
docker compose -f deploy/compose.yaml exec gateway node apps/local-gateway/src/admin.ts ...
# Test destructif UNIQUEMENT sur volumes jetables dédiés (projet atara-security-test) :
node scripts/test-isolation.mjs
```

| Composant | UID:GID | Accès |
| --- | --- | --- |
| Propriétaire/gateway | 10001:10003 | code `/opt/atara` 0700, état `/var/lib/atara` 0700, SQLite 0600 |
| Agent non fiable | 10002:10003 | image sans code propriétaire, volume transport seul, monté en lecture seule |
| Transport partagé | groupe 10003 | répertoire 0750, socket 0660 ; le groupe ne peut pas créer/remplacer de fichier |

Les deux services ont des espaces de processus distincts, aucun réseau, aucune capacité
Linux, `no-new-privileges`, une racine en lecture seule et des limites mémoire/processus.
Aucun socket Docker ni chemin hôte n'est monté. Le seul canal applicatif est HTTP sur
socket Unix authentifié par un jeton d'agent. L'administration n'a aucune route HTTP.
L'image est figée au digest du manifeste Node 24.22.1 observé pendant cette livraison.
Le noyau, Docker et le terminal humain restent dans la base de confiance.

L'agent fourni est un processus inerte de référence. Pour brancher un exécuteur d'agent,
construire une image séparée conservant ces restrictions ; ne jamais monter l'arbre
source, un coffre de clés, le home du propriétaire ou le volume `state`. Le jeton Bearer
est sa seule capacité applicative. Il ne doit pas entrer dans le contexte d'un fournisseur IA.
Le test transmet un jeton fictif via un fichier de transport 0640 pour le test uniquement ;
ce fichier n'est pas créé par le démarrage normal du profil. Les vrais secrets propriétaires
et les clés de portefeuille n'ont aucune place dans ce canal.

La revue humaine doit lire les octets exacts d'une demande copiée vers un fichier appartenant
au propriétaire, puis lancer `inspect` et `approve` dans le conteneur gateway. Ne pas approuver
un chemin modifiable par l'agent ; vérifier destinataire, coût avec frais, agent, permission,
expiration et condensat. Aucun mécanisme ne peut prouver que l'humain a réellement lu les champs.
Ne pas automatiser cette CLI dans les outils de l'agent. Root et les membres du groupe Docker
ont des pouvoirs propriétaires et ne doivent jamais être donnés à un agent.

Le marqueur `ATARA_AGENT_SANDBOX`, s'il est présent même avec valeur `0`, fait refuser les
entrées propriétaire. C'est une garde contre les erreurs de lancement, pas une frontière.
Le test supprime ce marqueur, tente lecture/écriture de l'état et exécution de la CLI, puis
vérifie `403 HUMAN_APPROVAL_REQUIRED` par le vrai socket. Une action propriétaire indépendante
approuve ensuite la demande exacte et permet le `201` simulé. Les volumes de test sont supprimés.

À l'arrêt normal, le serveur retire son socket. Après arrêt brutal, un socket résiduel bloque
le redémarrage : vérifier qu'aucun processus ne l'utilise avant de le retirer côté propriétaire.
Ne pas supprimer le volume d'état pour résoudre un problème de socket ou de plafond.
Un volume Docker local n'est pas chiffré par ce profil. N'utiliser que des données fictives.

Référence : [spécification Compose officielle](https://docs.docker.com/reference/compose-file/).
