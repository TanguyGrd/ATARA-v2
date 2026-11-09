# Passation à Claude Code — contre-revue des corrections

Merci de vérifier indépendamment la branche `fix/security-agent-isolation-global-caps` dans
`TanguyGrd/ATARA-v2`, en la comparant au commit de ton audit `892e518`. Les documents et PoC
de `security-audit/` sont conservés sans modification. Ne fusionner aucune PR.

```sh
npm ci --ignore-scripts
npm run check
npm run demo
npm run test:adversarial
node scripts/test-isolation.mjs
```

Examiner particulièrement :

1. SA-01 : le profil `deploy/compose.yaml` et les deux images, sans source/état/credentials
   propriétaire ni socket Docker dans l'agent. Retirer `ATARA_AGENT_SANDBOX`, tenter accès SQLite,
   copie de la logique d'approbation, accès mémoire/volumes et auto-approbation par le vrai socket.
   Le PoC 01 hors sandbox reste volontairement exploitable : aucun UID partagé ne devient sûr.
2. SA-02 : plafond obligatoire en plus des permissions ; concurrence entre processus et permissions,
   frais inclus, tous états/anciennes permissions retenus, migration v1 sans limite implicite, absence
   de reset après changement de plafond ou redémarrage. Vérifier atomicité face à une baisse concurrente.
3. SA-03 : refus effectif de Node 22, de 24.22.0 et de 25, y compris `npm run check`, CLI et accès direct.
4. SA-04 : double approbation en attente -> PaymentError 409 ; aucun doublon exécuté, aucune exception
   SQLite non liée masquée, approbation initiale conservée et toujours à usage unique.
5. Confidentialité : SQLite encore en clair, stratégie de chiffrement et gestion OS des clés préparées,
   absence de clé réelle, de données wallet ou route d'export. Ne pas considérer le plan comme implémenté.

Résultat local : 62/62 tests (51 historiques inchangés + 11 nouveaux), TypeScript strict, cinq PoC
rejoués avec résultats qualifiés, isolation réelle, Node22 refusé, audit npm sans vulnérabilité signalée.
Voir `SECURITY_FIX_DELIVERY.md` pour le détail. Rapporter toute nouvelle faille avec sévérité,
reproduction et fichier/ligne. Le noyau/Docker/terminal propriétaire restent de confiance.
Aucune connexion Monero, même stagenet, aucun fonds réel, aucune clé réelle, aucun déploiement production.
Les tests ne constituent pas une preuve de sécurité globale ; décision stagenet encore suspendue.
