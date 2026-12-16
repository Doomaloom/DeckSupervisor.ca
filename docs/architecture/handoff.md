# Agent handoff

The goal is **one locally verified Swimming implementation** on a new review branch in the existing website checkout. The coordinator stays there and merges the swarm’s commits as work progresses. Repair the reference tests, complete the structural refactors, then deliver the new database and workflows. Leave Skating and Camps as extension points. The guide describes a future assignment. Starting the team requires sending the prompt.

## Prompt for the coordinator

Give this prompt to the lead agent with the complete guide, both audits and both revised plans. It covers all seven milestones and supersedes the earlier baseline-only assignment.

```text
Coordinate the complete Swimming implementation in COB-Aquatics-SPA. Read decisions.md, handoff.md and delivery.md in docs/architecture first. Apply D1 through D34. Preserve existing work.

In the existing website checkout, create and switch to a new local review branch with git switch -c codex/swimming-rebuild develop. Stay in this checkout as coordinator. Do not create a separate coordinator worktree. Commit the current guide, audits and revised plans on the review branch before starting workers if they are missing from Git.

Use up to three concurrent subagents. Give each worker a separate branch and worktree based on the latest integrated review commit. Assign disjoint files. Every worker and the coordinator must commit each logical change as they work, with a descriptive message and relevant checks. Merge each reviewed batch into the review branch as it passes. Preserve the individual commits and authors. Do not squash or rewrite history.

Maintain a progress record and independently review and verify each integrated milestone. Run every milestone in the handoff. Continue after successful checks without waiting for routine approvals. Resolve recoverable failures and keep independent work moving. Ask me only for an unresolved product decision or a blocker you cannot resolve within scope.

Deliver one website with separate workspaces, Redux Toolkit, Laravel Go, Supabase Auth, a rebuilt PostgreSQL schema, standalone accounts and Teams, coverage, privacy controls, all Swimming workflows, a session report builder and tablet compatibility.

Before any print-related edits, review all 46 historical attendance differences. Keep the current layouts for 22 templates after visual checks. Fix Splash Private separately so the roster stays on the front and every skill fits legibly on the back. Preserve the historical fixtures and comparison thresholds.

Keep all commits local. Use synthetic data and isolated services. Keep secrets and personal records out of reports. Do not push, merge to develop, change hosted services, deploy, transfer real records or delete data. Verify that every accepted worker commit is on the review branch and no implementation changes remain uncommitted. Leave that branch checked out in the original directory for my review. Return its name, base and final commit IDs, a commit summary, test evidence, outstanding risks and a rollout and rollback plan.
```

**Which instructions apply?** The [decision record](decisions.md) governs product choices. This chapter assigns the work and defines the branch boundary. Use [delivery](delivery.md) for sequencing and the [revised frontend](../frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md) and [revised backend](../backend-rewrite/backend-rewrite-plan-2026-12-revised.md) plans for test details. F0–F6 and B0–B5 refer to those revisions. Their compatibility constraints apply while establishing parity. The later milestones implement the recorded changes to privacy, identity and workflow behaviour. Set aside the original schedules in frontend section 10 and backend section 13. They schedule deletions too early and use B1 for framework experiments instead of HTTP tests.

## Prepare the branch

1. **Confirm the checkout.** Work in the website repository, with `backend/` and `frontend/` at its root. Record `git status --short --branch`, `git rev-parse develop` and `git worktree list`. The reviewed website is `69061f9` on `develop`, with tablet `a202064`. On a newer base, check the intervening changes and remeasure before allocating files. Preserve existing worktrees and uncommitted work.
2. **Switch the current checkout.** In the original website directory run `git switch -c codex/swimming-rebuild develop`. This is the single integration and review branch. Record its starting commit and confirm `git branch --show-current` before committing. If the name is taken by unrelated work, choose an unused suffix and report the actual name. When resuming this assignment, verify and continue on its existing branch. Keep the coordinator in the original checkout throughout. Never force a switch, reset someone else's branch or discard local work.
3. **Commit the decisions before starting workers.** Compare the guide with the supplied copy. Bring in any missing files under `docs/architecture/` and the December 2026 audit and revised plan in each of `docs/frontend-refactor/` and `docs/backend-rewrite/`. Reconcile differences before replacing anything. Verify `python3 docs/architecture/build.py --check` and confirm that every decision in the supplied record is present. Commit any missing or updated planning files separately on the review branch. Stage only the intended paths and check the staged diff. Worker worktrees inherit committed files, so verify the guide is present in the starting commit for the first round.
4. **Prepare worker checkouts.** For each round, record the current review branch tip. Create a new branch and separate worktree for each worker from that commit. Keep existing unrelated worktrees untouched. Only the coordinator writes to the review branch. Use the lockfile in `frontend/`. Put the pinned `rec-tablet` checkout beside each website worktree. The generators and five tests look for `../rec-tablet` relative to the website root. `REC_TEC_QA_TABLET` alone affects only the round trip. Keep the tablet read-only. Use synthetic fixtures, loopback services, isolated browser profiles and separate output directories. Leave personal files, environment files and existing services alone.
5. **Record the starting results.** Run the checks below independently. Save two unchanged print runs in separate directories before comparing an edited build. If a check fails, record the exact assertion and continue unrelated checks. Missing tools and skipped tests remain visible.

