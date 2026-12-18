# Ventes / dons du premier détenteur

Dernière vérification avec le code : 2026-12-17 (`2e06eb07`).

## 1. Périmètre

Ce fichier couvre la section « Destinataires » de la fiche, côté premier détenteur : comment il
répartit ses carcasses entre un ou plusieurs destinataires, ou les garde, puis transmet.

Il ne couvre pas :

- La désignation du premier détenteur par l'examinateur (`examinateur-select-next.tsx`) : pas encore
  d'ADR.
- La création d'un destinataire et sa classification : pas encore d'ADR.
- Ce que le serveur accepte d'écrire : [droits-ecriture-sync.md](droits-ecriture-sync.md).
- L'alerte trichine pour le sanglier en circuit court : `doc/trichine.md`.

Tout le code est dans
`app-local-first-react-router/src/routes/chasseur/premier-detenteur-select-next.tsx`, sauf mention
contraire.

Mots utilisés ici :

- **Vente / don** (ou lot) : un destinataire + son stockage + son transport + les carcasses
  concernées. Code : `DispatchGroup`.
- **Garder** : usage domestique privé (« Moi-même ») ou repas de chasse (association). Les carcasses
  ne partent chez personne. Code : `utils/usage-domestique.ts` (`USAGE_DOMESTIQUE_ID`).
- **Partage entre chasseurs** : les carcasses sont réparties entre des chasseurs, sans destinataire.
  Code : `utils/partage-entre-chasseurs.ts` (`PARTAGE_ENTRE_CHASSEURS_ID`).
- **Carcasse libre** : une carcasse qui n'est dans aucune autre vente / aucun autre don.

## 2. Spec

### 2.1 Modèle

- Il n'y a pas de lot en base. La transmission est portée par chaque carcasse
  (`premier_detenteur_prochain_detenteur_id_cache`, `premier_detenteur_depot_*`,
  `premier_detenteur_transport_*`, `next_owner_*`).
- Les ventes / dons déjà transmis sont reconstruits à l'affichage : les carcasses envoyées sont
  regroupées par destinataire + stockage + transport. Ces cartes sont consultables, plus modifiables.
  Code : `ventesDonsDejaEnvoyes`.
- Les carcasses gardées forment un groupe à part, sous l'identifiant réservé `USAGE_DOMESTIQUE_ID`.
- Les carcasses partagées entre chasseurs aussi, par liste de chasseurs. La liste est sur la carcasse
  (`partage_entre_chasseurs_at`, `partage_entre_chasseurs_destinataires`) ; le serveur en déduit
  `partage_entre_chasseurs_emails`, qui donne l'accès en lecture.

### 2.2 La modale, en étapes

1. **Destinataire**. Pour un partage entre chasseurs, une étape **Chasseurs** (facultative) suit.
2. **Carcasses** : seulement s'il y a plus d'une carcasse.
3. **Stockage**.
4. **Transport** : seulement si le premier détenteur doit l'organiser. Pas de transport quand le
   destinataire vient chercher les carcasses (collecteur professionnel) ou est en bout de chaîne
   (consommateur final, commerce de détail, repas de chasse ou associatif, circuit court). Code :
   `needTransportForType`.

- Garder, ou partager entre chasseurs : ni stockage ni transport.
- Le nombre d'étapes peut diminuer quand on change de destinataire (ETG → collecteur) : l'étape
  courante est bornée.
- La création d'un destinataire se fait dans la modale elle-même, pas dans une seconde modale.
- Une vente / un don enregistré mais pas encore transmis se supprime depuis la première étape de la
  modale. La modale d'édition se ferme avant que la confirmation s'ouvre.

### 2.3 Choix du destinataire

- On propose d'abord, en boutons radio, les destinataires que le chasseur a enregistrés : du plus
  récemment utilisé au plus ancien (d'après les carcasses présentes sur l'appareil), puis ceux
  jamais utilisés.
- « Moi-même » est toujours proposé si le premier détenteur est le chasseur ; « Repas de chasse » si
  c'est son association. « Partage entre chasseurs » est toujours proposé aussi. Ce sont les seuls
  choix tant que le chasseur n'a enregistré aucun destinataire.
- « Envoyer à un autre destinataire » ouvre la recherche. Un nom introuvable propose de créer le
  destinataire, avec la raison sociale préremplie.
- On ne propose que les CCG et les partenaires de circuit court que le chasseur a lui-même
  enregistrés. Le store contient aussi ceux vus sur des fiches (relation `NONE`) : ils sont écartés.
  Exception : un CCG qui est déjà le dépôt d'une carcasse de la fiche.
