# F5, resource 3: instructor classes, lesson plans and instructor printing

Base 759b73c, branch `sr/m3-f5-instructor`. Scope: row 3 of the F5 table in `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Frontend only. No backend, package, store, bridge, slice, storage or event change.

## What moved

| Before | After |
|---|---|
| `InstructorSessionContext` called `fetchInstructorSessions()` in an effect. | The effect asks `useInstructorReads` (`features/instructor/session/useInstructorReads.ts`). Where the app store exists it goes through the RTK Query endpoint `instructorSessionList` (`state/api/instructorSessions.ts`, new tag `InstructorSessions`). With no store provider at all (how the older tests mount the provider) it is the original direct call. |
| `fetchInstructorClasses(id)` in an effect. | Same hook: `loadInstructorClasses` (`state/api/instructorClasses.ts`), one shared loader outside Redux. With no store: the original direct call. |
| `fetchLessonPlan` / `saveLessonPlan` through `lib/cache/lessonPlanCache.ts`. | Unchanged. The cache is kept as the loader and now also registers with `state/identityCleanup`. |
| `fetchInstructorSessions()` | `fetchInstructorSessions(signal?)`. Without a signal the request is byte-for-byte what it was. |

Kept exactly: the keyed provider (`<InstructorSessionProvider key={user.id}>` in `InstructorLayout`), deep-link precedence over the stored selection, once-per-navigation handling (`processedLocation`), classes tied to the selected session (`classesForSession`, the `active` flag), the `instructor-session:<userId>` key and its removal on sign-out and password reset (existing code, untouched), the provider's public value. The instructor selection is not in the store, not in the bridge, not in a slice; query keys take the generation from the store and the session id from the provider.

## Classification of each response, from the Go handlers

| Read | Handler | What a complete response contains | Where it lives |
|---|---|---|---|
| Instructor sessions | `InstructorSessions` calling RPC `instructor_sessions` | `id, session_day, session_season, session_year, location, start_date, end_date, weeks, session_start_time24, session_end_time24`. Session context only; no name, no free text of a person (the SQL comment says so: "returns only session context"). `location` is the supervisor's venue label. | Store, as a field-by-field bounded projection (`projectInstructorSessions`: ids, enumerations, dates, week list, times; strings at most 128 characters, location 512; at most 500 sessions and 160 weeks; a response without the shape is `invalid_response`). Extra fields are dropped, never spread. |
| Instructor classes | `InstructorClasses` | Every row has `instructor`, the name of the assignment (a person's name), plus code, level, times. | Outside Redux: shared, account-scoped loader. |
| Lesson plan read and save | `InstructorPlan` | `rows` with `activity`, `activities[].text`, `equipment`, `workout`: free text written by an instructor. | Outside Redux: `lessonPlanCache` (module memory). |
| Device lesson plans | `DeviceLessonPlans` | Plans plus `instructor` names, for a supervisor. | Not touched: its only consumer is Device Export (`loadExportPlans`), resource 5. |

The one disputable call is `location`: it is venue text a supervisor typed, not a person's data, and it is also shown in the session picker. If the owner wants it out, drop the field from the projection and read it from a loader instead.

## The sessions endpoint

- Key: `{ generation }` only (`instructorSessionList({"generation":0})`), tag `InstructorSessions` with id `<generation>`. The list belongs to the signed-in user, so no other argument scopes it; the selected session is not part of it (and is not in the store).
- Gate (`selectInstructorSessionsArg`): `selectIdentityAndSelectionReady` and `auth.status === "authenticated"`. Until it opens the provider stays in its initial loading state and makes no request; a guest never reads.
- `queryFn` catches everything; errors in the store are one of `request_failed`, `invalid_response`, `stale`, `aborted`. After the fetch it checks the signal and that identity and generation are still the ones it started for (`stale` otherwise).
- Provider text ("Unauthorized", "Unable to load sessions", "Failed to fetch") lives in a module map outside the store keyed by generation, reference-counted by the mounted provider, never recorded for a read that is no longer current, dropped when the key is read again, emptied on an identity change. The provider shows the same text as before; an answer without the shape shows "Unable to load sessions".
- The provider starts the read with `initiate(arg, { forceRefetch: true, subscribe: true })`, copies the result into its own state (as before), ignores `aborted`/`stale` answers and unsubscribes on cleanup. `refresh()` re-runs the effect, which asks again.
- Facade fallback: where the store exists but is not ready the provider waits; it never reads for a guest. There is no id to fall back on (the selected session is the provider's), so UUID-ness of ids does not matter here. The mirror test file runs with UUID ids anyway.

## The classes loader (outside Redux)

`loadInstructorClasses(generation, sessionId)`: key is the generation and the lower-cased session id. Concurrent reads of one key share one request (the view and its StrictMode twin). Nothing is kept once the request settles, so every mount reads again, as before, and a failure is never cached. Each caller gets its own `structuredClone`. An identity change (the `identityCleanup` registry, called by the identity middleware) forgets pending reads and makes reads still running answer with `StaleInstructorRead` instead of data, so an answer started for one identity is never delivered to a caller of the next. The service is called synchronously with the id as the only argument (existing tests pin `toHaveBeenLastCalledWith("b")`), without a signal: a shared request cannot be aborted by one of its callers.

## Lesson plans: `lessonPlanCache` is kept as the loader

Decision: keep it, no replacement. The unchanged `lib/cache/lessonPlanCache.test.ts` (11 tests) and the editor and print tests run against it. Behaviour held: cloning on read and write, five-minute expiry measured from completion of the read or save, a read that started before a save never overwrites it and readers arriving during a save wait for it, eviction on failure, guest bypass.

Is it account-scoped today? Yes. Its key is `[storageScope, session, class, week]`, the storage scope is the user id (`AuthContext` sets it in the same step as `setUser`) and a scope change clears every entry; a read or save that completes after the clear is not cached. So account A's plan was never served to account B. The one gap: it depended on the storage-scope event alone. It now also registers a sweeper with `state/identityCleanup` (a dependency-free leaf, so `lib/` importing it adds no dependency-check finding). New tests in `app/store.lessonPlans.identity.test.ts`: the store's identity change empties it even when the scope did not change, a same-user refresh keeps it, A then B and back with markers, a read and a save completing after an identity change are not cached, guest is never cached, nothing of a plan (text, markers) reaches an action, the state, a cache key or the console.

## Frozen defect, deliberately not fixed

Lesson-plan autosave drops edits on unmount (pinned by `app/store.exit.autosave.test.tsx` and `LessonEditor.autosave.characterization.test.tsx`). `LessonEditor.logic.ts`, the editor and its tests are byte-identical to the base: the behaviour is the same. It stays scheduled with the lesson-plan feature batch.

## Appendix B: exports of the instructor resource

| Export | Disposition |
|---|---|
| `fetchInstructorSessions` | Adapted: optional `signal`; the store path calls it from the endpoint, the no-store path calls it directly. |
| `fetchInstructorClasses` | Retained: called by the shared loader (and directly with no store). |
| `fetchLessonPlan` | Retained: still goes through `lessonPlanCache`. Consumers `LessonEditor.logic` and `PlanPrintPreview.logic` unchanged. |
| `saveLessonPlan` | Retained: write stays on the service; the cache updates from the save response, as before. |
| `fetchDeviceLessonPlans` | Retained, not touched (Device Export, resource 5). |
| Types `InstructorSession`, `InstructorClass`, `LessonRow`, `LessonPlan`, `DeviceLessonPlan` | Retained. |

No export removed; `serverApi.characterization.test.ts` (the export list) unchanged.

## Request counts, before and after

Measured by the shared scenarios (`instructorReads.scenarios.tsx`) run on the original code (`InstructorReads.characterization.test.tsx`, commit 486483d) and on the migrated path (`InstructorReads.uuid.test.tsx`).

| Scenario | Before | After |
|---|---|---|
| Mount, stored session | 1 sessions GET, then 1 classes GET (id only) | same, same order |
| Mount, nothing selected | 1 GET, no classes | same |
| StrictMode (mount, cleanup, mount) | 2 sessions GET, 1 classes GET | 1 sessions GET (shared), 1 classes GET |
| `refresh()` with a selection | 1 sessions GET, then 1 classes GET | same |
| Select A, then B before A answers | 2 classes GET; A's answer ignored | 2 GET; A's answer ignored |
| Account switch while the old read is pending | old answer ignored | old answer ignored, and the store forgets or refuses it |
| Guest, or store not ready | no provider for a guest (layout) | no request |
| Same-user token refresh | not applicable | 0 more, no reset |

## Behaviour changes, each licensed

- StrictMode (development only): one sessions request instead of two. Plan F5 preamble: "request deduplication" and F4 item 2 "deduplicate simultaneous identical reads". A `refresh()` while the classes read is still in flight now joins it instead of starting a second request.
- A response of the sessions list without the expected shape shows "Unable to load sessions" (before: a TypeError text from the first `.some`). Plan F4 item 1: validate the projection before dispatch.
- The sessions read waits for the store gate (identity resolved, selections read, signed in). Plan F3 protocol "Gate user-specific queries and renders until identity and authorization resolve". In the running app the bridge answers before the layout renders, so the wait is not visible.
- No network difference otherwise: URL, `credentials: "include"`, JSON content type, no body. The store read adds only the abort signal.
- No storage difference: the store side writes nothing; the instructor key is still written and removed by the provider only.

## Existing tests edited

None. `InstructorSessionContext.characterization`, `isolation`, `InstructorSession`, `lessonPlanCache`, the app shell tests and the autosave tests pass unchanged: with no Redux provider the provider uses the original calls, which is why no wrapper was needed. (This is a design cost: the original call path stays in `useInstructorReads` for renders with no store, which never happens in the running app. Deleting the `NO_STORE` branches reverts to store-only once those tests get a ready store.)

## Tests added

| File | What |
|---|---|
| `features/instructor/session/instructorReads.scenarios.tsx` + `InstructorReads.characterization.test.tsx` | Fifteen scenarios on the original code (committed before any change). |
| `features/instructor/session/InstructorReads.uuid.test.tsx` | The same fifteen on the store path with UUID ids; StrictMode and the call arguments are the intended differences. |
| `app/store.instructor.flow.test.tsx` | Real fetch and store: the request itself with and without a signal, key and tag, projection, gate, guest to A to B to A with delayed answers and markers, token refresh, outage, 401/403 texts, text released on unmount, identity sweep of the text, unmount while pending, StrictMode, storage writes. |
| `state/api/instructorClasses.test.ts` | The loader. |
| `app/store.lessonPlans.identity.test.ts` | Lesson plan cache and identity. |

## Planted faults (evidence: `evidence/m3-f5-instructor/planted-faults.txt`)

| Fault | Failing test (first) |
|---|---|
| Key without generation | `a sessions answer for the previous account never reaches the next account's provider` and five more |
| Key without a scoping argument (classes loader ignores the session) | `another generation or another session is another read` and four more |
| Gate on selection only (signed-in not required) | `no request before identity and selections are resolved, and none for a guest`, `the gate selector needs ready AND signed in` |
| Late answer delivered after an identity change | `an answer that completes after an identity change is refused` |
| Error text stored | `an outage shows the provider's own text, the store holds a code only` |
| Personal field cached (projection spreads the row) | `the key and the tag hold the generation and nothing else; the cache holds the projection only` |
| Request init changed (signal key always present) | `the store read sends the same request as the service without a signal` |
| Identity sweeper of the plan cache removed | `an identity change in the store empties the cache even when the storage scope did not change` and one more |
| Classes loader keeps answers after settling | `keeps nothing after the request settles` and ten more |
| Failure text never released on unmount | `an outage shows the provider's own text ... gone after unmount` |
| Ignorable (stale) read treated as an error | ten provider scenarios |
| Sessions read not shared (StrictMode sends two) | `StrictMode makes the number of requests` and four more |
| Plan cache save no longer updates the entry (the write refresh) | `updates from the save response and restarts expiration`, `prevents older reads overwriting saves` (existing tests) |

