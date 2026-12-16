# Infos complémentaires facultatives sur les carcasses — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Le chasseur peut saisir, pour une carcasse de grand gibier, cinq infos facultatives (heure de tir, heure d'éviscération, sexe, poids, température) derrière un bouton « Infos complémentaires (facultatif) », et le destinataire (ETG, collecteur, SVI) les voit sur la carcasse dans l'app.

**Architecture:** Trois colonnes nullables sur `Carcasse` (+ `CarcasseHistory`), les deux heures réutilisent `heure_mise_a_mort` / `heure_evisceration` déjà présentes et déjà synchronisées. Écriture serveur avec les mêmes droits que l'identité de la carcasse (`canWriteIdentity`). Côté front : un panneau dépliable dans `CarcasseExamenInitialForm`, un helper pur pour compter / formater les infos, une `ModalCard` dans la fiche carcasse de `CardCarcasse`.

**Tech Stack:** Prisma 6 / PostgreSQL, Express (vitest), React 19 + DSFR + Zustand local-first (vitest), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-infos-complementaires-carcasse-design.md`

## Global Constraints

- Branche partie de `main`, une seule PR, dans sa propre session. Déplacer spec et plan sur cette branche au premier commit.
- Grand gibier uniquement (`carcasse.type === CarcasseType.GROS_GIBIER`). Rien ne change pour le petit gibier.
- Toutes les infos facultatives, sans valeur par défaut ; aucune ne bloque la transmission.
- Pas d'API publique v1 : ne pas toucher `api-express/src/types/carcasse.ts` (`carcasseForApiSelect`) ni les swaggers.
- Pas d'extrait PDF.
- Pas de dual-write : ne pas toucher `mapFeiFieldsToCarcasse` ni `syncCarcasseDates`.
- Pas de code de rétro-compatibilité (CLAUDE.md).
- Libellés et commits en français ; commits au format `feat: …` décrivant l'impact utilisateur ; jamais d'attribution Claude.
- `sync-carcasse.ts` est dans les fichiers à fort rayon d'impact : le signaler dans la PR.
- Vérifs : `npm run typecheck` (api + app), `npm run lint` (app), `npm run test` (api), `npm run vitest` (app). Ne pas lancer l'e2e.

## Review Focus

1. **Vider un champ** : effacer le poids → la colonne repasse à `null` et la ligne disparaît chez le destinataire (pas de « Poids : 0 kg »). → tests Task 3 (`parseDecimal('')`) et Task 3 (`getInfosComplementairesLines`).
2. **Virgule décimale** : un chasseur tape `38,5` → 38.5 enregistré. → test Task 3 (`parseDecimal`).
3. **Valeur aberrante** : poids `-2` ou température `120` → non enregistrée, message d'erreur sous le champ. → test Task 3 (`parseDecimal` + bornes).
4. **Changement d'espèce grand → petit gibier** après saisie : les cinq infos sont remises à `null` dans la même écriture, sinon elles resteraient invisibles côté chasseur mais affichées côté destinataire. → step dédié Task 4 + test e2e Task 5.
5. **Un ETG renvoie ces champs au /sync** : ignorés par le serveur. → test Task 2.

---

### Task 1: Schéma et migration

**Files:**

- Modify: `api-express/prisma/schema.prisma` (enum à côté de `CarcasseType` ; `model Carcasse` et `model CarcasseHistory`, après `heure_evisceration`)
- Create: `api-express/prisma/migrations/<timestamp>_infos_complementaires_carcasse/migration.sql` (via la commande)
- Modify: schéma copié côté app (via `node scripts/copy-schema-to-app-side.js`)

**Interfaces:**

- Produces:
  - `enum CarcasseSexe { MALE FEMELLE }`
  - `Carcasse.examinateur_sexe CarcasseSexe?`, `Carcasse.examinateur_poids Float? // en kg`, `Carcasse.examinateur_temperature Float? // en °C`
  - mêmes trois colonnes, nullables, dans `CarcasseHistory`

