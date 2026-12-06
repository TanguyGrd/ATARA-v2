# Procédure propriétaire — paiement réservé ou incertain

1. Suspendre l'agent concerné (révocation du jeton si nécessaire) et conserver la base.
   Ne pas rejouer la demande, changer ses identifiants ou accorder un nouveau budget pour
   contourner le blocage. `reserved` après crash et `unknown` consomment toujours les plafonds.
2. Conserver un snapshot cohérent, protégé et chiffré avant investigation. Relever côté
   propriétaire la demande et les preuves d'adaptateur sans exposer les données à l'agent.
3. Dans cette livraison, seul un simulateur existe : il ne fournit aucune preuve sur un
   réseau financier et aucun remboursement/libération de budget n'est implémenté.
4. Pour un futur adaptateur, consulter depuis le composant propriétaire isolé les transactions
   préparées/signées, le portefeuille et le réseau. Une absence de réponse, un délai ou une
   recherche négative ne prouvent pas qu'aucune diffusion n'a eu lieu. Vérifier destinataire,
   montant, frais, identifiant, confirmations et possibilités de diffusion ultérieure.
5. En l'absence de preuve définitive, maintenir le blocage. Même avec une preuve, ne pas éditer
   SQLite manuellement : une future commande auditée devra enregistrer la décision, préserver
   les identifiants anti-rejeu et les compteurs, avec revue humaine et tests de crash/concurrence.
   Aucune commande de résolution n'est livrée ici.

Ne jamais restaurer une ancienne base pour supprimer un `unknown`. Aucune connexion Monero
n'est autorisée par cette procédure ; elle prépare uniquement une future conception.
