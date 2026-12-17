# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project Overview

Zacharie is a French government application (beta.gouv.fr) for tracing game meat (venaison) from hunting to consumption. It follows a **local-first architecture** enabling offline operation with asynchronous sync.

| Dossier                         | Stack                                                        | Rôle                             |
| ------------------------------- | ------------------------------------------------------------ | -------------------------------- |
| `api-express/`                  | Express + Prisma + PostgreSQL (Node.js >= 26, TS)            | API REST (port 3235)             |
| `app-local-first-react-router/` | React 19 + React Router 7 + Vite + DSFR + Tailwind + Zustand | Frontend local-first (port 3234) |
| `expo/`                         | Expo (WebView wrapper)                                       | App mobile iOS/Android           |
| `e2e/`                          | Playwright                                                   | Tests end-to-end                 |
| `materialized-views/`           | SQL                                                          | Vues matérialisées PostgreSQL    |

Key domains:

- **FEI (Fiche d'Examen Initial)**: Inspection documents tracking game carcasses
- **Carcasses**: Individual game animals with sanitary data and traceability
- **User roles**: CHASSEUR, COLLECTEUR_PRO, ETG, SVI, COMMERCE_DE_DETAIL, etc.
- **Entities**: Organizations (slaughterhouses, retail, veterinary services)
- **Circuit court**: Commerce de détail / boucher receives carcasses directly from PD. No CTA in Zacharie — passive view only (fiches + carcasses). No SVI inspection needed.

## Work Rules

- **Beyond a single-file change**: present a short plan (files touched, data flow, design choices that need validation) and wait for the go before coding.
- **Simplest solution that works**: no new dependency without validation, no opportunistic refactor of surrounding code.
- **Verification**: run `npm run typecheck` in `api-express/` and `app-local-first-react-router/`. Run `npm run test` in `api-express/` (vitest) if the change touches backend logic. **Don't run e2e** (needs full DB + servers). Don't start dev servers or builds to verify. Signal which e2e specs are affected.
- `typecheck` uses `noEmit`: **no output + exit code 0 = success**. Don't re-run thinking the output was truncated.

| Service                         | Verification                         | Tests                          |
| ------------------------------- | ------------------------------------ | ------------------------------ |
| `api-express/`                  | `npm run typecheck`                  | `npm run test` (vitest)        |
| `app-local-first-react-router/` | `npm run typecheck` · `npm run lint` | `npm run vitest`               |
| `e2e/`                          | —                                    | Don't run (needs DB + servers) |
| `expo/`                         | —                                    | —                              |

## Hard Rules (non-negotiable)

- **One role per user.** A user shall not have multiple roles. The frontend forbids it and the backend rejects it: every route that receives `roles` validates it with `userRolesSchema` (`api-express/src/utils/user-roles-schema.ts`, `.max(1)`) and answers 400 for an array longer than 1. Any new route that persists `roles` must use this schema.
- **Never write backward-compatibility or data-retroactivity code.** When the data model changes (schema, enums, field names, formats), update the code to work with the new model only. No runtime transformations, fallbacks, or migration logic in app code to handle old formats. Old data is migrated at the DB level (Prisma migrations, SQL scripts), never patched at read-time.
- **Never roll your own logout sequence.** Call `disconnect(...)` (full logout) or `clearLocalAppState(reason)` (session swap). See @app-local-first-react-router/CLAUDE.md.
- **Admin routes require ProConnect.** `/admin` is behind the `admin` passport strategy, which rejects a session without a recent `proconnect_at` (403 `PROCONNECT_REQUIRED`). Never add an admin-only route outside `api-express/src/controllers/admin/`. See `doc/proconnect-admin.md`.
- **Never navigate via `window.location.href`** in the frontend — it ejects the user from the Expo WebView into Safari. Use `pushState` + `popstate`.
- **Every field an API response sends must be legitimate.** Before adding or changing a route, a `select`, an `include` or a returned object, ask: who receives it (role, scope), which frontend screen reads each field, and is it legitimate? Legitimate = needed offline by the requester, OR contact details of a previous actor of the fiche, OR public companies/services (ETG, collecteurs pro, SVI) needed to pick a destinataire. A `User` or an `Entity` (alone or through a relation) always goes out through an explicit `select` (shared selects in `api-express/src/types/`), never as a bare Prisma row or `include: { relation: true }` sent to a non-admin client. The business rows the local-first store mirrors (`Fei`, `Carcasse`, `CarcasseIntermediaire`, modification requests — `GET /carcasse`, `POST /sync`) go out whole, to their readers only. A field nobody reads is a leak. Update the inventory `doc/donnees-exposees.md` in the same change.

## Anti-Patterns (never do)

- No `if (oldField) { newField = oldField }`, no `value ?? legacyValue`, no `// backward compat` shims. Write code for the current schema only.
- No hand-rolled `useUser.setState({ user: null })` + `clearCache()` + `navigate(...)` logout.
- No `window.location.href = ...` navigation.
- No `waitForTimeout` / wall-clock waits in E2E — assert on outcomes.
- No full `User` or `Entity` row in an API response (no missing `select`, no `include: { user: true }`, no `...row`), not even the requester's own entity: the #1003 leak sent every entity's address, SIRET and manager name to every user. The requester's own `User` row is the only exception.

## ⚠️ High Blast-Radius Files

These files are critical paths where a small error can corrupt data or break sync for all users. Signal explicitly in the PR when touching them.

### Zustand store (`app-local-first-react-router/src/zustand/store.ts`)

Every local mutation flows through this file. `PERSISTED_KEYS` controls what survives page reload.

**Adding a new entity to sync** requires updating: `State` interface, `initialState()`, `PERSISTED_KEYS`, `partialize`, AND the sync flow. Missing one = silent data loss on reload.

`updateFei()` propagates fields to all carcasses via `mapFeiFieldsToCarcasse` — changing FEI fields can affect every carcasse on the fiche.

### FEI → Carcasse field propagation (dual-write)

Certain FEI fields are copied onto every carcasse. This happens in two places that **must stay in sync**:

- **Client**: `mapFeiFieldsToCarcasse()` in `app-local-first-react-router/src/utils/map-fei-fields-to-carcasse.ts`, typed by `CarcasseFieldsTakenFromFei` in `src/types/carcasse.ts`
- **Server**: `syncCarcasseDates()` in `api-express/src/utils/fei-side-effects.ts`

Adding a new ownership field to FEI that should appear on Carcasse requires: schema, `CarcasseFieldsTakenFromFei` type, `mapFeiFieldsToCarcasse`, potentially `syncCarcasseDates`, and the sync controller.

### Sync controller (`api-express/src/controllers/sync.ts`)

The single sync endpoint. Processes FEIs → Carcasses → Intermediaires → ModifRequests → Logs **in order** (carcasses depend on FEIs). Has authorization checks (`SyncRejectedError`). Changes here affect all offline sync.

### Carcasse side effects (`api-express/src/utils/carcasse-side-effects.ts`)

Runs after every carcasse save during sync. Triggers notifications, certificats, Brevo deals, webhooks. Any change here affects every carcasse write.

### Service worker (`app-local-first-react-router/src/service-worker.ts`)

Handles offline caching. Changes can break the app for all users until they force-refresh.

## ⚠️ Intentional Oddities — don't "fix" these

- **`user_entities_vivible_checkbox`** (schema): typo ("vivible" → "visible"). Renaming requires a migration. Leave it.
- **`roles` (array) vs `role` (singular)**: both exist in schema. `role` is marked `// TODO: migrate from roles, in another PR`. The migration has not happened yet. Don't merge them.
- **`is_synced` on every model**: exists in the DB but is only meaningful on the frontend (set `false` locally on mutation, `true` after sync). Comment says "typing purpose" — it's for the local-first sync pattern, not a real DB flag.
- **`fei_intermediaire_id` in Log model**: marked `// TO DELETE` but still present. Don't delete without checking dependencies.
- **`WORKING_FOR_ENTITY_RELATED_WITH` and `NONE` in `EntityRelationType`**: deduced client-side, not stored in DB. Comments explain this.

## ADR: specs and decisions (`doc/adr/`)

The reason of a product or technical rule lives in `doc/adr/`, not in a code comment. Comments spread everywhere, go stale and contradict each other. Read `doc/adr/README.md` for the format (one file per domain: spec + dated decision register).

| Domain                                      | File                                       |
| ------------------------------------------- | ------------------------------------------ |
| Logout, session swap, WebView navigation    | `doc/adr/deconnexion.md`                   |
| `/sync` write permissions (who writes what) | `doc/adr/droits-ecriture-sync.md`          |
| Ventes / dons of the premier détenteur      | `doc/adr/ventes-dons-premier-detenteur.md` |

- Before you change one of these domains, read its file.
- **Do not write code comments**, except when a line cannot be understood without one. Never write the reason of a rule, the history of a change or a security justification in a comment.
- If a line looks like a bug without its reason, write one short comment with the decision id: `// SYNC-17 : le commerce de détail n'écrit jamais une carcasse`.
- When you change or add a rule: in the same change, update the spec (section 2) and add a decision (section 3) with its **date** and its PR or commit, its context and its reason.
- When you touch code that has an old long comment about a rule: move its content to the ADR file, then delete or shorten the comment. Find the date and the PR of the decision with `git log -S`. Do not clean the comments of code you do not touch.
- **Ask, do not invent.** If you do not know or do not understand the reason of a rule, ask the user in the session, one question at a time, with your hypothesis. Until the answer comes, write "Pourquoi : non consigné" and add the rule to the open questions of the file.
- A domain with no ADR file yet: propose to create the file when the work on it is not trivial.

## Cron Jobs

`api-express/src/cronjobs/index.ts` registers 3 crons (disabled in dev/test):

- `initFeisCron` — FEI lifecycle (auto-close, reminders)
- `initRelanceInscriptionCron` — registration reminder emails
- `initDataHealthCron` — data health checks

Production only. Changes here affect automated processing for all fiches.

## Commits

Messages **in French**, describing the user/functional impact, not the technical details. Format `<type>: <description>` or `<type>(<scope>): <description>`. No uppercase after the prefix, no trailing period.

- Types: `feat:`, `fix:`, `chore:`, `chore(deps):`
- Scopes (optional): `(app)` for mobile, `(superadmin)`, `(deps)`

```bash
# ✅ describes the user impact
feat: possibilité de copier le lien de connexion (superadmin)
fix: tri par dernière connexion, réglages et filtres ETG transport/gestion

# ❌ too technical
fix: change color from green to purple in HelpIcon component
```

The message must answer **"what changes for the user?"**, not "what did I change in the code?"

## Pull Requests

- **Title**: same format as commits.
- **Description** (in French): a short text of what changes for the user (one bullet per correction if several), then **always** a `## Comment tester` section. Write it so a non-dev can reproduce the fix/feat by hand. Reference: PR #776.
  - One `###` sub-section per correction.
  - First lines, in plain words for a non-dev: `- Compte : <rôle>` (e.g. `SVI`, `ETG`, `Premier détenteur`), then `- Fiche : <état de départ>` (e.g. `clôturée par le SVI`, `prise en charge par l'ETG`). No seed email, no password, no fiche number, no seed name.
  - Then one bullet per concrete UI step, with the exact labels in « ».
  - End with two bullets: `- **Avant** (main) : <what goes wrong>` and `- **Après** (cette branche) : <what happens now>`. The Avant/Après pair is mandatory: it is how the reviewer checks the fix.
  - Last line(s): `Tests e2e :` + the spec path(s).
- **E2E**: a `fix:` or `feat:` with a user-visible impact comes with a new or updated Playwright spec in `e2e/`. Exempt: `chore:`, docs, pure backend changes covered by vitest. If you skip it, write `Pas de test e2e : <raison>` in the description.
- The `PR checklist` workflow (`.github/workflows/pr-checklist.yml`) checks both points on every `fix:`/`feat:` PR and comments if one is missing (non-blocking).

## After coding

Once the change is done and verified, before handing back, always propose:

1. **A branch name**, if the current branch is `main`: `<type>/<short-kebab-description>` (e.g. `fix/input-ville-vente-don`, `feat/modifications-refusees-visibles`).
2. **A commit message** (see Commits).
3. **A test**: a new or updated e2e spec (or vitest for backend logic) that covers the fix/feat. Name the spec file and the seed state. Write it when the user agrees.
4. **The PR description**, in the PR #776 format (see Pull Requests).
5. **The ADR update**, if the change adds or changes a rule: name the file and the decision id.

## Preferences

- French for user-facing content, English for code.
- Prettier (config in each package.json): `singleQuote: true, trailingComma: "es5", semi: true, printWidth: 110, tabWidth: 2`. The frontend adds `singleAttributePerLine: true` + the `prettier-plugin-tailwindcss` plugin (class sorting) — don't reformat frontend files with the bare root config.
- Prefer separate API routes for distinct data sections.
- Default to the simplest option in first iterations; no conditional UX unless explicitly requested.
- **No code comments**, except when a line cannot be understood without one (a tricky line, a data format, a workaround). The reason of a rule goes in `doc/adr/`, never in a comment. See "ADR: specs and decisions".

## Success Criteria

Good implementations:

- work offline-first — changes apply locally, then sync without data loss
- leave no stale Zustand/local state leaking across sessions (breaks delta sync)
- enforce role/auth constraints on the backend, not just the frontend
- migrate data at the DB level rather than patching at read-time
- keep E2E specs flake-free (seed-driven, outcome-asserted)

## Plan Mode

- Make the plan extremely concise. Sacrifice grammar for the sake of concision.
- At the end of each plan, give a list of unresolved questions to answer, if any.

## Repository Structure

```
zacharie/
├── api-express/        # Express.js backend API (Node.js/TypeScript)
├── app-local-first-react-router/  # React frontend (Vite, React Router, DSFR)
├── expo/               # React Native wrapper (WebView-based mobile app)
├── e2e/                # Playwright end-to-end tests
├── materialized-views/ # Database materialized views
└── doc/                # Project documentation
```

Scoped instructions (read when working in these areas):

- Backend (email inventory upkeep) → @api-express/CLAUDE.md
- Frontend (local-first sync, disconnect flow) → @app-local-first-react-router/CLAUDE.md
- E2E tests (Playwright conventions) → @e2e/CLAUDE.md

## Architecture

### Backend (api-express/)

- **Express** REST API with **Prisma** ORM on PostgreSQL
- Controllers in `src/controllers/` handle routes
- Public API v1 in `src/controllers/v1/` with API key authentication
- JWT authentication via Passport for internal routes
- Swagger docs at `/v1/docs/` (manually maintained, validated by `swagger-validation.test.ts`)

Two API types:

1. **Internal API** (used by app): JWT auth, full CRUD on user data
2. **Public API v1** (`/v1/`): API key auth for third parties, read-only access

### Database

- **Prisma** schema at `api-express/prisma/schema.prisma`
- Create migrations: `npm run prisma-create-migration <name>` (in api-express/)
- Schema is copied to frontend via `api-express/scripts/copy-schema-to-app-side.js`
- After a DB-level data correction or a change of access scope rules, bump `FORCE_FULL_RELOAD_AFTER` so every client re-downloads its scope. See `doc/rechargement-complet.md`.
- **History tables** (migrations `20261014100000_history_tables`, `20261105100000_trichine_history_tables`): before every UPDATE / DELETE on Fei, Carcasse, CarcasseIntermediaire, User, Entity, EntityAndUserRelations, TrichineEchantillon, TrichinePool, TrichineFTP, TrichinePoolFTP, TrichineAlias, TrichineDocument, a Postgres trigger copies the previous row into `<Table>History` (same columns, all nullable, plus `history_id`, `history_op`, `sys_period`). **Adding a column to one of these tables = add it, nullable, to its History model too** — `src/__tests__/history-tables.test.ts` fails otherwise. Triggers are invisible to Prisma: never drop them; change them through a new migration (`CREATE OR REPLACE FUNCTION`). `prisma db push` ignores migration SQL, so the e2e test API replays the trigger functions from the migrations once per process, on the first `POST /__e2e/reset` (`api-express/scripts/apply-history-triggers.ts`, called from `src/controllers/e2e.ts`): keep every trigger as `CREATE OR REPLACE FUNCTION <name>() RETURNS trigger` + `CREATE TRIGGER <name> AFTER|BEFORE … ON "<Table>"`. The same script replays the `CarcasseIntermediaire.carcasse_updated_at` triggers (copy of `Carcasse.updated_at`, migration `20261118100000_carcasse_intermediaire_carcasse_updated_at`, used by the `GET /carcasse` pull — never write that column from app code). The admin reads them through `api-express/src/utils/admin-history.ts` (tabs « Historique », page `/app/admin/historique`). A broken trigger fails the business write: copy by column name (`jsonb_populate_record`), never reference a non-key `OLD.<column>`.

### Frontend

Local-first sync and the disconnect/logout flow are deep topics — see @app-local-first-react-router/CLAUDE.md.

## Conventions

- Node.js >= 26 required (version in `.nvmrc`); TypeScript throughout.
- Pre-commit hook runs `prettier --write` per package via lint-staged + husky (`.lintstagedrc.mjs`). Prettier runs from within each package directory to match CI config resolution. Typecheck is NOT enforced at commit time — run `npm run typecheck` manually or rely on CI.

## CI

GitHub Actions (`.github/workflows/`):

- `format.yml`: Prettier check per package (`cd <pkg> && npx prettier --check .`)
- `tests.yml`: typecheck → build → vitest → Playwright (sharded 6-way)
- `shai-hulud-check.yml`: security scanning

## Environment Variables

API requires:

- `POSTGRESQL_ADDON_URI`: PostgreSQL connection string
- `SHOW_ZACHARIE_ADMINS_IN_ENTITIES` (optionnel) : `true` montre les admins Zacharie parmi les membres d'une entité (en local, où presque tous les comptes sont admins). Non posé : ils sont cachés

Trichine (tous optionnels — non posés = fonctionnalité inactive, cf `doc/trichine-todo.md`) :

- `VITE_FEATURE_TRICHINE`: `true` active la feature (frontend **et** garde-fous sangliers du backend)
- `CELLAR_ADDON_HOST` / `CELLAR_ADDON_KEY_ID` / `CELLAR_ADDON_KEY_SECRET` / `CELLAR_ADDON_BUCKET`: object storage Cellar
- `BREVO_BEARER`: secret du Bearer des webhooks Brevo (même valeur que celle posée à la création du webhook côté Brevo)

E2E env vars: see @e2e/CLAUDE.md.
