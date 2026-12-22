# ADR — specs et registre des décisions

Un fichier par domaine. Chaque fichier a deux parties :

1. **Spec** : comment la fonctionnalité marche aujourd'hui. C'est la référence : si le code et la spec
   ne disent pas la même chose, l'un des deux a un bug.
2. **Décisions** : le registre des décisions produit et techniques, avec la date, la raison et le
   commit ou la PR. Une décision n'est jamais supprimée : une nouvelle décision la remplace.

Ces fichiers remplacent les longs commentaires du code. La raison d'une règle s'écrit ici, pas dans
un commentaire.

## Index

| Domaine                                       | Fichier                                                              | Identifiants |
| --------------------------------------------- | -------------------------------------------------------------------- | ------------ |
| Déconnexion, changement de session, WebView   | [deconnexion.md](deconnexion.md)                                     | `DECO-nn`    |
| Droits d'écriture du `/sync` (qui écrit quoi) | [droits-ecriture-sync.md](droits-ecriture-sync.md)                   | `SYNC-nn`    |
| Ventes / dons du premier détenteur            | [ventes-dons-premier-detenteur.md](ventes-dons-premier-detenteur.md) | `VD-nn`      |

Les autres documents de `doc/` restent des inventaires ou des guides (`emails.md`, `matomo.md`,
`donnees-exposees.md`, `proconnect-admin.md`…). Un ADR y renvoie, il ne les recopie pas.

## Règles

- Un changement de règle = le même commit met à jour la spec et ajoute une décision.
- Pas de raison dans un commentaire de code. Si une ligne ressemble à un bug sans sa raison, un
  commentaire court donne l'identifiant et quelques mots :
  `// SYNC-17 : le commerce de détail n'écrit jamais une carcasse`.
- On cite le code par fichier et symbole (`utils/disconnect.ts`, `clearLocalAppState`), pas par numéro
  de ligne.
- Chaque décision porte sa date (celle du commit ou de la PR qui l'a introduite) et sa référence
  (`#771`, ou le hash court s'il n'y a pas de PR).
- Chaque décision porte un type : `produit` (ce que voit ou peut faire l'utilisateur) ou `technique`.
- Raison inconnue : écrire « Pourquoi : non consigné » et ajouter la règle aux questions ouvertes.
  On n'invente pas une raison : on la demande.
- Le dépôt est public : une faille non corrigée se décrit dans un ticket Notion, pas ici. La décision
  renvoie vers le ticket.
- Quand on retire un commentaire du code, son contenu passe dans l'ADR du domaine. On ne nettoie pas
  les commentaires du code qu'on ne touche pas.

## Gabarit d'un fichier de domaine

```markdown
# <Domaine>

Dernière vérification avec le code : AAAA-MM-JJ (`<commit>`).

## 1. Périmètre

Ce que couvre ce fichier, ce qu'il ne couvre pas (et le fichier qui le couvre).

## 2. Spec

### 2.1 <Sujet>

- Règle. Code : `chemin/fichier.ts` (`symbole`).

## 3. Décisions

### <ID>-01 — <Titre court> (AAAA-MM-JJ, #PR)

- **Type** : produit | technique.
- **Contexte** : le problème.
- **Décision** : ce qu'on fait.
- **Pourquoi** : la raison.
- **Rejeté** : les options écartées (s'il y en a).
- **Statut** : active | remplacée par <ID>-nn.

## 4. Questions ouvertes

Les règles que le code applique mais que personne n'a décidées, et celles dont la raison manque.
```