### Evidence from the reviewed revision

The readiness check used a temporary archive of `69061f9`, Node 26.14.0, TypeScript 5.9.3 and Go 1.27.4. It included the newer [bulk marking test](../../frontend/src/features/results/modals/MarkReportCardModal.test.tsx). Both builds passed. The frontend build warned about large chunks. Go tests passed using local test servers. The archived copy used `-buildvcs=false` for Go build and test because it lacked Git metadata. Without the tablet curriculum, Vitest reported 957 passed and 5 skipped. With it, **962 passed in 138 files**. TypeScript reported 12 errors. Go vet reported seven captures of the same loop variable.

The [frontend audit](../frontend-refactor/frontend-refactor-and-redux-audit-2026-12.md) and [backend audit](../backend-rewrite/backend-rewrite-audit-2026-12.md) document earlier browser, print and database runs at `b0e5772`. The separate [attendance review](delivery.md#attendance-print-review) reran the 23 fixtures at `69061f9`. Reproduce the checks on the implementation branch.

## Milestone 1 assignments

The coordinator owns the review branch, shared scripts, fixture setup, test schedule and evidence. During this milestone delegate only the paths below. Each worker gets one local branch and worktree. If there are fewer workers, queue the remaining assignments. A request for a shared file goes to the coordinator. Keep unrelated work moving.

### Review attendance before any print-related edits

Assign one reviewer to the [D33–D34 review](delivery.md#attendance-print-review) first. Reproduce both sides of all 23 templates, verify the 46 entries in the [review record](assets/attendance-review.csv) and record each disposition. No changes to print-related files, tests, types, generators or tools until this is done. This includes all of B, the print files in A and the print assertions in F. Other work can proceed. A new unexplained discrepancy holds the affected work until resolved.

After review, take one isolated failing test and correction for Splash Private. The coordinator assigns the worker exclusive ownership of the relevant attendance template, styles and tests under `frontend/src/shared/attendance-print/` during this change. Verify the complete skills list on the back and an unchanged grid on the front. Keep the current layout of the 22 other templates after visual checks. Have another worker check both renders and the 22 unchanged pairs before freezing the new comparison target.

### Round 1. Repair the basic checks

| Worker | Exclusive edits | Done when |
| --- | --- | --- |
| A · TypeScript | Under `frontend/src/`, the seven files listed below and focused tests for the two library files | Strict checks pass. Test empty, new-time and target-class moves and repeated punctuation escaping. Preserve hook calls, layout and import behaviour. |
| B · PDF comparison | [compare-pdfs.sh](../../scripts/pdf-parity/compare-pdfs.sh) and new synthetic comparator tests in the same folder | One-page and ten-page documents compare correctly. A changed page, extra or missing file, missing page, failed command or empty metric fails. Preserve filtering, resolution and thresholds. |
| C · Go tests | [extract_classes_test.go](../../backend/tasks/extract_classes_test.go) only | Each parallel case in the July mini-session test exercises its own input. Build, vet and uncached Go tests pass with the existing `go 1.21` directive. |

Worker A owns `app/providers/AuthContext.test.tsx`, `app/csv-import/CsvImportFlowContext.tsx`, `app/hooks/useCurrentTeam.ts`, `components/Layout/Layout.tsx`, `components/PrintPopupBlockedNotice.tsx`, `lib/browserPrint.ts` and `lib/sessionPlanner.ts`. Keep changes limited to diagnosed errors. Leave the separate [CSV privacy change](delivery.md#2-isolate-immediate-privacy-fixes) for its own review.

### Round 2. Repair browser tests

Start from the reviewed first round. All paths below are relative to `frontend/scripts/`. Only the test scripts change. If the application itself fails, preserve the failing case and report it.

| Worker | Exclusive edits | Done when |
| --- | --- | --- |
| D · Device Export | `test-device-export.mjs` | Exercise legacy adoption first, then update the session-specific roster and send the day and session ID. Verify the exported swimmers. |
| E · Activity Library | `test-activity-library-browser.mjs` | Test accepting and cancelling the specific workout confirmation. Use the real mobile menu. Desktop and mobile both finish. |
| F · Instructor and Results | `test-instructor-browser.mjs`, `test-instructor-links.mjs`, `test-results-browser.mjs` | Verify responsive navigation, the matching class card, progress and print dialogs, corrections, conflicts, printed rows and account isolation after a tablet upload and restart. |

The coordinator reserves ports 18080–18082 for worker F, then for integrated verification. Run the three instructor commands one at a time. Device Export defaults to 5193. Select a free port with `DEVICE_EXPORT_TEST_PORT` if necessary.

## Integrate and verify each milestone

### Commit as work progresses

The coordinator and every worker commit each focused change when it can be reviewed. Include the relevant tests, run the affected checks and report their results with the commit ID. Use descriptive subjects such as `coverage: end substitute access when a shift is cancelled`. Keep independent changes separate. Commit review fixes as follow-ups. Do not accumulate a milestone of uncommitted changes or combine the entire assignment into a final commit.

### Merge each reviewed batch

1. **Worker.** Report the branch, base, exact tip, ordered commits, changed paths and test results. Confirm all intended changes are committed. Wait for integration before building another task on the same work.
2. **Coordinator.** Compare the diff and commit list to the allocation. Review each commit and integrate accepted batches in dependency order from the original checkout. Use `git merge --no-ff <reviewed-tip>` with a descriptive merge message so the first-parent log shows the batches and the full history retains each author's commits. Never squash, rebase or replace worker commits with copied files.
3. **Verify.** Run the affected checks after each merge. Confirm `git merge-base --is-ancestor <reviewed-tip> HEAD` succeeds on the review branch. Record the milestone, owner, paths, dependencies, worker commits, merge ID, results and next task in the tracked work log. Commit log updates as you go. Resolve failures with focused follow-up commits or a targeted revert. Preserve the earlier history.
4. **Review the milestone.** Use a fresh read-only reviewer for the combined diff and a separate verifier for the build. Reuse worker slots when the writers finish. Branch the next round from the newly verified review commit.

Run these checks separately from the website root at baseline and after integration. As paths change, maintain equivalent scripts and independent expected results. Use a writable Go cache, Node, local Chromium, PostgreSQL tools, Python, Poppler and ImageMagick. The QA wrapper starts its own disposable services. Run the Results command as written so it produces tablet evidence and restarts the database and API before opening the browser.

```bash
(cd frontend && ./node_modules/.bin/tsc --noEmit)
(cd frontend && npm run test:run -- --maxWorkers=4)
(cd frontend && npm run build)
(cd backend && go build ./...)
(cd backend && go vet ./...)
(cd backend && go test -count=1 ./...)
bash scripts/test-rls.sh
(cd frontend && node scripts/browser-tests/test-device-export.mjs)
(cd frontend && node scripts/browser-tests/test-activity-library-browser.mjs ../tmp/activity)
mkdir -p tmp/backend-qa
bash scripts/instructor-qa.sh node frontend/scripts/browser-tests/test-instructor-browser.mjs tmp/backend-qa/instructor
QA_OUTPUT_DIR="$PWD/tmp/backend-qa/links" bash scripts/instructor-qa.sh node frontend/scripts/browser-tests/test-instructor-links.mjs
bash scripts/instructor-qa.sh bash scripts/test-results-roundtrip.sh
```

- **Print.** Follow the revised frontend plan's F6 commands for attendance, marking, completed sheets, paired, odd, covers and lesson plans. Capture representative report cards manually. Compare the two unchanged runs to each other, then compare the candidate to that reference with the repaired comparator. Record historical differences separately. The [review](delivery.md#attendance-print-review) explains the 46 historical differences, required visual checks and the separate Splash Private correction. Preserve original files and thresholds. Treat new unexplained differences as failures.
- **Generated files.** Run both F6 generators in a clean disposable copy with the tablet sibling. Check tracked and untracked changes across both frontend and backend. The lesson generator also writes JSON and SQL. Never run it in a worker's active tree.
- **Evidence.** For each command report the revision, outcome, counts, skips and sanitized failure detail. Verify that the assertions ran. The [browser wrapper](../../scripts/instructor-qa.sh) omits the website-only outcomes migration. Retain the [separate SQL tests](../../backend/tests/rls/rls_results_sync.sql#L673-L738) and report any browser coverage gap.

**After each milestone**, save the reviewed revision, evidence and rollback point in the work log. Start the next milestone when its prerequisites pass. A failure blocks work that relies on the failed result. Diagnose it, preserve a failing test, retry and keep independent tasks moving. Never count a skipped check, unreliable baseline or weakened assertion as a pass.

## Milestones 2 through 7

The coordinator keeps one owner for each file. Reserve shared routes, store registration, the API contract, dependency manifests, fixture definitions and migration ordering for integration. For each round, record actual paths and a testable result before starting workers. A worker needing a shared change submits the proposed change to its owner. Review the contract first, then merge one change at a time. Repeat the checks above and the milestone-specific checks below.

### 2. Protect imports and finish the baseline

1. Make the [CSV logging correction](delivery.md#2-isolate-immediate-privacy-fixes) separately. Test valid and invalid synthetic rows, filenames and error paths. Verify the imported classes are unchanged. Freeze the corrected reference after review.
2. In parallel, assign one worker frontend behaviour tests under F0, one the B0 disposable server fixtures and one the B1 HTTP comparison harness. Have the coordinator own the expected contract and reconcile fixture changes. Characterize routes, storage, printing, planner polling, identity isolation, tablet retries and both browser entry points to Results.
3. Confirm the reviewed 97 registrations expand to the exact 100 method and path pairs. Recount on a newer base. Test the full production entry point locally, including authentication, denials, errors, redirects, download responses and unmatched paths. Run twice against clean fixtures. Show that a deliberate response mismatch and a changed PDF each fail. Save independent expected results before changing either side.

**Exit.** All baseline checks are trustworthy, sensitive import diagnostics are absent and the accepted print comparison uses D34. Account for historical failures separately. No framework or schema change is mixed in.

### 3. Refactor the website with the server fixed

Follow F1–F6 in order. First move one tested module and all its consumers. Then schedule independent moves under [the module layout](frontend.md#how-the-pieces-fit-together). Group work by supervisor operations, instructor tools and the Results module shared by both. Keep one website with two workspace entry points. Keep any cross-workspace navigation, routing and composition with the coordinator.

Introduce Redux Toolkit and typed hooks once. Prove the first read using print-update metadata, then migrate the remaining resources under F5. Enforce [data ownership](frontend.md#state-and-api-ownership) in tests. Keep participant data and private drafts out of actions, caches, query arguments and diagnostics. Keep the old storage and network contracts for the compatibility tests. Replace the designated behaviours in milestones 5 and 6.

**Exit.** Resolved imports respect module boundaries. All existing Swimming features, deep links, print targets, generated maps and tablet round trips pass against the unchanged service. Freeze this client and remeasure B1 before the backend port.

### 4. Port the HTTP service to Laravel Go

Follow B2–B4 in order with the schema, website and tablet fixed. Use one owner for the Go toolchain, Docker build, exact framework pin and entry point. A second worker prepares adapters for the current route family. A third compares both binaries and the clients. Separate toolchain changes from framework adoption. Run the [pinned build checks](backend.md#qualify-one-pinned-build) under D18.

Select one handler before serving each request. Never experiment by sending writes to both servers or falling back after a write. Preserve process-local state and explicit caller identity. Compare all method and path pairs after each route family and keep the previous binary buildable. Resolve incompatibilities with the selected framework. Escalate a genuine blocker with the failed contract and attempted remedies before considering a different framework.

**Exit.** The Laravel Go entry point passes the complete B1 suite and both client journeys against the existing schema. Save this revision as the last compatible server for the old system.

### 5. Build the new schema, identity and privacy controls

Use an isolated local Supabase environment. Keep the compatibility reference reproducible. The coordinator records which old interfaces are retained, replaced or retired, their callers, permitted fields and the new expected tests. Start with one new Instructor and a directly linked Swimming class, then add the remaining grants.

| Owner | Exclusive scope | Evidence before integration |
| --- | --- | --- |
| Database | One [ordered SQL history](database.md#one-migration-history), schema, constraints, row policies and fixtures | Rebuild from empty, upgrade incrementally, test denied cross-scope operations, repeat an interrupted identity-only rehearsal. |
| Account and API | Supabase Auth integration, role and assignment checks, protected endpoints and authorization tests | Automatic Instructor, independent use, email and recovery flows, no mandatory MFA, separate privileged setup, scope enforcement and revocation. |
| Website privacy | Private workspace service, recovery, lock, sign-out and account-switch tests | No readable data after lock. Cross-tab and offline tests enforce [D28–D31](privacy.md#proposed-lifecycle-for-a-shift). No guest persistence or replay of pending changes. |

Integrate one capability at a time with the shared contracts. Test the same forbidden operation through the UI, direct API call and database policy where applicable. Exercise key expiry, a revoked substitution and two simultaneous handoff claims. Keep old browser data and tablet queues isolated even where the same account ID survives.

**Exit.** Only synthetic accounts and verified staff identity links cross in rehearsal. Fresh roles, staff assignments and grants are required. A public account works independently. No production settings, real accounts or records are touched.

### 6. Complete all Swimming workflows

Track each ID in the [29-capability inventory](frontend.md#candidate-modules) with its old entry points, new module, owner, tests and status. Include existing behaviour from the frontend audit and both revised plans. Verify each workflow through the website, Laravel Go service and new schema wherever it uses saved or shared work. A passing component test alone cannot close a workflow.

| Round | Work that can be split | Integrated proof |
| --- | --- | --- |
| A · People and shifts, 1–7 | Accounts and Teams, staff and responsibility scopes, sessions and coverage | Run [the Saturday example](staffing.md#a-saturday-in-the-north-family) for both roles. Test independent sessions, direct links without a Team, family lists, citywide coverage, acceptance, intervention, cancellation, time limits, history and revocation. |
| B · Operations, 8–17 | Local imports and rosters, schematics and planner, notes and reports | Exercise all four [import paths](privacy.md#where-the-files-go-today), Requests, full-time tools and masterlists. Check schedule totals from another device, one-use names handoff and template ownership across a change of programmer. |
| C · Teaching, 18–25 | Attendance and assessments, planning and activities, Results and report cards | Exercise corrections, conflicts, bulk marking, progress, workouts, level-specific PDF maps and class-sheet permissions. A late response cannot cross classes or accounts. |
| D · Output, 26–29 | Printing, export and tablet synchronization, tutorials and integrated journeys | Verify the D34 targets, exported fields, authorized packages, retry after restart, isolation of old grants and context-specific help in both workspaces. |

Keep curriculum, activities and report-card forms and mappings in Swimming. Build session reports as a shared form engine with program-specific fields and immutable versions. Prove reuse with a small synthetic second program and an unfamiliar role that has no implicit permissions. Leave full Skating and Camps experiences outside this branch.

**Exit.** Every inventory entry has passing evidence or a recorded blocker. A blocker prevents declaring the implementation complete. Reconcile intentional changes to the old API and storage with the decision IDs. Reject unexplained regressions and undisclosed participant data in any output.

### 7. Verify the integrated branch and rehearse rollback

Run the full suite against the exact integrated commit. A verifier can use a clean worker worktree at that revision while the coordinator stays on the review branch in the original checkout. Keep one independent reviewer for access, privacy and database isolation, one for the workflows and print output, and one for end-to-end verification with the pinned tablet. Reuse agent slots. Repeat [delivery scenarios](delivery.md#5-verify-fresh-work-in-the-new-schema) and the [identity-only rehearsal](database.md#rehearse-the-transition). Exercise supported desktop and mobile layouts, keyboard use, lost connectivity and interrupted writes. Check that private fields are absent from test evidence.

Run only the local rehearsal portion of B5. Prove the previous system can still run against its own schema. Pause simulated writes before switching, account for in-flight operations and test recovery with new work already present. Do not point an old binary at the rebuilt database. If a tablet contract cannot be met by the website and API, document the exact incompatibility and first exhaust compatible server-side changes. Keep the tablet checkout read-only.

## What the coordinator returns

Before handing back the branch, confirm the original checkout is still on the review branch with `git status --short --branch`. Check each worker's final status and repeat the ancestry check for every accepted tip against the final commit. Resolve any missing merge or uncommitted task change. Leave unrelated user changes untouched and identify them separately. No accepted work should exist only in a worker worktree.

Return the branch name, starting and final commit IDs, and a concise history grouped by milestone. Include `git log --first-parent --oneline <base>..HEAD` for the merged batches and `git log --graph --oneline <base>..HEAD` for the individual commits, using the recorded starting commit as the base. Leave the integrated branch checked out for the owner's review.

Supply a work log mapping D1–D34 and modules 1–29 to tests, reviewer findings and fixes, old and new print evidence, and fresh results with failures and skips visible. Include the schema build and rehearsal commands, approved differences, unresolved risks, rollback order and [separate rollout decisions](delivery.md#decisions-for-rollout). Verify the editable Markdown and offline HTML still agree.

End after local verification and reporting. No push, merge to `develop`, live migration, real administrator appointment, hosted change, deployment or disposal is included.
