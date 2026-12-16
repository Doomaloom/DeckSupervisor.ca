# F4: print-update metadata pilot and shared selection

Base 6d3f6a4, branch `sr/m3-f4-pilot`. Scope: step F4 of `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Frontend only. No backend, package, storage or transport change.

## What moved

| Before | After |
|---|---|
| `usePrintUpdatesModalLogic` fetched `GET /api/sessions/<id>/print-updates` in a `useEffect` and in `refresh()`. | The first read and `refresh()` go through the endpoint `printUpdateMetadata` in `state/api/rosters/printUpdates.ts`, injected into `baseApi` (new tag type `PrintUpdateMetadata`). |
| `fetchRosterPrintUpdates(sessionId)` | `fetchRosterPrintUpdates(sessionId, signal?)`. Without a signal the request is byte-for-byte what it was (URL, `credentials: include`, JSON content type, no body). |
| Resolve (`POST .../print-updates/resolve`) and the roster upload (`roster-hashes`) | Unchanged, on the existing service. |
| Day: no event, the store only loaded it on scope load | `DayProvider` dispatches `selection/daySelected` after it wrote the day. No event, no extra write. |

Files outside new ones: `frontend/src/state/api/baseApi.ts` (`tagTypes`), `frontend/src/state/slices/selectionSlice.ts` (`daySelected`), `frontend/src/app/providers/DayContext.tsx` (one optional dispatch), `frontend/src/lib/api/rosters/printUpdates.ts` (optional signal), `PrintUpdatesModal.logic.ts` (the read), and two existing tests (see below).

### The endpoint

- Cache key: `{ generation, sessionId }` only. Serialized: `printUpdateMetadata({"generation":1,"sessionId":"<uuid>"})`. Tag: `PrintUpdateMetadata` with id `<generation>:<sessionId>`.
- Cached data: `{ code, roster_hash, revision, changed_at }[]`, copied field by field by `projectPrintUpdates` (strings, at most 256 characters). The real response was checked against the Go handler (`GetRosterPrintUpdates`: `select=code,roster_hash,revision,changed_at`), so the server sends no private field; the projection also drops anything extra a future server might add. A response without that shape is rejected as `invalid_response`.
- Errors in the store: `{ code }` with `code` one of `request_failed`, `invalid_response`, `stale`, `aborted`. Never text, never an id.
- Gate (`selectPrintUpdateArg`): `selectIdentityAndSelectionReady` and `auth.status === "authenticated"` and `selectSessionSelection` is `selected`. The hook adds: not `isGuest`, and the selected id equals the `sessionId` prop. Otherwise the query is `skipToken` and the screen stays on "Loading updates..." until the gate opens.
- Late answers: the `queryFn` checks, after the fetch, that the request was not aborted and that generation and session selection are still the ones it was started for; if not it returns `stale` and nothing is cached as data. An identity change also resets the API slice (aborting the signal) and a late `fulfilled` for a removed key is ignored by RTK Query. The hook reads the entry for its own key only (`select(arg)`), never `data` of a previous argument, and empties its local copy of the rows when the key changes.
- Fresh data on open: `refetchOnMountOrArgChange: true` (F3 setting). The hook ignores a settled entry that already existed when the view started (an earlier open's cache) and accepts the answer of a read that was in flight (joined) or started after.
- User messages: the provider/server text a user has always seen ("Queue unavailable", "Unauthorized", "Failed to fetch") is kept in a module-level map in `state/api/rosters/printUpdates.ts`, outside the store, keyed by generation and session. It is read by the hook to build the same message. Lifetime (review fix): reference-counted per key, so it is deleted when the last view of that key unmounts; never recorded for a read that is aborted, no longer current, or has no mounted view; deleted when the key is read again, dropped for other generations when a read starts, and the whole map is emptied on an identity change (`state/identityCleanup.ts` registry, called by the identity middleware). The store only sees the code.
- Writes: left on the existing service (a mutation was not adopted). Reasons: the resolve flow's order and messages (`message`, partial removal, "resolved but could not be refreshed") depend on the raw outcome and on sequencing with the refresh; the plan asks for "refresh once" after success, which is `refresh()` (one `refetch`); the call carries `{code, revision}` only but also changes local selection and printed rows that stay local. Invalidation on roster tracking changes needs no wiring in F4: the modal always refetches on open and tracking happens outside the modal; the tag exists for F5.
- Revert: delete the endpoint branch in the hook (`arg`, `subscription`, `entry` and the two effects); the `legacyRead` branch is the original code. Storage is never touched either way.

### Fallback to the original read

The id comparison between the `sessionId` prop and the store is case-insensitive. `legacyRead` is also true (no endless spinner, no timer) when the user is signed in, the selections were read and the store holds no usable session for this view (`none`, or one it cannot represent). A store that names a DIFFERENT selected session is treated as a facade catching up (an account switch while the old session record is still shown) and waits: a fallback there would send the old session id under the new identity, which the flow test shows would add a wrong-identity request. So a permanently disagreeing store that names another session still waits; this relies on the bridge running, and in production the modal is keyed by the session id, so the view remounts. Also true for a signed-in user whose session id fails the F3 shape guard (not a UUID or `<epoch ms>-<hex>`). That path is the original effect and the original `refresh()`, as `f3-redux.md` prescribes ("fall back to the facade for the latter"). Every id the application creates is representable, so in production only fixtures take it. The existing tests use `"session-a"` and therefore keep exercising the original code.

## Selection channels after F4

| Channel | Writer (one) | Reader consumers use | Store |
|---|---|---|---|
| Session | `setCurrentSessionId` / `clearCurrentSessionId` (storage setters, emit `cob:current-session-changed`), called from `CsvImportFlowContext`, `useCurrentSessionScopeSync`, `useManageSessionForm`. `useCurrentSession` has no setter. | `useCurrentSession` (facade) | Follows through the F3 bridge. Read by the pilot through `selectSessionSelection` only. |
| Team | `useCurrentTeam().setCurrentTeamId` and `clearCurrentTeamId` in `Team.logic` | `useCurrentTeam` | Follows through the bridge. No reader. |
| Term | `useCurrentTerm().setCurrentTermKey` / `clearCurrentTerm` | `useCurrentTerm` | Follows through the bridge. No reader. |
| Day | `DayProvider.setSelectedDay` (writes storage, then dispatches) | `useDay` (`DayProvider` state) | Follows through the dispatch from the provider side; also loaded on each scope event. No reader. |

Decision: the facades stay the read source for all four channels. Reasons: the store is `unloaded` until auth resolves, so a store reader would show a blank where the facade shows the stored value at once (visible change); the facades hold the refresh behaviour (`useCurrentSession` refetches on a same-id reselection, `useCurrentTeam` reconciles with the team list). Nothing about the writers changed, so "switch all readers before the writer" is satisfied trivially: there is still one writer per channel and it still writes once and emits once. Moving a reader later means gating on `selectIdentityAndSelectionReady` and keeping the facade value until it is true.

The day: `setSelectedDay` still emits nothing and writes once. `daySelected` is ignored while the selections are unloaded (the scope load reads the day from storage). A value the guard refuses is recorded as `unrepresentable.day`. There is no `revisions.day` (it would change the state shape F3 tests compare). The dispatch uses `useContext(ReactReduxContext)`, so `DayProvider` still works without a Provider, and a throwing store cannot break the setter (contained).

Instructor selection (`instructor-session:<userId>`) is not mirrored; its removal on sign-out and password reset is unchanged and tested with the store present.

### Capability flags

Not touched. No code reads `selectCapabilities`; `AuthContext.workflowCapabilities` is the real source and derives from the profile, which must not enter the store. No consumer reads `false` as a denial, so no `unknown` state was added. F5 item 1 (account) is where a source belongs.

## Per-resource checklist for F5

1. Write a service function in `lib/api/<resource>.ts` that takes an optional `AbortSignal` and sends the same request without it.
2. Put the endpoint in `state/api/<resource>.ts` with `baseApi.injectEndpoints` and add its tag to `tagTypes`. Import the service through `lib/serverApi` (the `api-barrel-private` rule).
3. `queryFn` catches everything and returns `{ data }` or `{ error: { code } }` with a code from a fixed union. Never `String(cause)`, never the response object, never an id in the error.
4. Project the response by hand, field by field, with a length bound. Reject a wrong shape as `invalid_response`.
5. The argument is the key. Include `generation` and every id the response depends on (session, team, term, day where applicable). Nothing else (no object spreads, no names, no search text).
6. Export a gate selector built on `selectIdentityAndSelectionReady`, `auth.status`, and the `select*Selection` selectors. Never gate on `selection.status` alone, never read `selection.sessionId` (an empty string means both none and unrepresentable).
7. Skip with `skipToken`. In the hook: compare the selected id with the one the screen shows; read the entry with `endpoint.select(arg)`; never render `data` of the hook (it keeps the previous argument's data); empty local copies at a key change.
8. After the fetch, check that the signal is not aborted and the gate still gives the same key (`stale` otherwise).
9. Keep user-facing provider text in a module-level map outside the store or let the screen keep its fallback text. Delete entries on unmount.
10. Writes: keep on the old path unless the screen no longer depends on the raw outcome. A mutation must invalidate by the same tag.
11. Tests per resource: key contains generation and session (same-session reselection and identity change), gate rows (unresolved, selection unloaded, guest, none), late answer after session and identity change, 401/403/5xx, unmount while pending, StrictMode count against a characterization taken before the move, privacy scan with markers in responses and errors, zero storage writes. Write the characterization tests first.

## Existing tests changed (two files, both minimal)

| File | Lines | Change | Why |
|---|---|---|---|
| `frontend/src/features/decksupervisor/Print/PrintUpdatesModal/PrintUpdates.characterization.test.tsx` | imports (3, 6-7), new `storeWrapper` (45-49), `hook` helper (51) | The `renderHook` call gets a wrapper that provides a fresh store. | The hook now calls `useSelector`, which throws without a Provider. No assertion, fixture or expected value changed. |
| `frontend/src/features/decksupervisor/Print/PrintUpdatesModal/PrintUpdatesModal.test.tsx` | import line 1, new import, `render` now `customRender` | Renders inside the F3 test provider (`customRender`, bridge off). | Same reason. |

No other existing test was edited. My own characterization file `PrintUpdates.query.characterization.test.tsx` has two values flipped on purpose, in the migration commit: StrictMode reads 2 to 1 and "rows of the first account stay shown during an account switch" to "cleared at the switch" (both are plan F4 item 2: deduplicate simultaneous identical reads, avoid rendering prior arguments' data).

## Request counts, before and after

Measured by `PrintUpdates.query.characterization.test.tsx` on the original hook (commit fffc3c4) and on the migrated hook.

| Scenario | Before | After |
|---|---|---|
| Open the modal | 1 GET | 1 GET |
| Open under StrictMode (mount, cleanup, mount) | 2 GET (first answer ignored) | 1 GET (deduplicated) |
| Re-render, new callback, new title | 0 more | 0 more |
| Explicit refresh | 1 GET | 1 GET |
| Dismiss: GET, POST resolve, GET | 3 | 3 (same order) |
| Session change while the first read is pending | 2 GET (A then B), A ignored | 2 GET, A ignored (and cached as `stale`, not data) |
| Guest or no session | 0 | 0 |
| Same-user token refresh (flow test) | n/a | 0 more, no reset |
| Close, reopen within 30 s | 1 GET per open | 1 GET per open, cached rows not shown first |
| Guest -> A -> B -> A flow with one explicit refresh | n/a | reads A, B, B (refresh), A |

Visible behaviour that differs from before, all from the plan: the StrictMode and dedupe row; rows of a previous key are cleared at a key change instead of staying until the new answer; a malformed response shows "Unable to load print updates." (before it threw on `rows.map`); the screen waits (loading) instead of fetching when the store gate is not open.

## Deviations, decisions a reviewer may dispute

- Mutation not adopted for resolve (reasons above). Invalidation by tag is prepared but unused.
- Facades stay the read source; no consumer reads the store except the pilot. The task text asked to make the facades "the single write path"; each channel already has one writer and none goes through Redux. `useCurrentSession` has no setter and three call sites write the storage setter directly; routing them through the hook would start a second fetch per caller, so it was not done.
- Provider text is held in module memory outside the store (the plan's "local adapter"). It is private-ish text that lives for the life of the view.
- A legacy read path remains for unrepresentable ids (two read paths for one resource, only for ids the app never produces).
- `daySelected` has no revision counter.
- The 401 and 403 cases cannot be told apart in the store: `request()` throws a plain `Error` with the body text, so both are `request_failed`. A status code in the error would need a change in the shared transport (F5).
- `keepUnusedDataFor: 30` leaves the projection in memory for up to 30 s after the modal closes; an identity change clears it at once.

## Review follow-ups (behaviour worth knowing)

- An explicit refresh while a read is in flight joins that read (no second GET). A refresh after sign-out, or after the key changed, is a silent no-op.
- `roster_hash` is an unsalted SHA-256 over the sorted roster rows (name, phone, age, level, waitlist). For a small roster it is a confirmation oracle: anyone holding a guess of the rows can check it. It is in the cached projection (production has devtools off; the same value is already in the network response and in session storage under `print-update-rosters:<session>`). Optional hardening: cache a "matches the local snapshot" boolean instead of the hash. This is an owner privacy decision and an F5 item; F4 keeps the hash because the plan allows it and the join with local snapshots needs it.
- Nothing invalidates the `PrintUpdateMetadata` tag yet, although the plan says "invalidate on roster tracking changes". F5 must wire it when the upload path (`trackUploadedRosters`) shares the tag.
- What remains per channel in F5: put each reader behind `selectIdentityAndSelectionReady` (keeping the facade value until it is true) and only then move the writer; a capability source; a transport error type that carries the status; resolve as a mutation.

## Open items for F5

- A transport error type with a status (for 401/403/409/5xx codes) so codes can be finer than `request_failed`.
- The capability-flag source (profile query) and its `unknown` state, when the first consumer needs it.
- Decide per channel when a consumer reads the store; the gate and the unrepresentable fallback are the rules.
- A mutation for resolve once the roster-tracking writes (CSV, custom rosters) share the tag.
- The facades still log raw error objects to the console (F3 note); not changed.
