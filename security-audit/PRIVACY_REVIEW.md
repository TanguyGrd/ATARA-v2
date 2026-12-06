# Revue de confidentialité — ATARA V2

Complète `docs/PRIVACY_AND_COMPLIANCE.md` (Codex) avec une vérification empirique directe du fichier de registre, plutôt qu'une relecture de la documentation. Preuve : `security-audit/adversarial/05-privacy-raw-storage-dump.ts`, exécutée sur un scénario réaliste (deux agents pseudonymes, plusieurs paiements, une révocation).

## 1. Ce qui est effectivement minimisé (vérifié, pas supposé)

- **Le jeton Bearer n'est jamais recouvrable.** Lecture directe du fichier `payments.sqlite` avec un second handle indépendant de l'application : seule la table `credentials` existe, colonne `digest` (SHA-256), aucune colonne contenant le jeton en clair. Confirmé.
- **Aucune identité civile, aucun nom, aucun e-mail, aucune adresse IP n'est stocké** dans le registre — seuls des identifiants d'agent choisis localement (`agent-alice-device`, etc.) et des alias `mock:` pour les destinataires.
- **Aucun mémo ni champ libre.** Le schéma (`protocol/src/index.ts`) rejette tout champ hors liste fermée ; vérifié par lecture et par les tests existants (`wire schema denies ... nested data`).

## 2. Ce qui est en clair et directement exploitable par quiconque lit le fichier

Contrairement à une simple relecture de `docs/PRIVACY_AND_COMPLIANCE.md` (qui dit correctement « non chiffré » sans montrer le contenu), ce qui suit est le résultat *réel* d'une lecture indépendante du fichier `payments.sqlite` après un flux normal :

```
--- credentials ---
{ agent_id: 'agent-alice-device', revoked: 0 }
{ agent_id: 'agent-bob-assistant', revoked: 1 }

--- policies (document JSON complet) ---
[policy-agent-alice-device] { recipients: ["mock:coffee-shop","mock:vps-hosting"],
  maxPerPaymentAtomic:"5000", maxTotalAtomic:"20000", maxDailyAtomic:"20000",
  humanApprovalAboveAtomic:"4000", startsAt:..., expiresAt:... }

--- payments (historique complet) ---
{ request_id, agent_id:'agent-alice-device', policy_id, cost:'310', reserved_at:<ms>, status:'completed' }
{ request_id, agent_id:'agent-alice-device', policy_id, cost:'360', reserved_at:<ms>, status:'completed' }
{ request_id, agent_id:'agent-bob-assistant', policy_id, cost:'2510', reserved_at:<ms>, status:'completed' }
```