- [ ] **Step 1:** Ajouter l'enum et les colonnes dans les deux modèles.
- [ ] **Step 2:** `cd api-express && npm run prisma-create-migration infos_complementaires_carcasse` — Expected : migration avec `CREATE TYPE "CarcasseSexe"` et trois `ADD COLUMN` sur `Carcasse` et `CarcasseHistory`, rien d'autre (aucun DROP, aucun trigger touché).
- [ ] **Step 3:** `node scripts/copy-schema-to-app-side.js`, puis `npx prisma generate` dans `api-express/` et dans l'app si elle a sa propre génération.
- [ ] **Step 4:** `cd api-express && npx vitest run src/__tests__/history-tables.test.ts` — Expected : PASS.
- [ ] **Step 5:** `npm run typecheck` dans `api-express/` et `app-local-first-react-router/`. Les objets `Carcasse` construits en entier (`utils/create-new-carcasse.ts`, `components/RequestNewCarcasseForm.tsx`, et tout autre signalé par le typecheck) reçoivent les trois champs à `null`. Expected : 0 erreur.
- [ ] **Step 6:** Commit `feat: le chasseur peut renseigner sexe, poids et température d'une carcasse de grand gibier` (spec + plan + schéma + migration).

### Task 2: Écriture serveur au /sync

**Files:**

- Modify: `api-express/src/utils/sync-carcasse.ts` (bloc `canWriteIdentity`, à côté de `heure_mise_a_mort`)
- Test: `api-express/src/__tests__/sync-carcasse.test.ts`

**Interfaces:**

- Consumes: colonnes de Task 1.
- Produces: `examinateur_sexe`, `examinateur_poids`, `examinateur_temperature` écrits quand `canWriteIdentity` et présents dans le body (y compris `null`).

- [ ] **Step 1: Tests**
  - Dans `describe('syncCarcasse — update')`, test `"l'examinateur enregistre les infos complémentaires"` : body `{ examinateur_sexe: 'FEMELLE', examinateur_poids: 52.5, examinateur_temperature: 4, heure_mise_a_mort: '08:15', heure_evisceration: '08:40' }` → `data` contient ces 5 valeurs.
  - Même describe, test `"l'examinateur efface une info complémentaire"` : body `{ examinateur_poids: null }` → `data.examinateur_poids === null`.
  - Dans le test existant `"l'examen et l'identité de la carcasse sont ignorés pour un détenteur aval"` : ajouter les trois champs au body et à la liste `for (const field of [...])` → absents de `data`.
