# Infos complémentaires facultatives sur les carcasses — design

Date : 2026-12-08 · Statut : en attente de validation

## Intention

Plusieurs retours terrain demandent que le chasseur puisse ajouter des informations facultatives sur ses
carcasses, **pour que le destinataire (ETG, et le collecteur avant lui) s'en serve à la réception** :

- l'ETG veut le **sexe** des cerfs (mâle / biche) — ticket Notion « [CARCASSE] Permettre aux chasseurs de préciser le sexe du cerf / biche » ;
- certains destinataires veulent le **délai tir → éviscération** de chaque carcasse, comme sur la fiche papier — « [CARCASSE] Avoir des champs dédiés pour l'heure de tir et l'heure d'éviscération de chaque carcasse » ;
- un collecteur reprend le **poids** pesé par des chasseurs de confiance sans repeser — « [CHASSEUR] Renseigner le poids des carcasses » ;
- un ETG suggère les **températures** (carcasse ; la chambre froide est hors périmètre, voir Non-objectifs) — « [CHASSEURS] Pouvoir enregistrer les températures des carcasses et de la chambre froide ».

Ticket parent : « [CARCASSE] Rajouter des champs facultatifs pour l'examinateur initial ».

Contrainte principale : **ne pas alourdir l'interface** des chasseurs qui ne veulent pas saisir ces infos.

## Objectifs

- Le chasseur qui le souhaite saisit, pour chaque carcasse de grand gibier, une liste fixe d'infos complémentaires.
- Le destinataire (ETG, collecteur, SVI) voit ces infos sur la carcasse, dans l'app.
- Un chasseur qui n'y touche pas ne voit qu'un bouton de plus dans l'écran d'une carcasse de grand gibier. Rien ne change pour le petit gibier.

## Non-objectifs

- Températures relevées **par l'ETG / le collecteur à réception** (ticket « [COLLECTEUR - ETG] … enregistrer les températures des carcasses que je prends en charge ») : autre acteur, autre écran. À traiter ensuite, en réutilisant le même principe.
- **Température de la chambre froide** : info du local de dépôt (CCG), saisie par le premier détenteur et non par l'examinateur ; la ranger sur la fiche toucherait la recopie fiche → carcasse. Ticket à part, avec les températures à réception (décidé par Tangi).
- **Petit gibier** : une « carcasse » y est un lot (`nombre_d_animaux`), un poids ou une température de lot serait ambigu pour le destinataire. Aucun champ ajouté pour le petit gibier (décidé par Tangi).
- Champs configurables par une fédération ou une entité.
- Réglage dans le profil pour afficher les champs d'office.
- Afficher ces infos dans l'extrait PDF de la fiche : pas pour l'instant, uniquement dans l'app (décidé par Tangi).
- Infos à usage personnel du chasseur (plan de chasse, tireur) : le commentaire libre existant suffit.
- Toucher aux heures « première mise à mort » / « dernière éviscération » de la fiche : elles restent telles quelles et obligatoires comme aujourd'hui (pas de logique « si toutes les carcasses ont leur heure, on masque celle de la fiche »).
- Ajouter les nouveaux champs (sexe, poids, température) à l'API publique v1 : hors périmètre pour l'instant (choix de Claude). Les heures de tir et d'éviscération y figurent déjà dans les swaggers et sortiront donc une fois saisies : c'est acceptable.

## Anti-objectifs (échec même si ça marche)

- Un champ devient obligatoire, ou bloque la transmission de la fiche.
- L'écran carcasse d'un chasseur qui ne clique pas sur le bouton change autrement que par ce bouton.
- Une info est saisie mais n'apparaît pas chez le destinataire.

## Approches envisagées

|                 | Approche                                                                                                                                                              | Pour                                                                  | Contre                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------- |
| **A (choisie)** | Bouton « Infos complémentaires (facultatif) » dans l'écran de chaque carcasse, qui déplie les champs — même motif que le bouton « Ajouter une anomalie (facultatif) » | Aucun réglage, motif déjà connu des chasseurs, rien à faire découvrir | Un clic par carcasse pour qui saisit systématiquement       |
| B               | Réglage profil « Je renseigne des infos complémentaires » qui affiche les champs d'office                                                                             | Zéro changement pour les autres, pas de clic en plus                  | Nouveau champ User + interrupteur, option à faire connaître |
| C               | Comme B, mais choix champ par champ                                                                                                                                   | Écran au plus juste                                                   | 6 cases dans le profil, plus de combinaisons, gain faible   |

