# Racine anti-restauration — diagnostic et qualification non acquise

## Diagnostic réel en lecture seule

L'objet exact du contre-audit PR #6 `3b806035` et ses trois fichiers ont été récupérés et leur arbre
Git `2f6023b7...` vérifié avant de créer la branche `fix/witness-qualification-and-incremental-accounting`.
Tous les rapports précédents, les PoC 01 à 11 et les corrections CA-01 restent conservés.

La lecture native TBS a réellement été exécutée sur le poste Windows, via `Tbsi_GetDeviceInfo`,
`Tbsi_Context_Create` et une sonde dont l'unique commande autorisée est `TPM2_GetCapability` (0x17A),
sans session d'autorisation. Ni données NV, ni clés, ni PCR, ni identifiant d'endossement n'ont été lus.
Le résultat public expurgé est conservé dans [evidence/tpm-readonly-observed.json](evidence/tpm-readonly-observed.json).

| Chemin | Observation réelle | Conclusion permise |
| --- | --- | --- |
| TBS Windows | `0x8028400F` pour les informations et les trois créations de contexte | Aucun TPM compatible trouvé par cette API dans ce contexte ; pas une preuve d'absence physique |
| WMI public Win32_Tpm | Accès refusé, même dans le contexte de commande hors sandbox disponible | Version et état non obtenus ; aucune lecture d'OwnerAuth |
| `tpmtool getdeviceinformation` | Échec `0x800710DF` | Inventaire non obtenu ; aucune configuration changée |
| PnP | `AMD PSP Device` présent | Ne prouve ni un TPM exposé ni une capacité NV |
| Ubuntu WSL | `WSL/Service/E_UNEXPECTED` au lancement | Accès Linux non évalué, pas une preuve d'absence du TPM dans tout WSL |
| Conteneur Linux jetable sans capacités ni périphérique ajouté | `/dev/tpm0` et `/dev/tpmrm0` absents, outils TPM2 absents | Le profil actuel ne fournit aucun transport TPM au gateway ou à l'agent |

Les requêtes GetCapability n'ont PAS atteint un TPM : la création de contexte a échoué. Il serait
incorrect d'en déduire que des compteurs NV sont disponibles, que le matériel est un TPM 2.0 physique,
ou qu'une cadence d'écriture a été mesurée. Version, fabricant, identité attestée, droits NV, endurance
et latence d'écriture restent **inconnus**. Aucune écriture ni mesure d'usure n'a été exécutée.
Aucun TPM effacé, index créé/incrémenté, clé BitLocker/Windows consultée ou politique modifiée.
Une relance supplémentaire destinée à enregistrer le diagnostic a été empêchée par l'indisponibilité
du mécanisme de revue d'approbation (quota), sans verdict de danger ; le rapport reprend le résultat
antérieurement obtenu, et ne prétend pas que cette relance a eu lieu.

Reproduction par le propriétaire, uniquement en lecture :

```powershell
./scripts/diagnostics/tpm-readonly.ps1
```

Le script ne contient aucune commande d'enrôlement, suppression, incrément, changement d'autorisation
ou lecture de secret. Les codes de retour TBS et TPM sont distincts. Un résultat `moreData` éventuel
signalerait un inventaire partiel ; une capacité absente d'une page ne prouverait pas son absence.
Même un inventaire réussi n'autoriserait PAS un enrôlement ou une écriture matérielle.

## Contrat logiciel corrigé

`PaymentStore` est maintenant l'entrée propriétaire de production, sans fournisseur injectable.
Tout deuxième argument est refusé avec `UNQUALIFIED_WITNESS` avant l'ouverture de SQLite : le témoin
no-op du PoC 10, un champ `qualified:true`, un faux label matériel et même un vrai backend de test.
Son enrôlement de simulation et l'exécution restent refusés.

Le moteur partagé `LedgerEngine` n'accepte pas un port arbitraire : il résout une session émise par
un registre privé. L'émission de sessions de simulation dépend exclusivement du backend concret des
outils `tests/support/`, absent des images livrées. Des objets no-op, clones de prototypes, faux ports
ou flags textuels ne sont pas enregistrés. Les méthodes du backend concret sont liées explicitement,
sans accepter les remplacements de méthodes d'une instance. L'ancien type `SimulationWitness` reste
un alias de compatibilité pour les audits, sans valeur de preuve.

**Ces identités de session et marques internes sont des barrières d'API logicielle, PAS une attestation
matérielle.** Elles ne qualifient aucune racine et ne protègent pas contre un propriétaire capable de
modifier le code ou les outils de test. Aucun champ JSON, type TypeScript, signature auto-émise ou
manifest posé près de SQLite ne peut activer un fournisseur de production. Aucun fournisseur réel
n'est enrôlé, aucun chemin de qualification automatique n'est ouvert. Le gateway reste 503.

## Processus de qualification préalable à un futur prototype

Le matériel étant inaccessible ici, aucun prototype d'écriture n'est livré ou exécuté. La sonde de
lecture est le seul outil matériel opérationnel de cette mission. Étapes à réaliser séparément :

