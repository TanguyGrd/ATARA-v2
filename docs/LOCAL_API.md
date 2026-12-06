# API locale et administration

> Après PR #6 : [diagnostic/qualification non acquise](ROOT_QUALIFICATION.md) et
> [compteurs transactionnels](INCREMENTAL_ACCOUNTING.md). Production toujours bloquée,
> aucun TPM enrôlé ni chiffrement actif. Les rapports antérieurs décrivent leur propre snapshot.

> État courant CA-01/CA-02 : plafonds partagés implémentés ; exécution et approbation du gateway
> bloquées faute de témoin non restaurable qualifié. Les exemples de paiement positifs sont des
> simulations de test. Voir [CA01](CA01_SHARED_LIMITS.md) et [CA02](CA02_ROLLBACK_DESIGN.md).

## Frontière de confiance

Le propriétaire utilise la CLI. L’agent utilise seulement deux routes HTTP sur un socket Unix privé. Il n’existe aucune route d’approbation, création/révocation de permissions, export de clé, signature libre ou RPC arbitraire. Aucun fournisseur IA ni clé OpenAI n’est nécessaire.

Le client de confiance attache le jeton en dehors du prompt du modèle. Ne pas donner au modèle les commandes d’administration ni un terminal capable de lire la base. La démonstration directe reste un test local ; utiliser le [profil isolé](ISOLATED_DEPLOYMENT.md) pour tout agent capable d’exécuter du code.

## Préparation manuelle

```sh
# Créer un jeton dans un fichier neuf 0600 ; aucun secret affiché.
npm run admin -- create-agent .state agent-example .state/agent-example.token
npm run admin -- set-agent-limit .state agent-example 2200

# Générer des fichiers fictifs datés ; demande valable 120 secondes.
npm run example
npm run admin -- install-policy .state work/example-policy.json
npm run admin -- inspect work/example-request.json

# Après lecture humaine du destinataire, montant, frais, agent et expiration :
npm run admin -- approve .state work/example-request.json CONDENSAT_REVU

# Démarrer dans un autre terminal ; aucun port réseau n'est ouvert.
ATARA_STATE_DIR=.state ATARA_SOCKET_DIR=.state/ipc npm start
```

`CONDENSAT_REVU` est le `reviewedDigest` exact affiché par `inspect`. Ce n’est pas une clé ni un jeton. Ne pas automatiser son approbation par le modèle. La politique d’exemple impose une confirmation pour chaque paiement. Un fichier d’exemple existant n’est jamais écrasé : utiliser de nouvelles demandes et un nouvel identifiant d’intention pour de nouveaux paiements, en gardant les anciennes preuves.

Ne pas déposer de jeton dans la ligne de commande `curl` ou dans les logs. Le client agent peut lire son fichier de capacité dans un contexte de confiance et attacher le header Bearer. `npm run demo` montre le flux complet sans exposer de jeton.

Les chemins d’état doivent être locaux, détenus par le propriétaire, sans liens symboliques et sans accès groupe/autres. Un socket préexistant fait échouer le démarrage. Après un arrêt brutal, le propriétaire doit vérifier l’absence de processus actif avant de retirer un socket devenu orphelin ; la base ne doit pas être effacée.

## Demande de paiement

`POST /v1/payments`, `Authorization: Bearer <jeton>`, `Content-Type: application/json`, sans `Origin` ou `Sec-Fetch-Site`.

```json
{
  "version": 1,
  "requestId": "request-example-001",
  "paymentId": "invoice-example-001",
  "policyId": "policy-example",
  "agentId": "agent-example",
  "nonce": "unique-random-nonce-example-001",
  "network": "monero-stagenet",
  "asset": "XMR",
  "recipient": "mock:merchant",
  "amountAtomic": "1000",
  "maxFeeAtomic": "100",
  "createdAt": 1794139200000,
  "expiresAt": 1794139320000
}
```

Les dates ci-dessus sont illustratives, pas des dates à réutiliser. Générer la demande avec l’heure courante. Aucun champ supplémentaire n’est accepté. La fenêtre doit durer au maximum 120 secondes et inclure le temps courant. Les identifiants font 8 à 80 caractères ASCII alphanumériques, `_` ou `-` ; le nonce en fait 16 à 96. Le destinataire est un alias `mock:` limité à 64 caractères après le préfixe. Aucun mémo ou donnée de commerçant n’est accepté.

`1 XMR = 1 000 000 000 000` unités atomiques. Montants et frais sont des chaînes entières canoniques, jamais des nombres JSON ou flottants. Le montant doit être positif ; les frais peuvent être nuls ; leur somme doit tenir dans un uint64. L’API utilise le maximum des frais pour consommer le budget, même si le simulateur ne facture rien.

Succès `201` :

```json
{
  "requestId": "request-example-001",
  "status": "completed",
  "reference": "mock:request-example-001",
  "mode": "simulation"
}
```

`completed` signifie uniquement que l’adaptateur simulé a répondu. Ce n’est pas une confirmation de chaîne.

## Consultation et refus

`GET /v1/payments/<requestId>` utilise le même jeton. Seul l’agent propriétaire de la demande voit son statut ; les autres obtiennent 404. Les réponses portent `Cache-Control: no-store`.

