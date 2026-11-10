# Consolidation des PR — plan soumis au propriétaire

État relevé le 10 novembre 2026 via l'API GitHub, avant cette livraison hors ligne. **Aucune fusion, aucun rebase, aucun force-push, aucun changement de cible ni fermeture de PR n'a été exécuté.** Ce plan nécessite une autorisation explicite avant les opérations de fusion décrites ci-dessous. La nouvelle livraison est empilée sur l'audit #8 ; elle ne remplace aucun audit.

## Références et vérifications

Toutes les PR #1 à #8 sont ouvertes, non fusionnées, sans auto-merge. `main` pointe sur `d4980b63ad33c72808963cf464b909779699d5dc`.

| PR | Branche / commit de tête vérifié | Cible actuelle | CI du SHA de tête |
| --- | --- | --- | --- |
| [#1](https://github.com/TanguyGrd/ATARA-v2/pull/1) | `dev/local-payment-foundation` — `011a14bbc416e9c957546c13ac84a7aa4496e958` | `main` | Aucun run retourné pour ce SHA ; absence de preuve CI, pas réussite supposée |
| [#2](https://github.com/TanguyGrd/ATARA-v2/pull/2) | `claude/gifted-ride-1xn44x` — `892e51887480be01fa96fca13df09c4069edad0b` | `dev/local-payment-foundation` | Aucun run retourné pour ce SHA |
| [#3](https://github.com/TanguyGrd/ATARA-v2/pull/3) | `fix/security-agent-isolation-global-caps` — `cd9ef5c859eeaebd2b24609285f60af133f2f863` | `dev/local-payment-foundation` | [42670252214](https://github.com/TanguyGrd/ATARA-v2/actions/runs/42670252214) : succès, 5/5 jobs |
| [#4](https://github.com/TanguyGrd/ATARA-v2/pull/4) | `claude/counter-audit-pr3` — `d4fccfe058b53e85b7644dfc3280fe528d841a25` | branche #3 | [42674471924](https://github.com/TanguyGrd/ATARA-v2/actions/runs/42674471924) : succès, 5/5 jobs |
| [#5](https://github.com/TanguyGrd/ATARA-v2/pull/5) | `fix/shared-wallet-limits-rollback-guard` — `4946f2885e480c952a1b3c26887053274c54c5e7` | branche #4 | [42690116461](https://github.com/TanguyGrd/ATARA-v2/actions/runs/42690116461) : succès, 6/6 jobs |
| [#6](https://github.com/TanguyGrd/ATARA-v2/pull/6) | `claude/counter-audit-pr5` — `3b8060353a8ba8e4d9090145ae6a0461b9ad0cca` | branche #5 | [42701120357](https://github.com/TanguyGrd/ATARA-v2/actions/runs/42701120357) : succès, 6/6 jobs |
| [#7](https://github.com/TanguyGrd/ATARA-v2/pull/7) | `fix/witness-qualification-and-incremental-accounting` — `a14b4789eb6830a0e25355268f9615ad57b04689` | branche #6 | [42709077880](https://github.com/TanguyGrd/ATARA-v2/actions/runs/42709077880) : succès, 6/6 jobs |
| [#8](https://github.com/TanguyGrd/ATARA-v2/pull/8) | `claude/counter-audit-pr7` — `ab9040030d1dbaa8fc4a11e5dc6b0fc572107e3e` | branche #7 | [42713689713](https://github.com/TanguyGrd/ATARA-v2/actions/runs/42713689713) : succès, 6/6 jobs |

Ces conclusions proviennent des runs `pull_request` et des jobs réellement consultés. Le run `push` #7 [42709061812](https://github.com/TanguyGrd/ATARA-v2/actions/runs/42709061812) est annulé ; il ne doit pas être présenté comme une réussite. Les preuves sont datées : les têtes et contrôles devront être relus avant consolidation. Une CI verte ne constitue pas une garantie de sécurité et les tests d'audit ne qualifient pas de racine matérielle.

## Dépendance masquée par les cibles de PR

Le graphe réel des parents de commits est plus précis que la liste des bases affichée par GitHub :

```text
d4980b6 main
└── 3de0bca socle original, 51 tests
    ├── 011a14b publication documentaire (#1)
    └── 892e518 audit initial (#2)
        └── cf8c289 correctifs SA-01..04
            └── cd9ef5c livraison (#3)
                └── d4fccfe contre-audit (#4)
                    └── be9ee86 correctifs CA-01/CA-02
                        └── 4946f28 livraison (#5)
                            └── 3b80603 contre-audit (#6)
                                └── 13ce752 témoin fermé et compteurs
                                    └── a14b478 livraison (#7)
                                        └── ab90400 contre-audit (#8)
                                            └── nouvelle livraison hors ligne
```

La comparaison GitHub `011a14b...ab90400` est **divergente**, avec dix commits en avance et un en retard, ancêtre commun `3de0bca4f20ccced6cfa94cf65e4ecf95b76736a`. La PR #3 descend déjà de l'audit #2, malgré sa cible affichée sur la fondation. Pointer seulement une branche stable sur #8 perdrait la mise à jour de publication `011a14b` dans son ascendance. Ce commit latéral ajoute `docs/PUBLICATION.md` et les avis historiques dans `docs/CLAUDE_HANDOFF.md` et `docs/DELIVERY.md` ; il doit aussi être conservé.

## Procédure proposée après autorisation explicite

1. Créer un clone complet distinct avec authentification GitHub normale. Récupérer toutes les références sans réécrire l'existant. Vérifier chaque SHA ci-dessus et interrompre si une tête a changé. Conserver une archive Git locale ou des références de sauvegarde de toutes les têtes ; ne pas supprimer les branches historiques. Le checkout de développement actuel a été alimenté par les objets et fichiers vérifiés via le connecteur : il ne remplace pas cette vérification d'un graphe complet.
2. Créer `dev/security-foundations-stable` depuis le SHA de `main` vérifié. Intégrer sur cette **nouvelle** branche, par commits de merge ordinaires `--no-ff`, les têtes exactes #1, #2, #3, #4, #5, #6, #7, #8, dans cet ordre. Ne pas modifier leurs branches sources. Ce choix conserve simultanément `011a14b` et la chaîne des audits, sans cherry-pick ni squash qui substitueraient de nouveaux identifiants aux preuves historiques.
3. Examiner tout conflit ligne par ligne ; arrêter si un conflit touche les contrôles financiers, les migrations, l'isolation ou un rapport d'audit. Conserver les rapports originaux sans les réécrire pour leur faire décrire le code actuel. Les éventuelles précisions doivent être ajoutées dans un nouveau document. `docs/PUBLICATION.md` reste un historique, avec ses limites initiales, et non une description du niveau de sécurité actuel.
4. Avant d'intégrer la nouvelle livraison hors ligne, vérifier l'ascendance des huit SHA et comparer les fichiers de chaque audit à leur commit d'origine. Puis exécuter la suite complète et l'isolation du socle consolidé. Un échec bloque la publication de la branche comme base stable. Aucun ancien test ne doit être supprimé pour résoudre un conflit.
5. Après validation indépendante de la nouvelle PR, intégrer sa tête **figée et relue** par un merge ordinaire sur cette même branche de consolidation. Rejouer les tests unitaires, intégration, scénarios adversariaux, migrations, crash/restauration/copies, les deux isolations Docker et la démonstration hors ligne. Refaire la mesure 5 000 paiements et vérifier les cumuls exacts. Les paiements du gateway de production doivent toujours répondre `ROLLBACK_PROTECTION_UNAVAILABLE` et ne créer aucune réservation.
6. Publier cette branche sans force-push et ouvrir une PR de consolidation distincte vers `main`, avec le manifeste des SHA, le résultat des contrôles d'ascendance, les conflits résolus et les nouveaux résultats CI. Demander une nouvelle revue de Claude et du propriétaire. La fusion de cette PR reste une décision explicite ultérieure du propriétaire. Ne pas activer l'auto-merge.
7. Après une éventuelle fusion explicitement autorisée, relire l'état GitHub des anciennes PR : certaines seront reconnues comme intégrées par ascendance, d'autres nécessiteront une clôture manuelle avec lien vers la consolidation. Ne rien fermer ni changer de cible automatiquement. Conserver leurs branches jusqu'à confirmation de l'archivage des preuves.

Exemples de contrôles à réaliser dans ce clone complet (les commandes de merge sont volontairement absentes de cette livraison non autorisée) :

```sh
git status --short
git remote -v
git log --graph --oneline --all
git merge-base --is-ancestor 011a14bbc416e9c957546c13ac84a7aa4496e958 HEAD
git merge-base --is-ancestor 892e51887480be01fa96fca13df09c4069edad0b HEAD
git merge-base --is-ancestor ab9040030d1dbaa8fc4a11e5dc6b0fc572107e3e HEAD
git diff ab9040030d1dbaa8fc4a11e5dc6b0fc572107e3e HEAD -- security-audit/counter-audit-pr7
git diff 3b8060353a8ba8e4d9090145ae6a0461b9ad0cca HEAD -- security-audit/counter-audit-pr5
git diff d4fccfe058b53e85b7644dfc3280fe528d841a25 HEAD -- security-audit/counter-audit-pr3
git diff 892e51887480be01fa96fca13df09c4069edad0b HEAD -- security-audit/SECURITY_AUDIT.md security-audit/CODEX_FIX_REQUESTS.md security-audit/THREAT_MODEL_REVIEW.md security-audit/PRIVACY_REVIEW.md security-audit/MONERO_INTEGRATION_REVIEW.md security-audit/adversarial
git diff --check
```

Les tests et comptes de la nouvelle livraison doivent figurer dans son propre rapport, sans réinterpréter les résultats historiques de cette table.

## Ce que « stable » ne signifie pas

La base stable proposée reste une base de développement simulée. Le contre-audit #8 valide le contrat du témoin et les compteurs ; il ne rend ni le fichier témoin ni le prototype d'autorité non restaurables. Deux domaines copiés ou restaurés ensemble peuvent retrouver un état ancien cohérent. SQLCipher actif, qualification de fraîcheur dans un domaine réellement protégé, récupération contrôlée, revue du futur signataire réel et revue réseau restent des blocages avant toute intégration stagenet. La protection Monero contre la double dépense sur chaîne n'empêche pas une restauration de budget d'autoriser une nouvelle dépense locale différente. Aucune fusion Git ne doit lever les blocages applicatifs.