- Le destinataire d'une fiche précédente n'est repris que s'il fait partie des destinataires
  proposés.
- Quand le premier détenteur est une association qui garde les carcasses, c'est elle le
  destinataire, présentée avec le type « repas de chasse ou associatif » dans toute la modale.

### 2.4 Répartition des carcasses

- Deux modes : « Toutes les carcasses restantes » (par défaut) ou « Une partie seulement ». Les deux
  démarrent avec toutes les carcasses libres retenues ; le second sert à en retirer.
- « Toutes » ne prend que les carcasses libres. Les carcasses d'une autre vente apparaissent sous
  « Part ailleurs » ; les reprendre est un geste explicite.
- À la validation, la liste des carcasses est figée : « toutes » n'est pas un drapeau.
- Une carcasse n'est que dans une vente / un don : valider une vente retire ses carcasses des autres.
- Une carcasse créée après l'ouverture de la section rejoint le lot par défaut. Une carcasse
  supprimée, ou partie dans un autre lot, est retirée des lots.
- Changer de destinataire dans la modale remet la répartition dans l'état de l'ouverture.

### 2.5 Transmission

- Il faut au moins un destinataire.
- Une vente / un don sans carcasse bloque la transmission : « Un destinataire n'a plus aucune
  carcasse : attribuez-lui des carcasses ou supprimez-le ».
- Des carcasses non attribuées ne bloquent pas : on peut ne transmettre qu'une partie de la fiche.
  Une alerte signale le reste.
- Si toutes les carcasses sont gardées ou partagées entre chasseurs, la fiche est clôturée et non transmise : le bouton devient
  « Clôturer ». Code : `onClotureChange`.
- Celui qui transmet devient le détenteur courant (cas du membre d'une association).
- Le destinataire est une entité : la transmission efface `next_owner_user_id`.
- Compte non activé : la préparation est permise, le bouton de transmission ne fait rien (voir
  SYNC-01 dans [droits-ecriture-sync.md](droits-ecriture-sync.md)).

## 3. Décisions

### VD-01 — Une fiche peut partir chez plusieurs destinataires (2026-03-12, #188)

- **Type** : produit.
- **Décision** : le premier détenteur répartit les carcasses d'une fiche entre plusieurs
  destinataires. La transmission est donc portée par chaque carcasse.
- **Pourquoi** : non consigné (question ouverte 1).
- **Statut** : active.

### VD-02 — La carcasse manquante ne reste pas en arrière (2026-08-14, #581)

- **Type** : produit.
- **Contexte** : l'état des lots est figé à l'ouverture de la section. Une carcasse créée après coup
  n'était dans aucun lot : la fiche partait sans elle, et elle devenait orpheline, impossible à
  transmettre comme à clôturer.
- **Décision** : une carcasse créée après coup rejoint le lot par défaut. Une carcasse qui n'est
  plus à envoyer est retirée des lots.
- **Statut** : active.

### VD-03 — Une modale en étapes, et pas de lot en base (2026-08-28, #555)

- **Type** : produit.
- **Décision** : chaque vente / don se saisit dans une modale en étapes (2.2). Les ventes déjà
  transmises sont reconstruites depuis les carcasses (2.1).
- **Pourquoi la reconstruction** : sans elle, une transmission partielle laissait la liste vide quand
  le chasseur revenait sur la fiche.
- **Pourquoi la modale en étapes** : non consigné (question ouverte 2).
- **Choix arrêtés dans la même PR** :
  - Une seule carcasse : l'étape « Carcasses » n'apporte rien, elle est sautée.
  - Une vente sans carcasse bloque la transmission, sinon la fiche part avec un destinataire qui ne
    reçoit rien. Des carcasses non attribuées ne bloquent pas.
  - La liste des carcasses est figée à la validation.
  - Le destinataire se crée dans la modale elle-même, et la modale d'édition se ferme avant la
    confirmation de suppression : les modales DSFR ne s'empilent pas proprement (leur verrou de
    défilement est un booléen).
- **Statut** : active.

### VD-04 — « Toutes les carcasses » par défaut, on retire ce qui reste (2026-09-10, #620)

- **Type** : produit.
- **Décision** : les carcasses libres sont retenues par défaut. Les carcasses déjà attribuées
  ailleurs sont sous « Part ailleurs ». Les sections vides sont masquées.
- **Pourquoi** : dans la très grande majorité des cas, tout part chez le même destinataire. Le
  chasseur n'a qu'à retirer une à une les carcasses qui ne partent pas.
- **Rejeté** : l'état précédent, où les carcasses non attribuées étaient sous « Reste à attribuer »
  et devaient être ajoutées une à une.