| HTTP | Codes principaux | Conséquence |
| --- | --- | --- |
| 400 | `INVALID_SCHEMA`, `INVALID_AMOUNT`, `INVALID_JSON`, `INVALID_REQUEST_WINDOW`, `UNSUPPORTED_NETWORK_OR_ASSET` | Aucun appel adaptateur |
| 401 | `UNAUTHENTICATED` | Jeton absent, invalide, inconnu ou révoqué |
| 403 | `POLICY_INACTIVE`, `POLICY_REVOKED`, `AGENT_BINDING_MISMATCH`, `POLICY_BINDING_MISMATCH`, `RECIPIENT_DENIED` | Aucun paiement autorisé |
| 403 | `PER_PAYMENT_LIMIT`, `DAILY_LIMIT`, `TOTAL_LIMIT`, `HUMAN_APPROVAL_REQUIRED`, `REQUEST_INACTIVE` | Refus déterministe ; une confirmation n’outrepasse pas les plafonds |
| 409 | `DUPLICATE_PAYMENT` | Demande, intention ou nonce déjà réservé ; lire le statut original |
| 413 / 415 | `BODY_TOO_LARGE`, `UNSUPPORTED_CONTENT_TYPE` | Corps limité à 8 KiB et JSON non compressé |
| 503 | `CLOCK_REGRESSION`, `PAYMENT_OUTCOME_UNKNOWN`, `SERVICE_UNAVAILABLE` | Refus ; jamais de nouvelle tentative automatique de paiement après issue inconnue |

Une réponse `SERVICE_UNAVAILABLE` due à un échec de stockage peut survenir après une réservation. Toujours consulter l’état existant avant toute décision propriétaire ; ne pas contourner le refus en créant un nouvel identifiant.

## Révocation et portée

```sh
npm run admin -- revoke-policy .state policy-example
npm run admin -- revoke-agent .state agent-example
```

Les permissions sont insérées une fois puis révocables ; un identifiant existant ne peut pas être réinstallé pour changer ou remettre à zéro ses plafonds. Le jeton d’agent n’a pas actuellement de date d’expiration propre : les permissions de paiement expirent, et le jeton peut être révoqué. La rotation requiert un nouvel identifiant d’agent et un consentement propriétaire sur de nouvelles permissions. La lecture de ses statuts reste possible avec un jeton actif après expiration d’une permission.

Les plafonds sont propres à une permission, pas à tout le portefeuille. La révocation ne retire pas une opération déjà réservée. Aucun endpoint réseau distant, TLS, HMAC de requêtes spécifique, mécanisme de délégation de jeton ou effacement du journal n’est proposé dans cette version.

## Administration ajoutée après audit

Utiliser ces commandes dans le terminal propriétaire du profil [isolé](ISOLATED_DEPLOYMENT.md),
jamais dans l'exécuteur agent. Le mode direct npm est réservé aux tests avec données fictives.

```sh
npm run admin -- set-agent-limit <state-dir> <agent-id> <max-total-atomic>
npm run admin -- exposure <state-dir> <agent-id>
```

L'absence de plafond bloque avec `AGENT_LIMIT_REQUIRED`. `0` gèle les nouveaux paiements.
Le plafond est une limite de coût à vie de cet agent, frais maximum réservés inclus ; les
plafonds par permission continuent à s'appliquer. `AGENT_TOTAL_LIMIT` signifie que la somme
de toutes les dépenses/réservations et du nouveau coût excède ce plafond. `reserved`, `unknown`
et `completed` comptent, y compris sur permissions révoquées/expirées. Aucune limite commune
entre agents distincts n'est encore implémentée. Seul le propriétaire peut modifier le plafond ;
le baisser sous l'usage existant bloque la suite, le relever ne remet pas le compteur à zéro.
L'approbation humaine ne réserve pas de budget et ne dispense jamais d'une nouvelle vérification
atomique au paiement. La première réservation concurrente peut donc rendre une autre approbation
inutilisable. Les doublons d'approbation en attente donnent `APPROVAL_ALREADY_PENDING` (409).

`exposure` retourne des chaînes entières : `maxPossible` est la somme nominale des plafonds des
permissions actives/non révoquées, `spentTotal` leur usage, `globalLimit` le plafond agent (ou null),
`reservedAndSpent` l'usage à vie de toutes ses permissions. Une somme nominale de 2000 n'autorise
pas 2000 si le plafond global vaut 1000. Aucun de ces champs n'est exposé via HTTP.

Migration additive vers schéma 2 : les historiques/identifiants sont conservés, les anciens agents
n'ont pas de plafond implicite. Les anciens binaires (schéma 1) refusent ce registre mis à niveau.
Faire une sauvegarde cohérente propriétaire avant migration ; ne pas revenir à une copie antérieure
pour réactiver un budget. Node hors `>=24.22.1 <25` est refusé à l'installation et aux entrées CLI.

Pour les paiements incertains, suivre [UNKNOWN_RECONCILIATION.md](UNKNOWN_RECONCILIATION.md).

## Révision CA-01 / CA-02 — état courant

Les instructions d'approbation et de démarrage direct précédentes décrivent la livraison antérieure.
Le gateway exige désormais UID 10001 / GID 10003 et reste bloqué faute de témoin qualifié ; aucune
configuration CLI ou variable d'environnement ne permet de le débloquer. Les seules exécutions de
paiements de cette livraison ont lieu dans les simulations explicitement injectées des tests/démo.
Pour les nouvelles commandes propriétaire, limites partagées et migration schéma 3, voir
[CA01_SHARED_LIMITS.md](CA01_SHARED_LIMITS.md). Pour le gel et la réconciliation, voir
[CA02_ROLLBACK_DESIGN.md](CA02_ROLLBACK_DESIGN.md). L'API agent conserve sa liste fermée de champs.
