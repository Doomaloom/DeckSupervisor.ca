# Frontend refactor and Redux adoption

Revised proposal · 12 December 2026 · baseline `b0e5772` on `develop`

**Implementation update · 13 December 2026.** Start with the [agent handoff](../architecture/handoff.md). The [decision record](../architecture/decisions.md) assigns curriculum and activities to their programs under D4. D20 selects Redux Toolkit for shared state, keeps module interactions local and excludes participant data. This plan covers frontend compatibility work. The handoff sequences the subsequent workflow and API changes.

[Audit and verified baseline](frontend-refactor-and-redux-audit-2026-12.md) · [Original proposal](frontend-refactor-and-redux-plan-2026-12.md) · [Module convention](frontend-refactor-plan.md) · [Companion backend plan](../backend-rewrite/backend-rewrite-plan-2026-12-revised.md)

**First deliverable — a repeatable baseline with passing checks.** Then repair the import boundaries and prove Redux Toolkit and RTK Query on a single resource. Preserve the supervisor, instructor and Results workspaces. Keep the SPA on Vercel, the current API, browser data and route behaviour. No backend edits, storage migrations or transport changes belong to this work.

## Sequence and ownership

| Step | Deliverable | Exit condition |
|---|---|---|
| F0 | Test and fixture repairs, behavioural baselines | Types, build, unit, browser and print gates have trustworthy results |
| F1 | Swimming curriculum, reusable helpers and workspace boundaries | Zero imports from `shared/`, `lib/`, `types/` or `state/` into features |
| F2 | Verified deletions, mechanical moves, pure logic and UI splits | Same routes, events, files, saved drafts, downloads and rendered pages |
| F3 | Store, scope isolation and test providers | No persistence changes, no private payloads, account-switch tests pass |
| F4 | Print-update metadata pilot and shared selection | One authoritative read path per resource. Cold, warm, error and logout cases pass |
| F5 | Resource-by-resource adoption and approved fixes | Each workflow has one owner, a rollback path and evidence for its sensitive cases |
| F6 | Remove temporary adapters and refresh documentation | All baseline gates pass, no obsolete imports or double writes remain |

Complete the shared browser test repairs first. Keep the backend fixed during F1–F6. Then freeze the verified website for the HTTP port. Legacy guest storage, server CSV uploads and existing grants below describe behaviour to characterize during compatibility work. The [full Swimming handoff](../architecture/handoff.md) replaces these behaviours in later milestones under D7, D11 and D21–D31. Merging into `develop` and deployment remain separate.

The integration lead owns routing, providers, shared types, lockfile, script fixtures and test infrastructure. Each feature owns its consumers, mocks and tests. Serialize overlapping edits, including import changes. Use at most three concurrent workers and schedule at least three rounds for nine independent splits. Review the integrated diff and actual gate results before moving on.

## F0 — repair the baseline

### Establish what passes

Use a clean checkout of the accepted revision with its lockfile, installed dependencies and the matching sibling `rec-tablet` catalog. Record commit IDs and tool versions. Preserve unrelated changes. Use disposable directories for generated artifacts. The [audit](frontend-refactor-and-redux-audit-2026-12.md) records the initial failures and the temporary experiments.

