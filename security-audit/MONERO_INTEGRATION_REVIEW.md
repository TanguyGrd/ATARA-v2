# Revue d'intégration Monero stagenet — recommandations techniques

**Aucun portefeuille, démon ou RPC Monero n'a été installé, démarré ou contacté pendant cet audit.** Ce document évalue et complète `docs/MONERO_STAGENET_PLAN.md` (Codex) à partir de la documentation officielle Monero et de recherches ciblées sur l'état de `monero-wallet-rpc` en 2025-2026. Il ne constitue pas une implémentation ni une autorisation de raccordement.

## 1. Évaluation du plan existant de Codex

`docs/MONERO_STAGENET_PLAN.md` est globalement solide et déjà aligné avec les bonnes pratiques officielles : stagenet pour le développement, aucune clé dans le gateway TypeScript, refus de mainnet/testnet, `validate_address` avec `nettype=stagenet` explicite, montants uint64 sans passer par `Number`, pas de proxy JSON-RPC générique. Cet audit ne contredit aucun de ces points. Les sections suivantes ajoutent des précisions techniques concrètes et un lien explicite avec les constats de `SECURITY_AUDIT.md`.

## 2. Le lien direct avec SA-01 : l'auto-approbation démontrée se transposerait tel quel à un vrai transfert

C'est le point le plus important de ce document. Le PoC `security-audit/adversarial/01-self-approval-bypass.ts` démontre qu'un agent co-localisé peut aujourd'hui s'auto-approuver un paiement *simulé*. **Rien dans l'architecture actuelle n'empêcherait le même contournement de s'appliquer à un vrai `transfer` Monero** une fois le pont RPC branché, puisque le point de défaillance (`admin.ts approve`, accessible à quiconque a accès OS au répertoire d'état) est en amont de l'adaptateur, pas à l'intérieur de lui. **REQ-01 (`CODEX_FIX_REQUESTS.md`) doit être résolue et vérifiée avant de connecter un `monero-wallet-rpc`, même en stagenet avec des fonds de test sans valeur**, car l'objectif de cette étape est justement de valider que la frontière d'autorisation humaine tient — la broadcaster sur un vrai réseau avant cette vérification ne ferait que déplacer un bug déjà connu vers un contexte plus difficile à auditer.

## 3. `monero-wallet-rpc` — recommandations concrètes

