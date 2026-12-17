# Déconnexion, changement de session et navigation dans la WebView

Dernière vérification avec le code : 2026-12-17 (`2e06eb07`).

## 1. Périmètre

Ce fichier couvre la fin d'une session dans l'app web et mobile : déconnexion manuelle, session
expirée (401), connexion d'un admin « en tant que » un autre utilisateur, connexion sur un appareil
où une session précédente n'a pas été fermée. Il couvre aussi la façon de naviguer vers
`/app/connexion` sans sortir de la WebView Expo.

Il ne couvre pas :

- La session côté serveur (cookie, JWT, ProConnect) : `doc/proconnect-admin.md`.
- Le stockage local et la synchronisation eux-mêmes : `doc/audit-local-first-2026-10.md`.
- Plusieurs onglets ouverts : seuls les deux messages envoyés aux autres onglets pendant le vidage
  sont décrits ici (2.3).

Tout le code est dans `app-local-first-react-router/src/`.

## 2. Spec

### 2.1 Les trois fonctions

- `disconnect({ reason, communication?, redirectTo? })` est la seule fin de session. Elle est appelée
  par le bouton « Déconnexion » (`components/RootDisplay.tsx`) et par toute réponse 401 de l'API
  (`services/api.ts`). Code : `utils/disconnect.ts` (`disconnect`).
  - `reason` : étiquette libre pour les logs et les annulations (`logout`, `401`…).
  - `communication` : message affiché en bandeau sur `/app/connexion`.
  - `redirectTo` : page où renvoyer l'utilisateur après sa reconnexion. Seul le 401 le renseigne.
- `clearLocalAppState(reason)` vide les données locales sans fermer la session : elle annule les
  chargements en cours, vide IndexedDB et le localStorage, puis attend 1500 ms. Elle ne touche ni
  `useUser`, ni le store Zustand en mémoire, ni le jeton. Elle est appelée par `disconnect`, par la
  connexion « en tant que » (`components/ConnexionButton.tsx`), par la création de compte et par
  l'invitation (`routes/connexion/creation-de-compte.tsx`, `routes/connexion/invitation.tsx`).
- `clearPreviousSessionLocalState(reason)` est appelée à la connexion et à la réinitialisation du mot
  de passe (`routes/connexion/index.tsx`, `routes/connexion/reset-mot-de-passe.tsx`). Si le store
  contient encore des fiches, des carcasses, des logs ou un curseur de synchronisation, elle appelle
  `clearLocalAppState` puis `reset()`.

### 2.2 Ordre des étapes de `disconnect`

1. Effacer le JWT natif (`setNativeAuthToken(null)`).
2. `clearLocalAppState` : `useUser` est encore rempli pendant cette étape.
3. Dans un seul `flushSync` : naviguer vers `/app/connexion` par `pushState` + `popstate`, vider
   `useUser`, remettre le store Zustand à zéro.
4. Vider le stockage persistant de `useUser`.

Un deuxième appel pendant qu'une déconnexion est en cours ne fait rien.

### 2.3 Pendant le vidage

- Un drapeau (`setLocalTeardownInProgress`, `zustand/idb-sliced-storage.ts`) est levé pendant
  `clearLocalAppState`. Tant qu'il est levé, le stockage persistant ignore les écritures, et
  `syncData`, `loadCarcasses` et `loadMyRelations` refusent de démarrer.