1. **Diagnostic sans écriture** sur une cible accessible : version, type physique/firmware/vTPM,
   commandes/capacités NV, compteurs libres et limites annoncées. Un vTPM inclus dans un snapshot
   ne suffit pas. TBS peut bloquer des commandes ; ne pas modifier sa politique pour forcer l'accès.
2. **Approbation propriétaire explicite avant toute écriture** : cible et identité retenues,
   index dédié encore libre, budget de stockage/endurance, commande exacte, conséquences et
   politique de panne/retrait. Ne jamais réutiliser un index Windows/BitLocker ou lire leur autorisation.
3. **Enrôlement contrôlé** : lier localement l'identité vérifiée de la racine et un portefeuille
   déterminé au dernier état financier reconnu. Une clé logicielle déclarant « TPM » ne suffit pas.
   Ne pas envoyer de certificat d'identité matérielle ou d'historique à un tiers pour cette étape.
4. **Preuves exécutées** : restaurations de SQLite seule et de tous ses fichiers, restauration
   partielle, copie concurrente, ancien acquittement, panne réseau/OS et chaque coupure entre
   avance de racine et commit. Vérifier que l'identité/époque ne peut pas être ré-enrôlée depuis
   une ancienne sauvegarde. Un compteur seul doit aussi être lié à l'empreinte de l'état, sinon
   on pourrait recopier une époque récente sur un état financier ancien.
5. **Performance/endurance** : mesurer réellement lectures, écritures, erreurs NV_RATE/ambiguës,
   rafales et redémarrages, avec un index expérimental autorisé. `TPM_PT_NV_WRITE_RECOVERY` est une
   approximation variable, pas une garantie d'endurance ou de débit. Ne pas attribuer à ce PC le
   chiffre historique de « cinq secondes » cité dans certains travaux.
6. **Qualification indépendante** : rapport d'essais, identité et capacités effectivement vérifiées,
   version du fournisseur, menaces couvertes et récupération. Revue Claude puis décision propriétaire
   distincte. Tout échec/identité différente maintient le blocage ; pas de reset/repli en logiciel.

La protection doit survivre à une restauration de la base ET de son témoin logiciel. La suppression,
l'effacement ou le remplacement de la racine doivent provoquer un gel, jamais un nouvel enrôlement
transparent. L'approbation d'une future opération matérielle n'est ni déduite du diagnostic ni acquise
par cette PR. Aucune manipulation du firmware/sécurité Windows n'est recommandée automatiquement.

## Alternative auto-hébergée et futur mobile

Une seconde machine appartenant au propriétaire peut héberger une autorité CAS durable, hors du
domaine de restauration de la base. Elle recevrait seulement un identifiant opaque par portefeuille,
époque, empreinte et défi, via un transport standard authentifié ; ni montant, bénéficiaire, historique,
identité civile ou clé de dépense. Une réponse signée doit être liée au défi, à l'identité enrôlée et
à l'état précis ; une signature seule ne prouve pas que le disque du serveur ne revient pas en arrière.

Cette option n'impose aucun intermédiaire commercial, mais un deuxième fichier ou serveur restaurable
n'est pas une racine forte. Une restauration conjointe des deux appareils reste dangereuse : la cible
doit disposer elle-même d'un mécanisme non restaurable démontré ou d'un domaine de journalisation dont
les garanties sont explicitement qualifiées. Pas de ré-enrôlement automatique après perte, pas de mode
hors ligne dépensable quand l'autorité manque. Aucun appareil du réseau n'a été recherché/contacté et
aucun service n'a été installé ; cette alternative est une conception, pas un fournisseur fonctionnel.

Android Keystore/StrongBox et Apple Secure Enclave protègent certaines clés et fonctions anti-rejeu,
mais cela ne fournit pas à toute application un compteur arbitraire pour SQLite. Les capacités doivent
être diagnostiquées par appareil/version d'OS. Un client mobile peut se coupler à une racine locale
qualifiée du propriétaire ; il ne doit ni conserver la clé de dépense ni décider seul de la fraîcheur.
Les identifiants restent locaux et opaques. Aucun intermédiaire tiers ni identité civile n'est requis
par le protocole de paiement actuel. Le chiffrement SQLite est distinct et reste obligatoire avant
les données réelles ; aucun secret Windows/TPM ou utilisateur n'est déplacé vers les agents.

Sources primaires : [TBS Microsoft](https://learn.microsoft.com/en-us/windows/win32/api/tbs/nf-tbs-tbsip_submit_command),
[SDK TBS](https://raw.githubusercontent.com/microsoft/win32metadata/main/generation/WinSDK/RecompiledIdlHeaders/shared/tbs.h),
[codes Microsoft](https://raw.githubusercontent.com/microsoft/win32metadata/main/generation/WinSDK/RecompiledIdlHeaders/shared/winerror.h),
[blocage des commandes](https://learn.microsoft.com/en-us/windows/win32/tbs/command-blocking),
[structures TCG](https://trustedcomputinggroup.org/wp-content/uploads/Trusted-Platform-Module-2.0-Library-Part-2-Structures_Version-185_pub.pdf),
[Android Keystore](https://developer.android.google.cn/privacy-and-security/keystore?hl=en),
[Secure Enclave Apple](https://support.apple.com/en-gu/guide/security/sec59b0b31ff/web).