Liste fixe plutôt que champs configurables : choisi par Tangi (affichage propre côté destinataire).
Approche A choisie par Tangi.

## Ce qui est décidé

### Liste des infos (fixe)

Grand gibier uniquement, toutes sur la carcasse, saisies par l'examinateur :

| Info                       | Type / unité   |
| -------------------------- | -------------- |
| Heure de tir               | heure `HH:mm`  |
| Heure d'éviscération       | heure `HH:mm`  |
| Sexe                       | mâle / femelle |
| Poids                      | nombre, kg     |
| Température de la carcasse | nombre, °C     |

Toutes facultatives, sans valeur par défaut.

### Données

- `Carcasse.heure_mise_a_mort` et `Carcasse.heure_evisceration` **existent déjà** (String, déjà synchronisées, écrites si `canWriteIdentity` dans `api-express/src/utils/sync-carcasse.ts`, déjà affichées pour l'heure de mise à mort dans `CardCarcasse.tsx`). Aucun champ de saisie ne les remplit aujourd'hui : on les réutilise.
- Nouvelles colonnes nullables sur `Carcasse` : sexe (enum Prisma à créer, 2 valeurs), poids (Float, kg), température (Float, °C). Noms exacts laissés au builder, en suivant la convention `examinateur_*` des champs saisis par l'examinateur.
- Les mêmes colonnes, nullables, dans `CarcasseHistory` (sinon `history-tables.test.ts` échoue).
- Migration Prisma (ajout de colonnes), pas de reprise de données.
- Écriture côté serveur : mêmes droits que les autres champs d'identité de la carcasse (`canWriteIdentity` = examinateur ou créateur), dans `sync-carcasse.ts`.
- Ces champs ne sont **pas** des champs de fiche recopiés sur la carcasse : pas de dual-write `mapFeiFieldsToCarcasse` / `syncCarcasseDates`.

### Saisie (chasseur)

- Dans `CarcasseExamenInitialForm.tsx` (utilisé par la modale de la liste et par la page détail carcasse), un bouton secondaire « Infos complémentaires (facultatif) », affiché une fois l'espèce choisie **et seulement pour le grand gibier**, comme celui des anomalies.
- Le bouton déplie les champs. Quand au moins une info est remplie, le libellé le signale (ex. « Infos complémentaires (2) »), comme « Anomalies (n) ».
- Enregistrement local-first au blur, une écriture store + un log `examinateur-carcasse-edit` par saisie, comme le commentaire.
- Le chasseur peut modifier ces infos dans les mêmes conditions que les autres champs de la carcasse (pas de règle nouvelle).

### Affichage (destinataire)

- Chaque info remplie apparaît sur la carcasse pour l'ETG, le collecteur et le SVI (`CardCarcasse` et l'écran détail de la carcasse). Une info vide n'apparaît pas.
- L'heure de tir suit l'affichage existant (« Mise à mort : JJ/MM/AAAA à HH:mm »).

### Découpage (choix de Claude)

- Le dev part de `main`, dans sa propre session et sa propre PR (une session = un sujet). La spec est déplacée sur cette branche.

### Suivi

- Le bouton porte un `data-matomo` ; mettre à jour `doc/matomo.md`.
- Test e2e Playwright : un chasseur ouvre une carcasse, déplie les infos, saisit sexe + poids, transmet ; l'ETG voit les valeurs sur la carcasse.

## Laissé au builder

- Noms des colonnes et de l'enum, libellés exacts des champs (« Poids (kg) », « Température (°C) »…), bornes de validation raisonnables (poids > 0, température entre -30 et 50 °C par ex.).
- Présentation précise du dépliage (panneau dans le formulaire ou sous-écran comme `AnomaliePicker`).
- Format d'affichage côté destinataire, tant qu'il reste lisible et cohérent avec `CardCarcasse`.