## Deviations a reviewer may dispute

- The no-store path (the original calls) remains inside `useInstructorReads` so that the existing tests run unchanged. In the running app it is dead code.
- `location` of a session is cached in the store (venue text).
- No mutation for `saveLessonPlan`: the cache owns write ordering (the plan's own list: save/read ordering, cloning, expiry) and the editor depends on the raw outcome; after a save "refresh exactly what the plan lists" is the cache entry update from the response, once.
- The classes loader does not cache after settling and has no abort: both keep today's network behaviour.
- The 401/403/5xx distinction still collapses into `request_failed` in the store (transport `request()` throws a plain Error); the text the user sees is unchanged.
- Printing: instructor printing reads are `fetchLessonPlan` (the cache) and the provider's classes; nothing else exists to migrate. `fetchDeviceLessonPlans` belongs to Device Export.

## Not done

- Moving the plan cache's key to the store generation (it has no store access by design; the storage scope plus the registry sweeper cover it).
- Fixing the autosave-on-unmount defect (frozen).

## Checks

| Check | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `npm run check:deps` | 0 new, 0 disappeared (the store-level tests live in `app/`, because `state/` may not import `app/`) |
| `npm run build` | 39 chunks before and after; main chunk 1,714.59 kB to 1,718.36 kB (+3.77 kB), gzip 412.18 to 412.45 kB |
| `npm run test:run` | base 229 files / 2,533 tests; now 234 files / 2,592 tests (+5 files, +59 tests). The only failures seen were the load-sensitive `Results.audit` test on a machine at load 21; it passes alone (43/43), as do `InstructorSessionContext.characterization` and `isolation` |
| `npm run test:print-reference` | see the report (the run is long on a loaded machine) |

Evidence: `evidence/m3-f5-instructor/` (test runs, build outputs, planted faults).