À partir de ce seul fichier, sans aucune cryptanalyse, un lecteur OS (sauvegarde, outil de synchronisation mal configuré, logiciel malveillant sous le même compte, récupération forensique d'un disque mis au rebut) apprend :

1. **Quels agents pseudonymes existent et leur état** (actif/révoqué).
2. **La politique complète de chaque agent** : destinataires autorisés, plafonds exacts, seuil d'approbation humaine — soit l'intégralité de la posture de risque que le propriétaire a définie, pas seulement les transactions.
3. **Un historique chronologique complet et corrélable** : dans l'exécution de la preuve, « agent-alice-device » a transigé deux fois avec « mock:coffee-shop » en l'espace de quelques millisecondes pour un total de 650 unités. Même sans nom réel ni adresse de chaîne, c'est un **motif d'usage** (fréquence, montant, destinataire, co-occurrence entre agents) — exactement le type de corrélation que `docs/THREAT_MODEL.md` (risque #9) mentionne en principe, ici rendu concret et dénombrable.
4. **Les statuts `unknown`/`reserved`/`completed`**, qui révèlent indirectement des échecs ou de l'incertitude opérationnelle, potentiellement utile pour inférer des problèmes de liquidité ou de fiabilité d'un déploiement donné.

## 3. Qui peut apprendre quoi — tableau complété

Le tableau de `docs/PRIVACY_AND_COMPLIANCE.md` reste valide. Complément basé sur la preuve ci-dessus :

| Partie | Ce que *ce commit* lui révèle concrètement s'il obtient le fichier `.sqlite` | Mesure actuelle | Mesure additionnelle recommandée |
| --- | --- | --- | --- |
| Quiconque avec accès lecture au fichier d'état (même compte OS, sauvegarde, disque décommissionné) | Politiques complètes + historique de paiement complet en clair, corrélable par agent/destinataire/temps | Permissions `0700`/`0600` (protège un autre UID, pas un accès fichier légitime au même compte) | Chiffrement authentifié au repos avec clé gérée par l'OS (ex. coffre système), avant toute donnée réelle — déjà demandé par Codex, confirmé nécessaire ici avec preuve à l'appui |
| Opérateur d'une sauvegarde automatique du répertoire d'état | Copie intégrale du registre, y compris les plafonds/politiques, potentiellement répliquée hors du contrôle du propriétaire | Aucune | Chiffrer les sauvegardes séparément, documenter leur durée de rétention |
| Un futur outil d'observabilité/monitoring du processus `main.ts` | Pourrait, s'il journalise les arguments internes par erreur, exposer plus que les événements figés actuels | `operationalEvent()` n'émet que des champs fixes (`event`, `mode`) — vérifié par test existant et par lecture | Documenter explicitement qu'aucun futur log ne doit inclure le corps de la requête ou le jeton, en complément du test déjà présent |

## 4. Recommandations concrètes de minimisation complémentaire

1. **Rotation/expiration du jeton d'agent.** `docs/LOCAL_API.md` note déjà : « Le jeton d'agent n'a pas actuellement de date d'expiration propre ». Un jeton qui vit indéfiniment augmente la fenêtre de corrélation en cas de fuite partielle (ex. logs d'un fournisseur IA tiers mentionnés en risque #7 du modèle de menaces). Recommandation : expiration optionnelle du jeton lui-même, indépendante de celle des permissions.
2. **Historique purgeable sans casser l'anti-rejeu.** Aujourd'hui, tout l'historique (`payments`) doit être conservé indéfiniment pour garantir l'unicité de `requestId`/`paymentId`/`nonce`. Une purge après expiration de la fenêtre de validité (120 s) + marge de sécurité serait possible pour les lignes `completed` suffisamment anciennes sans réintroduire de risque de rejeu, et réduirait la surface de corrélation historique à long terme. À concevoir avec soin (ne jamais purger une ligne `reserved`/`unknown`).
3. **Pas de vue agrégée en clair sans consentement.** La recommandation SA-02 (fonction `totalExposure(agentId)`) doit elle-même rester un outil consulté par le propriétaire, pas un champ ajouté au registre persistant — éviter de transformer une mesure de sécurité en nouvelle source de corrélation.

## 5. Périmètre juridique — commentaire technique, pas un avis juridique

`docs/PRIVACY_AND_COMPLIANCE.md` qualifie correctement et avec prudence le règlement UE 2023/1113 et 2024/1624, sans conclure à la place d'un conseil compétent. Cet audit n'a pas de compétence juridique et ne rouvre pas cette analyse. Un seul point technique à noter : la preuve de corrélation ci-dessus (§2-3) montre que même un registre « sans identité civile » constitue déjà des données personnelles au sens large dans plusieurs cadres (identifiant pseudonyme + motif comportemental peut suffire à qualifier une donnée personnelle sous le RGPD selon le contexte) — un argument supplémentaire pour que la qualification juridique mentionnée par Codex ne soit pas différée indéfiniment une fois des utilisateurs réels impliqués, même en l'absence de nom ou d'adresse de portefeuille réelle.

## 6. Conclusion

Les engagements de minimisation déclarés par Codex tiennent sous vérification directe pour ce qu'ils couvrent (jeton, absence d'identité civile, absence de champ libre). Le point non couvert — et non caché, simplement non quantifié avant cet audit — est que **le registre entier, politiques et historique inclus, est un document de corrélation complet pour quiconque y a accès en lecture**, ce qui rend le chiffrement au repos non négociable avant toute donnée réelle, exactement comme Codex le recommande déjà, avec cette preuve à l'appui pour en justifier la priorité.