- Les autres onglets reçoivent `local-state-clearing` (ils cessent d'écrire) puis
  `local-state-cleared` (ils se rechargent). Code : `utils/tabs-broadcast.ts`.
- `clearCache` (`services/indexed-db.ts`) ne supprime pas le JWT natif et se termine toujours, même
  en échec (après 10 essais, l'erreur part à Sentry).
- L'attente de 1500 ms est sautée dans les tests Playwright (`VITE_TEST_PLAYWRIGHT`).

### 2.4 Navigation

- On ne navigue jamais par `window.location.href = ...`. On utilise `navigate` de React Router, ou
  `history.pushState` + un événement `popstate` là où il n'y a pas de hook.
- `<BrowserRouter useTransitions={false}>` (`main.tsx`) est nécessaire au `flushSync` de l'étape 3.

## 3. Décisions

### DECO-01 — Naviguer par `pushState`, jamais par `window.location.href` (2026-04-30, #341)

- **Type** : technique.
- **Contexte** : dans l'app mobile, la déconnexion ouvrait la page de connexion dans Safari.
  La WebView Expo ne laisse passer un chargement de page que si l'URL commence par son adresse de
  départ (serveur local + page d'arrivée de l'utilisateur, par exemple `…/app/chasseur`). Toute
  autre URL, `/app/connexion` comprise, part dans le navigateur du téléphone (`expo/ExpoApp.tsx`,
  `onShouldStartLoadWithRequest`). Cette explication vient de la lecture du code : le commit
  d'origine notait seulement le symptôme.
- **Décision** : `pushState` + `popstate` (ou `navigate`) pour toute navigation interne.
- **Pourquoi** : `pushState` ne déclenche aucun chargement de page, donc la WebView ne voit rien passer.
- **Conséquence** : la page n'est pas rechargée, la mémoire JS survit. Tout ce qu'un rechargement
  effaçait gratuitement doit être effacé à la main : voir DECO-02.
- **Statut** : active.

### DECO-02 — Une seule fonction de déconnexion, qui efface tout à la main (2026-05-25, #402)

- **Type** : technique.
- **Contexte** : un test échouait parce que le cache n'était pas bien vidé et que les requêtes en
  cours n'étaient pas annulées. Chaque écran avait son propre nettoyage, et ils divergeaient. Cas
  réel : `lastUpdateFromServer` n'était pas remis à zéro et cassait la synchro delta de la session
  suivante (test e2e `117-dispatch-2-etg-isolation-negative`).
- **Décision** : `disconnect()` est la seule fin de session. `clearLocalAppState()` est le seul
  vidage des données locales, partagé avec la connexion « en tant que ».
- **Pourquoi** : un état en mémoire oublié fuit dans la session suivante. Une seule fonction = un
  seul endroit à tenir à jour quand on ajoute un état.
- **Statut** : active. Tout nouvel état en mémoire (store, cache de module) doit être vidé par
  `clearLocalAppState` ou par `reset()`.

### DECO-03 — Naviguer et vider l'utilisateur dans le même rendu (2026-05-25, #402)

- **Type** : technique.
- **Contexte** : deux réactions se croisent. Si `user` devient `null` alors que la page d'un rôle est
  encore affichée, le layout du rôle redirige vers `/app/connexion?redirect=<page>`. Si on arrive sur
  `/app/connexion` alors que `user` est encore rempli, la page de connexion renvoie vers la page du
  rôle.
- **Décision** : `pushState` + `popstate`, `useUser.setState({ user: null })` et `reset()` sont dans
  un seul `flushSync`. Le nettoyage asynchrone (étape 2) se fait avant, avec `useUser` encore rempli.
- **Pourquoi** : Zustand et React Router s'abonnent par `useSyncExternalStore`, qui ne regroupe pas
  les mises à jour. Sans `flushSync`, il y a deux rendus, et la page de connexion voit l'ancien
  `user` entre les deux.
- **Statut** : active, complétée par DECO-07.

### DECO-04 — Attendre 1500 ms après le vidage (2026-05-15, #379)

- **Type** : technique.
- **Décision** : `clearLocalAppState` attend 1500 ms après `clearCache`, sauf en test Playwright.
- **Pourquoi** : laisser les écritures en attente se terminer avant de changer d'utilisateur. 1500 ms
  est une valeur prudente, pas une valeur calculée. Elle ne gêne pas l'utilisateur.
- **Rejeté** (2026-12-17) : supprimer l'attente parce que le drapeau de DECO-05 bloque déjà les
  écritures. Le drapeau reste levé pendant l'attente, qui sert donc de marge. On préfère cette
  sécurité, même peu élégante, tant qu'aucune solution n'est sûre à 100 %.
- **Statut** : active. Conservée par #711, confirmée le 2026-12-17.

### DECO-05 — La connexion « en tant que » est un changement de session, pas une déconnexion (2026-10-13, #711)

- **Type** : technique.
- **Contexte** : sur l'app mobile, la connexion « en tant que » échouait par un 401 :
  `localStorage.clear()` effaçait le jeton que le serveur venait de donner. Par ailleurs, un
  `clearCache` en échec bloquait la déconnexion sans fin.
- **Décision** :
  - `clearCache` garde le JWT natif. Seul `disconnect` l'efface.
  - `clearCache` se termine toujours : après 10 essais, l'erreur part à Sentry.
  - La connexion « en tant que » appelle `clearLocalAppState` puis `reset()`, et garde `useUser`
    rempli pour que `refreshUser()` relise `/user/me` avec la nouvelle session.
  - Un drapeau bloque les écritures et les chargements pendant le vidage (2.3).
- **Pourquoi** : sans le drapeau, un chargement de l'ancien compte écrivait son curseur de
  synchronisation dans le nouveau compte (audit local-first, points C6, C7 et A8).
- **Statut** : active.

### DECO-06 — Les autres onglets s'arrêtent d'écrire puis se rechargent (2026-10-13, #772)

- **Type** : technique.
- **Décision** : `clearLocalAppState` envoie `local-state-clearing` avant le vidage et
  `local-state-cleared` après.
- **Pourquoi** : un autre onglet garde en mémoire les données de l'ancienne session et les
  réécrirait dans IndexedDB.
- **Statut** : active.

### DECO-07 — `useTransitions={false}` sur le routeur (2026-12-03, #990)

- **Type** : technique.
- **Contexte** : après « Déconnexion » depuis une page profonde, l'URL devenait
  `/app/connexion?redirect=<page quittée>`. L'utilisateur suivant était renvoyé sur la page de
  l'ancienne session.
- **Décision** : `<BrowserRouter useTransitions={false}>`.
- **Pourquoi** : React Router 7 applique un changement d'URL dans un `startTransition`, que
  `flushSync` ne force pas. Le layout du rôle voyait `user = null` sur l'ancienne page. L'app
  n'utilise ni `lazy` ni `Suspense`, donc elle ne perd rien à désactiver les transitions.
- **Statut** : active. À revoir si l'app adopte `lazy` ou `Suspense`.

### DECO-08 — À la connexion, effacer les données d'une session non fermée (2026-12-07, #999)

- **Type** : produit.
- **Contexte** : sur un appareil partagé, un compte qui quittait l'app sans se déconnecter (session
  expirée, onglet fermé) laissait ses fiches dans le stockage local. Le compte suivant les voyait,
  et ses brouillons non synchronisés pouvaient partir au serveur sous le nouveau compte.
- **Décision** : la connexion et la réinitialisation du mot de passe appellent
  `clearPreviousSessionLocalState`.
- **Pourquoi** : sur ces pages, aucun utilisateur n'est connecté ; des données métier dans le store
  viennent donc forcément d'une autre session.
- **Statut** : active.

### DECO-09 — Après `reset()`, le stockage contient des valeurs vides (2026-05-25, #402)

- **Type** : technique.
- **Décision** : on accepte que `reset()` réécrive une entrée par tranche persistée dans IndexedDB,
  juste après le vidage.
- **Pourquoi** : ces entrées ne contiennent que les valeurs initiales (objets et tableaux vides),
  aucune donnée de l'ancienne session. Le test e2e `107-logout-cleans-local-store` vérifie donc les
  valeurs, pas le nombre d'entrées.
- **Statut** : active.

## 4. Questions ouvertes

Aucune.
