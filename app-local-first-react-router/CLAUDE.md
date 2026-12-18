# CLAUDE.md — Frontend (app-local-first-react-router)

Scoped rules for the React frontend. Loaded in addition to the root `CLAUDE.md`.

## Commands

```bash
npm run dev              # Start Vite dev server on port 3234
npm run vitest           # Run vitest tests
npm run lint             # ESLint
npm run typecheck        # TypeScript type checking
npm run build            # Production build
```

## Architecture

- **React 19** with **React Router 7**
- **Local-first** with IndexedDB storage via Zustand stores (`src/zustand/`)
- **DSFR** (French government design system) via `@codegouvfr/react-dsfr`
- **Tailwind CSS** for styling
- Service worker for offline support (`src/service-worker.ts`)
- Routes defined in `src/App.tsx`, components in `src/routes/`

Key files:

- `src/zustand/store.ts` — State & sync logic
- `src/utils/load-data.ts` — `loadData()` entry point + `useLoaderEffect` hook
- `src/utils/sync-data.ts` / `src/utils/load-carcasses.ts` — pull from server, each with its own `abort*(reason)`
- `src/utils/merge-fetched-items.ts` — `mergeItems()`, the local/remote merge by `updated_at`
- `src/utils/disconnect.ts` — Session teardown (see below)

## Hard rule: never roll your own logout

If you find yourself writing `useUser.setState({ user: null })` + `clearCache()` + `navigate('/app/connexion')`, stop and call `disconnect(...)`. For session swaps where you want clean local data but keep an active session, use `clearLocalAppState(reason)`.

**Never** navigate via `window.location.href = ...`. It ejects the user from the Expo WebView into Safari. Use `pushState` + `popstate` (which is what `disconnect` does).

## Disconnect / logout flow

All session teardown lives in `src/utils/disconnect.ts`:

- **`disconnect({ reason, communication?, redirectTo? })`** — full logout (manual logout button, 401 auto-disconnect).
- **`clearLocalAppState(reason)`** — wipes local data, keeps the session. Used by `disconnect`, the admin "connect-as" flow, account creation and invitation.
- **`clearPreviousSessionLocalState(reason)`** — on login and password reset, wipes the data of a previous session that was not closed.

Spec, order of the steps and the reason of each one (`flushSync`, teardown flag, 1500 ms wait, `useTransitions={false}`): `doc/adr/deconnexion.md`. Read it before you change this code. Any new in-memory state (store, module cache) must be cleared by `clearLocalAppState` or by `reset()`, or it leaks into the next session.

## Local-First Sync (`src/zustand/store.ts`)

The frontend stores data in IndexedDB via Zustand. Changes apply locally first (`is_synced = false`), then sync to server via PQueue:

Known sync risks, decisions and open points: `doc/audit-local-first-2026-10.md`. Read it before changing the sync, storage or service worker code.

- **Queue**: `concurrency: 1`, 30ms throttle to prevent race conditions
- **Order**: FEIs → Carcasses → CarcassesIntermediaires → Logs (each waits for dependencies)
- **Conflict resolution**: Compares `updated_at`, keeps newest
- **AbortController per record**: Cancels in-flight requests if same record changes again

Key helpers in `@app/utils/get-carcasse-intermediaire-id.ts` for composite IDs (CarcasseIntermediaire uses `fei_numero + zacharie_carcasse_id + intermediaire_id`).

## Matomo — keep the taxonomy and its doc in sync

Business events go through `track(category, action, name?, value?)` (`src/services/matomo.ts`), typed by the catalog in `src/services/matomo-events.ts`. Buttons without a business action get `data-matomo="<id>"` (or `...matomoClickId('<id>')` in DSFR `linkProps`/`nativeButtonProps`). Never send a visible label, user input or personal data. Never rename an existing event. **`doc/matomo.md` is the team-facing inventory: update it in the same change** whenever you add or remove an event or a `data-matomo` id.