**Before print-related changes.** Complete the [D33–D34 attendance review](../architecture/delivery.md#attendance-print-review), including both sides of all 23 fixtures. This applies to types in print files, the comparator, print tests, maps and generators too. Preserve current output for the 22 standard templates after visual checks. Reproduce and correct the Splash Private split in an isolated change. Require a roster-only front and the complete, legible skills list on the back. Leave unrelated checks running while a discrepancy is investigated.

1. Clear the 12 TypeScript diagnostics. Keep strict options. Type all return branches of `normalizePlannerClassMove` and test empty, new-time and target-class moves. Preserve escaping of repeated punctuation when resolving the ES2020 library mismatch. Remove unused bindings without removing required hook calls.
2. Repair the browser scripts in a test-only change. Use a session-scoped roster update and event in Device Export, retaining a separate legacy migration case. Exercise the specific workout confirmation and responsive menus. In Results target the fixture class card, open that swimmer's progress and print dialogs, and retain correction, conflict, mobile, printed-row and cross-account checks. Re-run to completion after each repair.
3. Repair the PDF comparator for padded page numbers. Fail on missing or extra documents and pages, command errors and empty metrics. Test one-page and ten-page fixtures and deliberate visual changes. Compare filename set, page count, media boxes and per-page raster output in a pinned environment.
4. Keep the original historical comparison and its failures visible. Maintain a separate independently reviewed refactor reference from two reproducible runs, with the verified Splash Private correction replacing only its two pages in that reference. Tie each difference to D34. Never weaken thresholds or rewrite expected output during a move.
5. Record request counts per page, bundle sizes and dynamic entry points, error states and screenshots for representative guest, part-time, full-time and instructor flows. Confirm actual API paths and storage writes with synthetic inputs. Keep browser captures out of the source tree.

### Freeze behaviour with executable tests

| Area | Cases to capture before moving files |
|---|---|
| Routing and composition | Preserve [all routes and access gates](../../frontend/src/app/routes.tsx), reset pages outside the shell, CSV providers, StrictMode, instructor provider keyed by user and Results keyed by user/session. Cover direct navigation, back/forward, reload, `?session=`, `?share=` and `?popout=1`. |
| Browser storage | Run real adapters against instrumented session storage, local storage and IndexedDB. Assert exact key, serialized values, scope, fallback, removal, event detail and count. Include blocked storage, quota failure, malformed data, same-day sessions, legacy adoption and silent writes. |
| Planner | Test successful and malformed two-file imports, unmatched classes, empty classes, merge, lanes, moves, call updates, alternatives, save-state v1 round trip and a link to a missing room. Use [backend fixtures](../../backend/internal/services/plannerimport/service_test.go) as reference for the current endpoint. |
| Printing | Test popup open order before the first asynchronous step, three Day 1 windows, partial blocking, retry closures, object URL disposal, instructor packets, previews, print updates, lesson plans, completed sheets and report cards. Preserve download timing and exact payload serialization. |
| Edits and sync | Test autosave on dirty drafts, navigation blocking, retry, late responses, roster edit ordering, per-class result reads, device identity recovery, attendance taps, mixed receipts and overrides. Keep cross-account denial and restart tests. |

Use [Appendix A](frontend-refactor-and-redux-plan-2026-12.md#appendix-a-names-that-must-not-change) as a starting inventory. Generate assertions from reviewed expected values independent of the production constants. Include these details.

- Scoped session data uses `cob:<scope>:` with the existing guest fallback. Preserve `studentsBySession[sessionId][day]`, legacy `studentsByDay`, `loadedRosterSession:<day>`, `print-update-rosters:<sessionId>` and the inner custom roster day/session key. Test [adoption and deletion rules](../../frontend/src/lib/storage.ts#L158-L225).
- Keep `cob:storageScope`, `instructor-session:<userId>`, `deployment-recovery:<import.meta.url>`, full-time team/term keys with the `no-term` fallback, and existing planner profile and participant keys on their current backends. Preserve unscoped keys without automatically hydrating personal data into a new account.
- Test scoped guest notes, export registry, ignored oddities and result display packages in local storage. Keep `decksupervisor.reportCardAlign` and `decksupervisor:legacy-attendance-pdf-cache-cleaned-v1`. Verify cleanup targets `decksupervisor-pdf-cache` and leaves `decksupervisor-print-pdf-cache` version 3, store `printPdfs`, intact.
- Test scope `{scope}`, session/team `{id}`, term `{key}`, scoped roster `{day,sessionId}`, extracted-class `{scopeKey}` and `{sessionId}`, notice `{id,message,tone}` and draft boolean details. Check same-ID notifications, unsubscribe, resubscribe after scope switches, silent writes and draft cleanup on unmount. The selected day is stored through context.

## F1 — fix the dependency direction

Follow the [existing page convention](frontend-refactor-plan.md). Keep component, logic and test files together, with focused hooks and pure utilities where helpful. Use relative imports. Check **resolved** imports, re-exports, type edges and dynamic imports, including lazy fixture paths. Track violations against the initial list until this step reaches zero.

1. Put lesson skills, legacy skills and tests in `workflows/swimming/curriculum/planning/`. Put current and previous result catalogs, migration and translation in `workflows/swimming/curriculum/results/`. Keep Swimming progression rules and the activity catalog program-specific. Share only the reusable interfaces and mechanics. Keep record planning and corrections in Results. Preserve the split between the older planning/template catalog and current marking catalog.
2. Update both generators, all direct JSON reads, test imports, Activity Library and lesson PDF script paths and relevant READMEs together. Verify the attendance HTML fixture and generated completed print map. Stage the new locations before running generators in a disposable copy. Check for recreation of a deleted path.
3. Share the level selector interface, form styles, equivalent name sorting and schedule types. Keep Swimming levels and program-specific print labels in the Swimming workflow. Keep reusable planner DTOs in `types/` or a neutral module available to API code. Move planner-only behaviour into SessionPlanning. No reverse type re-exports.
4. Keep Results as one module with two workspace entry points. Keep `SupervisorResults`, `InstructorResults` and `ResultsView` available through stable entry points. Pass instructor selection, assigned class IDs and upload actions from the instructor wrapper. Share registry and identity primitives where both workspaces need them. If a Device Export adapter remains, give it a narrow typed interface and one explicit allowed import path. Remove direct imports of supervisor utilities and instructor hooks from the Results domain.
5. Place tutorials in `shared/tutorials/`. Move supervisor-only session management, account search and masterlist controls together with all consumers. Move shell UI and CSV coordination to `app/`. Keep shared pages on the existing auth facade until an equivalent neutral interface exists. Feature-aware composition belongs in the app.

Move each cross-boundary consumer, its path-based mocks and the associated tests in one change. A re-export at an old shared path that points into a feature violates the rule. Use temporary compatibility exports only where dependency direction remains valid. Check browser scripts that replace `AuthContext.tsx` and `serverApi.ts` by filename.

## F2 — remove dead code and split by responsibility

Use the [original candidate list](frontend-refactor-and-redux-plan-2026-12.md#33-organisation-problems-found) as a checklist. Record each removal with its last consumers, dynamic entry points and supporting test. Preserve live migrations, extension callers, fixtures and routes.

- After import and script checks, remove the unused table, formatting panel, placeholder hook, examples, CSV helper and unreferenced exports in small batches. Remove the unused Supabase client, storage adapter, dependency, lockfile entries and frontend typings together only after checking generated bundles and tutorial playback. Preserve backend environment fallbacks.
- Delete obsolete planner parsers only after the active two-file import and saved-state tests pass. Keep helpers used by live sorting, bounds, lane normalization and moves. Inspect the returned schematic hook fields and callers before removing them. Never delete by line range.
- Organize `lib/` into HTTP, API resources, auth, storage, cache and browser helpers. Split the API barrel without changing consumers' transport. Place roster processing in shared roster utilities. Keep the dedicated auth and lesson-plan cache semantics. Move active logic directly to its intended home once.
- Keep each split independent from its later data migration. Preserve the public hook return shape, keys, focus, keyboard behaviour, effects and cancellation guards. Run targeted gates after each change.

| Work area | First extraction | Regression to catch |
|---|---|---|
| Print | Options, preview lifecycle, payload builders, jobs receiving already-open windows | Stale preview, object URL leaks, reordered cache keys, popup opened after an await |
| Session forms, Requests and Rosters | Pure save/validation and overlap rules, full-time panels, request parsing and scheduling, drag utilities | Dirty state reset, changed assignment order or a cross-session edit |
| Planner | Dataset merge, updates, selectors, save-state and persistence, then smaller panels | Lost local dataset or changed call records and planned moves |
| StaffNotes and Team | Draft and row components, role-specific views and form state | Guest writes sent to the network, incorrect membership or lost autosave |
| Instructor | Lesson row, drag, serialization, workout sections and sets | Changed week, dropped activities, inaccessible dialog or navigation through an unsaved draft |
| Results | Separate class loading, attendance queue, identity, marking, print preparation, modals and local persistence | Wrong assignment scope, duplicate writes, changed revision or hidden print information |

## F3 — introduce Redux with explicit data ownership

Install Redux Toolkit and React Redux together with the lockfile. Create a store factory in `app/store.ts`, typed hooks and slices in `state/`, and one `state/api/baseApi.ts`. Register its reducer and middleware once. Add endpoints with [injectEndpoints](https://redux-toolkit.js.org/rtk-query/usage/code-splitting). Keep core reducers available before hydration. Avoid importing feature modules from the store.

Place the provider above existing consumers in [main.tsx](../../frontend/src/app/main.tsx). Keep one store per app and a fresh store per test. Update direct Testing Library renders, standalone browser fixtures and `test/render.tsx` when they first need it. Verify StrictMode setup and teardown leave one active listener, timer or poll per intended owner.

### Allowed data

| Owner | Data and restrictions |
|---|---|
| Redux client slices | Authentication status, capability flags, an opaque generation number, reviewed selection IDs, day, term, safe preferences, dirty flags and revision counters. Use fixed notice codes where free text could contain names. No new persisted store. |
| RTK Query | Only endpoints with reviewed arguments, response fields, metadata and errors. Start with the print-update projection below. No arbitrary API object spreads. No persistent API cache. |
| Existing storage adapters | Scoped rosters, local planner dataset, full-time requests, CSV inputs and derived data, export IDs, display packages, ignored oddities, guest notes and existing preferences. Keep their exact storage backends. Components read through hooks keyed by scope and revision. |
| Auth and private services | User/profile, search text and matches, membership details, lesson content, notes, reports, marks, conflict history, names, contacts, share codes, participant IDs, host tokens and complete room snapshots. Preserve current lifetimes. |
| Local components and browser APIs | Files, drafts, focus and drag state, windows, blobs, IndexedDB handles, timers and abort controllers. Keep async workflows that capture them outside dispatched action payloads. |

Test with synthetic name, phone, email, token and free-text markers in successful and failed requests. Inspect dispatched actions including metadata, cache keys, state, logs and serialized errors. Fail on any marker. Avoid raw request/response objects in metadata. Disable production developer tooling and sensitive logging. A sanitized cache key cannot protect an unsanitized action.

### Scope and persistence protocol

1. The existing auth client owns cookies, bootstrap and refresh timing. Keep `useAuth` and selection hooks as public facades. Gate user-specific queries and renders until identity and authorization resolve. Never treat the last stored scope as proof of login.
2. On a real identity change, block old reads and increment the generation. Retire subscriptions, abort obsolete reads, clear private in-memory caches and reset the API slice. Unmount or re-key account-local views. Guard callbacks, debounced writes and pending completions against their captured generation. A write may have committed despite cancellation. Reconcile before retrying.
3. Use the existing scope setter once for the transition. Read that scope's selections before enabling persistence or queries. Rebind scoped event listeners, then resume. Avoid merging guests into an account, writing defaults during hydration or erasing another scope's browser data. Preserve instructor selection removal on logout and password reset.
4. An ordinary token refresh for the same user does not clear unrelated caches or drafts. Refresh capability-dependent resources when permissions change. A same-ID session notification still triggers the current refresh behaviour. Keep supervisor and instructor selection independent.
5. Initially let each existing setter write and emit exactly once. A one-way event bridge updates Redux. If ownership later changes, route the public setter through one command and keep legacy notifications for listeners. Never let mirrored actions write back recursively. Leave every externally observable event intact until separately approved.

**Exit tests.** Run guest → A → B → A with delayed reads and writes, same-user refresh, rejected login, provider outage, same-session reselection, team/term change and unmount during autosave. Require zero stale displays, cross-scope writes, duplicate emissions or unexpected private data.

## F4 — pilot one query, then shared selection

Choose [print-update metadata](../../frontend/src/features/decksupervisor/Print/PrintUpdatesModal/PrintUpdatesModal.logic.ts) for the first endpoint. Its read response can be explicitly limited to `code`, `roster_hash`, `revision` and `changed_at`. The related upload contains full rosters and stays in its current service.

1. Keep the existing URL, credentials and response shape. Adapt the fetcher to accept an abort signal. A [custom query function](https://redux-toolkit.js.org/rtk-query/usage/customizing-queries) must catch failures and return `{data}` or `{error}`. Validate the projection before dispatch. Return a serializable status and safe error code. Preserve existing user messages through a local adapter.
2. Key the read and its tag by generation and session. Skip guests, unresolved scope and missing session. Request fresh data on modal open and explicit refresh. Deduplicate simultaneous identical reads. Avoid rendering prior arguments' data during a switch.
3. Join local snapshots to queue rows by code and hash outside Redux. Keep selected rows and the exact printed revisions local. Resolve only confirmed printed or dismissed revisions. After success, refresh once and retain newer revisions. Invalidate on roster tracking changes. Avoid duplicate manual and automatic refetches.
4. Verify blocked popup, partial resolution, refresh failure after successful resolve, scope change mid-request and no guest fetch. Compare call counts and visible states with F0. Reverting the pilot must restore the original hook without clearing storage.
5. Move safe selection state through the F3 bridge one channel at a time. Preserve the public hooks and existing `DayContext` contract. Switch all readers for a channel before changing its writer. Keep old consumers and their tests working throughout.

## F5 — migrate by resource

Follow this order for both implementation and review. Use one API instance for eligible server data. Keep a single shared, account-scoped loader outside Redux where a complete response contains personal data. Preserve error handling, request deduplication and stale-response protection in either case. Track every existing export in [the resource inventory](frontend-refactor-and-redux-plan-2026-12.md#appendix-b-api-functions-by-resource) as retained, adapted or removed.

| Order | Scope | Required contract |
|---|---|---|
| 1 | Current, owned and member teams, invites and account | Review team metadata separately from private profiles. Refresh affected lists, membership, permissions and invitations after changes. Keep the Team page's choice distinct until selection behaviour is tested. No profile search text or email in Redux. |
| 2 | Current session, lists, sharing, instructors and schematics | Deduplicate concurrent `useCurrentSession` reads with one shared loader. Include scope, session, team, projection (`select`), applicable term/day and share date in identities. Invalidate detail and affected lists on save, delete, share or reassignment. Recheck access at date boundaries. Keep guest sessions local. |
| 3 | Instructor classes, lesson plans and printing | Keep the keyed provider, deep-link precedence, once-per-navigation handling and classes tied to the selected session. Preserve guest bypass, cloning, five-minute completion-based expiry, save/read ordering and failure eviction. Retain [lessonPlanCache](../../frontend/src/lib/lessonPlanCache.ts) until its unchanged tests pass against the replacement. |
| 4 | Notes, reports, assignments, roster edits and totals | Use one interface with guest storage and signed-in transport implementations. Preserve autosave, retries and queued edits. Refresh affected lists and totals on success. Do not put free text, requests or instructor names into Redux. |
| 5 | CSV, custom rosters and Device Export | Keep private request bodies and `File` objects in services. Preserve multipart field names and browser-set boundaries, full-time filters, binary spreadsheet download, enrollment registration before publication, backup/restore and close/heartbeat cleanup. |
| 6 | Results | Keep the supervisor and assigned-instructor views separate. Preserve [per-class reads](../../frontend/src/features/results/Results.component.tsx#L39-L46) with concurrency four, guarded by account, role, session, dataset, assignment and class. Reset on revocation. Keep the attendance queue and local identity matching. Never refresh merely to print. |
| 7 | Planner | Keep HTTP polling and existing mutation endpoints. Keep full snapshots outside Redux. Isolate the correctness changes below from the structural moves. |

For shared transport preserve credential inclusion, plain-text errors including newlines, auth refresh versus bootstrap, 204 handling, registry 404 as absent, result 401/403/409/5xx messages, multipart uploads and binary response headers. Keep stable exports while a consumer still needs them. Never automatically retry non-idempotent writes.

### Results acceptance cases

- A fast series of attendance taps has one active request per enrollment/date and folds waiting changes into the latest choice. Use the accepted revision for the next operation. Check `accepted`, `already_accepted`, `pending_review`, `rejected`, lost responses and stale conflicts. Split batches at 200 and preserve per-operation outcomes.
- Keep immutable enrollment and operation IDs, tombstones, conflict review and `expectedRevision`. Test unassigned and reassigned instructors, wrong local packages, read-only historical translations and mixed curricula. An old response cannot overwrite a corrected class.
- Verify [the current marking rules](../../frontend/src/features/results/README.md). Preserve `outcome:<enrollmentId>`, pass and next-level overrides, delete-to-clear and partial success when only an override is refused. `hideResult` hides the completed sheet result, recommendation and highlights while retaining attendance and skill marks. Report cards ignore it. Verify the keep-checks default before and after editing a partial skill.
- Keep website outcomes out of the tablet contract. Run the disposable cross-client check after Results, instructor or export changes. A successful upload alone cannot verify browser recovery.

### Planner fixes in separate changes

The server's [version and participant lifecycle](../../backend/internal/services/plannershare/service.go) require distinct handling. Test with fake timers and controlled out-of-order responses before changing production behaviour.

| Situation | Expected response |
|---|---|
| Enter, leave, close, rejoin, account switch or code change | Create a new generation for the active room and participant. Cancel old polling. Ignore stale completions, including errors. Reset the version on a new room. Never copy shared data into the local planner store. |
| Poll overlaps a mutation | Keep a single active poll on the four-second cadence. Invalidate older polls on a write, serialize conflicting writes and refresh after settlement. Apply the same checks to every mutation and poll response. |
| Lower version | Discard stale dataset and details. A delayed poll must never undo a confirmed edit. |
| Same version | Allow a fresh ordered response to update participants, last-seen and host rights. Guard with the generation and request sequence. Preserve local unsaved host edits. Request a fresh snapshot on ambiguous ordering. |
| Higher version or initial snapshot | Apply the authoritative dataset, confirmed details and current presence for this generation. Clear transient errors. |
| Network failure, 429 or 5xx | Keep membership and the last valid view. Show reconnecting and retry with bounded backoff. Do not issue optimistic writes or replay a call record of uncertain status. |
| Confirmed missing participant (401), missing room (404), or forbidden action (403) | On a current membership check, offer rejoin for a missing participant or exit for a closed/expired room. A forbidden edit alone must not erase membership. Preserve local work. |

Test an unchanged-version join and host transfer, slow poll after a save, repeated disconnects, a new room starting at 1 and an old poll arriving after logout. Polling also updates liveness. Exercise the server's 45-second stale participant rule, 30-minute abandoned-room grace and 24-hour expiry. Keep polling available after any future [backend transport prototype](../backend-rewrite/backend-rewrite-plan-2026-12-revised.md#deferred-decisions). A process restart can lose the room.

Measure duplicate team loads and schematic prefetch hits independently. Only change the prefetch builder after testing the exact serialized payload, supervisor name, scale, highlighted instructor, renderer version and cache scope. Keep performance fixes separate from mechanical file moves.

## F6 — verify and hand off

### Commands and evidence

Run from `frontend/` in a disposable checkout. Use separate clean output directories for the baseline and candidate. The comparison and browser scripts need the F0 repairs. The generators require a sibling tablet source tree at the expected relative path.

```bash
npm run test:run -- --maxWorkers=4
npx tsc --noEmit
npm run build
node scripts/generators/generate-results-curriculum.mjs
npm run generate:lesson-skills
git status --short --untracked-files=all
npm run test:attendance-html-visual
npm run test:attendance-html-visual -- marking-all
npm run test:attendance-html-visual -- completed-all
npm run test:attendance-html-visual -- paired
npm run test:attendance-html-visual -- odd
npm run test:attendance-html-visual -- covers
node scripts/browser-tests/test-lesson-plan-pdf.mjs ../tmp/lesson-plans
node scripts/browser-tests/test-activity-library-browser.mjs ../tmp/activity
node scripts/browser-tests/test-device-export.mjs
```

Capture the tree before and after generation. Require no generated changes anywhere, including `backend/internal/curriculum/levels.json`, `archive/backend/supabase_lesson_plan_curriculum.sql` and the completed print map. Preserve both catalog versions and lesson aliases. Run the generator in a clean copy of the candidate commit so intentional moves are already present.

The attendance runner writes `tmp/pdf-parity/html-current` under the repository root. The default attendance command also runs the historical comparison and may exit nonzero. Capture its status separately, verify the complete fixture list and report the actual differences against D34. Run the remaining checks independently. After rendering, use the following from that root with `BASELINE` pointing to the saved reference directory containing `html-current/` and `lesson-plans/`. Ensure Poppler and ImageMagick are present. Compare all fixtures, including manually captured representative report-card output.

```bash
bash scripts/pdf-parity/compare-pdfs.sh "${BASELINE:?}/html-current" tmp/pdf-parity/html-current tmp/pdf-parity/change-diffs
bash scripts/pdf-parity/compare-pdfs.sh "${BASELINE:?}/lesson-plans" tmp/lesson-plans tmp/pdf-parity/lesson-diffs
```

Run the three [disposable instructor and tablet commands](../backend-rewrite/backend-rewrite-plan-2026-12-revised.md#repeatable-gates) separately and serially. Never run the Results browser script without the generated tablet evidence. Use only local fixtures.

### Merge and rollback

- At every integration run unit tests, type checks, build, resolved-import checks and the storage/privacy suites. Run affected browser, print and generation tests before merging each area. Run the complete list at F0, after boundary moves, after the Redux pilot and before release. Record exact failures and skips. Require no unexplained deltas.
- Remove unused shims and old readers only after checking all consumers, direct renders, mocks, HTML fixtures, scripts and lazy imports. Keep the lesson cache if equivalent semantics remain unproven. Refresh the architecture, test instructions and [function inventory](frontend-function-inventory.md).
- Stop a rollout on any private data marker, wrong-account display, lost write, incorrect result, popup regression, changed storage shape, unexplained visual change or broken authorization. Revert the smallest affected integration change or restore the previous approved frontend build. Keep the backend pinned. Reopen the previous build with the same browser data and recheck selection, saved work, permissions and print. Never clear storage or resend a write to force parity.