- [ ] **Step 2:** `cd api-express && npx vitest run src/__tests__/sync-carcasse.test.ts` — Expected : les deux nouveaux tests et le test ETG échouent.
- [ ] **Step 3:** Ajouter les trois `if (canWriteIdentity && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.<champ>))`. Valider côté serveur : `examinateur_sexe` ∈ `CarcasseSexe` ou `null` ; poids et température `number` fini ou `null`, sinon champ ignoré (pas d'erreur de sync).
- [ ] **Step 4:** Relancer le test — Expected : PASS. Puis `npm run test` et `npm run typecheck` — Expected : PASS.
- [ ] **Step 5:** Commit.

### Task 3: Helper pur des infos complémentaires (front)

**Files:**

- Create: `app-local-first-react-router/src/utils/infos-complementaires-carcasse.ts`
- Test: `app-local-first-react-router/src/utils/infos-complementaires-carcasse.test.ts`

**Interfaces:**

- Consumes: type `Carcasse`, enum `CarcasseSexe` de `@prisma/client`.
- Produces:
  - `INFOS_COMPLEMENTAIRES_BORNES = { poids: { min: 0, max: 1000 }, temperature: { min: -30, max: 50 } }` (min poids exclusif)
  - `parseDecimal(value: string, bornes: { min: number; max: number }): { value: number | null } | { error: string }`
  - `countInfosComplementaires(carcasse: Carcasse): number` — nombre d'infos remplies parmi les 5
  - `getInfosComplementairesLines(carcasse: Carcasse): string[]` — une ligne par info remplie, dans l'ordre heure de tir, heure d'éviscération, sexe, poids, température
  - `INFOS_COMPLEMENTAIRES_VIDES: Pick<Carcasse, 'heure_mise_a_mort' | 'heure_evisceration' | 'examinateur_sexe' | 'examinateur_poids' | 'examinateur_temperature'>` — les 5 à `null`

- [ ] **Step 1: Tests**
  - `parseDecimal('38,5', bornes.temperature)` → `{ value: 38.5 }`
  - `parseDecimal('  ', bornes.poids)` → `{ value: null }`
  - `parseDecimal('-2', bornes.poids)` → `'error' in result`
  - `parseDecimal('0', bornes.poids)` → `'error' in result`
  - `parseDecimal('120', bornes.temperature)` → `'error' in result`
  - `parseDecimal('abc', bornes.poids)` → `'error' in result`
  - `countInfosComplementaires({...carcasseVide, examinateur_poids: 52.5, examinateur_sexe: 'MALE'})` → `2`
  - `getInfosComplementairesLines` avec les 5 remplies (`'08:15'`, `'08:40'`, `'FEMELLE'`, `52.5`, `4`) → `['Heure de tir : 08:15', "Heure d'éviscération : 08:40", 'Sexe : femelle', 'Poids : 52,5 kg', 'Température : 4 °C']` (espaces insécables ` ` avant les `:` comme dans `CardCarcasse`)
  - `getInfosComplementairesLines(carcasseVide)` → `[]`
- [ ] **Step 2:** `cd app-local-first-react-router && npx vitest run src/utils/infos-complementaires-carcasse.test.ts` — Expected : FAIL (module absent).
- [ ] **Step 3:** Implémenter. Nombres affichés avec `toLocaleString('fr-FR')`.
- [ ] **Step 4:** Relancer — Expected : PASS.
- [ ] **Step 5:** Commit.

### Task 4: Saisie dans le formulaire carcasse du chasseur

**Files:**

- Create: `app-local-first-react-router/src/components/CarcasseInfosComplementairesForm.tsx`
- Modify: `app-local-first-react-router/src/components/CarcasseExamenInitialForm.tsx`
- Modify: `doc/matomo.md`

**Interfaces:**

- Consumes: Task 3 (`parseDecimal`, `INFOS_COMPLEMENTAIRES_BORNES`, `countInfosComplementaires`, `INFOS_COMPLEMENTAIRES_VIDES`).
- Produces: `CarcasseInfosComplementairesForm({ carcasse, onChange }: { carcasse: Carcasse; onChange: (partial: Partial<Carcasse>) => void })`.

- [ ] **Step 1:** Créer `CarcasseInfosComplementairesForm` : 5 champs DSFR, libellés exacts « Heure de tir », « Heure d'éviscération » (`type="time"`), « Sexe » (`Select` : vide / « Mâle » / « Femelle »), « Poids (kg) », « Température (°C) » (`type="text"`, `inputMode="decimal"`). Chaque champ enregistre au blur via `onChange` (une écriture par saisie, rien si inchangé) ; poids/température passent par `parseDecimal`, une erreur s'affiche en `state="error"` et n'enregistre rien.
- [ ] **Step 2:** Dans `CarcasseExamenInitialForm`, si `espece && carcasse.type === CarcasseType.GROS_GIBIER` : bouton secondaire au-dessus de celui des anomalies, libellé `countInfosComplementaires(carcasse) > 0 ? \`Infos complémentaires (${n})\` : 'Infos complémentaires (facultatif)'`, `data-matomo="carcasse-infos-complementaires"`(via`nativeButtonProps`). Il bascule un état local `showInfos`qui déplie`CarcasseInfosComplementairesForm`sous le bouton (en ligne, pas un sous-écran).`onChange`appelle`updateCarcasse({ ...partial, examinateur_signed_at: dayjs().toDate() })`.
- [ ] **Step 3:** Dans le `onChange` de l'espèce, quand la nouvelle espèce est du petit gibier, ajouter `...INFOS_COMPLEMENTAIRES_VIDES` à l'écriture existante (Review Focus 4).
- [ ] **Step 4:** Ajouter l'id `carcasse-infos-complementaires` dans `doc/matomo.md` (section des `data-matomo`).
- [ ] **Step 5:** `npm run typecheck`, `npm run lint`, `npm run vitest` dans l'app — Expected : PASS.
- [ ] **Step 6:** Commit.

### Task 5: Affichage chez le destinataire + tests e2e

**Files:**

- Modify: `app-local-first-react-router/src/components/CardCarcasse.tsx` (`CarcasseDetails`, après la `ModalCard` « Commentaire de l'examinateur » — modale carcasse ouverte depuis les fiches ETG, collecteur, SVI, circuit court)
- Modify: `app-local-first-react-router/src/routes/etg/etg-carcasse.tsx` (~l.455), `app-local-first-react-router/src/routes/collecteur/collecteur-carcasse.tsx` (~l.386), `app-local-first-react-router/src/components/CardCarcasseSvi.tsx` (~l.236) : après le bloc « Anomalies carcasse: »
- Modify: `api-express/scripts/populate-test-db.ts` (seed `ETG` : une carcasse de grand gibier de la fiche transmise à ETG 1 reçoit `examinateur_sexe: 'FEMELLE'`, `examinateur_poids: 52.5`, `heure_mise_a_mort: '08:15'`)
- Create: `e2e/tests/examinateur/167-infos-complementaires-carcasse.spec.ts`
- Create: `e2e/tests/etg/168-etg-voit-infos-complementaires.spec.ts`

**Interfaces:**

- Consumes: `getInfosComplementairesLines` (Task 3), bouton et libellés (Task 4).

- [ ] **Step 1:** Dans `CarcasseDetails`, si `getInfosComplementairesLines(carcasse).length > 0`, une `ModalCard title="Informations complémentaires"` avec une `<ul>` des lignes (même style que « Anomalies carcasse »). Dans les trois autres écrans, un `<p className="mt-2 text-sm">` « Infos complémentaires: » + une ligne par info, en copiant le style du bloc « Anomalies carcasse: » voisin.
- [ ] **Step 2:** Spec 167 (mobile, `resetDb('EXAMINATEUR_INITIAL')`, modèle `07-edition-carcasse-depuis-detail.spec.ts`) : créer une fiche avec un Daim, ouvrir la carcasse, cliquer « Infos complémentaires (facultatif) », saisir Sexe « Femelle » et Poids « 52,5 » (`.blur()` après `fill`), fermer, rouvrir → le bouton affiche « Infos complémentaires (2) ». Puis changer l'espèce vers un petit gibier → le bouton disparaît ; revenir à Daim → « Infos complémentaires (facultatif) ».
- [ ] **Step 3:** Spec 168 (desktop, `resetDb('ETG')`, `etg-1@example.fr`) : ouvrir la fiche seedée, ouvrir la carcasse seedée → la carte « Informations complémentaires » contient « Heure de tir : 08:15 », « Sexe : femelle », « Poids : 52,5 kg ».
- [ ] **Step 4:** `npm run typecheck` (api + app), `npm run lint` (app) — Expected : PASS. Ne pas lancer l'e2e ; noter dans la PR les specs à faire tourner : 167, 168, et `07-edition-carcasse-depuis-detail.spec.ts` (formulaire modifié).
- [ ] **Step 5:** Commit, puis PR au format CLAUDE.md (section « Comment tester » : compte `examinateur@example.fr` / `secret-secret` puis `etg-1@example.fr`, Avant/Après, specs e2e), en signalant `sync-carcasse.ts` comme fichier à fort impact.
