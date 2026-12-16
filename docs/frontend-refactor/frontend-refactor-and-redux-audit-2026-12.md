# Frontend refactor and Redux audit

12 December 2026 · DeckSupervisor · `develop` at `b0e5772`

[Original proposal](frontend-refactor-and-redux-plan-2026-12.md) · [Revised execution plan](frontend-refactor-and-redux-plan-2026-12-revised.md) · [Backend audit](../backend-rewrite/backend-rewrite-audit-2026-12.md)

**Recommendation — repair the baseline, then introduce Redux Toolkit with one small, non-personal query.** The proposal correctly identifies the workspace boundary violations, repeated session loading and planner races. Its proposed store would also capture personal information. Its version check would hide live changes of host. Both issues need a design change before porting features.

The survey used `3d5b80f`. The audited checkout already includes `6c727ac` and `bc1c832`, which changed completed sheets and partial skill marking. The working tree was clean when the audit started. Remove the instruction to stash Results work. The references below point to original sections and the current code. All browser probes used synthetic data in a temporary copy.

## What changed in the plan

| Original proposal | Revised step | Practical effect |
|---|---|---|
| Phase 0 | [F0](frontend-refactor-and-redux-plan-2026-12-revised.md#f0--repair-the-baseline) | Repair type, browser and PDF checks. Keep historical print differences visible while comparing the refactor with a repeatable current baseline. |
| Phases 1–4 | [F1](frontend-refactor-and-redux-plan-2026-12-revised.md#f1--fix-the-dependency-direction) and [F2](frontend-refactor-and-redux-plan-2026-12-revised.md#f2--remove-dead-code-and-split-by-responsibility) | Fix dependency direction before deleting code. Move generators, consumers and mocks with their modules. Protect Results as a separate workspace. |
| Phase 5 and event migration | [F3](frontend-refactor-and-redux-plan-2026-12-revised.md#f3--introduce-redux-with-explicit-data-ownership) | Retain one writer per storage key, isolate account switches and test private data across actions, errors and state. |
| Phase 6 and planner sharing | [F4](frontend-refactor-and-redux-plan-2026-12-revised.md#f4--pilot-one-query-then-shared-selection) and [F5](frontend-refactor-and-redux-plan-2026-12-revised.md#f5--migrate-by-resource) | Start with print-update metadata. Keep sensitive resources in services. Handle changes to participants and hosts separately from planner edits. |
| Phase 7 | [F6](frontend-refactor-and-redux-plan-2026-12-revised.md#f6--verify-and-hand-off) | Retire adapters only after checking all consumers and proving the replacement preserves behaviour. Rehearse rollback with existing browser data. |

## Several required checks already fail · §§5, 7, 10

I ran the baseline on Node 26.14.0, TypeScript 5.9.3, Vitest 4.1.1, Vite 5.4.21 and local Chromium. The sibling tablet checkout was at `a202064`. A failure in these runs predates any proposed refactor.

| Check | Observed result | Required change |
|---|---|---|
| Vitest and production build | 961 tests passed in 138 files with four workers. Vite built successfully with a large-chunk warning. | Keep both gates. Compare lazy entry points and compressed sizes using the same toolchain. |
| `tsc --noEmit` | 12 diagnostics. Six unused declarations, one ES2020 `replaceAll` library mismatch and five widened `plannedMoveType` errors. | Remove unused bindings, preserve HTML escaping in [browserPrint](../../frontend/src/lib/browserPrint.ts) and type the return of [normalizePlannerClassMove](../../frontend/src/lib/sessionPlanner.ts#L492). Keep strict checking on. |
| Curriculum regeneration | Both generators reproduced their tracked outputs in a scratch checkout. | Preserve the sibling tablet path. The lesson generator also writes backend JSON, SQL and the completed print map. Compare every output, including untracked paths. |
| Historical attendance comparison | Both runs failed on all 46 historical pages. The two fresh sets of 23 PDFs produced identical 144 dpi raster output to each other. | Separate review of pre-existing differences from baseline-to-candidate parity. Never overwrite historical fixtures automatically. |
| Other print fixtures | `marking-all`, `completed-all`, `paired`, `odd` and `covers` rendered. The [runner](../../frontend/scripts/browser-tests/run-attendance-html-visual.mjs#L176-L192) compares only attendance targets with history. | Save and explicitly compare these outputs. Successful rendering alone says little about visual drift. |
| Lesson PDFs | Two runs produced eight documents, 22 pages each set. Fresh raster output matched. The [comparison script](../../scripts/pdf-parity/compare-pdfs.sh) stopped on the ten-page `multi.pdf` because Poppler wrote `historical-01.png` and the script opened `historical-1.png`. | Enumerate pages numerically. Test a ten-page document, a missing page, a changed pixel region and invalid metric output. October's 59-page figure is historical. |

### Browser failures and repairs

| Local entry point | Evidence and next check |
|---|---|
| [Device Export](../../frontend/scripts/browser-tests/test-device-export.mjs#L147-L165) | Two swimmers remained where one was expected. After the first migration the script still updates `studentsByDay`. Updating `studentsBySession[sessionId][day]` and emitting both `day` and `sessionId` made the **entire script pass** in a temporary copy. Keep the original legacy seed to exercise adoption. |
| [Activity Library](../../frontend/scripts/browser-tests/test-activity-library-browser.mjs#L151-L161) | Timed out waiting for the workout button. The selected skill asks before clearing activities in [the editor](../../frontend/src/features/instructor/LessonPlans/LessonEditor/LessonEditor.logic.ts#L198-L207). Accepting that specific prompt in a scratch run advanced past the workout step and exposed a hidden mobile session label at line 114. Exercise the real mobile menu and keep both confirm and cancel tests. |
| [Instructor browser](../../frontend/scripts/browser-tests/test-instructor-browser.mjs#L14-L24) and [links](../../frontend/scripts/browser-tests/test-instructor-links.mjs#L219-L227) | Timed out on Instructor View and Collapse sidebar. Recheck the login state and viewport. [Layout](../../frontend/src/components/Layout/Layout.tsx#L545-L553) hides desktop collapse on mobile and has an [Open menu control](../../frontend/src/components/Layout/Layout.tsx#L712-L724). Preserve mobile navigation and retry assertions. |
| [Results round trip](../../frontend/scripts/browser-tests/test-results-browser.mjs#L26-L43) | Tablet test and API/database restart passed. The script timed out waiting for a Class dropdown. [The view](../../frontend/src/features/results/Results.component.tsx#L315-L345) uses filters, class cards and dialogs. Select the matching `data-class-id`, open progress for the fixture swimmer, then test corrections, conflict resolution, print confirmation and account isolation. Verify the later mobile and print steps too. |

The revision makes these repairs explicit prerequisites. Browser fixes get their own test-only change before either migration. A passing scratch experiment does not change the checked-in result.

## Keep private data out of Redux end to end · §§1, 5–6, 9

**Blocker.** The proposed `fullTimeRosters`, `plannerDataset`, `shareProfile` and `auth.profile` fields conflict with the privacy decision. [Request entries](../../frontend/src/features/decksupervisor/Rosters/types.ts#L50-L66) carry names, phone and notes. [Planner participants](../../frontend/src/types/app.ts#L201-L211) carry contact details and age. [Teams](../../frontend/src/features/decksupervisor/Team/Team.logic.ts#L18-L37) include profiles and email. Account, CSV, notes, results and device responses require similar scrutiny.

Hashing a key changes indexing. It leaves the original argument, result, action metadata, error and logging paths to address. Even a mutation can expose [the original arguments](https://redux-toolkit.js.org/rtk-query/api/created-api/hooks). The revision allows reviewed projections and revision counters, with private workflows in existing services, hooks or browser stores. It adds synthetic canaries for actions **and** state, including failed calls and devtools. It keeps the custom-roster and file workflows outside RTK Query.

## Define ownership before moving data · §§3.2, 5–6, Appendix A

- [AuthContext](../../frontend/src/app/providers/AuthContext.tsx) applies the storage scope during bootstrap, refresh and logout. [setStorageScope](../../frontend/src/lib/storageScope.ts) emits even for a repeated ID. Resetting on every event discards useful state. Allowing late responses through on a real switch can show another account's data. The revision distinguishes repeated notification from identity change and tests guest → A → B → A with stale requests. [Resetting API state alone](https://redux-toolkit.js.org/rtk-query/api/created-api/api-slice-utils#resetapistate) may leave local hook state.
- [Current session](../../frontend/src/app/hooks/useCurrentSession.ts) increments a refresh key even for the same selected ID. A reducer that ignores equal values can suppress a refresh after a save. [DayContext](../../frontend/src/app/providers/DayContext.tsx) uses a stored day and scope events. There is no existing selected-day event to delete.
- [Roster storage](../../frontend/src/lib/storage.ts#L158-L225) has conditional migration, session/day ownership and silent writes. Legacy cleanup has an exact [flag and database name](../../frontend/src/lib/legacyInstructorPdfCacheCleanup.ts). Some full-time and planner keys lack an account prefix. A generic hydration writer risks overwriting existing values or importing a previous user's data. The revision keeps one writer per key and tests backend, scope, payload, timing and removal.
- [Lesson plan caching](../../frontend/src/lib/lessonPlanCache.ts) already coalesces reads, clones data, handles reads during saves and expires entries five minutes after completion. [Its tests](../../frontend/src/lib/lessonPlanCache.test.ts) pin these behaviours. [RTK Query retention](https://redux-toolkit.js.org/rtk-query/usage/cache-behavior) follows subscription lifetime. Retiring this cache requires demonstrated equivalence.

## Make the Redux migration executable · §§5–6, 10

The text starts with account/teams while W7 starts with sessions. Both have sensitive fields. The revision starts with print-update metadata, then considers other resources individually. It uses one API instance, explicit key dimensions, scoped invalidation and fresh reads at parity-sensitive points. A bare `queryFn: () => existingFetcher()` returns application values and throws on failure. [RTK Query expects a result or error envelope](https://redux-toolkit.js.org/rtk-query/usage/customizing-queries). The revised adapter maps both and propagates cancellation.

[The existing test wrapper](../../frontend/src/test/render.tsx) covers only a subset of renders. SessionPlanning, among others, imports Testing Library directly. The [Activity Library script](../../frontend/scripts/browser-tests/test-activity-library-browser.mjs#L40-L69) also replaces modules by exact path outside Vitest. The revision changes consumers, providers, entry points and mocks together.

## Order planner responses without freezing participation · §§8–9

**Blocker.** The [polling hook](../../frontend/src/features/decksupervisor/SessionPlanning/hooks/usePlannerShareSession.ts#L156-L194) can overwrite a mutation with an earlier poll and removes the participant on every failure. A strict `incoming.version > current.version` rule loses joins, leaves, last-seen changes and [host reassignment](../../backend/internal/services/plannershare/service.go#L509-L550) at the same version. A new room can also start at version 1.

The revision scopes responses to a room generation, orders data separately from presence, serializes polling, and distinguishes [missing participant, missing room and forbidden action](../../backend/internal/http/handlers/planner_shares.go#L336-L347). These fixes ship separately. Optimistic writes and a new transport remain deferred. The server keeps rooms in memory, so a restart can erase the room.

## Remove boundary violations without introducing new ones · §§3–5, 10

A TypeScript import scan found 11 direct feature imports across nine non-test `shared` files. The claimed cycle ending at `curriculum.json` has no return edge. The ownership violation is real. [Results](../../frontend/src/features/results/Results.component.tsx#L1-L34) also imports sorting, print labels, styles and instructor context beyond Device Export. A single re-export would conceal some coupling. The revision moves pure dependencies down and supplies workspace behaviour at composition points.

Moving planner types under a feature and re-exporting them from `types/app.ts` would reverse the dependency again. Leaving shims in `shared/` for supervisor-only moves also defeats the gate. The revision moves those consumers atomically, allocates shared files to one editor and checks resolved imports including type exports and lazy imports. W4 lists nine lanes with four writers and two rounds. It needs at least three rounds at that cap.

## Preserve current workflows · §§5, 7–8

The [planner handler test](../../backend/internal/http/handlers/session_planner_csv_test.go) checks only a missing upload. Use the [service examples](../../backend/internal/services/plannerimport/service_test.go) plus successful two-file UI and save-state fixtures before deleting the old parsers. The [schematic hook](../../frontend/src/features/decksupervisor/Schematic/hooks/useFullTimeSchematicView.ts#L699-L721) returns the proposed dead fields. Verify consumers and remove the return entries with the calculations.

The [print page](../../frontend/src/features/decksupervisor/Print/Print.logic.ts#L483-L515) includes `deckSupervisorName` in its serialized request. The [prefetch builder](../../frontend/src/features/decksupervisor/Print/utils/printPayloads.ts#L517-L550) omits it. That is a definite input difference. Measure actual hits before claiming a performance gain. Keep synchronous popups, renderer version and blocked retries intact. Preserve binary spreadsheet downloads when consolidating HTTP code.

The original survey reports 30 files using `useCurrentSession`. I found 12 non-test files calling the hook directly. Type imports and the separate `useCurrentSessionScopeSync` hook can inflate search results. The [fetch inside each mounted hook](../../frontend/src/app/hooks/useCurrentSession.ts#L64-L117) is the actual source of duplication. Measure requests by page and account with concurrent readers before and after introducing a shared loader.

Finally, [current marking rules](../../frontend/src/features/results/README.md) require tests for website-only outcomes, `hideResult`, partial checks, old catalog translation, per-class loading and queued attendance. These must survive moves even if Redux adoption stops after the pilot.
