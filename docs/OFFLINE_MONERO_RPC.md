# Adaptateur RPC Monero fictif : contrat et limites

Références vérifiées le 10 novembre 2026 : la [page historique officielle](https://www.getmonero.org/resources/developer-guides/wallet-rpc.html) est dépréciée et renvoie à la [documentation actuelle](https://docs.getmonero.org/rpc-library/wallet-rpc/). Le [schéma C++ officiel](https://github.com/monero-project/monero/blob/master/src/wallet/wallet_rpc_server_commands_defs.h) confirme les champs financiers `uint64_t`.

Les formes reproduites sont `get_balance`, `transfer` avec `do_not_relay`, `get_tx_metadata`, `unsigned_txset`, `describe_transfer`, `submit_transfer` avec `tx_data_hex`/`tx_hash_list`, et `get_transfers`. Un XMR représente 10¹² unités atomiques. La documentation recommande de vérifier `describe_transfer` avant `sign_transfer`, qui signe sans confirmation interactive. Les destinations d'un transfert sortant peuvent manquer après restauration du cache du wallet. Ces faits viennent de la [référence RPC](https://docs.getmonero.org/rpc-library/wallet-rpc/).

Notre implémentation est un modèle entièrement fictif, sans transport réseau. `FakeMoneroWalletRpcAdapter` accepte uniquement des alias `mock:` ; `fake-unsigned:`, `fake-signed:` et `fake-metadata:` sont délibérément incompatibles avec des transactions Monero. Aucun signataire Monero n'est implémenté.

Les montants normalisés sont des chaînes décimales canoniques ; tous les calculs utilisent `bigint`. `parseRpcJson` reprend les jetons entiers originaux avec le contexte natif de `JSON.parse` ; `stringifyRpcJson` utilise `JSON.rawJSON`. Aucun montant ne passe par `Number`. Les nombres flottants, exposants et valeurs hors `uint64` sont rejetés.

`prepare` lie le paiement exact, les frais effectifs, le destinataire, l'absence de verrouillage/changement et le seuil fictif de dix confirmations. `assertPrepared` les vérifie de nouveau. Ce seuil appartient à cette démonstration, pas à une garantie universelle du réseau.

Le journal SQLite fictif conserve soumissions et réserves même pour `failed` ou `unknown` ; il rejette une seconde soumission du même digest. Une réponse absente, contradictoire, altérée, signalant une double dépense ou privée des destinations/frais conserve `unknown`. Aucune nouvelle soumission ni restitution de budget n'en découle. Un état sortant valide avec moins de dix confirmations reste `pending`.

La consultation du solde agrégé reste réservée au propriétaire ; elle n'est pas exposée par l'interface agent. La préparation ne consulte pas ce solde, pour éviter qu'un agent puisse le déduire en faisant varier les montants. Le contrôle des fonds intervient atomiquement lors de la soumission déjà autorisée.

Le fichier du wallet fictif reste restaurable : sa propre persistance ne constitue aucune racine de fraîcheur. L'orchestrateur doit authentifier la réponse du signataire avant `submit` : le texte `fake-signed:<digest>` est un artefact simulé, jamais une preuve cryptographique. Le prototype de fraîcheur et le blocage de production sont traités séparément.

Reproduction ciblée : `node --import ./scripts/runtime-guard.mjs --test tests/offline-monero-adapter.test.ts` sous la version Node requise. Les huit tests couvrent précision, altération, frais, restauration de métadonnées, ambiguïté, persistance des doublons, confidentialité du solde et conservation des réserves.
