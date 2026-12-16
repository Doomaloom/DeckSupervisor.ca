# F3: Redux with explicit data ownership

Base 7ae6775, branch `sr/m3-f3-redux`. Scope: step F3 of `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Nothing from F4 or F5 is included: no endpoint, no consumer reads Redux, no existing setter or event changed.

## What was added

| Path | Purpose |
|---|---|
| `frontend/package.json`, `package-lock.json` | `@reduxjs/toolkit` 2.16.0 and `react-redux` 9.3.1, exact pins (MIT, React `^18 \|\| ^19`). Also added to the lockfile: `redux` 5.0.1, `redux-thunk` 3.1.0, `reselect` 5.3.0, `immer` 11.2.14, `@standard-schema/utils` 0.3.0, `use-sync-external-store` 1.7.0, `@types/use-sync-external-store` 0.0.6 (all MIT). `@standard-schema/spec`, `@types/react` and `@types/react-dom` changed from dev-only to dev-or-optional-peer flags in the lock. |
| `frontend/src/app/store.ts` | `createAppStore(preloaded?, { mode?, extraMiddleware? })` and `storePolicy(mode)`. |
| `frontend/src/app/providers/StoreProvider.tsx` | react-redux `Provider` plus the bridge, started in a layout effect (before the auth bootstrap effect). `bridge={false}` for provider-only tests. |
| `frontend/src/app/main.tsx` | One store, `StoreProvider` between `StrictMode` and `AuthProvider`. |
| `frontend/src/state/**` | Neutral area: slices, `baseApi`, identity middleware, typed hooks, selectors, bridge, value guards. Imports only `lib/` and its own files. |
| `frontend/scripts/check-dependency-direction.mjs` (+ baseline) | New enforced rule `state-to-app` (state may not import `app/`). `state/` to `features/` and `workflows/` was already enforced by `neutral-to-feature`. |
| `frontend/src/test/render.tsx` | `customRender` wraps in a Provider with a fresh store per call; option `store`; result carries `store`. The bridge is not started there. |
| `frontend/src/test/{fakeBackend.ts,accountHarness.tsx,storeRecorder.ts}` | Test helpers: fake `fetch` router with held responses, synthetic account backend and facade probe, action/state/cache/console recorder with marker scanner. |

## Store policy (`app/store.ts`)

| Mode | DevTools | Serializable and immutable checks |
|---|---|---|
| `development` | on | on |
| `test` | off | on |
| `production` | off | off |

No logging middleware exists. The persisted-store rule holds: nothing persists, `preloadedState` is only for tests.

## baseApi (`state/api/baseApi.ts`)

`createApi` with `reducerPath: "api"`, `fakeBaseQuery` (no hidden transport; each endpoint supplies a `queryFn`), no endpoints, empty `tagTypes`, no `extractRehydrationInfo` (no persistence). Registered once: its reducer in `rootReducer`, its middleware in `createAppStore`. Settings, chosen conservatively:

- `keepUnusedDataFor: 30` (library default 60): unused data is dropped sooner.
- `refetchOnMountOrArgChange: true`: a new subscriber always asks again (plan F4: fresh data on modal open).
- `refetchOnFocus: false`, `refetchOnReconnect: false`, and `setupListeners` is never called.

## State fields: source and why each is allowed

| Field | Source | Why allowed |
|---|---|---|
| `auth.status` (`unresolved`, `guest`, `authenticated`) | `onAuthSessionChanged` / `getCurrentSession` in `lib/auth/authClient`; only whether a session has a user | Status, not the user or profile object (plan: Redux client slices). |
| `auth.generation` | Counter incremented by the bridge on a real identity change | Opaque number, carries no identity. The user id used to detect the change lives in the bridge closure, never in the store. |
| `auth.capabilities.{instructor,supervisor}` | Reducer exists (`capabilitiesChanged`); no source is wired in F3 (see "not done") | Capability flags (plan). Booleans only, forced false unless `authenticated`, reset on identity change. |
| `selection.sessionId` | `getCurrentSessionId`, event `cob:current-session-changed` | Reviewed selection id; guarded to UUID or `<epoch ms>-<hex>`. |
| `selection.teamId` | `getCurrentTeamId`, event `cob:current-team-changed` | Same guard. |
| `selection.termKey` | `getCurrentTermKey`, event `cob:current-term-changed` | Key such as `fall-2026`; guarded to the grammar of `parseTermKey` (`^[a-z]+-\d{4}$`, any case, as the facade emits it). |
| `selection.day` | `getSelectedDay`, read at start and on scope events only | Weekday name only (guarded). No event exists for the day, see "not done". |
| `selection.unrepresentable.{session,team,term,day}` | Set by the bridge when a channel holds a value the shape guard refused | Booleans. Say "selected, but not representable" so `""` is never read as "nothing selected". |
| `selection.status` (`unloaded`, `loaded`) | Set `loaded` when a scope's selections were read; set `unloaded` on the first auth answer and on identity change | Gate flag. |
| `selection.revisions.{scope,session,team,term}` | One step per mirrored event, including a same-id reselection | Revision counters (plan). |
| `dirty.instructorDraft` | `instructor-draft` window event (`detail === true`) | Dirty flag; boolean only. |
| `api.*` | RTK Query | In-memory only; no endpoints yet. |

Everything is sanitised in the action creators (`prepare`), so a rejected value never appears in a dispatched action: it travels as `""` plus an `unrepresentable` boolean. Not in the store, by design: user, profile, email, tokens, names, phones, roster or lesson content, search text, share codes, free text, notice text.

### Reading selections: use the selectors

`selection.sessionId` (and the other raw ids) is `""` both for "nothing selected" and for "selected but refused by the guard". F4 and later code MUST read selections through `selectSessionSelection`, `selectTeamSelection`, `selectTermSelection`, `selectDaySelection` (`state/selectors.ts`), which return `{ kind: "none" } | { kind: "unrepresentable" } | { kind: "selected", id }`. A query that needs a session must `skip` on `none` and on `unrepresentable` and fall back to the facade for the latter.

Representability decisions: ids accept a UUID or the browser-made `<epoch ms>-<hex>` (every id the application produces). Terms accept exactly what `parseTermKey` can read: letters, a hyphen, four digits. `createTermKey` can produce keys the grammar cannot read (a season with a space or slash such as `spring/summer-2026`, a year that is not four digits): these are flagged `unrepresentable`, not stored. Days accept weekday names or their three-letter forms. `app/__tests__/store/store.hardening.test.tsx` generates keys from `createTermKey` and checks the guard against `parseTermKey`.

## Bridge design and event flow

`state/bridge/storeBridge.ts`, `startStoreBridge(store, sources = browserBridgeSources)`.

```
setters (unchanged, write storage, emit their event once)
  setCurrentSessionId / TeamId / TermKey  -> cob:current-*-changed  --\
  setStorageScope                          -> cob:storage-scope-changed -+--> bridge listener --> dispatch --> store
  LessonEditor                             -> instructor-draft           -+
  authClient setSession                    -> onAuthSessionChanged     --/
store --> (nothing): the bridge only reads storage and dispatches. No subscribe, no setter call.
```

- Isolation: every listener, start-up read, subscription and dispatch is wrapped. A throw is counted (`containedFaults()`, a debug counter) and otherwise ignored: no text, no value, no console output, store unchanged. A throwing bridge cannot abort `authClient`'s notify loop (it is registered first) or a layout effect.
- Restart: the last seen user id of a store is kept outside the store (module `WeakMap`). On restart any difference to the client's current user (A to B, A to guest to B) is one `identityChanged` (generation, API reset). Selections are re-read only if the storage scope already belongs to the new identity; otherwise the scope event does it. A to A changes nothing.
- The bridge never writes: no storage setter, no event emitted, no auth call (tested, including from start, catch-up and each event).
- One bridge per store, reference counted in a `WeakMap`. StrictMode mount, cleanup, mount ends with one set of listeners. Stop is idempotent per owner. The bridge owns no timer.
- Guards: a re-entrancy flag drops events that arrive while the bridge itself is dispatching (counted, `suppressedReentrantEvents()`, must stay 0); a restart on an already filled store dispatches only what differs (no duplicate initial load); a same-user refresh dispatches nothing.
- Order in a real sign-in: authClient notifies (bridge: `identityChanged`, selections blanked and `unloaded`), then `AuthContext` calls `setStorageScope` once (bridge: `scopeSelectionsLoaded` reads the new scope, `loaded`). Consumers of the store gate on `selectIdentityAndSelectionReady`.
- `StoreProvider` starts the bridge in a layout effect so it listens before the auth bootstrap runs.

## Generation rules

1. First auth answer (`unresolved` to `guest` or `authenticated`): `auth/resolved`, generation unchanged, no API reset.
2. Real identity change (guest to account, account to guest, A to B, B to A): `auth/identityChanged`. Reducers: `generation += 1`, capability flags false, selections blank and `unloaded`, dirty flags false. `identityResetMiddleware` then dispatches `api.util.resetApiState()` (cache cleared, in-flight reads aborted).
3. Same-user token refresh, repeated null, rejected sign-in, repeated scope event, reselection, team/term change: no generation change, no API reset.
4. Session checks: the explicit path (`refreshSession`, used at bootstrap) signs the client out on any failure, and the store follows it once. The background path (`refreshStoredSession`, the timer) keeps the session on a network or provider outage (no change, retry after at least 60 s) and signs out only on an "Unauthorized" answer (one identity change). Both are pinned in `app/__tests__/store/store.exit.refresh.test.ts` and `store.exit.accounts.test.tsx`.
5. A user change while the bridge was stopped is detected on restart (see above). The reset of the API slice is part of the same state transition as the generation increment (the root reducer empties the API state for `identityChanged`; the middleware then runs the real `resetApiState` to abort reads), so a plain `store.subscribe` callback never sees a new generation next to the old cache.

## Tests and the plan's exit tests

| Exit test or requirement | File |
|---|---|
| guest -> A -> B -> A, delayed reads (profile, session, teams) and a delayed write, zero stale displays, zero cross-scope writes, zero duplicate emissions, generation 0/1/2/3/4, API reset per change | `app/__tests__/store/store.exit.accounts.test.tsx` |
| same-user refresh | same file, `same-user refresh` |
| rejected login, provider outage at start and while signed in | same file |
| same-session reselection, team and term change, scope switch re-read | same file, `selection channels` |
| unmount during autosave (real `useLessonEditorLogic`, save held in flight), identity change with a dirty draft | `app/__tests__/store/store.exit.autosave.test.tsx` |
| privacy: markers (name, phone, email, token, free text, plus the user id and email) in sign-in success and failure, selection and scope inputs, a reviewed RTK Query endpoint (success, failure, cache keys), provider outage; positive controls on action payload/meta/error, state, cache keys, console; action creators sanitise | `app/__tests__/store/store.privacy.test.tsx`, `state/safeValues.test.ts` |
| review follow-ups: forced bridge throws on each action type and at start-up, restart identity, representability, no storage writes, atomic reset, opt-in bridge | `app/__tests__/store/store.hardening.test.tsx` |
| background refresh path (outage keeps the session, Unauthorized signs out once) | `app/__tests__/store/store.exit.refresh.test.ts` |
| one listener per owner under StrictMode (mount, unmount, remount), no timers, listener counts through injected sources, no write-back, restart, rogue subscriber contained | `app/__tests__/store/storeBridge.test.tsx` |
| store factory, policy, DevTools hook, checks, slices, API reset and injectEndpoints | `app/__tests__/store/store.test.ts`, `app/__tests__/store/baseApi.endpoints.test.ts` |
| checker: `state/` to feature, workflow and app | `test/checkDependencyDirection.state.test.ts` |

Existing characterization tests were not edited, except one composition pin: `app/__tests__/integration/main.characterization.test.tsx` expected `StrictMode > AuthProvider > DayProvider > App`; it now expects `StrictMode > StoreProvider > AuthProvider > DayProvider > App`. This is the intended change of step F3 item 5, not a behaviour change.

## Negative controls (temporary, not committed)

Logged in `evidence/m3-f3-redux/negative-controls.log`.

| Control | Result |
|---|---|
| Profile object put in the auth slice | privacy (2 tests) and account exit test fail |
| Bridge writes back (unguarded: stack overflow; guarded single echo) | bridge and exit tests fail (5 tests, 2 files) |
| Generation increment skipped | 9 tests in 4 files fail |
| Bridge registered twice, no cleanup under StrictMode | 6 tests in 3 files fail (listener count, dispatch count) |
| `state/selectors.ts` imports a feature | `npm run check:deps` exits 1, one new violation |

## Bundle impact

See the report; main chunk +95.85 kB minified, +32.62 kB gzip. No chunk added or removed. The Redux DevTools hook name (`__REDUX_DEVTOOLS_EXTENSION_COMPOSE__`) remains in the bundle as library code; the call is behind `devTools`, which the production build sets from `import.meta.env.MODE` (inlined as `"production"`), so it is false.

## Rules F4 must follow

- Gate on `selectIdentityAndSelectionReady`, never on the selection alone. After a reload `selection.status` can be `loaded` with the stored scope's ids while `auth.status` is still `unresolved`; the stored scope is not proof of login.
- The shape guards are a last line of defence and cannot stop look-alikes. These pass: `zelda-2026` and `quillfeather-2026` as term keys, `5550142441-0` and `1767225600000-a` as local ids. They refuse: `__proto__`, full-width letters, `1234567890123456-ab`, a 40-character hex string, `spring/summer-2026`, `Someday`. Only pass ids and keys into the bridge.
- Bridge listeners that fire while the bridge is itself dispatching are dropped and counted (`suppressedReentrantEvents()`, must be 0). Nothing in the application does this; a store subscriber that writes storage would.
- Tests that need the bridge: `customRender(ui, { bridge: true })` starts the real bridge for that render (default unchanged: provider only). Test `customRender: opt-in bridge` in `app/__tests__/store/store.hardening.test.tsx`.

## What F4 can rely on

- `useAppSelector`, `useAppDispatch`, selectors in `state/selectors.ts`; `selectIdentityAndSelectionReady` as the gate for user-specific queries.
- `auth.generation` and `selection.sessionId` for query arguments or tags; reset of the API slice on identity change is already in place and tested with an injected endpoint.
- Selection revisions per channel, including same-id reselection (the current refresh trigger of `useCurrentSession`).

### First endpoint (print-update metadata)

1. In `state/api/baseApi.ts` add `tagTypes: ["PrintUpdateMetadata"]` (the only edit to the base file).
2. Create `state/api/rosters/printUpdates.ts` (no feature import): `baseApi.injectEndpoints({ endpoints: (build) => ({ printUpdateMetadata: build.query<Projection, { generation: number; sessionId: string }>({ queryFn, providesTags }) }) })`. The `queryFn` calls the existing service in `lib/api/rosters/printUpdates.ts` with `signal`, validates the response down to `code`, `roster_hash`, `revision`, `changed_at`, and on failure returns `{ error: { code } }` with a safe code (never the error object or text). See the reviewed endpoint in `app/__tests__/store/store.privacy.test.tsx` for the shape.
3. Arguments: generation and session id only; `skip` for guests, unresolved selection or a missing session. Fresh data on open comes from `refetchOnMountOrArgChange`.
4. Add a privacy test row that drives the endpoint with markers (copy the pattern), and keep the positive controls.
5. Selection channels: add a second source to `BridgeSources` for a channel, switch all readers, then its writer. The day channel needs an emission first (below).

## Deliberately not done

- No consumer reads Redux; `useAuth`, `useCurrentSession`, `useCurrentTeam`, `useCurrentTerm` and `DayContext` are untouched.
- No endpoint, no tag, no persistence.
- Capability flags have no source: they come from the profile, which must not enter the store. F4/F5 should derive them where the profile query is adopted.
- Day is mirrored at start and on scope events only: `setSelectedDay` emits no event, and adding one changes an observable event. F4 decides (new event or `DayProvider` dispatch).
- Fixed notice codes and preferences slices are not created: no existing channel carries a code, and no safe preference has a listener yet.
- The instructor-only session selection (`instructor-session:<userId>`) is not mirrored (supervisor and instructor selection stay independent).
- Direct Testing Library renders elsewhere were not changed: none needed the provider.

## Unverified

- Real browser Redux DevTools behaviour (extension present) in development and production.
- Production build behaviour beyond the bundle grep and the unit tests of `storePolicy`.
- Browser fixtures under `frontend/scripts/` were neither run nor changed. `test-device-export.mjs` serves the real app through `main.tsx`, so it now runs with the provider and bridge. `test-activity-library-browser.mjs` replaces `AuthContext.tsx` and `serverApi.ts` by path and renders its own tree; nothing it renders reads Redux, so it needs no provider. Neither starts through anything this step edited other than `main.tsx`.
- Existing facades log raw error objects (`AuthContext` bootstrap and profile failures, `useCurrentTeam`). Provider error text can therefore reach the console outside Redux. Recorded in `app/__tests__/store/store.privacy.test.tsx` (provider outage); not changed in F3.
