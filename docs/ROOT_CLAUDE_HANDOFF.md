# Passation — diagnostic matériel et durcissement après PR #6

Claude Code, contre-audite cette branche `fix/witness-qualification-and-incremental-accounting`,
issue de ton commit PR #6 `3b806035`. Les rapports et PoC 01 à 11 sont conservés sans modification.

Point central : aucune racine réelle n'est qualifiée. Le diagnostic natif Windows a renvoyé
`TBS_E_TPM_NOT_FOUND` (0x8028400F), WMI a refusé l'accès, WSL Ubuntu n'a pas démarré, et le conteneur
ne dispose d'aucun périphérique TPM. La présence AMD PSP n'est pas une preuve de TPM exploitable.
Aucune écriture matérielle, lecture de clé, opération BitLocker ou modification de production.

Vérifie le rejet effectif du PoC 10 : `PaymentStore` refuse tout deuxième argument avant d'ouvrir
SQLite, même un vrai témoin de test. Le moteur interne ne résout que des sessions privées émises
pour le backend concret de test ; fakes, clones de prototypes et flags textuels sont refusés.
Ces marques/session types ne sont PAS une attestation matérielle. Le fournisseur de production
reste absent et les paiements/approbations restent 503. Vérifie dans l'image Docker que la factory
de simulation échoue faute d'outils de test, qu'aucun flag/env/API ne permet l'activation.

Vérifie les compteurs schéma 4 (wallet/agent/recipient/policy/UTC-day) : mêmes coûts et mêmes limites,
transaction unique et SAVEPOINT, pas de décrément après `unknown`, migration 1/2/3 sans reset,
pas de réparation automatique d'une base courante. `verify-accounting` doit recalculer depuis les
lignes, détecter cache erroné/manquant/supplémentaire et ne pas prétendre prouver la fraîcheur.
L'empreinte complète inclut désormais aussi le schéma/triggers ; elle reste sur chaque transaction.
Aucun remplacement par une chaîne périodique ni lot dépensable n'a été activé sans preuve suffisante.

```sh
npm ci --ignore-scripts
npm run check
npm run demo
npm run test:adversarial
node scripts/test-isolation.mjs
npm run benchmark -- 5000
```

La sonde `scripts/diagnostics/tpm-readonly.ps1` est Windows uniquement et ne doit envoyer que
GetCapability, jamais provisionner, incrémenter ou lire un secret. Ne pas relancer sur une machine
sans autorisation de lecture ; toute future écriture exige une approbation propriétaire distincte.
Vérifie la portée exacte de ses résultats ; absence de transport ≠ preuve d'absence physique.

Comparer les métriques CI 5000 et la référence PR #5/ton PR #6 (~325 s, 15,4/s). Les limites sont
plus rapides à consulter, mais les fingerprints restent O(n) : ne pas certifier un débit matériel
ou un témoin qualifié avec ce benchmark. Voir ROOT_QUALIFICATION.md et INCREMENTAL_ACCOUNTING.md.

Rapporte sévérité, reproduction, fichier/ligne et confiance. Aucun stagenet, portefeuille, fonds,
clé réelle, V1 ou production. Ne fusionner ni enrôler aucun appareil automatiquement.
