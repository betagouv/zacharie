# Droits d'écriture du `/sync` — qui écrit quoi

Dernière vérification avec le code : 2026-12-17 (`2e06eb07`, et #1061 pour SYNC-21 et SYNC-22).

## 1. Périmètre

Ce fichier couvre ce que `POST /sync` accepte d'écrire sur une **carcasse** et sur une **ligne
d'intermédiaire** : qui peut écrire quel champ, et ce que le serveur fait d'une valeur qu'il n'accepte
pas.

Il ne couvre pas :

- Les droits d'écriture sur la fiche (`api-express/src/utils/sync-fei.ts`) : pas encore d'ADR.
- Les demandes de modification (`sync-carcasse-modification-request.ts`) : pas encore d'ADR.
- Le périmètre de lecture (`getCarcasseAccessWhere`) et ce que l'API renvoie :
  `doc/donnees-exposees.md`.
- L'ordre de traitement du lot et le retour des refus au client : `doc/audit-local-first-2026-10.md`.

Tout le code est dans `api-express/src/utils/`.

Mots utilisés ici :

- **Rattaché à la fiche** : le créateur, l'examinateur initial ou le premier détenteur personne
  physique de la fiche. Code : `sync-scope.ts` (`isFeiOwner`).
- **Premier détenteur** : le premier détenteur en son nom propre, ou un membre de l'association
  désignée premier détenteur. Code : `sync-scope.ts` (`isPremierDetenteur`).
- **Détenteur en cours** : voir 2.2.
- **Refus définitif** : `SyncRejectedError`. Le client retire l'écriture de sa file. Toute autre
  erreur est transitoire : le client la renverra.

## 2. Spec

### 2.1 Principes

- Le client renvoie toujours la carcasse entière, avec les champs des autres rôles tels qu'il les a
  reçus. Le serveur n'écrit donc chaque champ que pour le rôle à qui il appartient, et **ignore** la
  valeur du corps pour les autres (pas de rejet). Code : `sync-carcasse.ts` (`syncCarcasse`).
- Préalable commun : on ne modifie une carcasse que si elle est dans le périmètre de lecture de
  l'utilisateur (`scope.canWriteCarcasse`), et on n'en crée une que sur une fiche à laquelle il
  participe (`scope.canWriteFei`). Sinon : refus définitif.
- La carcasse doit appartenir à la fiche envoyée avec elle. Sinon : refus définitif.
- Un commerce de détail n'écrit jamais une carcasse. Refus définitif.
- Une version périmée est refusée définitivement, et le serveur touche `updated_at` de la carcasse
  pour que le prochain chargement du client lui apporte la version à jour. Code : `sync-version.ts`
  (`isStaleWrite`).
- Un compte non activé peut préparer sa fiche et désigner son premier détenteur, pas transmettre
  au-delà. Ce refus est **transitoire** (voir SYNC-01).
- Entre chasseurs, les fiches d'un compte non activé ne sont lues et modifiées que par lui, et il
  n'a pas accès aux fiches de ses entités (voir SYNC-21).
- Le premier détenteur choisi par l'examinateur ne lit et n'écrit la fiche qu'une fois l'examen
  certifié (voir SYNC-22).

### 2.2 Carcasse

**Détenteur en cours** : l'utilisateur est, sur la carcasse **enregistrée** (pas celle du corps),
le détenteur actuel (`current_owner_user_id` = lui, ou `current_owner_entity_id` = une de ses
entités) ou le prochain détenteur (même règle sur `next_owner_*`). Tant que la carcasse est chez les
chasseurs (`current_owner_role` vide, `EXAMINATEUR_INITIAL` ou `PREMIER_DETENTEUR`), les rattachés à
la fiche (examinateur, premier détenteur, membres de l'asso premier détenteur) le sont aussi. Une
carcasse créée dans la requête est écrite par son créateur.

| Champs                                                                                                                                                 | Qui écrit                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identité (`numero_bracelet`, `espece`, `type`, dates et heures, `nombre_d_animaux`)                                                                    | L'examinateur initial, ou le créateur de la carcasse (carcasse manquante ajoutée en aval). `numero_bracelet` : plus après l'inspection SVI        |
| Examen (`examinateur_*`, `examinateur_initial_offline`)                                                                                                | L'examinateur initial de la fiche                                                                                                                 |
| `examinateur_initial_user_id`                                                                                                                          | Personne : toujours la valeur de la fiche                                                                                                         |
| `examinateur_initial_approbation_*`, `premier_detenteur_offline`                                                                                       | Les rattachés à la fiche et le premier détenteur                                                                                                  |
| `premier_detenteur_user_id/entity_id/name_cache`                                                                                                       | Les rattachés à la fiche ; sinon copie de la fiche                                                                                                |
| Choix du premier détenteur (`premier_detenteur_depot_*`, `_transport_*`, `_prochain_detenteur_*`, `consommateur_final_*`, `partage_entre_chasseurs_*`) | Le premier détenteur. Tout le monde peut **effacer** le dépôt et le transport (renvoi au premier détenteur)                                       |
| Transmission (`current_owner_*`, `next_owner_*` dont sous-traitance, `prev_owner_*`, `svi_entity_id`, `svi_assigned_at`)                               | Le détenteur en cours                                                                                                                             |
| Clôture et signature intermédiaire (`intermediaire_closed_*`, `latest_intermediaire_*`)                                                                | Le détenteur en cours (l'auteur est toujours l'utilisateur courant, pour une de ses entités)                                                      |
| Décision intermédiaire (`intermediaire_carcasse_manquante`, `intermediaire_carcasse_refus_intermediaire_id`, `_refus_motif`)                           | Le détenteur en cours. Un refus ou un manque déjà enregistré n'est levé ou réécrit que si sa ligne d'intermédiaire est celle d'une de ses entités |
| `svi_carcasse_status` hors SVI                                                                                                                         | Le détenteur en cours, limité aux statuts sans décision SVI (`canNonSviWriteStatus`). Sortir d'un refus ou d'un manque : même règle que ci-dessus |
| Inspection SVI (`svi_*` hors `svi_entity_id` / `svi_assigned_at`)                                                                                      | Un utilisateur SVI                                                                                                                                |

Règles hors tableau :

- **Création** : le créateur est l'auteur de la requête, jamais une valeur du corps. `created_at`
  vient du client, pour garder l'ordre de tri des carcasses.
- **Suppression** : l'examinateur ou le premier détenteur, tant que la carcasse n'est pas prise en
  charge en aval. L'auteur d'une carcasse ajoutée en aval, tant que sa demande `NEW_CARCASSE` est en
  attente et que le SVI n'a pas inspecté. Au-delà : superadmin. Code : `canCreatorCancelCarcasse`.
- **Carcasse ajoutée en aval** (demande `NEW_CARCASSE`) : elle reprend le dépôt, le transport et le
  prochain détenteur choisis par le premier détenteur sur une autre carcasse de la fiche qui est
  dans le périmètre de l'auteur.
- **Colonnes « auteur d'une action »** (`*_by_user_id`, `svi_user_id`, `svi_ipm1_user_id`…) : une
  nouvelle valeur est toujours remplacée par l'utilisateur courant. Une valeur déjà enregistrée est
  gardée. Code : `actorUserId`.
- **Entités désignées** : une entité supprimée par l'admin est refusée. Une entité confidentielle
  (CCG, association, circuit court, particulier…) que l'utilisateur ne connaît pas est refusée. Seules
  les valeurs qui changent, sur les champs que l'utilisateur écrit réellement, sont vérifiées. Code :
  `deleted-entities.ts`, `designated-entities.ts`.
- **`svi_assigned_at`** : la date du client est gardée si elle a moins de 48 h, ou si c'est déjà
  celle de la carcasse ou d'une autre carcasse de la fiche. Sinon : date du serveur. Code :
  `getSviAssignedAt`.
- **Statut hors SVI** : `SANS_DECISION`, `MANQUANTE_ETG_COLLECTEUR`, `REFUS_ETG_COLLECTEUR`, et
  `ACCEPTE` seulement 10 jours après l'assignation au SVI, sans inspection. Un manque ou un refus de
  l'intermédiaire peut remplacer une acceptation automatique. Une décision du SVI n'est réécrite que
  par le SVI. Code : `canNonSviWriteStatus`, miroir de `updateCarcasseStatus` côté client.
- **Sanglier** : le SVI ne l'accepte qu'avec un résultat de trichine négatif, quand la
  fonctionnalité trichine est active (`doc/trichine.md` §9).
- **Relation « peut transmettre à »** : créée après l'écriture, seulement si l'utilisateur vient de
  changer `next_owner_entity_id`. Un échec part à Sentry sans faire échouer le sync. Code :
  `ensureCanTransmitRelation`.

### 2.3 Ligne d'intermédiaire (`CarcasseIntermediaire`)

Code : `sync-carcasse-intermediaire.ts`.

- Création : l'entité de la ligne (`intermediaire_entity_id`) doit être une entité de l'utilisateur ;
  l'utilisateur de la ligne est toujours l'utilisateur courant.
- Modification : la ligne **existante** doit appartenir à une entité de l'utilisateur, sinon la
  requête est rejetée (`SyncRejectedError`). Un collègue de la même entité peut la modifier.
- L'identité (entité, rôle, utilisateur) n'est jamais réécrite après la création.

### 2.4 Options du sync en masse

`SyncCarcasseOpts` évite une requête par carcasse quand le lot porte beaucoup de carcasses de la même
fiche :

- `existingFei` : la fiche déjà chargée.
- `existingCarcasse` : la carcasse déjà chargée. `undefined` = pas fournie (on requête), `null` =
  fournie et absente en base (on crée).
- `ensuredRelations` : une promesse par entité destinataire, pour ne créer la relation « peut
  transmettre à » qu'une fois quand les carcasses sont traitées en parallèle.
- `deletedEntityIds` : les entités supprimées parmi celles que le lot référence.

## 3. Décisions

### SYNC-01 — Un compte non activé prépare sa fiche mais ne la transmet pas (2026-06-22, #469)

- **Type** : produit.
- **Décision** : un chasseur formé (numéro CFEI) dont le compte n'est pas encore activé peut créer sa
  fiche, ajouter ses carcasses et nommer le premier détenteur. Il est bloqué à la transmission : au
  premier détenteur si c'est une autre personne, au prochain destinataire s'il est lui-même le premier
  détenteur.
- **Pourquoi** (précisé le 2026-12-17) : éviter la friction « je dois être activé avant de créer une
  fiche », pour que le chasseur s'approprie l'application. Mais Zacharie doit vérifier le compte avant
  qu'il envoie quoi que ce soit à quelqu'un. Ce n'est pas une question d'urgence le jour de la chasse.
- **Détail technique** : le refus est une erreur transitoire, pas un `SyncRejectedError`. `activated`
  bascule dès que l'admin valide le compte, et le client doit renvoyer la carcasse à ce moment-là
  sans recharger l'app.
- **Statut** : active, complétée par SYNC-20 et SYNC-21.

### SYNC-02 — Refuser par défaut toute écriture hors périmètre (2026-08-24, #573)

- **Type** : technique (sécurité).
- **Décision** : l'écriture suit exactement le périmètre de lecture. Le périmètre (`SyncScope`) est
  résolu une fois par requête. Une carcasse créée dans la requête reçoit l'accès tout de suite
  (`scope.grant`), pour que la suite de la même requête (ligne d'intermédiaire, demande de
  modification) puisse porter sur elle : elle naît sans colonne de rattachement.
- **Pourquoi** : avant, le serveur acceptait une écriture `/sync` hors du périmètre de l'utilisateur.
  Le détail du constat n'est pas consigné dans la PR (question ouverte 1).
- **Statut** : active.

### SYNC-03 — Une version périmée ne remplace pas une version plus récente (2026-10-07, #726)

- **Type** : technique.
- **Décision** : le client renvoie la version qu'il a reçue. Si la carcasse a changé depuis par un
  autre utilisateur, le serveur refuse définitivement et touche `updated_at`.
- **Pourquoi** : sans cela, un appareil resté hors ligne écrase les modifications plus récentes d'un
  autre acteur. Toucher `updated_at` fait redescendre la bonne version au prochain chargement delta
  (`GET /carcasse` se fonde sur `carcasse.updated_at`).
- **Statut** : active.

### SYNC-04 — Le créateur est l'auteur de la requête (2026-10-13, #769)

- **Type** : technique (sécurité).
- **Décision** : `created_by_user_id` est posé par le serveur à la création et jamais réécrit.
- **Pourquoi** : non consigné dans la PR. Conséquence aujourd'hui : le créateur d'une carcasse a des
  droits (son identité, son annulation), qu'une valeur fournie par le client permettrait de
  s'attribuer.
- **Statut** : active.

### SYNC-05 — Chaque groupe de champs appartient à un rôle ; sinon la valeur est ignorée (2026-10-16, #771)

- **Type** : technique (sécurité).
- **Contexte** : l'application masquait déjà les champs des autres rôles, mais le serveur acceptait
  toute la carcasse de quiconque y avait accès.
- **Décision** : le tableau de 2.2. Pour un champ qui n'est pas le sien, la valeur du corps est
  ignorée ; la carcasse n'est pas rejetée.
- **Pourquoi** : le client renvoie toujours la carcasse entière, avec les champs des autres rôles
  tels qu'il les a reçus. Leur présence dans le corps n'est donc pas une tentative d'écriture.
- **Rejeté** : rejeter la carcasse quand un champ d'un autre rôle diffère.
- **Statut** : active. Tout nouveau champ de `Carcasse` doit être rangé dans un groupe de 2.2.

### SYNC-06 — Pas de gel général après l'inspection SVI (2026-10-16, #771)

- **Type** : produit.
- **Décision** : après l'inspection SVI, les champs restent modifiables par leur rôle.
- **Pourquoi** : toute écriture est tracée (logs, `version_user_id`), donc une modification tardive
  se retrouve. On préfère pouvoir corriger que bloquer à tort.
- **Statut** : active, sauf pour le numéro de marquage et l'annulation d'une carcasse ajoutée en
  aval (SYNC-18).

### SYNC-07 — Une carcasse ajoutée en aval suit la transmission de sa branche (2026-10-16, #771)

- **Type** : produit.
- **Contexte** : un intermédiaire peut ajouter une carcasse manquante (demande `NEW_CARCASSE`). Il en
  saisit l'identité (numéro, espèce, nombre), pas l'examen. Les choix du premier détenteur (dépôt,
  transport, prochain détenteur) ne lui appartiennent pas.
- **Décision** : la nouvelle carcasse reprend ces choix d'une autre carcasse de la fiche, prise dans
  le périmètre de l'auteur.
- **Pourquoi** : une fiche peut partir chez plusieurs destinataires. La carcasse ajoutée doit suivre
  la même transmission que les carcasses de sa branche, pas celle d'une autre branche.
- **Statut** : active.

### SYNC-08 — Qui supprime une carcasse (2026-10-16, #771)

- **Type** : produit.
- **Décision** : voir « Suppression » en 2.2.
- **Pourquoi** : l'auteur d'une carcasse ajoutée en aval l'annule avec sa demande, même règle que
  l'annulation côté client. La raison de la limite « pas prise en charge en aval » pour les
  chasseurs n'est pas consignée (question ouverte 5).
- **Détail technique** : les carcasses sont synchronisées avant les demandes de modification, donc
  l'annulation de la demande arrive après la suppression de la carcasse : on regarde la demande
  encore en attente. Une carcasse créée et annulée avant sa première synchro n'a pas encore de
  demande côté serveur.
- **Statut** : active.

### SYNC-09 — Le statut de la carcasse n'est pas réservé au SVI (2026-10-16, #771)

- **Type** : technique.
- **Contexte** : `svi_carcasse_status` est recalculé par le client à chaque modification, quel que
  soit le rôle (un refus de l'ETG passe la carcasse en `REFUS_ETG_COLLECTEUR`).
- **Décision** : hors SVI, le statut ne prend que les valeurs que le client calcule sans décision du
  SVI (`canNonSviWriteStatus`).
- **Pourquoi** : réserver le champ au SVI casserait le refus et le manque des intermédiaires. Le
  laisser libre permettrait d'accepter une carcasse sans inspection.
- **Statut** : active, complétée par SYNC-14.

### SYNC-10 — Une carcasse ne change pas de fiche (2026-10-20, #803)

- **Type** : technique (sécurité).
- **Contexte** : les droits par rôle se lisent sur la fiche envoyée avec la carcasse. Un utilisateur
  envoyait une carcasse de son périmètre avec sa propre fiche, pour s'attribuer l'examen initial,
  valider des demandes de modification ou supprimer la carcasse.
- **Décision** : refus définitif si la fiche du corps n'est pas celle de la carcasse enregistrée.
- **Statut** : active.

### SYNC-11 — La date d'assignation au SVI est contrôlée par le serveur (2026-10-20, #804)

- **Type** : technique (sécurité).
- **Contexte** : `svi_assigned_at` ouvre l'acceptation automatique à J+10. Une date antidatée
  permettait d'accepter une carcasse sans inspection.
- **Décision** : voir « `svi_assigned_at` » en 2.2. Le champ est écrit par l'ETG qui assigne (détenteur
  en cours), pas par le SVI.
- **Pourquoi la date du client et pas toujours celle du serveur** : toutes les carcasses d'une
  transmission partagent la même date, et une assignation peut être faite hors ligne. Une carcasse
  manquante ajoutée après l'assignation reprend la date de ses sœurs.
- **Statut** : active. La raison de la valeur 48 h n'est pas consignée (question ouverte 2).

### SYNC-12 — Une entité supprimée ne peut plus être désignée (2026-11-05, #830)

- **Type** : produit.
- **Contexte** : un chasseur gardait dans sa mémoire locale une entité supprimée par l'admin
  (typiquement un commerce qu'il avait créé) et pouvait encore la choisir hors ligne.
- **Décision** : le serveur refuse la modification ; le chasseur voit « Cette entité a été supprimée,
  choisissez-en une autre ». Le contrôle passe avant toute écriture, parce que l'écriture de
  `next_owner_entity_id` crée une relation vers l'entité.
- **Statut** : active.

### SYNC-13 — La relation « peut transmettre à » naît d'un choix de l'utilisateur (2026-11-06, #873)

- **Type** : produit.
- **Contexte** : un chasseur voyait un SVI dans ses destinataires alors qu'il ne lui avait jamais
  rien transmis. Son application renvoyait une carcasse déjà transmise plus loin par l'ETG, et le
  serveur enregistrait le destinataire de l'ETG comme un choix du chasseur.
- **Décision** : la relation est créée seulement si `next_owner_entity_id` vient de changer et que
  l'écriture a été acceptée.
- **Statut** : active.

### SYNC-14 — La transmission et la décision appartiennent au détenteur en cours (2026-11-23, #946)

- **Type** : technique (sécurité).
- **Contexte** : audit de sécurité du 2026-11-11 (préparation du pentest EY). Tout acteur qui avait
  accès à une carcasse pouvait réécrire la transmission et la décision d'un autre. Exemple : après un
  refus de l'ETG, l'examinateur effaçait le refus ou redirigeait la carcasse vers un autre ETG.
- **Décision** : définition du « détenteur en cours » (2.2). Un refus ou un manque déjà déclaré n'est
  levé que par l'entité qui l'a déclaré.
- **Pourquoi les chasseurs tant que la carcasse est chez eux** : l'examinateur désigne le premier
  détenteur et lui transmet la carcasse avant d'en être un détenteur.
- **Statut** : active.

### SYNC-15 — Le premier détenteur personne physique est contrôlé (2026-11-23, #947)

- **Type** : technique (sécurité).
- **Contexte** : audit pré-pentest. Le créateur d'une fiche écrivait un id quelconque dans
  `premier_detenteur_user_id`, puis lisait l'email, le téléphone et l'adresse de cet utilisateur par
  `GET /carcasse`.
- **Décision** : valeurs acceptées : l'utilisateur lui-même, la valeur déjà en base, ou un chasseur
  qu'il a ajouté par son email. Code : `premier-detenteur-user-id.ts`
  (`isAllowedPremierDetenteurUserId`).
- **Détail** : pour un détenteur aval, le premier détenteur porté par la carcasse est toujours la
  copie de la fiche. Sinon il s'inscrirait lui-même comme premier détenteur.
- **Statut** : active.

### SYNC-16 — L'examinateur initial est le créateur de la fiche, pour toujours (2026-11-25, #941)

- **Type** : technique (sécurité).
- **Contexte** : audit pré-pentest. Le premier détenteur se déclarait examinateur initial par une
  requête forgée, puis signait l'examen, posait des anomalies ou supprimait la fiche.
- **Décision** : `examinateur_initial_user_id` de la carcasse est toujours la valeur de la fiche. La
  synchro ne le modifie jamais.
- **Statut** : active.

### SYNC-17 — Le commerce de détail n'écrit jamais une carcasse (2026-12-03, #977)

- **Type** : technique (sécurité).
- **Contexte** : le commerce de détail ne fait que consulter les carcasses qu'on lui livre. Mais
  comme destinataire, il passait les droits du détenteur en cours : par une requête directe, il
  pouvait rediriger la carcasse, déclarer un refus ou changer le statut.
- **Décision** : refus définitif de toute écriture de carcasse par un commerce de détail.
- **Pourquoi un refus et pas un filtre par champ** : son application n'écrit jamais de carcasse ;
  aucun usage réel n'est bloqué.
- **Statut** : active.

### SYNC-18 — Le numéro de marquage est figé après l'inspection SVI (2026-12-07, #1001)

- **Type** : produit.
- **Décision** : une carcasse inspectée par le SVI (IPM1, IPM2 ou clôture) n'est plus renommée, et
  l'auteur d'une carcasse ajoutée en aval ne peut plus l'annuler. Code :
  `is-carcasse-frozen-by-svi.ts` (`isCarcasseFrozenBySvi`), même règle côté client (`isFrozenBySvi`
  dans `CarcasseModificationRequest.tsx`).
- **Pourquoi** : un certificat a pu être émis avec ce numéro.
- **Statut** : active. Exception à SYNC-06.

### SYNC-19 — Une entité confidentielle inconnue ne peut pas être désignée (2026-12-08, #1031)

- **Type** : technique (sécurité).
- **Contexte** : une entité désignée sur une carcasse est ensuite renvoyée par `GET /carcasse`. Une
  requête forgée mettait l'id d'une association ou d'un CCG inconnu dans le « prochain détenteur » ;
  l'API renvoyait alors son nom, son SIRET et son adresse.
- **Décision** : contrôle de toutes les entités désignées sur la carcasse, y compris
  `premier_detenteur_prochain_detenteur_id_cache`. Une entité déjà portée par la carcasse ou la fiche
  enregistrées est acceptée sans requête (la fiche est synchronisée avant ses carcasses).
- **Statut** : active.

### SYNC-20 — Un compte non activé ne désigne que son premier détenteur (2026-12-08, #1035)

- **Type** : technique (sécurité).
- **Contexte** : un compte non validé (CFEI auto-déclaré) désignait par une requête forgée n'importe
  quelle entité. Zacharie envoyait alors « X vous a attribué la fiche » à ses membres, et la carcasse
  entrait dans leurs listes.
- **Décision** : tant que le compte n'est pas validé, une carcasse ne désigne que le chasseur
  lui-même, un chasseur ajouté par son email, ou une association de chasse. Le contrôle passe avant
  la création de la carcasse, pour qu'un refus ne laisse pas une ligne vide en base. Code :
  `designation-compte-non-valide.ts` (`assertCanDesignateBeforeActivation`).
- **Statut** : active.

### SYNC-21 — Les fiches d'un compte non activé ne sont visibles que par lui (2026-12-17, #1061)

- **Type** : produit (sécurité).
- **Contexte** : SYNC-01 laisse un compte non activé préparer sa fiche et nommer son premier
  détenteur. Il fallait dire qui voit cette fiche avant l'activation.
- **Décision** :
  - Tant que l'examinateur initial n'est pas activé, aucun autre chasseur n'accède à ses fiches :
    premier détenteur désigné, membres de l'association, partage entre chasseurs, propriétaire du CCG.
    Même règle en lecture et en écriture. Code : `carcasse-access.ts` (`EXAMINATEUR_INITIAL_ACTIVE`).
  - Un compte non activé n'accède pas aux fiches de ses entités, même s'il en est administrateur.
    Code : `user-entities.ts`.
  - Un premier détenteur non activé ne peut pas partager une fiche entre chasseurs, même reçue d'un
    compte activé. Le refus est transitoire, comme pour la transmission (SYNC-01). Un partage fait avant
    une désactivation reste. Code : `sync-carcasse.ts` (`syncCarcasse`).
  - Un compte non activé ne déclenche aucune notification d'attribution, de transmission ou de partage. Code :
    `carcasse-side-effects.ts`.
  - À l'activation, ses fiches arrivent chez les autres chasseurs à leur prochain chargement, sans
    notification. Code : `carcasses-reload.ts` (`onUserActivationChange`).
  - La règle vaut aussi pour un compte **désactivé** (par exemple après un changement de numéro CFEI) :
    les autres chasseurs perdent l'accès à ses fiches jusqu'à la nouvelle validation.
  - Les collecteurs, ETG et SVI gardent les fiches déjà transmises.
- **Pourquoi** : un compte non vérifié peut envoyer du spam, et ne doit pas lire les données des
  autres. La règle stricte sur `activated` est la plus simple.
- **Conséquence** : après une désactivation, une copie locale peut rester sur l'appareil des autres
  chasseurs jusqu'au contrôle d'intégrité, au plus 6 h (`doc/rechargement-complet.md`).
- **Statut** : active.

### SYNC-22 — Le premier détenteur accède à la fiche dès la certification de l'examen (2026-06-22, #469 ; étendue le 2026-12-17, #1061)

- **Type** : produit.
- **Contexte** : #469 posait la condition pour les associations seulement. Une autre personne choisie
  comme premier détenteur voyait la fiche, et était prévenue, dès le choix.
- **Décision** : quand un compte activé nomme un premier détenteur, association ou autre personne,
  celui-ci accède à la fiche dès que l'examen est certifié (case « J'ai certifié »), sans attendre le
  clic sur « Transmettre ». Avant la certification :
  - il ne la voit pas. Code : `carcasse-access.ts` (`current_owner_role` différent de
    `EXAMINATEUR_INITIAL`) ;
  - il ne peut pas la modifier : l'écriture suit la lecture (SYNC-02). Code : `sync-scope.ts`
    (`canWriteFei`) ;
  - il n'est pas prévenu : « … vous a attribué la fiche » part à la certification. S'il est remplacé
    avant, il ne reçoit rien. Code : `carcasse-side-effects.ts` (`nextOwnerJustReceived`).
- **Pourquoi** : demande produit. Le détail de la raison n'est pas consigné.
- **Rejeté** (2026-12-17) : montrer la fiche dès le choix du premier détenteur.
- **Statut** : active.

## 4. Questions ouvertes

1. SYNC-02 : quel était le constat exact avant #573 (la PR n'a pas de description) ?
2. SYNC-11 : pourquoi 48 h de tolérance pour une assignation faite hors ligne ?
3. Cas connu, non traité : si la dernière écriture de `syncCarcasse` échoue après la création, la
   carcasse reste en base sans colonne de rattachement, donc hors du périmètre de tout le monde. Au
   prochain envoi, elle est refusée définitivement. #979 écrivait la carcasse en une seule fois, mais
   la PR a été fermée sans être fusionnée : pourquoi, et faut-il la reprendre ?
4. Le titre de #1001 dit « seul le détenteur actuel peut corriger le numéro de marquage ». Dans
   `syncCarcasse`, c'est l'examinateur ou le créateur qui écrit `numero_bracelet` ; la règle du
   détenteur actuel est dans les demandes de modification. Les deux règles sont-elles voulues ?
5. SYNC-08 : pourquoi l'examinateur et le premier détenteur ne suppriment-ils plus une carcasse prise
   en charge en aval ?