- **Mode restreint par défaut.** `monero-wallet-rpc` expose un drapeau `--restricted-rpc` qui limite l'interface aux commandes en lecture/consultation. Le pont de signature futur ne doit **jamais** démarrer le wallet RPC en mode non restreint sur une interface atteignable par le processus agent ou la passerelle de paiement — seul le composant de signature lui-même, avec sa propre identité OS distincte (déjà recommandé par Codex), doit avoir accès au mode complet.
- **Rapport non confirmé à surveiller, pas à ignorer.** Des rapports de 2026 non confirmés par une alerte officielle Monero évoquent un chemin `relay_tx` qui contournerait la protection `--restricted-rpc`. Non vérifié indépendamment ici — **ne pas s'appuyer sur `--restricted-rpc` comme unique frontière d'autorisation** ; le combiner systématiquement avec une authentification (`--rpc-login`) et une liaison réseau strictement locale.
- **Liaison réseau.** Le bind par défaut de `monero-wallet-rpc` est `127.0.0.1`. Le conserver explicitement et ne jamais le lier à `0.0.0.0` ni l'exposer derrière le socket ou le jeton de l'agent, conformément à ce que Codex demande déjà (« ne doit être joignable ni par l'agent ni par le transport agent »).
- **Portefeuille à vues séparées.** Pour toute opération qui n'a besoin que de consulter un solde ou un historique (ex. un futur endpoint de consultation), préférer un wallet-rpc **view-only**, distinct du wallet disposant des clés de dépense. Cela réduit la surface d'attaque du composant le plus exposé.
- **Vérifier les correctifs de sécurité connus avant de figer une version.** `CVE-2025-26819` (sévérité 8.6) concerne un défaut de limite de taille de réponse dans le serveur HTTP de Monero, affectant des versions jusqu'à 0.18.3.4 avant un correctif identifié. Avant de figer une version de `monerod`/`monero-wallet-rpc`, vérifier explicitement qu'elle inclut ce correctif et consulter les avis de sécurité officiels du projet Monero au moment de la décision — pas seulement au moment de la rédaction de ce document.

## 4. Gestion locale des clés et séparation wallet/agents

Codex a raison de différer tout composant de signature. Recommandations complémentaires pour sa conception future :

- Le processus de signature doit être **la seule** entité à charger les clés de dépense, avec sa propre identité OS — jamais le même processus/UID que le gateway TypeScript actuel ni que l'agent. Ceci est la même exigence technique que REQ-01, appliquée au composant de signature plutôt qu'à l'admin CLI.
- Le gateway TypeScript actuel (CORE 2) ne doit communiquer avec le signataire qu'à travers un contrat **fermé et minimal** : « voici une intention de paiement déjà autorisée par la politique locale, prépare/signe/diffuse-la » — jamais un proxy générique de méthodes RPC, déjà demandé par Codex, à maintenir strictement.

## 5. Transactions préparées avant validation, signatures et confirmations

- Utiliser le flux `transfer` avec `do_not_relay: true` (ou `transfer_split`/`sign_transfer` + `submit_transfer` pour un flux à froid plus strict) pour obtenir une transaction préparée sans diffusion, puis revalider destinataire/montant/frais effectifs contre l'autorisation locale **juste avant** la diffusion — exactement ce que demande `docs/MONERO_STAGENET_PLAN.md` point 5-6. Préférer le flux `sign_transfer`/`submit_transfer` à `do_not_relay` seul pour une séparation plus nette entre préparation et diffusion si le composant de signature est isolé physiquement (ex. machine hors ligne).
- Définir précisément, comme déjà demandé par Codex, les états `prepared → signed → broadcast → confirmed | failed | unknown`, en miroir du `reserved → completed | unknown` déjà implémenté et validé par cet audit (PoC 02) pour les paiements simulés. La preuve que l'anti-double-paiement tient sous concurrence inter-processus réelle (`security-audit/adversarial/02-cross-process-duplicate-race.ts`) est une bonne base à réutiliser *telle quelle* comme test de non-régression une fois ces nouveaux états ajoutés — les mêmes contraintes `UNIQUE` et le même verrouillage `BEGIN IMMEDIATE` doivent continuer à s'appliquer.

## 6. Protection des métadonnées réseau

- Préférer un nœud Monero contrôlé par l'utilisateur. Un rapport de sécurité (non spécifique à ATARA) documente que des réponses corrompues provenant de nœuds distants non fiables peuvent permettre un traçage de transaction — cohérent avec la mise en garde déjà présente dans `docs/MONERO_STAGENET_PLAN.md` sur les nœuds distants, et un argument supplémentaire pour la prioriser.
- Un transport Tor correctement configuré reste une réduction de risque, pas une garantie — position déjà correcte dans la documentation de Codex, à conserver sans la renforcer artificiellement.

## 7. Récupération après crash

- Réutiliser le même principe déjà validé dans ce commit pour les paiements simulés : **aucune reprise automatique après un état incertain**. `security-audit/adversarial/04-double-approve-robustness.ts` et les tests existants (`durability.test.ts`) montrent qu'un état `reserved`/`unknown` reste bloquant de façon fiable sous crash de processus. Le futur pont de signature doit appliquer la même discipline : un état `signed-mais-réponse-perdue` doit nécessiter une réconciliation manuelle avec le portefeuille réel (vérifier la présence/absence effective de la transaction), jamais une nouvelle tentative aveugle — exactement ce que demande déjà `docs/MONERO_STAGENET_PLAN.md` point 7.

## 8. Limites techniques de Monero à anticiper

- Précision des montants : confirmé par Codex, les nombres JSON du RPC peuvent dépasser la précision sûre de JavaScript (`Number.MAX_SAFE_INTEGER` = 2^53-1, un montant en piconero peut largement le dépasser). L'usage systématique de `bigint` déjà en place dans `packages/protocol/src/index.ts` pour les montants simulés doit être étendu sans exception au codec RPC réel — ne jamais désérialiser un montant Monero via `JSON.parse` suivi d'une conversion implicite en `Number`.
- Frais réseau dynamiques : contrairement à l'adaptateur simulé actuel (frais fixes, jamais facturés), un vrai relais Monero a des frais variables selon la taille de transaction et la congestion. Le plafond `maxFeeAtomic` d'une politique devra être revalidé contre le frais réellement estimé par le wallet-rpc avant diffusion, pas seulement contre le frais déclaré par l'agent dans sa requête.

## 9. Critère de passage — repris et précisé

Le critère de `docs/MONERO_STAGENET_PLAN.md` (« Claude Code examine indépendamment le socle... puis une décision de revue autorise explicitement le raccordement ») est maintenant partiellement rempli par le présent audit. Reste à satisfaire avant tout raccordement, même avec un faux RPC :

1. REQ-01 et REQ-02 de `CODEX_FIX_REQUESTS.md` corrigées et revérifiées.
2. Décision explicite et documentée du propriétaire sur le chiffrement au repos (actuellement absent — `PRIVACY_REVIEW.md`).
3. Version de `monerod`/`monero-wallet-rpc` choisie et vérifiée contre les avis de sécurité officiels au moment de la décision (pas au moment de la rédaction de ce document).

Le mainnet reste hors périmètre, conformément au mandat.