- **Statut** : active.

### VD-05 — Garder des carcasses est un destinataire comme un autre (2026-09-14, #614)

- **Type** : produit.
- **Décision** : l'usage domestique privé se choisit dans la même modale, comme un destinataire,
  sauf que rien ne bouge : pas de prochain détenteur, pas de stockage, pas de transport. Ces
  carcasses forment un groupe à part.
- **Pourquoi le groupe à part** : sans destinataire, elles retomberaient dans « à attribuer », ou se
  mélangeraient dans un groupe sans destinataire, sans stockage et sans transport.
- **Statut** : active, étendue par VD-08.

### VD-06 — Seuls les partenaires enregistrés par le chasseur sont proposés (2026-09-23, #653 ; 2026-12-07, #1011)

- **Type** : produit.
- **Décision** : les partenaires de circuit court vus seulement sur des fiches ne sont pas proposés
  (#653). Même règle pour les CCG, sauf le CCG qui est déjà le dépôt d'une carcasse de la fiche
  (#1011).
- **Pourquoi** : pour les CCG, le serveur refuse un dépôt dans un CCG que le chasseur n'a pas
  enregistré (voir SYNC-19 dans [droits-ecriture-sync.md](droits-ecriture-sync.md)). Pour le circuit
  court, la raison n'est pas consignée (question ouverte 6).
- **Statut** : active.

### VD-07 — Les destinataires habituels en boutons radio (2026-11-12, #913)

- **Type** : produit.
- **Décision** : les destinataires enregistrés s'affichent en boutons radio, les plus récents
  d'abord, avec « Moi-même ». La recherche passe derrière « Envoyer à un autre destinataire ». Un
  nom introuvable ouvre la création, raison sociale préremplie.
- **Pourquoi** : le premier détenteur choisit plus vite son prochain détenteur.
- **Rejeté** : l'état précédent, une liste déroulante avec des pastilles au-dessus.
- **Statut** : active.

### VD-08 — Repas de chasse, et clôture quand rien ne part (2026-11-18, #928)

- **Type** : produit.
- **Décision** :
  - Une association premier détenteur peut garder ses carcasses pour un repas de chasse. Elle est
    le destinataire, avec le type « repas de chasse ou associatif ».
  - Quand toutes les carcasses restent chez le premier détenteur, la fiche se clôture au lieu
    d'être transmise.
  - « Moi-même » ou « Repas de chasse » est proposé dès la première fiche, sans destinataire
    enregistré (corrigé le 2026-11-19, #931).
- **Pourquoi** : non consigné (question ouverte 3).
- **Statut** : active.

### VD-09 — La transmission à une entité efface le premier détenteur comme prochain détenteur (2026-12-03, #989)

- **Type** : technique.
- **Contexte** : l'examinateur désigne le premier détenteur en le posant comme `next_owner_user_id`.
  Quand ce premier détenteur transmettait à un ETG, la valeur restait, et la fiche restait
  « À compléter » dans sa liste jusqu'à la prise en charge par l'ETG.
- **Décision** : la transmission met `next_owner_user_id` à `null`.
- **Statut** : active.

### VD-10 — Partager le gibier entre chasseurs clôture la fiche (2026-12-15, #1051 et #1052)

- **Type** : produit.
- **Décision** :
  - Le premier détenteur peut choisir « Partage entre chasseurs ». Il n'y a ni stockage ni transport,
    et la fiche est clôturée.
  - La liste des chasseurs est facultative (#1052). Sans liste, personne n'est prévenu.
  - Un chasseur inscrit est notifié et lit la fiche. Une adresse inconnue reçoit le PDF et un lien
    d'inscription.
  - Ce partage donne un accès en lecture seule, jamais un droit d'écriture dans `/sync`.
- **Statut** : active, étend VD-08.

## 4. Questions ouvertes

1. VD-01 : quel besoin a déclenché le dispatch vers plusieurs destinataires ?
2. VD-03 : pourquoi une modale en étapes plutôt que le formulaire en ligne d'avant ?
3. VD-08 : pourquoi clôturer la fiche quand tout est gardé, plutôt que la laisser ouverte ?
4. Le transport n'est pas demandé pour un collecteur professionnel « parce qu'il vient chercher les
   carcasses ». Est-ce toujours vrai, ou un collecteur peut-il se faire livrer ?
5. Des carcasses non attribuées ne bloquent pas la transmission. Est-ce un choix produit (le chasseur
   vend en plusieurs fois) ou une tolérance ?
6. VD-06 : pourquoi ne pas proposer un partenaire de circuit court vu sur une fiche précédente ?
