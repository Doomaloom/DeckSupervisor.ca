# F5 resource 2: current session, session lists, sharing, session instructors and schematics

Base 2b4ce06, branch `sr/m3-f5-sessions`. Scope: row 2 of the F5 table in `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Frontend only. No backend, package, storage or transport change; no RTK Query endpoint and no tag was added.

## Decision in one paragraph

Every response of this resource carries personal data (instructor names in the session record, names inside a schematic layout, people's names and emails in sharing rows and instructor rows). Nothing from them goes into Redux. One account-scoped loader OUTSIDE Redux (`state/api/sessions/sessionsLoader.ts`, `schematicsLoader.ts`) deduplicates reads that are in flight at the same moment, keeps nothing after delivery, drops answers that arrive after an identity change and is emptied by the `identityCleanup` registry. The store supplies the session id (selection) to the two reader hooks once its gate is open. `baseApi.ts` is untouched.

## Classification (from the actual response shapes)

| Response | Shape (handler / type) | Personal data | Where it lives |
|---|---|---|---|
| `GET /api/sessions/current/:id` | session record with `instructors: {id?, name}[]`, `created_by`, `location`; `access {mode, allowRosterEdits, shareDate}` | instructor names, creator id | loader only (in flight), then component state as before |
| `GET /api/sessions/mine`, `/api/teams/:id/sessions`, `/api/session-shares/today` | full session rows (instructor names), share rows with the shared session | names | loader only |
| `GET /api/sessions/:id/instructors` | `SessionInstructor` with `account: AccountProfile` (name, email) | names, emails | loader only |
| `GET /api/schematics/:id`, `/api/schematics?sessionIds=` | `data {codes, instructors, ...}` | instructor names inside the layout | loader only |
| `GET .../linkable-profiles?q=` (`searchLinkableProfiles`) | profiles matching free text | names, emails, search text | not loaded through anything shared; retained as is |
| Store (Redux) | selection channel `sessionId` plus `revisions`, `generation`, `auth.status` (F3) | none (ids, counters, enum) | read only by the two hooks below |

Nothing projectable (ids, counts, dates, flags) was cached in the store: no consumer needs it, and a projection would add a second source for a value the screen already holds.

## The loader

Identity (key) of a read: `[generation, user id (lower case), kind, ...scoping arguments, write epoch]`.

| Kind | Scoping arguments |
|---|---|
| current session | session id, Toronto date (the share date: a read after midnight never joins one from before it) |
| mine | none |
| shared today | Toronto date |
| team sessions | team id, projection (`select`) |
| session instructors | session id |
| schematic / schematics | session id / the id list as given |

Term and day do not change any of these requests, so they are not in a key (the team-term and day selections only choose which team or session id is asked).

- Only concurrent reads are shared. When the answer arrived the entry is gone, so each mount, navigation or reselection still makes a fresh read and the server's access check runs again exactly as before.
- Late answers: the sweeper (`registerIdentitySweeper`, run by the identity middleware on every real identity change) clears the map and bumps an epoch; an answer or failure of a read started before that is never delivered: its waiting callers get one fixed `SupersededReadError` (message `superseded`, no server text). Every call site ignores it without log or message, clears its loading flag and the old account's rows, and re-runs for the new identity (the identity generation is in the dependency lists of the team and schematic effects; the list hooks drop another account's rows when the next read starts). Each caller also keeps its own `active` flag for session or argument changes.
- One convention for the user id: the scope's user id is the auth client's current user (the account the cookie belongs to), else the id the caller passed, else empty. The key lower-cases it, so identical reads from different consumers share one request (test `sessionsScope.test.tsx`). Request counts change only by falling for concurrent identical reads; after an identity change the team and schematic sites read once more for the new identity (before, a superseded read left them waiting).
- Every caller receives its own copy (`structuredClone`), so a screen mutating its rows cannot change another's.
- Write epoch: `lib/sessionDataEvents.ts` is a dependency-free notifier. `createSession`, `updateSession`, `deleteSession`, `createSessionShare` and `upsertSchematic` call it after a SUCCESSFUL write (a refused write never notifies; a throwing listener cannot fail a write that succeeded). The loader bumps its write epoch, so a read started after the write never joins an answer that may predate it; readers already waiting still get their answer. The requests are byte-identical (pinned) and no export was added to `serverApi` (its export list is pinned by a test).
- `useSessionLoaderScope(userId?)` (`state/api/sessions/sessionsScope.ts`) gives the effect a stable getter for the scope. The identity generation is deliberately NOT an effect dependency: an identity change alone must never start a read, the auth context catches up a moment later and its own change does.

## Readers moved

| Reader | Before | After |
|---|---|---|
| `useCurrentSession` | `fetchCurrentSession` per hook instance | `loadCurrentSession`; session id from the store when gate open and selection representable, else the facade; record masked for any other identity |
| `useCurrentSessionScopeSync` (reader half) | facade state | store id when gate open and representable, else the facade state |
| `useSessionSelectionData`, `useManageSessionForm` (mine, instructors), `useDashboardScope`, `FullTimerTools.logic`, `useFullTimeSchematicView` (team sessions, schematics) | direct fetch | loader |
| Layout prefetch, `useSchematicSchedule`, `useRosterData`, `ReportCards.logic` (schematic) | direct fetch | loader |

### The session selection channel

| | State |
|---|---|
| Writers (three, unchanged) | `CsvImportFlowContext` (later resource, not edited), `useCurrentSessionScopeSync` (`setCurrentSessionId`, `clearCurrentSessionId`), `useManageSessionForm` (`setCurrentSessionId` after save and autofill, `clearCurrentSessionId` on delete). Each still writes storage once and emits `cob:current-session-changed` once. |
| Readers | `useCurrentSession` and `useCurrentSessionScopeSync` now read `selectIdentityAndSelectionReady` + `selectSessionSelection`: `selected` gives the store id, `none` and `unrepresentable` and "not ready" keep the facade value (fixtures with ids like `"session-a"` take this path). Other consumers read through these two hooks. |
| Refresh trigger | unchanged: the facade's counter, bumped by the same two events (a same-id reselection included). A trigger from the store's `revisions` would also fire at the unloaded-to-loaded steps of a sign-in, which never started a read. |
| Writers moved? | No. Conditions not met: one writer lives in a later resource's file (`CsvImportFlowContext`), and a store-driven writer would need the bridge to write, which F3 forbids. What remains: all three call sites still call the storage setters. |

## Date boundary (fake clock, preserved exactly)

Characterized before any change (`useCurrentSession.loader.characterization.test.tsx`, last describe): with a shared session open and the Toronto date rolling over (23:59:30 to 00:00:30, ten minutes of fake time), the frontend makes no request and the screen keeps `mode: "shared"` and `shareDate`. The next read (a same-id reselection, a scope event, a remount) asks the server again and shows the refusal. There is no timer in the app and none was added. The new loader keeps that: the share date is part of the identity of a current-session and shared-today read, and entries live only while in flight (unit-tested around 23:59:59 / 00:00:01 Toronto and across the UTC midnight).

**The plan's "Recheck access at date boundaries" is NOT implemented.** No timer exists today and none was added. The share date is only part of the key, so the next read after the boundary is a new read; nothing triggers that read by itself.

## Request counts, before and after (network level, real providers)

| Scenario | Before | After |
|---|---|---|
| Cold load, signed in, 1 consumer of `useCurrentSession` | 1 | 1 |
| Cold load, 2 consumers (Layout + page) | 2 | 1 |
| Cold load, 4 consumers (Print page: Layout, Print.logic, useSessionInstructors, useRosterPrint) | 4 | 1 |
| Cold load under StrictMode, 2 consumers | 2 | 1 |
| Sign in from guest, 2 consumers | 2 | 1 |
| A page mounts after the Layout settled | +1 | +1 (fresh read, as before) |
| Same-id reselection (what a save does), 2 consumers | 2 | 1 |
| Same-user token refresh, 2 consumers (effect depends on the user object) | 2 | 1 (still one read; unchanged trigger) |
| Manage page cold load (Layout + form): detail / mine / instructors | 2 / 1 / 1 | 1 / 1 / 1 |
| Manage page after a scope event: detail / mine / instructors | 2 / 1 / 0 | 1 / 1 / 0 |
| Schematic page cold load: detail / schematic | 2 / 1 | 1 / 1 |
| Dashboard lists on mount: mine / shared today; after a scope version change | 1 / 1; mine +1, shared +0 | unchanged |
| Guest | 0 | 0 |

Counts under `sessionReads.characterization.test.tsx` and `useCurrentSession.loader.characterization.test.tsx`; each flipped value carries a `F5: was N` comment in the migration commit.

After save: the form's `selectSessionAndSyncDay` reselects the same id, so the detail is read once (shared by all mounted consumers); the lists (`mine`, shared) were never refreshed by a save and still are not: they read on mount, so the next page shows the saved data. After delete: `clearCurrentSessionId` empties the detail without a request and the lists read when the Dashboard mounts. After a share: the write epoch ends joining; the Team page (another worker's file) keeps its own refresh. I added no refetch trigger: each existing trigger now produces exactly one shared read.

## Schematic prefetch (measured, NOT changed)

`printCachePrefetch.hits.characterization.test.tsx` renders the real Print hook and the real prefetch builder on the same data. The Print page's payload has `deckSupervisorName` (the profile's trimmed first name, `""` when absent) between `weeksLabel` and `highlightInstructor`; the prefetch payload has none. Serialized payloads are the cache key (with renderer version and session/day scope), so **0 of 6 warmed PDFs are ever asked for**: the prefetch is all misses, with or without a profile name. Apart from that field the two payloads are equal (title, range, scale 100, instructors, columns).

Why not fixed: the fix is small (pass the name through `prefetchSchematicPdfs` to the builder, same key position, and wait for the profile before the first prefetch so it is not run twice), but `Layout.effects.characterization.test.tsx` line 65 pins the exact key list of the prefetch arguments, and I may not edit an existing assertion. Needed for the fix, as a separate change: that one list gets `deckSupervisorName`; `useSchematicSchedule` (the second prefetch caller after a save) needs the profile name too.

## Appendix B: session and schematic exports

| Export | Disposition |
|---|---|
| `fetchCurrentSession` | adapted (loader, `loadCurrentSession`); signature and request unchanged |
| `fetchMySessions` | adapted (loader in `useSessionSelectionData`, `useManageSessionForm`); retained direct in `Team.logic` (other worker) |
| `fetchTeamSessions` | adapted (loader in dashboard scope, full-time tools, full-time schematic view) |
| `fetchSharedSessionsToday` | adapted (loader) |
| `fetchSessionInstructors` | adapted (loader) |
| `searchLinkableProfiles` | retained (search text and profile emails, per keystroke) |
| `createSession`, `updateSession`, `deleteSession`, `createSessionShare` | retained; request unchanged; notify the loader once after success |
| `fetchSchematic` | adapted (Layout prefetch, Schematic, Rosters, ReportCards); retained direct in `CsvImportFlowContext` (CSV resource) and `loadExportCourses` (a one-shot service called from a handler, no scope available) |
| `fetchSchematics` | adapted (full-time schematic view) |
| `upsertSchematic` | retained; request unchanged; notifies once after success |

No export removed or added; no optional `signal` added (a shared read must not be aborted by one of several callers).

## Behaviour changes and the plan line that licenses each

| Change | Licence |
|---|---|
| Concurrent identical reads share one request (counts above) | F5 row 2: "Deduplicate concurrent `useCurrentSession` reads with one shared loader" |
| `useCurrentSession` returns no session, mode `none`, loading, for a record read under another identity, from the first render after the change (before: the previous account's session stayed on screen until the new answer arrived) | F5 row 2 identities (scope in the key) and the shared-transport rule that a late or prior-identity answer is never shown; flow test `guest -> A -> B -> A` |
| A read started after a successful write never joins an older in-flight answer | F5 row 2: "Invalidate detail ... on save, delete, share" |
| Session id served from the store when the gate is open | F4 item 5 as instructed; values agree with the facade by construction |

Nothing else: same requests, same order, same headers; storage untouched (test: no session, selection or list key written).

## Checks

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| `npm run test:run` | see the report (final run after the last commit) |
| `npm run check:deps` | 0 new, 0 disappeared |
| `npm run build` | 39 chunks (base 39); main chunk 1,717.01 kB, gzip 413.12 kB (base 1,714.59 kB, gzip 412.18 kB): +2.42 kB, +0.94 kB gzip |
| `npm run test:print-reference` | all 7 targets match, attendance 46 expected historical failures (a first run overlapped by a second copy of the script reported failures; the clean run is in `evidence/m3-f5-sessions/print-reference.log`) |

## Tests

New files: `app/hooks/useCurrentSession.loader.characterization.test.tsx`, `app/__tests__/integration/sessionReads.characterization.test.tsx`, `features/decksupervisor/Print/services/printCachePrefetch.hits.characterization.test.tsx` (all committed before the change), `state/api/sessions/sessionsLoader.test.ts`, `lib/api/sessions/sessions.request.test.ts`, `app/__tests__/store/store.sessions.flow.test.tsx`, `app/hooks/useCurrentSession.store.test.tsx`. The flow and loader tests use UUID ids, so they take the store path; existing tests keep their non-UUID ids and exercise the facade fallback (the characterization files use UUIDs and mirror them through the store path).

No existing test was edited.

## Planted faults

Log: `evidence/m3-f5-sessions/planted-faults.log`.

| Fault | First failing test |
|---|---|
| key without generation | sessionsLoader: a different generation is a different read |
| key without the select argument | sessionsLoader: projection (select) and team scope the team list |
| key without the share date | sessionsLoader: the share date is part of the identity |
| gate on selection only | useCurrentSession.store: keeps the facade value when the selection is loaded but the identity is unresolved |
| late answer delivered after identity change | sessionsLoader: an answer that arrives after an identity change is delivered to nobody |
| late failure delivered after identity change | sessionsLoader: a failure that arrives after an identity change ... |
| error text logged | flow: a provider outage answer ... neither the store nor the console |
| response kept after delivery (cache) | sessionReads / loader characterization counts (22 failures) |
| request init changed | sessions.request: fetchCurrentSession sends a plain GET |
| refresh missing / doubled after a write | sessions.request: updateSession: same request, one notification after success |
| identity mask removed | flow: guest -> A -> B -> A |
| dedupe disabled | 19 count tests |
| no copy per caller | sessionsLoader: every caller gets its own copy |
| sweeper not registered | sessionsLoader: late answer |
| write epoch not bumped | sessionsLoader: a successful write ends joining |

## Deviations a reviewer may dispute

- A pre-existing race is kept: during a sign-in the storage-scope event can reach `useCurrentSession` one render before the user state, so one extra read for the new session id runs under the previous user's key (and the new generation). Its answer belongs to nobody (the effect re-runs). Same request count as before; the flow test therefore compares distinct paths for account switches.
- The refresh trigger is the facade's counter, not the store's revision (reason above).
- Team sessions and a few other readers pass an empty user id: the generation already separates accounts in the app; without a store (fixtures) generation is 0.
- Writers were not moved (reason above). The prefetch builder was not changed (reason above).
- A superseded read rejects with the fixed sentinel (review change; the first version never settled, which could leave a mounted loading flag stuck).

## Notes for later steps

- `MarkReportCardModal.test.tsx` is a further load-sensitive file (it can time out when the machine is busy), next to `Results.audit`, `Results.sync.characterization`, `isolation` and `InstructorSessionContext.characterization`.
- The two shared loaders (this one and the teams branch's `accountLoader.ts`) are to be folded into one module by a later consolidation step. At that point `useManageSessionForm`'s direct `fetchCurrentTeams()` moves to the teams loader. Neither is done here.
