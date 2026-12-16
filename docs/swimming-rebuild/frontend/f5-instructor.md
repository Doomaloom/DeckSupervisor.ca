# F5, resource 3: instructor classes, lesson plans and instructor printing

Base 759b73c, branch `sr/m3-f5-instructor`. Scope: row 3 of the F5 table in `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Frontend only. No backend, package, store, bridge, slice, storage or event change.

## What moved

| Before | After |
|---|---|
| `InstructorSessionContext` called `fetchInstructorSessions()` and `fetchInstructorClasses(id)` in effects. | The effects ask `useInstructorReads` (`features/instructor/session/useInstructorReads.ts`), which calls one shared loader outside Redux, `state/api/staffing/instructorReads.ts` (`loadInstructorSessions`, `loadInstructorClasses`). One path; there is no no-store branch. |
| `fetchLessonPlan` / `saveLessonPlan` through `lib/cache/lessonPlanCache.ts`. | Unchanged. The cache is kept as the loader and now also registers with `state/identityCleanup`. |
| `fetchInstructorSessions()` | Unchanged (a first revision added a `signal` parameter; the review decision removed the endpoint and the parameter). |

Kept exactly: the keyed provider (`<InstructorSessionProvider key={user.id}>` in `InstructorLayout`), deep-link precedence over the stored selection, once-per-navigation handling (`processedLocation`), classes tied to the selected session (`classesForSession`, the `active` flag), the `instructor-session:<userId>` key and its removal on sign-out and password reset (existing code, untouched), the provider's public value. The instructor selection is not in the store, bridge or a slice; the loader's keys take the generation from the store and the session id from the provider. `baseApi.ts` is identical to base (no endpoint, no tag).

## Classification of each response, from the Go handlers

| Read | Handler | What a complete response contains | Where it lives |
|---|---|---|---|
| Instructor sessions | `InstructorSessions` calling RPC `instructor_sessions` | `id, session_day, session_season, session_year, location, start_date, end_date, weeks, session_start_time24, session_end_time24`. `location` is a supervisor-typed free-text label, the same class as `available_locations`, which the teams and sessions resources kept out of the store. | Outside Redux: the shared loader. Projected field by field at the loader boundary (strings at most 128 characters, location truncated at 512, at most 500 sessions and 160 weeks; a response without the shape rejects with "Unable to load sessions"; `{"sessions":[]}` is the empty state). |
| Instructor classes | `InstructorClasses` | Every row has `instructor`, the name of the assignment (a person's name). | Outside Redux: the same loader. |
| Lesson plan read and save | `InstructorPlan` | `rows` with free text written by an instructor. | Outside Redux: `lessonPlanCache` (module memory). |
| Device lesson plans | `DeviceLessonPlans` | Plans plus `instructor` names, for a supervisor. | Not touched: its only consumer is Device Export (resource 5). |

**Nothing of this resource is in Redux.** No endpoint, no tag, no cached projection. The store supplies two things only: the gate and the identity generation.

## The loader (outside Redux)

- Key: `sessions:<generation>`, `classes:<generation>:<lower-cased session id>`.
- Concurrent reads of one key share one request (the view and its StrictMode twin). Nothing is kept once the request settles, so every mount reads again, as before, and a failure is never cached. Each caller gets its own `structuredClone`.
- An identity change (the `identityCleanup` registry, run by the identity middleware) forgets pending reads and makes reads still running answer with `StaleInstructorRead`, for an answer and for a failure alike, so nothing of the previous identity (data or error text) reaches a caller of the next. The provider ignores that marker; the new generation changes `reads.key`, which re-runs the effects and starts the view again (the loading state is owned by that re-run, not cleared by the stale answer).
- Gate (`selectInstructorGeneration`): `selectIdentityAndSelectionReady` and `auth.status === "authenticated"`. Until it opens the provider stays in its initial loading state and makes no request; a guest never reads. The supervisor's session selection (none or unrepresentable) is irrelevant: a pure instructor loads (tested).
- Both services are called with no signal (a shared request cannot be aborted by one of its callers), so the requests are exactly the pre-F5 ones.
- `refresh()` re-runs the sessions effect, which re-reads the sessions and then the classes. A classes read still in flight is joined, not restarted. Its only caller today is the Retry-sessions button; a future write that calls it and needs the server's state after the write must not rely on it: it needs a fresh read (there is no fresh option on the loader yet).

## Lesson plans: `lessonPlanCache` is kept as the loader

Decision: keep it, no replacement. The unchanged `lib/cache/lessonPlanCache.test.ts` (11 tests) and the editor and print tests run against it. Behaviour held: cloning on read and write, five-minute expiry measured from completion of the read or save, a read that started before a save never overwrites it and readers arriving during a save wait for it, eviction on failure, guest bypass.

Is it account-scoped today? Yes. Its key is `[storageScope, session, class, week]`, the storage scope is the user id (`AuthContext` sets it in the same step as `setUser`) and a scope change clears every entry; a read or save that completes after the clear is not cached. So account A's plan was never served to account B. The one gap: it depended on the storage-scope event alone. It now also registers a sweeper with `state/identityCleanup` (a dependency-free leaf, so `lib/` importing it adds no dependency-check finding). New tests in `app/__tests__/store/store.lessonPlans.identity.test.ts`: the store's identity change empties it even when the scope did not change, a same-user refresh keeps it, A then B and back with markers, a read and a save completing after an identity change are not cached, guest is never cached, nothing of a plan (text, markers) reaches an action, the state, a cache key or the console.

## Frozen defect, deliberately not fixed

Lesson-plan autosave drops edits on unmount (pinned by `app/__tests__/store/store.exit.autosave.test.tsx` and `LessonEditor.autosave.characterization.test.tsx`). `LessonEditor.logic.ts`, the editor and its tests are byte-identical to the base: the behaviour is the same. It stays scheduled with the lesson-plan feature batch.

## Appendix B: exports of the instructor resource

| Export | Disposition |
|---|---|
| `fetchInstructorSessions` | Retained, unchanged (called by the loader). |
| `fetchInstructorClasses` | Retained (called by the loader). |
| `fetchLessonPlan` | Retained: goes through `lessonPlanCache`. Consumers `LessonEditor.logic` and `PlanPrintPreview.logic` unchanged. |
| `saveLessonPlan` | Retained: the write stays on the service; the cache updates from the save response. |
| `fetchDeviceLessonPlans` | Retained, not touched (Device Export, resource 5). |
| Types `InstructorSession`, `InstructorClass`, `LessonRow`, `LessonPlan`, `DeviceLessonPlan` | Retained. |

No export removed; `serverApi.characterization.test.ts` unchanged.

## Request counts, before and after

Measured by the shared scenarios (`instructorReads.scenarios.tsx`): on the original code at commit 486483d, and on the final code through a ready store.

| Scenario | Before | After |
|---|---|---|
| Mount, stored session | 1 sessions GET, then 1 classes GET (id only) | same, same order |
| Mount, nothing selected | 1 GET, no classes | same |
| StrictMode (mount, cleanup, mount) | 2 sessions GET, 1 classes GET | 1 sessions GET (shared), 1 classes GET |
| `refresh()` with a selection | sessions GET, then classes GET | same; a classes read still in flight is joined |
| Select A, then B before A answers | 2 classes GET; A's answer ignored | same |
| Account switch while the old read is pending | old answer ignored | ignored, and the loader refuses it |
| Guest or store not ready | no provider for a guest | no request |
| Same-user token refresh | not applicable | 0 more |

## Behaviour changes, each licensed

- StrictMode (development only): one sessions request instead of two. Plan F5 preamble: "request deduplication". A `refresh()` while the classes read is in flight joins it.
- A sessions response without the expected shape shows "Unable to load sessions" (before: a TypeError text). Plan F4 item 1 (validate the projection).
- A `location` over 512 characters is truncated (display only).
- The reads wait for the gate (identity resolved, selections read, signed in). Plan F3 protocol. In the running app the bridge answers before the layout renders.
- No network difference: URL, `credentials: "include"`, JSON content type, no body, no signal. No storage difference.

## Existing tests edited (wrapper only: no assertion, fixture or timing change)

New helper `frontend/src/test/readyStore.ts` (a store with identity resolved and selections read) and `customRender` from `test/render`. Each edit replaces `render(` with `customRender(` and adds `{ store: readyStore() }`, or for `view.rerender` nothing.

| File | Edit |
|---|---|
| `features/instructor/session/InstructorSession.test.tsx` | import line 1 (`render` removed), two new imports, the one `render(<RouterProvider ... />)` in `setup` |
| `features/instructor/session/isolation.test.tsx` | import line 1, two new imports, the four `render(<View />)` calls |
| `features/instructor/session/InstructorSessionContext.characterization.test.tsx` | import line 1, two new imports, the two `render(` calls (`mount` and the failure test) |
| `features/instructor/InstructorLayout/InstructorLayout.test.tsx` | import line 1, two new imports, the three `render(` calls |
| `app/__tests__/integration/App.shell.characterization.test.tsx` | import line 1 (`render` removed); `mountAt` returns `customRender(<App />, { store: readyStore() })`, both imported dynamically after `vi.resetModules()` |
| `app/__tests__/navigation/navigation.characterization.test.tsx` | same as App.shell, in `mount` |
| `features/instructor/InstructorHome/InstructorHome.test.tsx` | not edited (it mocks the context) |

Also changed (my own files from the first round): `InstructorReads.characterization.test.tsx` now runs the scenarios with plain ids through a ready store (it pinned the no-store provider before; that version is in commit 486483d), and `InstructorReads.uuid.test.tsx` expects no signal argument. Every assertion of the seven old files is unchanged and passes.

## Tests added

| File | What |
|---|---|
| `features/instructor/session/instructorReads.scenarios.tsx` with `InstructorReads.characterization.test.tsx` (plain ids) and `InstructorReads.uuid.test.tsx` | Sixteen scenarios, run twice. Includes the `classesForSession` render guard (no render shows the selected session loaded and empty before its list arrived). |
| `app/__tests__/store/store.instructor.flow.test.tsx` | Real fetch and store: the request itself, nothing in the store (no query, no tag, markers in a location and a class reach no action, state, key or console), gate (also: auth resolved but selections not loaded, guest), the pure-instructor case, guest to A to B to A with delayed answers, a failure arriving after the identity changed, token refresh, outage, 401/403, unmount while pending (the pending read is forgotten once it settles), StrictMode, storage writes, empty list, long location, invalid shape. |
| `state/api/staffing/instructorReads.test.ts` | The loader: sharing, copies, forgetting after settle, failure not cached, keys (generation, session, case), identity sweep for answers and failures, sessions projection. |
| `app/__tests__/store/store.lessonPlans.identity.test.ts` | Lesson plan cache and identity. |

## Planted faults

Round 1 (first revision, now partly superseded): `evidence/m3-f5-instructor/planted-faults.txt`. Round 2, on the final code: `evidence/m3-f5-instructor/faults-round2.txt` (script `faults-round2.py`). Reviewer fault numbers in brackets; * marks a replacement for a fault whose code no longer exists.

| Fault | First failing test |
|---|---|
| [01] gate ignores `selection.status` | `auth resolved but the selections of the scope not loaded yet: no request until they are` |
| [02] empty list projected as invalid | `an empty list from the handler is the empty state` and six more |
| [05]* provider reads while the gate says wait (the no-store branch is deleted) | `no request before identity and selections are resolved` and one more |
| [08]* failure of a stale read passes through (the failure-text map is deleted) | `the sessions read: ... a stale answer or failure is the marker` |
| [11]* pending read never forgotten (no subscription any more) | `keeps nothing after the request settles` and 52 more |
| [12] deep-link precedence lost | `requires a choice for invalid saved and linked sessions` |
| [14] `classesForSession` guard dropped | `the classes of a session never flash as 'loaded and empty'` and seven more |
| [15] raw response used, no projection | `an empty list ... a long location still renders`, `a response without the shape shows 'Unable to load sessions'` |
| [18] sessions key ignores generation | `the sessions of another generation are another read` |
| location over the bound fails the list | `the projection refuses ... truncates a long location` |
| sessions answer handed out without a copy | `concurrent reads of one key share one request and get independent copies` |
| classes key without session | `another generation or another session is another read` and 17 more |
| Plan cache: sweeper removed; save no longer updates the entry (round 1) | `an identity change in the store empties the cache ...`; `updates from the save response`, `prevents older reads overwriting saves` |

## Deviations a reviewer may dispute

- `saveLessonPlan` is not a mutation: the cache owns write ordering and the editor needs the raw outcome.
- The loader has no abort and no result cache: both keep today's network behaviour.
- 401, 403 and 5xx are not distinguished by any code: the loader passes the original Error through, so the text is the one the user always saw.
- Printing: the instructor printing reads are `fetchLessonPlan` (the cache) and the provider's classes; nothing else exists to migrate.

## Not done

- A fresh-read option on the loader (needed only if a future write calls `refresh()`).
- Fixing the autosave-on-unmount defect (frozen).

## Checks

| Check | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `npm run check:deps` | 0 new, 0 disappeared |
| `npm run build` | 39 chunks before and after; main chunk 1,714.59 kB to 1,716.74 kB (+2.15 kB), gzip 412.18 to 412.73 kB |
| `npm run test:run` | see the final report (base 229 files / 2,533 tests). `Results.audit` is load-sensitive on this machine and passes alone |
| `npm run test:print-reference` | all 7 targets match (attendance: 46 expected historical failures); run on the first revision, no print code changed since |

Evidence: `evidence/m3-f5-instructor/`.
