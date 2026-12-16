# Swimming rebuild work log

Coordinator record for the seven-milestone assignment in [the agent handoff](../architecture/handoff.md).

## Setup

- **Review branch.** `swimming-rebuild`, created from `develop` at `69061f96b7265046209a200e857f344b7dadaed4` on 13 December 2026. The guide names `codex/swimming-rebuild`. The owner chose `swimming-rebuild`.
- **Tablet.** `../rec-tablet` at `a202064`, read-only. Worker worktrees reach it through a symlink.
- **Worktrees.** `<worktrees>/<name>` (a folder named `.swimming-worktrees` beside the repository), one branch each, named `sr/<milestone>-<task>`. The three existing worktrees under `.implementation-worktrees/` are unrelated and untouched.
- **Planning files.** Guide, audits and revised plans matched the supplied archive byte for byte. `python3 docs/architecture/build.py --check` passed (10 chapters, 113 sections). D1-D34 present.
- **Tools.** Node 26.14.0, npm 11.21.3, Go 1.27.4, Python 3.14.10, PostgreSQL 18.7, Chromium 159.0.8154.58, Poppler 26.11.0, ImageMagick 7.1.2-36.

## Owner decisions for this run

| Topic | Decision |
| --- | --- |
| Concurrency | Up to five Sonnet subagents at a time. The guide suggests three. |
| Local Supabase | No Supabase CLI or Docker access. Use disposable PostgreSQL and an extended fake Auth provider. Real email confirmation, recovery email and the Docker image build are reported as unverified. |
| Sign-in hardening | Implement origin and anti-forgery checks and server-side idle and absolute session limits. Leave the password minimum unchanged. |
| Checkpoints | Run all seven milestones. Stop only for an unresolved product decision or an in-scope blocker. |

## Known environment limits

- Port 8080 and PostgreSQL on 5432 are in use by unrelated local services. Leave them alone.
- Docker is unreachable from the coordinator shell. Container build checks in B2 and B3 are unverified until that changes.

## Milestone 1

| Task | Owner branch | Paths | Worker commits | Merge | Result |
| --- | --- | --- | --- | --- | --- |
| C · Go tests | `sr/m1-go-tests` | `backend/tasks/extract_classes_test.go` | `3988281` | `d165ee7` | Vet clean, all Go tests pass, `go 1.21` kept. All eight cases pass on their own inputs. |
| D · Device Export | `sr/m1-device-export` | `frontend/scripts/browser-tests/test-device-export.mjs` | `a372cdf` | `fba13a7` | Script passes twice in the worker tree and once after merge. Legacy adoption now asserted. Negative control failed as intended. |
| A · TypeScript, part 1 | `sr/m1-typescript` | Five non-print files under `frontend/src/` and `lib/sessionPlanner.test.ts` | `3e36ecd` `6dee166` `534378f` `59f978b` `8f28f76` | `026259e` | tsc down from 12 errors to 2, both in held print files. Vitest 965 passed in 139 files after merge. Part 2 waits for D33. |
| E · Activity Library | `sr/m1-activity-library` | `frontend/scripts/browser-tests/test-activity-library-browser.mjs` | `3e56483` | `04bb14b` | Desktop and mobile passes complete, exit 0 after merge. Cancel and accept paths of the workout confirmation asserted. Real mobile menu used. |
| D33 attendance review | `sr/m1-attendance-review` | `docs/swimming-rebuild/attendance-review-2894e6a.md` | `882def9` | `4215aec` | All 46 rows of the supplied record confirmed, two runs identical. 22 templates keep the current layout. Splash Private must be corrected. No new unexplained discrepancy. Print-related work released. |
| A · TypeScript, part 2 | `sr/m1-typescript-print` | `components/PrintPopupBlockedNotice.tsx`, `lib/browserPrint.ts` and its test | `eefa47d` `4169d7b` `edecaca` | `e9bdcc3` | tsc reports no errors. 19 escaping tests passed before and after the rewrite. Vitest 989 passed after merge. Build passed. |
| F · Instructor and Results | `sr/m1-instructor-results` | Three scripts under `frontend/scripts/` | `9cc47f7` `668deb2` `210c7c3` | `cbb3c22` | All three QA commands exit 0 after merge at `cbb3c22`, including the tablet test and restart. Three negative controls failed as intended. |
| B · PDF comparison | `sr/m1-pdf-compare` | `scripts/pdf-parity/compare-pdfs.sh`, new `test-compare-pdfs.sh` and `gen-synthetic-pdf.py` | `8a87a07` `6635c27` | `c3d4c3f` | 37 synthetic cases pass after merge. Pages are enumerated numerically; missing or extra documents and pages, failed commands and unreadable metrics all fail. Thresholds, resolution and filter unchanged. Attendance default still exits 46 with no extra or missing documents. |
| QA provider error mapping | `sr/m1-qa-provider-403` | `backend/tests/instructor-qa/provider.py`, `frontend/scripts/browser-tests/test-results-browser.mjs` | `8de67f6` `ec16d7d` | `f89441a` | Provider maps SQLSTATE to status from the PostgREST error table. The Results check requires exactly 403 and the fixed refusal text again. All three QA commands passed twice in the worker tree; round trip exit 0 after merge. Negative control fails as expected. |
| Splash Private correction | `sr/m1-splash-private` | `templates/SplashPrivate.html`, new `splashPrivatePrint.test.ts` | `3eb6beb` `6d64a96` | `6d53d59` | Independent reviewer accepted with notes. Two runs identical. Front differs from before only in the removed strip at the bottom. Back text equals the template text in order; ink margins 0.34 in left, 0.35 right, 0.28 top, 0.42 bottom. The other 44 pages, paired, odd, covers and both all-template jobs unchanged. Evidence: `evidence/m1-splash-review/`. |
| Print reference | `sr/m1-print-reference` | `frontend/test-fixtures/pdf-parity/reference/`, `scripts/pdf-parity/compare-print-reference.sh`, one script line in `frontend/package.json` | `62ca860` `4669aab` | `5659992` | 64 PDFs, 133 pages, seven targets, each rendered twice identically and equal to the reviewed renders. After merge `npm run test:print-reference` exits 0: all seven match; historical comparison still 46 failures, reported separately. The visual thresholds miss a one-word change, so the new command also compares page text exactly. `marking-all` is 8 pages, not 14 as an earlier line here said. |

### Starting results at `2894e6a` (browser and round trip)

All five failed before any repair, each at the point the audits describe. Evidence is in `.swimming-worktrees/evidence/baseline-browser/`.

| Check | Exit | Where it stopped |
| --- | --- | --- |
| Device Export | 1 | Line 165, two swimmers where one was expected. Repaired by worker D. |
| Activity Library | 1 | Line 160, desktop pass, waiting for the custom workout button. Mobile pass never ran. |
| Instructor browser | 1 | Desktop pass completed. Mobile pass (390px) timed out on the Instructor View link at line 23. |
| Instructor links | 1 | Line 222, Collapse sidebar control. |
| Results round trip | 1 | Tablet test and database/API restart passed. Browser script timed out at line 30 waiting for a Class select. |

### Starting results at `2894e6a` (static, print and generators)

Evidence is in `.swimming-worktrees/evidence/baseline-static/`.

| Check | Result |
| --- | --- |
| `tsc --noEmit` | 12 errors, as the audit lists. |
| Vitest | 962 passed in 138 files, none skipped. |
| Frontend build | Passed with the large-chunk warning. Largest chunks 1,613 kB and 1,420 kB. |
| Go build, test | Passed. 11 packages with tests. |
| Go vet | Seven loop-variable captures in `tasks/extract_classes_test.go`. |
| `scripts/test-rls.sh` | Passed, including the injected rollback failure. |
| Print, two runs each | `marking-all` 7 PDFs and 8 pages (an earlier version of this line said 14), `completed-all` 23 and 47, `paired` 1 and 2, `odd` 1 and 4, `covers` 1 and 4, lesson plans 8 and 22. Every page identical between runs at 144 dpi. |
| Default attendance target | 23 PDFs, 46 pages, identical between runs. Historical comparison fails on all 46 pages (exit 46), recorded as historical. |
| Generators | Both ran with no tracked or untracked changes. |

### Findings from the attendance review beyond the supplied record

- The Splash Private back is clipped at the right edge on both the current and the historical page (Teen/Adult 2 item 8, Teen/Adult 3 item 13, Little Splash 4 item 6, Little Splash 5 item 5). The correction must fix this as well as the split.
- Every standard back starts its first line about 0.19 in from the top edge (historical 0.33 to 0.37 in). Complete on screen. It may fall in some printers' unprintable zone. No printer was tested. Reported as an outstanding risk, layout kept under D34.

## Milestone 2

| Task | Owner branch | Paths | Worker commits | Merge | Result |
| --- | --- | --- | --- | --- | --- |
| CSV import logging | `sr/m2-csv-logging` | `frontend/src/app/csv-import/CsvImportFlowContext.tsx` and a new logging test | `260359a` | `d580ffe` | Two diagnostic logs removed, two error logs reduced to a fixed message and error class name. Five marker tests, four failed before the fix. Vitest 970 passed in 140 files after merge. |
| B1 route inventory and runner | `sr/m2-http-contract` | `backend/tests/contract/`, `backend/internal/http/route_inventory_test.go`, `testdata/routes.txt` | `c187cd4` `58f5619` `3f3bc2c` `da15823` | `e5a3b1a` | 97 registrations and 100 pairs confirmed (35 GET, 47 POST, 4 PUT, 6 PATCH, 8 DELETE). 3 of 100 pairs covered. Go build, vet and tests pass. |
| F0 storage characterization | `sr/m2-f0-storage` | 23 new `*.characterization.test.ts(x)` files | `ffc04c0` `69863d6` `ec6a2db` `cab4f54` `6eee127` `28130a7` `e9e3d7f` `59e68ca` | `28bc59f` | 184 tests. Vitest 1173 passed in 163 files after merge. Twelve quirks pinned as current behaviour. |
| B1 auth and recovery, per-family layout | `sr/m2-contract-auth` | `backend/tests/contract/` | `f162f7d` `457682d` `e7e16e0` `e56432f` | `c9716ec` | Eight auth and recovery pairs covered; 9 of 100 in total. Each family owns its scenarios, fakes, goldens and coverage file. |
| Coverage folder fix | coordinator | `backend/tests/contract/` | `afe2ed3` | direct | The coverage files sat in `testdata/coverage`, which `.gitignore` excludes, so they were never committed and the checks passed with nothing to check. Moved to `testdata/covered`; an empty folder now fails. |
| F0 routing and composition | `sr/m2-f0-routing` | Six new test files in `frontend/src/app/` | `a3ec052` `d226503` `00e651b` | `c52e7bc` | 250 tests. tsc 0, Vitest 1423 in 169 files after merge. |
| F0 planner | `sr/m2-f0-planner` | Four new test files and one fixture | `67b2a90` `be4f565` `e4e25c3` `20ef839` | `819bdce` | 113 tests covering import, merge, lanes, save-state v1 text and share polling. tsc 0, Vitest 1536 in 173 files after merge. |
| B1 planner shares | `sr/m2-contract-planner` | planner family files | `8d352e4` `7c3a45c` | `c3e1222` | 13 pairs, 273 goldens; 22 of 100 in total. Clock-dependent expiry (45 s, 30 min, 24 h) is not testable black-box. |
| B1 account, teams, invites | `sr/m2-contract-teams` | teams family files | `f92366f` `2a56feb` `f20ee97` `590b12a` | `438255b` | 16 pairs, 564 goldens. `f92366f` does not build alone; the tip does. |
| B1 sessions, shares, instructor links | `sr/m2-contract-sessions` | sessions family files | `0e74f55` `a9a8a21` | `39846b6` | 11 pairs, 440 goldens; 49 of 100 in total after merge. |
| B1 requests, notes, reports, report cards | `sr/m2-contract-staff` | staff family files | `22da26c` `042bb9d` `6d478a7` `ea01801` `fef0277` | `b17f266` | 14 pairs, 440 goldens. `22da26c` does not pass alone; its goldens follow. |
| B1 device shares and results | `sr/m2-contract-results` | results family files | `028e1cc` `21cfdc4` `a9a65e3` | `0d3308c` | 16 pairs, 577 goldens plus 15 family-local lifecycle cases; 79 of 100 in total after merge. Proposed shared runner change kept at `evidence/m2-contract-results/shared-change.patch`, not applied. |
| B1 roster edits, print updates, schematics | `sr/m2-contract-rosters` | rosters family files | `f2e30b7` `133a9bd` | `16c07bb` | 12 pairs, 683 goldens, decoded workbook and archive comparison; 91 of 100 in total after merge. `f2e30b7` does not pass alone. |
| Contract suite temporary directory | coordinator | `backend/tests/contract/main_test.go` | `0f7ba37` | direct | Suite now runs in a private temporary directory removed afterwards. Before this, each run left about 75 MB of spilled uploads in the system temporary directory; 2.1 GB of such files from this run's tests were deleted. |
| F0 printing | `sr/m2-f0-printing` | Ten new test files | `9987a3b` `fc8c21e` `f6cf6a0` `73558f6` `c37567d` `bd69973` | `d6bdd7e` | 171 tests. tsc 0, Vitest 1711 in 184 files after merge. `fc8c21e` had a type error fixed by `f6cf6a0`. |
| B1 imports, custom rosters, instructor | `sr/m2-contract-imports` | imports family files | `d23ff2c` `2642452` `7eafeb9` `68a5410` `76650a6` | `6feeb83` | 9 pairs, 709 goldens. **100 of 100 pairs covered**, about 3,950 goldens. |
| F0 edits and sync | `sr/m2-f0-edits` | Five new test files | `a59868c` `ca666a3` `461c6fd` `c377a53` `91a5bbf` `40009bc` `b0b0935` | `970fd02` | 179 tests. tsc 0, Vitest 1891 in 189 files after merge. |
| B2 step 1, Go toolchain | `sr/m4-b2-toolchain` | `backend/go.mod`, `backend/Dockerfile`, `docs/swimming-rebuild/backend/b2-toolchain.md` | `b368783` `f3af256` `52064c0` | `2c08f10` | `go 1.27`, builder 1.27.4. No dependency moved, no source edit, every golden unchanged. Build, vet and tests pass after merge. Image build unverified (no Docker). One contract test (`res_live_session_bytes_boundary`) can time out under the race detector on a loaded machine; it did so before the upgrade too. |
| B2 step 2, constructor and configuration | `sr/m4-b2-constructor` | `backend/cmd/server`, `backend/internal`, `backend/tests/contract/target_test.go`, `docs/swimming-rebuild/backend/b2-constructor.md` | `881c117` `c948709` `b8d49f5` `f134f3f` `2191fbe` | `c2f879f` | Independent review: merge, no must-fix. All 89 handlers compared old against new with no change in order, error path or status. No token, user ID or client is kept on a process-scoped object; reviewer's own leak experiment made the concurrency test fail as it should. Every golden unchanged. Worker ran the three QA commands and the RLS script: all exit 0. Build, vet and 15 test packages pass after merge on Go 1.27. Review notes: `<worktrees>/evidence/m4-b2-constructor-review/notes.md`. |
| B2 steps 3 and 4 | `sr/m4-b2-params` | `backend/internal`, `docs/swimming-rebuild/backend/b2-params-split.md` | `98d030f` to `9471f0a` (11 commits) | `2e629df` | Independent review: merge, no must-fix or should-fix. Reviewer compared all 49 parameter sites, all 16 writer conversions and every moved declaration, and planted five faults that the new tests caught. Build, vet, gofmt and 19 test packages pass after merge. No golden changed. Review notes: `<worktrees>/evidence/m4-b2-params-review/notes.md`. The reviewer saw four contract subtests fail once with `unexpected upstream call: GET /api/health` while other test processes ran; two reruns passed. Suspected cross-talk from another worker's external server polling a reused loopback port; to be settled in hardening part B. |
| B2 step 5, metrics, lifecycle tests, operational register | `sr/m4-b2-lifecycle-clean` (worker branch rebuilt without a 12 MB build artifact; identical tree) | `backend/internal/{app,requestmetrics,routetemplate,http/handlers}`, `backend/cmd/server/main_test.go`, `docs/swimming-rebuild/backend/b2-lifecycle-and-metrics.md`, `backend/b2-operational-changes.md` | 12 commits, `6d4387e` to `6f2e27f` | `30996b2` | Independent review: no defect in production code; four test-robustness items. Reviewer confirmed all 12 body-limit sites are mechanical swaps, compared responses through the metrics layer against a metrics-free stack on 12 requests, and planted three faults that tests caught. Build, vet and 22 test packages pass after merge. Finding: any response-writer wrapper breaks `http.MaxBytesReader`'s clean refusal, which matters for the framework port. Review notes: `<worktrees>/evidence/m4-b2-lifecycle-review/notes.md`. |
| Test robustness follow-up | `sr/m4-test-robustness` running | `_test.go` files under `backend/` | | | Cross-process `/api/health` interference in the contract suite, a stdout read race in the binary tests, a deterministic body-limit test, an AST-based check. |
| B3, framework qualification | `sr/m4-b3-qualify` at `48556d2`, in independent review | `backend/cmd/candidate`, `backend/internal/candidate`, `backend/go.mod`, `backend/go.sum`, `docs/swimming-rebuild/backend/b3-framework-qualification.md` | | | Worker recommends proceed with conditions. Reports the full contract suite passing against the candidate binary in enforce and report modes with every frozen defect reproduced, because the legacy handlers are mounted unchanged. Costs reported: binary 10.9 MB to 37 MB, resident memory about 12 MB to 29 MB, 31 added modules. One owner decision: keep `rs/cors` pinned at v1.10.1 or accept a lower-cased header in one golden. |
| Contract hardening, part A | `sr/m2-contract-hardening` | `backend/tests/contract/` | `d29c0af` `db0004a` `a5f2e72` `356f5e2` `17b8de0` `519c849` | `2fbf33c` | No golden changed. Planner captures generated values from responses; the random source swap is gone. All headers compared except `Date`, `Content-Length`, `Connection`, `Keep-Alive`; the current server emits nothing outside the old list. Ten mutated servers detected, none missed. Manifest asserts claimed pairs equal the inventory, each claim is exercised, each pair has a success path. Registry of 214 frozen defects. |
| Fix after merge | coordinator | `backend/tests/contract/mutation_controls_test.go` | `c5251bf` | direct | One call site used the handler signature from before the constructor merge. Contract and internal packages pass after the fix; mutant controls pass. |
| Contract hardening, part B | `sr/m4-contract-targets` running | `backend/tests/contract/` | | | External binary target, stateful tests through the target list, frozen-defect report mode, device share success paths as goldens, black-box route probe. |
| F1 items 1 and 2, dependency check and curriculum | `sr/m3-f1-curriculum` | `frontend/scripts/check-dependency-direction.mjs` and baseline, `frontend/src/workflows/swimming/curriculum/`, about 45 consumers, four scripts | `bbe8eb1` `c59a9a4` `dd677ea` `112e665` `fbe34ef` `10eec66` | `676743b` | Generated files byte-identical, same 88 build chunks, print reference matches, tablet catalog version unchanged. tsc 0 and `check:deps` 0 new after merge. Enforced violations unchanged at 22 plus 2: the shared print stack is Swimming-specific and still imports the curriculum. |
| F1 item 3, Swimming print stack and levels | `sr/m3-f1-print-stack` | `workflows/swimming/print/{attendance,lesson-plan}/`, `workflows/swimming/report-cards/`, `shared/levels/levelOptions.ts`, `shared/components/formStyles.ts`, consumers and three scripts | `07e8405` `fe4d01d` `90e86d0` `5781c9d` | `b272806` | One conflict, the dependency baseline, resolved by regenerating it; the result adds nothing beyond the two sides. After merge: tsc 0, `check:deps` 0 new, both enforced rules at zero, 194 files and 2,060 tests pass, build succeeds. Worker's print reference matched after each move. The Swimming level list stays in neutral `shared/levels` because `lib/rosterEditsApi.ts` formats level names; moving it would need a signature change. `Rosters/constants.ts` deleted with no re-export. |
| Print reference README path | coordinator | `frontend/test-fixtures/pdf-parity/reference/README.md` | `feef298` | direct | One path in prose. No reference file changed. |
| F1 item 4, Results boundaries | `sr/m3-f1-results` running | `frontend/src/features/results`, workspace wrappers, checker, `docs/swimming-rebuild/frontend/f1-boundaries.md` | | | Changes wiring, so it gets an independent review before merge. |
| F1 item 5, shell, tutorials, supervisor-only modules | `sr/m3-f1-shell` | `shared/tutorials/`, `app/layout/`, `app/csv-import/`, `features/decksupervisor/{session-management,accounts,masterlist}/` | `9fbec25` `23d222c` `7922d0c` `fa5b15b` | `e900db2` | Moves only. Same 190 files and 1,895 tests, same build chunks and sizes, print reference matches. `neutral-ui-to-feature` 2 to 0, `app-import` 133 to 127. tsc 0 and `check:deps` 0 new after merge. `23d222c` does not compile alone (it removed a file whose new home arrives in `7922d0c`); do not bisect through it. Gap found: no unit test covers the visible text of `Layout`. |
| Shell layout characterization tests | `sr/m3-layout-tests` | new files in `frontend/src/app/layout/` | `bab83b8` `3be0251` `e9c7942` `9aeefd0` `d801333` | merged | 165 tests in four files plus a harness; no existing file changed. Worker's full run: 194 files, 2,060 tests, all pass. Six negative controls each failed named tests. `3be0251` holds one failing test fixed by `e9c7942`. Quirks pinned as found: no `aria-current` on the active entry, collapse hides Logout and is not persisted, no focus trap in the mobile menu, loading renders as guest, prefetch also runs in the popout, team list requested for part-time callers. |
| Baseline record | `sr/m2-baseline-record` | `scripts/baseline/`, `frontend/scripts/benchmarks/capture-baseline-*.mjs`, `docs/swimming-rebuild/baseline/baseline-d6bdd7e.{md,json}` | `668d934` `48f6654` `783d56d` `9b6dce9` | `b8da141` | Six added files, no existing file changed. Two capture runs agree on all 230 route captures. Binary and bundle builds reproducible. Docker image build not run. Full-time caller made by promoting a fixture account in the disposable database; no selected-session variant for it. |

### Follow-up from the logging fix

Other `console.error` and `console.warn` calls in the frontend pass raw error objects that could carry roster, request or report data. They were listed, not changed. Highest risk: custom roster and roster edit hooks, `Rosters.logic.ts`, `Print.logic.ts`, `ReportCards.logic.ts`, `Requests.logic.ts`, `StaffNotes.logic.ts`, and JSON parse failures in the storage helpers. Address them with the privacy work in milestones 3 and 5.

### Open items from milestone 1 and 2 work so far

- Closed: the QA provider error mapping (merged `f89441a`).
- The QA wrapper omits `supabase_results_outcomes.sql`. The browser run cannot verify website-only outcomes. The separate SQL tests cover them.
- The contract runner copies the composition in `cmd/server/main.go`. A shared constructor is needed in B2 so the suite tests the real entry point.
- `HEAD` and `POST` on `/api/health` return 404 through the static fallback, not 405. Frozen as current behaviour.
- Removal of `instructor-session:<userId>` on sign-out and password reset is not yet pinned by a test.

### Current behaviour frozen by the characterization and contract tests, for later milestones

These are pinned as they are today. Each needs a deliberate change, with its test, in the milestone named.

- Sign-in maps every provider failure, outage included, to 401. Sign-up maps every failure to 400 and returns "User already registered", which reveals whether an account exists. (Milestone 5)
- Wrong verbs on API routes return 404 through the static fallback, not 405. (Milestone 4 must reproduce or the owner must accept the change)
- Recovery status has no rate limit. Recovery verify spends the one-time link before the grant is registered, so a registration failure leaves the link used. Recovery limiter windows cannot be tested without an injectable clock. (Milestones 4 and 5)
- Decoder error text reaches the client on sign-in. (Milestone 4)
- `/requests` and `/full-timer-tools` are the only gated routes; the gate reads account type, not the capability flags. Any path starting with `/instructor` gets the instructor shell. `/reset-password/` with a trailing slash renders inside the main shell. (Milestone 3)
- An unknown `?session=` value clears a valid remembered instructor session. (Milestone 3)
- Planner share polling applies responses with no version or order check, so a stale poll overwrites a newer change. Any poll failure, including 429, 5xx and a network blip, removes the participant. Polls can overlap. (Milestones 3 and 6)
- Planner participant IDs are built from class key, lowercased name and phone number. They appear in the dataset, share payload, call record keys and the saved state file. (Milestone 5 privacy work)
- Planner merge does not recalculate booked counts and never removes withdrawn participants. (Milestone 6)
- Planner shares need no account on any route. Anyone with the six-character code can join and receive the full dataset, including names, phones and emails. There is no rate limit on guesses and no creation limit. `shareUrl` echoes an unvalidated `Origin`. (Milestones 5 and 6; D-numbered privacy rules for handoff apply)
- A planner participant ID sent with surrounding spaces makes eight planner routes panic after the write is applied; the client sees a dropped connection. (Fix in milestone 4 with a test; the port must not reproduce a panic)
- Planner mutations have no version check; missing fields clear stored values. (Milestone 6)
- A JSON `null` body makes `POST /api/teams`, `POST /api/sessions`, `PATCH /api/sessions/{id}` and `POST /api/session-shares` panic; the connection drops with no response. (Fix in milestone 4 with tests)
- On data routes every client-creation failure, provider outage included, is 401, and almost every upstream error after that is 400 with the upstream message. Go decoder text and loopback addresses with ports can appear in error bodies; a port cannot match those bytes and should not. (Milestone 4: define the replacement text with the owner-visible contract)
- Internal refresh on data routes sets no browser cookies. Confirmed on all teams and sessions routes.
- Team create and update, session create and update, and session shares forward the client body to the database almost unchanged; session create does so with the service key. Only database constraints stop extra fields. Profile update is safe: only three fields are read. (Milestones 4 and 5)
- `GET /api/teams/{id}/sessions` forwards the client's `select` parameter to PostgREST. (Milestone 4)
- Any team owner can list up to 25 part-time users' names and emails system-wide through invitable profiles with an empty search; linkable profiles behaves the same for whoever may edit a session. (Milestone 5 privacy work)
- Deletes that remove nothing return 204: team member removal by a non-owner, session delete by another account. Team update by a non-owner returns 200 with an empty list. (Milestone 4 or 6)
- A session PATCH with a partial body overwrites `location` and `source_locations`. `GET /api/sessions/current/{id}` returns a visible but unshared session with mode `none`. The share date is Toronto local; the midnight boundary needs a clock to test. (Milestone 6)
- Staff notes and reports pass upstream 401 and 403 to the browser; request assignments and report cards turn every upstream error into 400. Part-time callers can list request assignments; only writes are refused. (Milestones 4 and 6)
- A dropped upstream connection returns the Go transport error to the browser, including the internal upstream address and query. Idempotent reads are retried once by the Go transport, so two upstream GETs are frozen. (Milestone 4: do not reproduce the leak; decide retry policy)
- Report card sync clears then inserts without a transaction; a failed insert leaves the scope empty. A whitespace team ID clears one scope and inserts into another. (Milestone 6)
- No free-text length limit on notes, reports or assignments; bodies over 1 MiB are forwarded. (Milestones 4 and 5)
- Device share redeem, heartbeat and close need no account: the six-digit code and the host token are the capabilities. A code is not consumed by redemption and returns whatever swimmer names the package holds. Limits exist: 10 creates per client, 20 redeems per client per minute, 64 rooms, 10 MiB per package, 64 MiB in all. (Milestone 5: D-numbered 15-minute single-use handoff replaces this)
- Device result routes accept any 64-character bearer and pass it to the database. Missing server configuration returns 401 on several routes. Binding failures, outages included, return 403. (Milestone 4)
- Results conflict choice is not validated by the handler. Grant revoke returns 204 for an unknown grant. Receipts envelope key order differs from the contract document. (Milestones 4 and 6)
- Contract suite limits: the results family spends about 54 of the 200 global redeems per run, so more than three repeats in one process within a minute would fail. Idle expiry and the global redeem limit are not covered.
- `POST /api/schematic-maker` is public and has no total request cap. Each upload over 32 MiB leaves a temporary file on the server that is never removed. (Fix in B2 with a test; consider requiring an account in milestone 5)
- JSON `null` also panics `POST /api/roster-edits/level` and `/student`. Callers who cannot read a session get a silent 204 from roster edit delete and class clear. Class, level and student edits map the same refusal to 403, 400 and 400. (Milestone 4)
- Roster edits store an unsalted SHA-256 of the student name computed in the browser; guessable names can be recovered. (Milestone 5 privacy work)
- Schematic save has no version check and rounds large numbers. The maker reads `PercentFilled`; the worker reports real exports use `PercentageFilled`, unconfirmed. (Milestone 6)
- Print: retry reuses options captured at the first attempt; a Day 1 attendance failure closes all three windows; an unknown template name prints the Splash Fitness sheet; a failed cache write fails the schematic print; some object URLs and timers are never released; two blocked-popup branches are unreachable. (Milestone 3, each as its own change with its test)
- For the disposable PostgreSQL suite: void RPC response shape, real refusal codes, `ilike` wildcards in search, `can_edit_session` by role, delete cascades and the identity guard trigger.

### Splash Private template content

Corrected after independent review. One real gap in the private template: Splash 7 item 16 stops at "to Hit a Target on"; the standalone Splash 7 sheet continues "the Surface of the Water as Many Times as Possible Within 30 sec." The numbering jumps (Splash 7 from 14 to 16, Splash 8 from 11 to 14) are the same in the standalone sheets, so they are not specific to the private sheet. All of this predates the layout fix, which prints the template text as it stands. Curriculum text was not changed. Owner decision needed on completing item 16 and on whether the numbering jumps are intended.

Notes from the review of the corrected back, none blocking under D34:

- Printed text is about 5.6 pt. Legible but small; 17 levels share one page.
- Teen/Adult 2 item 8 wraps a lone "m" onto a second line. Room is tight, so a different font or print scale could change wrapping.
- A paired job containing a Splash Private back was not rendered; no fixture exists. It was unreviewed before the change as well.
- The new unit test pins the cause (no shift, fixed table width, right padding) but cannot detect clipping. The visual reference is the real check.
- Not tested on a physical printer or in another browser.

### Integrated verification at `970fd02`

| Check | Result | Evidence |
| --- | --- | --- |
| `tsc --noEmit` | 0 errors | background run after merge |
| Vitest | 1891 passed in 189 files, none skipped | same |
| `go build`, `go vet`, `go test -count=1 ./...` | pass at `6feeb83` | |
| Contract suite three times in one process | pass | `evidence/integration/contract-100-count3.log` |
| `go test -race -count=1 ./...` | pass, 12 packages, no races | `evidence/integration/contract-100-race.log` |
| Coverage report | 100 of 100 pairs, nine families | |
| Print reference | all seven targets match | `evidence/integration/print-reference-after-merge.log` |
| QA browser and round trip commands | last run at `f89441a` (round trip) and `cbb3c22` (all three); rerun due at milestone close | |

### More behaviour frozen by the last F0 and B1 work

- Both import routes are public or guest-usable and return names and phone numbers. `analyzeCSV` parses the upload before checking sign-in. `DELETE /api/custom-rosters/resolve` reaches the delete handler with `resolve` as the roster ID. A non-owner custom roster delete returns 204. (Milestones 4 and 5; D7 moves parsing to the browser)
- `GET /api/instructor/sessions/{id}/classes` panics on a null class row from upstream. (Milestone 4)
- Lesson plan autosave is 100 ms after the last edit; unmounting inside that window drops the edit; there is no automatic retry. (Milestone 3 or 6, with a test)
- A retried results write after a lost answer is a new operation with a new ID at base revision 0, so the server cannot treat it as a replay. A class re-read can hide a later tap until the next refresh. A results load is all or nothing. A 403 on refresh leaves earlier data on screen. (Milestone 6; these bear on the results acceptance cases)
- A slow custom roster load can overwrite a newer saved list. A swimmer name with no letters or digits shows as saved but sends nothing. A class level change overwrites a swimmer edit confirmed just before it in the cache. (Milestone 6)
- Switching accounts leaves the previous account's names in browser storage under its own scoped key; the new account does not read them. (Milestone 5 privacy lifecycle decides clearing)

### Independent review of milestones 1 and 2 at `33f0ef1`

Verdict: ready with fixes. No blocker. Notes: `<worktrees>/evidence/m2-review/notes.md`. The reviewer confirmed the non-test changes are legitimate repairs, no assertion was lost from the browser scripts, the historical fixtures and thresholds are untouched, no secret or real personal data is in the diff, every worker commit is an ancestor, and all 100 claimed pairs are hit by a named scenario.

| Finding | Action |
| --- | --- |
| Stateful contract tests bypass the target list, so a candidate server would not be exercised by them; four device share pairs have success cases only there | Fix after the B2 constructor merges (same file) |
| Planner scenarios predict generated codes by swapping the process random source | Fix now: capture from responses |
| No way to run the suite against an external candidate binary | Fix after the B2 constructor merges |
| Header comparison is an allowlist, so extra headers pass unseen | Fix now |
| No end-to-end control proving a changed handler fails the scenarios | Fix now |
| Coverage completeness and claim-to-scenario match are not asserted directly; README stale | Fix now |
| 106 goldens carry Go library text or internal addresses | Mark as frozen defects so they change only deliberately |
| Local paths in two tracked documents | Fixed in this commit |
| Coordinator commit `afe2ed3` changed shared test logic without independent review | Covered by the hardening review |
| Timing rows, clock-dependent expiry, some size rows and CORS for test hosts not covered | Logged; clock injection belongs to B2, the rest to B3 and B5 |
| Routes test walks the element tree and will break on lazy routes; 137 path-based mocks | Passed to the frontend refactor workers |
| All commits carry one author name, so preserved authorship cannot be verified beyond the co-author trailers | Noted for the final report |

### Milestone 2 closed at `b8da141`

Run on the review branch in the coordinator checkout with a quiet machine. Logs: `<worktrees>/evidence/m2-close/`.

| Check | Result |
| --- | --- |
| Instructor browser QA | Exit 0. |
| Instructor links QA | Exit 0. |
| Results round trip, including the tablet test and restart | Exit 0. |
| `scripts/test-rls.sh` | Passed, including the injected rollback failure. |
| Skips | None reported in any of the four logs. |
| Contract suite | 100 of 100 pairs, mutant controls pass, at `c5251bf`. |
| Print reference | All seven targets match (worker runs at `10eec66` and `fa5b15b`). |

Rollback point for Milestone 2: `b8da141`. This revision already contains the first frontend moves of Milestone 3 (curriculum, shell). The last revision with no Milestone 3 or 4 code is `33f0ef1`. The external-binary mode of the contract suite is still in progress and is tracked under Milestone 4, where it is needed.

### Composition findings from the baseline record (current behaviour, not yet changed)

Recorded at `d6bdd7e` against the built server binary with a fake upstream. Each is a decision or fix for a later step, not a regression.

- The server listens on all interfaces, sets no timeouts and ignores a failed bind.
- No security headers (CSP, HSTS, frame, referrer) on any 200 from the server; `vercel.json` sets none either. Production headers from the hosts were not observed.
- `/assets/` returns a directory listing when a build folder is present. The Docker image contains no frontend, so there every non-API path is 404.
- A request from a disallowed origin is not rejected; it runs and only lacks the CORS headers. The allowed origin is hard-coded to `http://localhost:3000` with credentials. This is the gap the owner's "session and forgery checks" decision closes in Milestone 5.
- Method mismatch and unknown API paths return a plain 404 from the static handler, never 405.
- `/api/health` is liveness only.
- The entry chunk holds every page (1.6 MB raw, 372 kB gzip); no route-level lazy loading.
- One page load issues `GET /api/teams/current` up to 8 times and `GET /api/account` up to 3 times. F3 to F5 should remove the duplicates; the record is the comparison point.

### Load-sensitive tests

- `frontend/src/features/results/__tests__/Results.audit.test.tsx`: three tests failed in a full run at `676743b` with the machine at load average 21 (five agents and two dependency installs). The file passed 43 of 43 three times alone straight after. An earlier worker saw the same before any refactor. Gate runs are taken when the machine is quiet; a failure here is rerun alone before it is treated as a regression.
- `TestResultsLive/res_live_session_bytes_boundary` (contract suite) can time out under the race detector on a loaded machine. Part B of the hardening is to diagnose and fix the test without weakening it.

### Cross-repository follow-up for the tablet repository

The tablet checkout is read-only in this work. Its tests read files in this repository by path. After the moves they need one-line path updates in the tablet repository before its own test suite is run against this branch:

- `src/workflows/swimming/curriculum/planned_skills_test.go` line 35 reads `frontend/src/features/instructor/LessonPlans/lessonSkills.json`; new path `frontend/src/workflows/swimming/curriculum/planning/lessonSkills.json`.
- `src/workflows/swimming/curriculum/curriculum_catalog_test.go` line 14 reads `frontend/src/shared/attendance-print/templates`; new path `frontend/src/workflows/swimming/print/attendance/templates`.

The website's own round trip does not run those tablet tests. No copy or link is left at the old paths.

## Coordinator decisions made without the owner

| Date | Decision | Reason |
| --- | --- | --- |
| 13 Dec 2026 | Started independent milestone 2 work (logging fix, HTTP route inventory, storage characterization) while the attendance review held milestone 1 print work. | The handoff asks to keep independent work moving. None of it touches print files. |
| 13 Dec 2026 | Accepted removal of the roster read that only fed the removed log in the CSV import. | The read could trigger legacy roster adoption as a side effect. Adoption still happens on the next roster read with the same result. |
| 13 Dec 2026 | Ran six agents for about three minutes, one over the limit of five. | Coordinator miscount when starting the two-file TypeScript task. No further agent was started until the count fell below five. |
| 13 Dec 2026 | Merged the Results script with the refusal status widened to 400, 403 or 404. | The cause is the QA provider's error mapping, outside the worker's files. A follow-up corrects the provider and restores 403 or 404. |
| 13 Dec 2026 | Moved the contract coverage files and made an empty folder fail, as a coordinator commit on the review branch. | The worker's layout was silently untracked. A one-commit fix in shared files was quicker and safer than another worker round. |
| 13 Dec 2026 | Stopped the PDF comparison worker after its work was merged. | It kept re-sending the same finished report. |
| 13 Dec 2026 | Did not change Splash Private curriculum text. | Content gaps are a product question; D34 covers layout only. |

| 13 Dec 2026 | Added a suite-wide temporary directory to the contract tests and deleted this run's leaked upload files from the system temporary directory. | The files were created by this run's tests today and were filling memory-backed storage. |
| 13 Dec 2026 | Started B2 step 1 (Go toolchain) before milestone 2 closed. | It touches only module and Docker files, which no running worker owns. |
| 13 Dec 2026 | Moved the Swimming print stack (attendance, lesson plan PDF, report cards, levels) into `workflows/swimming/` as whole units, not kept in `shared/` with injected data. | These modules depend on the Swimming curriculum throughout, so they are not neutral. Injection would change signatures and test inputs; a whole move is mechanical and the print reference guards it. |
| 13 Dec 2026 | Ran two F1 workers in parallel on disjoint folders, against the plan's advice to serialise import changes. | Their folders do not overlap and each brief names the other's area. Conflicts, if any, are resolved by merging the review branch into the later branch, never by rebasing. |
| 13 Dec 2026 | Accepted that the curriculum move breaks two path references in the read-only tablet repository's tests. | The plan requires the move and forbids recreating deleted paths. Logged as a cross-repository follow-up. |
## Paused at the usage limit, 14 Dec 2026

Review branch tip before this note: `97438f7`. Milestones 1 and 2 closed. Milestone 3: F1 complete (all five items merged, enforced dependency rules at zero apart from one test-only entry). Milestone 4: B2 steps 1 to 4 merged; contract hardening parts A and B merged (`2fbf33c`, `97438f7`); after the part B merge build, vet and 19 Go test packages passed, and the full contract suite passed against the current server built as an external binary (138 s).

Three agents were stopped by the coordinator to stay inside the limit. Nothing of theirs is merged. To resume:

| Task | Branch and worktree | State | Next action |
| --- | --- | --- | --- |
| B2 step 5, metrics and lifecycle | `sr/m4-b2-lifecycle-clean` at `6f2e27f`, worktree `m4-b2-lifecycle` | Worker finished and reported all checks pass. The coordinator rebuilt the branch commit by commit without a 12 MB build artifact (`backend/schematic maker/main`, containing local paths) that the worker committed in `3f772a1` and removed in `b501673`; the final tree is identical to the worker tip `b501673`. Authors and messages kept; commit IDs differ. The original branch `sr/m4-b2-lifecycle` must not be merged. | Independent review was started and stopped before reporting. Rerun the review, then merge. |
| B3, framework qualification | `sr/m4-b3-qualify` at `98bcb84`, worktree `m4-b3-qualify` | Three commits: dependency added with `rs/cors` pinned back, candidate entry point, probes. Two uncommitted files in the worktree. Worker was investigating one test failure when stopped. No report, no design note yet. | Relaunch a worker on the same worktree to finish probes, the contract comparison and `backend/b3-framework-qualification.md`; then independent review. |
| F2, dead code and `lib/` | `sr/m3-f2-deadcode-lib` at `1fe5d54`, worktree `m3-f2-deadcode-lib` | No commits yet. | Relaunch with `<worktrees>/briefs/frontend-f2.md` and the same task text. |

Milestones 5 to 7: a task breakdown is at `<worktrees>/briefs/m5-m7-breakdown.md` (outside the repository). Tasks M5-0 (schema contract), M5-1 (foundation migrations), M5-2 (fake Auth v2), the M5-10 library and the M5-8 fixtures can start now with no file overlap. Its proposed defaults for open questions have not been accepted or logged as decisions yet; re-authentication on sensitive actions is outside the owner's auth scope and should be logged as unmet unless the owner says otherwise.

Still to run after the B2 step 5 merge: `CONTRACT_TARGET=external-current go test ./tests/contract/` and the three QA commands on the review branch.

## Resumed 14 Dec 2026

Relaunched: the independent review of B2 step 5 (`sr/m4-b2-lifecycle-clean`), the framework qualification on its existing worktree, and F2 dead code and `lib/`. Started Milestone 5: M5-0 schema contract and interface disposition (`sr/m5-schema-contract`, two documents) and M5-2 fake Auth provider v2 (`sr/m5-fake-auth`, new directory `backend/tests/fake-auth/`).

### Coordinator decisions for Milestone 5, taken without the owner

The breakdown at `<worktrees>/briefs/m5-m7-breakdown.md` lists twenty open questions (Q1 to Q20) with a conservative default for each. All defaults are accepted except Q6. The ones with the widest effect:

| Question | Decision | Why |
| --- | --- | --- |
| Where the new schema lives | A separate local database, `public` schema, with an `auth` stub. Migrations in a new `backend/migrations/` directory in numbered blocks per task. No expand and contract against old tables and no dual write. Hosted placement is a rollout decision and is unverified. | The handoff says to rebuild beside the old schema and never point an old binary at the new database. |
| Source of verified staff identity links | The identity importer takes an explicit synthetic input file. Links are never derived from names, emails or old tables. | The current schema has no staff table and no verified link. This is a real gap for any rollout and needs the owner. |
| Server session limit values | Idle 10 minutes of non-background activity, absolute 12 hours, both configurable, tested with an injected clock. | The documents give no server values; 10 minutes matches the client lock in D29. |
| Re-authentication on sensitive actions (Q6) | Not built. Recorded as an unmet delivery item. | The owner limited auth hardening to origin and anti-forgery checks and server idle and absolute limits. A token-age check would widen that scope. |
| Frozen defects outside the owner's auth scope | Fix those the new data model removes (name hash, planner identifiers, unauthenticated device redeem, public schematic maker). Leave sign-up enumeration, outage mapped to 401 and recovery counters as documented risks. | Same scope decision. |
| Capabilities with no inventory number | Rows X1 to X5 added to the inventory: privacy lifecycle, names handoff, workspace switching, RTK pilot, second-program proof. | The handoff asks for every capability to be tracked. |
| Golden changes from intended behaviour changes | Each lands with an entry in `docs/swimming-rebuild/interface-disposition.md` and the golden update in the same reviewed commit. | Keeps the frozen contract honest once behaviour changes on purpose. |
| First administrator setup | Built and tested against a synthetic account only. The script refuses any database without the disposable prefix. | The handoff forbids a real appointment but requires the path. |


### Milestone 5 progress

| Task | Branch | Files | Worker commits | Merge | Notes |
| --- | --- | --- | --- | --- | --- |
| M5-2, fake Auth provider v2 | `sr/m5-fake-auth` | `backend/tests/fake-auth/` (new), `scripts/fake-auth.sh` (new) | `20f1242` `8ebba88` `b5427a1` | `6ddb9fd` | Five new files; old provider and QA wrapper untouched. Coordinator reran on the review branch: selftest 178 of 178, Go integration 52 of 52 steps matching the auth goldens. Five negative controls failed as intended in the worker tree. Unverified: real email, provider rate limits, token signing, MFA, hosted configuration. |
| M5-0, schema contract and interface disposition | `sr/m5-schema-contract` | `docs/swimming-rebuild/schema-contract.md`, `interface-disposition.md` | `5adb117` `f48ace6` | `c9506e5` | 73 tables in five migration blocks, 153 foreign keys, no cycle (skeleton built in a scratch database). Routes: 56 retained, 39 replaced, 5 retired; 58 new interfaces. The tablet calls three pairs, all retained. Twenty-five undefined points resolved conservatively and listed in the contract (U1 to U25). The disposition marks error-text and panic defects as "fix"; the operational-change register says those need the owner, so they stay frozen until the owner decides. |
| M5-1, foundation schema, runner, auth stub | `sr/m5-foundation-schema` running | `backend/migrations/0001-0099`, `backend/tests/schema/`, `scripts/db-build.sh`, `scripts/test-schema.sh` | | | Independent security review at `331b7dc` (about 330 probes on a scratch database): sound with fixes. Must-fix: a programmer could read any staff record, role rows and designations by adding the person to a regular list in their own centre; the contract has the same flaw. Coordinator decisions sent to the author: regular lists change only through audited functions limited to active part-time staff and reveal only name and employment status; a link to a staff record with active appointments is refused until they are ended; an ever-linked account is never deleted (ban plus retire); directory search, Team creation and account lookup need an active scope; central admin needs a confirmed email; helper predicates no longer take an arbitrary account from API roles; runner ignores redirecting libpq variables. Fixes in progress. |
| M5-10, private workspace library | `sr/m5-private-workspace` | `frontend/src/platform/private-workspace/` (new) | 6 commits, `79c9215` to `67b2b7b` | `acc6f4d` | Not wired into the app. Two independent security passes. First: one must-fix (a retried pending edit in one tab deleted the copy another tab wrote) and ten hardening items. Second, at `67b2b7b`: all fixed, no new must-fix, 9 of 15 newly planted faults caught, 2 equivalent, 4 untested defensive paths assigned as a follow-up on the same branch. New design from the fixes: a shared browser lock per account proves a tab is still open, so another scope no longer purges a live roster. Declined: hashing the account ID in storage keys. After merge: tsc 0, `check:deps` 0 new, 202 files and 2,263 tests pass. Unverified: real browser timer throttling, IndexedDB eviction, back/forward cache, Safari, Firefox, mobile. |

### Milestone 3, F2

| Task | Branch | Files | Worker commits | Merge | Notes |
| --- | --- | --- | --- | --- | --- |
| F2 dead code and `lib/` | `sr/m3-f2-deadcode-lib` | `frontend/src/lib/**`, `shared/rosters/`, deletions across `frontend/src`, `package.json`, lockfile, checker, `docs/swimming-rebuild/frontend/f2-deadcode-lib.md` | 25 commits, `6976b5e` to `7419c62` | `51bfa39` | Independent review: merge, nothing live deleted. Reviewer recomputed consumers for 176 removed declarations and 36 un-exports, compared all 96 surviving API bodies with the base, checked the lockfile entry by entry (10 packages removed, no retained version changed) and ran the print reference (all 7 match). After merge: tsc 0, `check:deps` 0 new, 195 files and 2,064 tests pass. `984a6fc` does not compile alone; `0b5787b` repairs it. The coordinator checkout's `node_modules` still holds the removed packages; not reinstalled because the owner's dev server runs from it. Stale links to old `lib/` paths remain in older documents and one backend test comment. |
| Checker: `platform` neutral | coordinator | `frontend/scripts/check-dependency-direction.mjs` | `2f4c6a2` | direct | One line. Checker tests pass, baseline unchanged. |
| F2 area: Planner | `sr/m3-f2-planner` | `lib/sessionPlanner.ts` (removed), `features/decksupervisor/SessionPlanning/planner/` (new), `docs/swimming-rebuild/frontend/f2-areas/planner.md` | `1e48359`, `d6c0ddb` | `2f1551c` | Pure move, checked by the coordinator: old file and the seven new modules are identical line for line with imports excluded; tests changed in import paths only. Not split: the 656-line planner hook and the large panels, because no test pins hook order or callback identity. |
| F2 area: Results | `sr/m3-f2-results` | `features/results/`, `docs/swimming-rebuild/frontend/f2-areas/results.md` | 4 commits, `27b4387` to `87cf06f` | `4c748fc` | Diff read by the coordinator: four whole declarations moved by exact text, 25 un-exports, one new test for the phone layout query. The closure-heavy parts of the view (attendance queue, marking, print jobs) were not split; they share about 20 state values and wait for F3 to F5. After merge: tsc 0, `check:deps` 0 new, Results and platform tests pass. Full-suite runs in the worker's tree each hit one load-sensitive timeout in a different file; each passed alone. |
| M5-10 follow-up | `sr/m5-private-workspace` | tests, test fakes, README | `0597f5b`, `cf700a2` | `f41bafe` | Tests for the four untested defensive paths; each fails with its fault planted. 204 library tests. |
| F2 area: Print | `sr/m3-f2-print` | `features/decksupervisor/Print/`, `docs/swimming-rebuild/frontend/f2-areas/print.md` | 5 commits, `59b6f27` to `90baec1` | `7f5fd8d` | Hook diff read by the coordinator: constants and clamps moved by exact text, two closures that touched no hook state moved to module level, payload module became a barrel over four files. The print hook was not split. After merge: tsc 0, Print and workflow tests pass (409), print reference all 7 targets match with the expected 46 historical failures. |
| F2 area: session forms, Requests, Rosters, Schematic | `sr/m3-f2-rosters` | `session-management/`, `Requests/`, `Rosters/`, `Schematic/`, `docs/swimming-rebuild/frontend/f2-areas/rosters.md` | 14 commits, `657227d` to `60d7057` | `344f278` | Pure move, checked by the coordinator with a script: every production line removed reappears in a new file; only barrel re-exports are new. 20 characterization tests added. The four large hooks were not decomposed; no test renders the real manage-session form. After merge: tsc 0, `check:deps` 0 new, 215 tests in the affected folders pass. Load-independent flake found: `DeviceExport/services/exportPackage.test.ts` matches a privacy pattern inside a random ID. |
| F2 area: StaffNotes, Team, remaining DeckSupervisor folders | `sr/m3-f2-staff` | `StaffNotes/`, `Team/`, `DeviceExport/`, `FullTimerTools/`, `ReportCards/`, `masterlist/`, `docs/swimming-rebuild/frontend/f2-areas/staff-team.md` | 10 commits, `94642e8` to `04537bd`; follow-up `c9c49f5`, `7ac7aeb`, `daaf9bb` | `1979d27`, follow-up `7ae6775` | Not a pure move: inline mappers became module functions and three components were split. Independent review: merge, equal expression by expression and as normalised JSX, snapshot passes against the unsplit code. 26 planted faults, 15 uncaught, all gaps older than the refactor; the follow-up adds tests so 13 of them now fail (the two list-key faults stay invisible to the DOM). `exportPackage.test.ts` made deterministic: its `555-` pattern matched random IDs about once per thousand. |
| F2 area: Instructor | `sr/m3-f2-instructor` | `features/instructor/LessonPlans/LessonEditor/`, `docs/swimming-rebuild/frontend/f2-areas/instructor.md` | 5 commits, `e30d9bb` to `18600ad` | `d054699` | Checked by the coordinator with a script: one removed line does not reappear (`rows.length` became a `rowCount` prop); the four new components hold no hooks. Gap left open: no test for the drag handle disabled with one row. |

### Reviews returned, fixes in progress

- **Foundation schema, second security pass at `d9f7051`:** sound. All earlier findings fixed; about 190 new probes found no new hole; ten reverted fixes each failed a named test. Remaining and sent back: recovery-grant cap counted only pending grants, truncate not blocked on three appointment tables, build lock released when the runner is killed. The author also amends `schema-contract.md`. Coordinator decisions: any active part-time staff member may be added to a regular list citywide; a programmer who did not appoint a supervisor cannot see or revoke the designation, the central admin does (D22).
- **Framework qualification, review at `48556d2`:** merge with fixes. Code behaved as claimed. Four document claims did not hold: the legacy binary is affected by the module file change (x/crypto, x/net, x/text, gonum versions; output shown byte-identical for five spreadsheet inputs); a shared-state test proved nothing because its share returned 400; a planted path-parameter fault was not caught by the candidate's own tests; a CORS claim was overstated. Also: log redaction missed paths with a space, `CANDIDATE_LEGACY` failed open on a typo. A new worker is fixing these on the same branch. The reviewer could not get a clean full candidate contract run while another agent's suites loaded the machine; every failure was the known port race and passed alone.
- A full frontend unit run on the review branch is owed after the area merges, at a quiet moment.
- **Foundation schema merged at `9eff77b`** (branch tip `491118d`, 16 commits from `c3fa4ca`). Final round fixed the recovery-grant cap, truncate guards, the build lock for a killed runner, staff row locks and the prefix guard, and amended `schema-contract.md` (new section 15, decisions U26 and U27). On the review branch the schema suite passes: 13 migrations, 669 checks, 43 negative controls. Unverified: hosted Supabase behaviour (triggers on its `auth.users`, owner bypassing row-level security, PostgREST exposure).
- **M5-3 schedule and coverage schema started** on `sr/m5-schedule-schema` (migrations 0100 to 0199). M5-4, M5-5 and M5-6 follow once it merges.

### Milestone 4 after the framework qualification

| Task | Branch | Worker commits | Merge | Notes |
| --- | --- | --- | --- | --- |
| B3 framework qualification | `sr/m4-b3-qualify` | `55457d8` to `48556d2`, review fixes `d26f3c7` to `d659d99` | `7102245` | Independent review: code as claimed; fixed afterwards: a probe gap (path-parameter case), four overstated document claims, log redaction for paths with spaces, `CANDIDATE_LEGACY` failing open. Adds the framework to `go.mod`; four libraries the legacy binary links change version. After merge: build, vet and all 23 Go test packages pass. Adoption in production is an owner decision; conditions 1 to 10 are in the document. |
| Test robustness | `sr/m4-test-robustness` | `04e8291`, `d93aacc`, `ea30969` | `e4d05b8` | Test files only. Root cause of `unexpected upstream call: GET /api/health`: the harness released a port and probed it before the child owned it. Ports now below the ephemeral range, probe waits for socket ownership. The worker had no clean proof run because it and the B3 work loaded the machine and hit each other. |
| Coordinator proof runs at `e4d05b8` | | | | Full contract suite, enforce mode, single pass, zero failures: `CONTRACT_TARGET=external-current` 186 s; `CONTRACT_TARGET=candidate` (framework owns all 100 routes) 238 s. |
| B4 port by family | `sr/m4-b4-port` | `7f420e6`, `98b87d6`, `7677cc5` | `6f37731` | Contract suite, enforce mode, at each of seven cumulative ownership increments (framework owns 1, 9, 36, 57, 72, 85, 100 routes): 4,141 pass, 0 fail each. Two-binary run: 0 failures. Browser, links and tablet round-trip gates on legacy and on the candidate: exit 0, identical output. No difference found between the stacks. Raw-writer workaround no longer needed but kept. Shutdown: legacy drops an in-flight request, the candidate drains up to 20 s. Coordinator after merge: build, vet, all Go test packages pass; tablet round-trip and browser gates on the candidate exit 0; RLS suite passes. Not covered: gates on partial increments, Docker, Fly kill timeout (unset in `fly.toml`), vulnerability scan. |
| B5 local rehearsal | `sr/m4-b5-rehearsal` | `c49ec47`, `17e0219`, `7d14527`, `acdd928` | merged | `bash scripts/release-rehearsal.sh`: swap legacy to candidate and back; durable work and sessions survive, planner rooms and device-share codes are lost with the documented 404; four uncertain-write cases reconciled by reading first; four stop-condition drills each ran the rollback path; six gates pass; images built with rootless podman (Docker socket not accessible) and removed. Coordinator run on the review branch without gates: 53 pass, 0 fail. Findings for the real release: the candidate has no request metrics; health is liveness only; a provider outage on sign-in returns 401; `scripts/deploy-fly.sh` cannot deploy the candidate as written; only the lesson-plan save is known safe to replay; legacy exits 0 on a bind failure. Not run: Fly kill signal and timeout, recovery cookie across a swap, everything hosted, vulnerability scan. |

Coordinator mistake, no damage: a cleanup `pkill -f` with a worktree name as the pattern also matched and killed the coordinator's own shell command before it merged anything. The merge was rerun without it. No other process matched.

### F2 closed at `7ae6775`

All six areas merged. On the review branch at `d054699`, before the test-only follow-up: tsc 0, `check:deps` 0 new and 0 disappeared, 211 files and 2,316 tests pass in one full run, build 49 assets, print reference all 7 targets match. After the follow-up: tsc 0, the three touched folders pass (112 tests).

Not split in F2, left for F3 to F5 because no test pins hook order, callback identity or effect timing: the planner hook and panels, the Results view (attendance queue, marking, print jobs), the print hook, the manage-session, new-session, Rosters and Requests hooks, the two staff-notes hooks, the lesson editor hook.

- **F3 Redux started** on `sr/m3-f3-redux`: store factory, neutral `state/`, one empty API slice, one-way bridge from existing setters, generation on identity change, privacy marker tests. One worker, since it edits the app entry point and shared test helpers.
- **M5-8 identity-only rehearsal started** on `sr/m5-identity-rehearsal`.

### Milestone 5 after the foundation

| Task | Branch | Worker commits | Merge | Notes |
| --- | --- | --- | --- | --- |
| M5-8 identity-only rehearsal | `sr/m5-identity-rehearsal` | `6130289` to `ad377b4` | `db03925` | New files only: `scripts/identity-rehearsal.sh`, `backend/rehearsal/`, legacy fixtures. Interrupted import (including a real kill) converges; replays change nothing; same-name pair linked by id only; former Team owner ends as Instructor only; old database byte-identical and refuses writes while paused. 44 nothing-inherited checks are SKIPPED, not passed, until later tables exist. Go-dependent rejections (old browser data, old tablet grants) deferred to Milestone 7. Found three importer defects. |
| Importer fixes | `sr/m5-importer-fixes` | `0ed94fe`, `62cc5f5`, `c37cd31` | `304a26d` | Coordinator decisions: every existing Auth account, including banned and unconfirmed ones, gets a profile and the single Instructor role through a separate `service_role` import step, and a run cannot finish without it; a replayed duplicate row answers with its open hold and writes nothing; a run with the same digest resumes, a different digest is refused while one is open, and a run can be abandoned explicitly. Coordinator ran both on the branch: schema suite 721 checks and 48 controls, rehearsal 89 pass, 0 findings, 44 skipped, 8 of 8 controls caught. The worker did not run the new tests against the old code. |
| M5-3 schedule and coverage schema | `sr/m5-schedule-schema` at `38684ef`, in security review | 11 commits from `217a060` | | 12 tables, 20 RPCs, 24 negative controls, 11 deviations. Suite green only on a scratch copy with three foundation test edits (exact catalog lists, an account-parameter allow-list, runner lines for its controls and concurrency script). Order chosen: importer fixes first (done), then the coordinator integrates the catalog edits when the review is back. |

- **Schedule schema, security review at `38684ef`:** sound with fixes. Must-fix: (A, B) a shift is keyed by place and time only, so a designated supervisor could attach to another supervisor's shift, or hand it to a substitute, and open that session's tools; (C) replacing a session's supervisor left the old one's access; (D) the owner view of public session fields leaked invisible rows through failing caller expressions. Coordinator decisions sent with the fixes: coverage ends at once when its arranger stops holding the duty; schematics accept an allow-list of keys only; a session is archived, never deleted. The author also merges the review branch and applies the foundation catalog edits.
- The untracked `presentation/` folder in the tablet checkout is dated 20 November 2026 and predates this work.

## Merges on 14 December 2026, morning

| Step | Branch | Reviewed tip | Result |
| --- | --- | --- | --- |
| M5-3 schedule and coverage schema | `sr/m5-schedule-schema` | `802f199` | Merge `436faeb`. Two independent security reviews and three fix rounds. Coordinator on the real tree: schema suite 1,580 checks, 0 failed, twice; identity rehearsal passed (101 pass, 32 skipped for later blocks). |
| F3 Redux | `sr/m3-f3-redux` | `14a42ba` | Merge `b705f91`. Independent review: no behaviour change, nothing private in the store; eight should-fix items done. Coordinator: tsc 0; check:deps 0 new, 0 disappeared; 223 files, 2,431 tests, one failure in `Results.sync.characterization` under load from four starting agents, which passed alone three times (67 of 67); build 49 assets; print reference matches. |

Coordinator decisions:

- Coverage requires a live holder: a substitute's access ends when the duty's holder loses the duty, the designation expires, or the arranger's account is banned or unconfirmed. Coverage a manager offered for a vacant duty is exempt. A request row can read accepted while no access exists; only the predicates are authoritative.
- A schematic space id is a lower-case UUID. Sessions, classes, roster entries, schematics and lesson plans are never deleted.
- Owner decision needed: lesson plans keep bounded free text, so a participant's name can be typed into one. The database refuses email-like and phone-like text only.
- The Go authorization work (M5-9) keeps legacy behaviour byte-identical by default; origin checks, session limits (idle 10 minutes, absolute 12 hours, configurable) and new endpoints are active only in a new-schema mode chosen at start-up.
- The F3 branch holds one empty commit titled `wip` (`43822ff`), made by mistake by the worker. It is kept because history is not rewritten.
- The coordinator ran an additive `npm install` in the main checkout so the owner's dev server can resolve the two new Redux packages after the merge. No clean reinstall.
- `Results.sync.characterization` joins the list of load-sensitive test files.
- A usage limit stopped four workers minutes after launch (M5-4, M5-5, M5-6, M5-9) with no commits; all four were resumed after the reset.


## In review on 14 December 2026

| Step | Branch | Tip reviewed | Review result | State |
| --- | --- | --- | --- | --- |
| M5-9 Go authorization core | `sr/m5-go-authz` | `d6426de` | Merge with fixes. Default mode untouched; origin guard held against every variant tried; all database calls run as the user. Must-fix: idle limit defeated by background traffic (health, planner-share polling, failed requests counted as activity); no rate limit on account lookup. Planted-fault run not completed by the reviewer. | Fix round with the author, who also runs the fault harness. |
| M5-5 results and tablet schema | `sr/m5-results-schema` | `7ddd6b2` | Sound with fixes, no must-fix. A grant minted by a covering supervisor could work again under a later coverage; unbounded stored receipts and history; free-text source ids; automatic revocations not audited. | Fix round with the author. |
| M5-4 content, reports and totals schema | `sr/m5-content-schema` | `6e27d66` | Sound with fixes. Must-fix: client-computed match keys allow an unsalted hash of a name; `register_enrolments` cannot take 200 keys. Three contract tables not built. | Fix round with the author, including the three tables. |
| M5-6 short-lived data schema | `sr/m5-shortlived-schema` | `46e3e95` | Review running. | |
| F4 pilot query | `sr/m3-f4-pilot` | `5a9363c` | Merge with fixes. Every behaviour change is licensed by the plan. Must-fix: production path not pinned for the request and for local snapshots; failure text can outlive its view. | Fix round with the author. |

Coordinator decisions:

- Enrolment match keys: `register_enrolments` becomes callable by the service role only, with the acting account passed in and its live authority checked inside. The Go API stores an HMAC over session, class and client key with a secret held outside the database, so the database alone cannot reverse or correlate keys. Alias uniqueness is per class.
- Report deletion (contract U9): the author within 24 hours while holding the supervisor tools, or the session's manager at any time. Hard delete with an ids-only audit row. Only the author edits.
- The content block also builds `print_baselines`, `print_updates` and `session_notes`, which the contract assigns to it.
- Level edits are limited to 40 characters of a narrow character set; group labels to 60 characters.
- Results: a grant minted under coverage is bound to that coverage request. A responsible supervisor keeps read-only access to results of an archived session.
- Account lookup is limited to 10 per minute and 60 per hour per account, in process, configurable.
- Session expiry makes a best-effort provider logout so the refresh token stops working.
- After the content and results blocks merge, a unification step makes `curriculum_versions` and `enrolments` the single model, as the contract says, and removes the duplicate `result_curriculum` seed and second alias store.

Owner decisions added:

- `result_aliases.match_key` and the print `roster_hash` are unsalted hashes derived from names and phone numbers, carried over from the old system and the tablet contract.
- Raw 32-byte keys in the short-lived block, readable by the key custodian role, the migration owner and backups.
- Retention for results receipts and history: nothing is ever deleted.
- Free text in report answers, group labels and lesson plans can hold a participant's name.

## Merges on 14 December 2026, afternoon

| Step | Branch | Tip | Merge | Verified on the review branch |
| --- | --- | --- | --- | --- |
| F4 pilot query (print-update metadata) | `sr/m3-f4-pilot` | `ce5b074` | `2b4ce06` | Type check clean; dependency check 0 new, 0 disappeared; 229 files, 2,533 tests pass; build 49 assets; print reference matches on all 7 targets. |
| M5-9 Go authorization core | `sr/m5-go-authz` | `2c75b60` | `938d516` | Format, build and vet clean; all 28 Go test packages pass twice, including the contract suite in default mode; no contract file changed. Reviewer's 21 planted faults each caught by a named test (author's run). |
| M5-4 content, reports and totals schema | `sr/m5-content-schema` | `a328193` | `759b73c`, shared files `acad392` | Schema suite 2,336 checks, 0 failed; identity rehearsal passed (119 pass, 14 skipped). Second review: no must-fix; four should-fix items done in a last round. |

Still in review: results schema at `36b73d5` and short-lived schema at `050b5b2`, both in a second security review after their fix rounds. F5 is running on resources 1 to 3 (teams and account; sessions and schematics; instructor).

Coordinator decisions:

- F4 item 6 accepted: a store that names a different session still waits, and does not fall back to the original read.
- Roster key re-issue is idempotent (same key, same deadline). Loss of authority revokes a roster key for good; pending-edit keys are unchanged.
- A session's manager may delete any session note, including in an archived session. Only the author edits.
- Print baseline class details must equal the class row where the class holds the same fact.
- New-mode sign-in answers every refusal with one fixed code, and sign-up answers an existing address like a new one. An unconfirmed user therefore sees the wrong-password message.
- Schema blocks edit their own unmerged migrations in place during review; nothing merged is edited.

Owner decisions added:

- A results grant minted by a regular supervisor works again if the designation expires and is later renewed.
- Session-wide results bounds (2,000 stored rejections, 5,000 conflicts) can be exhausted by one tablet.
- A course code longer than about 48 characters is refused by the results registry, while the website allows up to 1,000.
- With provider auto-confirm, sign-up still distinguishes a new address from an existing one.
- If the provider logout on expiry fails, the refresh token stays valid until its own lifetime ends.
- The account lookup limiter is per process: it resets on restart and is not shared across instances.

## Merges on 14 December 2026, later (prior to pickup)

Recorded from git history at pickup (`bb63ee5`):

| Step | Branch | Tip | Merge | Notes |
| --- | --- | --- | --- | --- |
| F5 resource 1 (teams, invites, account) | `sr/m3-f5-teams` | `aab80a5` | `7f57474` | `accountLoader.ts`, `account.ts`, `teams.ts`, `accountCapabilities.ts`; capability booleans in Redux `auth.capabilities`, all names/emails/teams outside Redux. |
| M5-5 results and tablet schema (0300–0399) | `sr/m5-results-schema` | `3871905`; follow-up `96b68e0` | `9ff0176`; follow-up `bb63ee5` | Two independent security reviews; `t01_10_catalog.sql` 224 -> 248 functions, `t03_50_access_matrix.sql` 32 -> 36 triggers, `result_curriculum` added to `backend/rehearsal/checks.py` reference list, `t04_upgrade.sh` bounded to `0200..0299` (`164ccd1`). Deterministic overlap fixture added in `96b68e0` -> `bb63ee5`. |
| F5 resource 2 (sessions, lists, sharing, schematics) | `sr/m3-f5-sessions` | `c6ff52d` | `f6f9840` | `sessionsLoader.ts`, `sessionsScope.ts`, `schematicsLoader.ts`; all personal/instructor data outside Redux, `SupersededReadError` on identity sweep. |
| F5 resource 3 (instructor classes, lesson plans, print) | `sr/m3-f5-instructor` | `21667d3` | `0edb094` | `instructorReads.ts` outside Redux, `lessonPlanCache` cleared on identity change; nothing of the resource in Redux. |

## Resumed pickup and Phase 1 closeout, 14 December 2026 (from `bb63ee5`)

Picked up from `bb63ee5` on `swimming-rebuild`. The legacy `.swimming-worktrees/` directories beside the repository remain untouched; new parallel F5 worker tasks ran in isolated `Workspace: "share"` subagent worktrees (`sr/m3-f5-csv-complete`, `sr/m3-f5-notes-complete`) and were integrated with `git merge --no-ff`.

| Step | Branch | Tip | Merge / Commit | Verified on `swimming-rebuild` |
| --- | --- | --- | --- | --- |
| M5-6 short-lived data schema (0400–0499) | `sr/m5-shortlived-schema` | `8198b59` | `aa62bb3` | Resolved `backend/migrations/README.md` conflict preserving M5-4, M5-5 and M5-6 sections; integrated `shared-files.patch` (`t01_10_catalog.sql` 248 -> 285 functions + 14 `handoffs` column grants + 37 functions, `t01_60_review_fixes.sql`, `t03_10_sessions_classes.sql`, `t03_15_schedule_tables.sql`, `t03_50_access_matrix.sql` 36 -> 42 triggers, `scripts/test-schema.sh`). `bash scripts/test-schema.sh`: 41 migration files, 40 test files, 3,660 checks passed, 0 failed (671 s). `bash scripts/identity-rehearsal.sh`: `PASS=134 FAIL=0 SKIPPED=0 FINDING=0 CONTROLS_OK=8 CONTROLS_BAD=0`. |
| F5 resource 7 (Planner) | `sr/m3-f5-planner` | `8bcfe11` | `385f51f` | Independent read-only review: Approve (no must-fix defects). `startRoomPoll` extracted to `state/api/planning/plannerRoom.ts`; Part B rows 1 & 4 (generations, same-version ordering) implemented; rows 2, 3 & 6 remain deferred for dedicated follow-up commits because existing F0 characterization tests pin those defects. |
| F5 resource 6 (Results) | `sr/m3-f5-results` | `561a3b6` | `ef78366`; fix `e3e6b9c` | Independent read-only review found 0 privacy defects and 2 localized correctness defects fixed in `e3e6b9c`: `ResultsReadGuard.isLatest(ticket)` prevents superseded/identity-swept loads from leaking stale errors or clearing `busy` early, and `setPrintFor` narrows/closes revoked `batch` print modals so the page cannot stay `inert` (3 new tests in `Results.guards.test.tsx`, 2 assertions in `resultsReads.test.ts`). |
| F5 resource 5 (CSV, custom rosters, Device Export) | `sr/m3-f5-csv-complete` | `815dddf` | `7ab7b1d` | Independent read-only review: Approve. `state/api/{csvAnalysis,customRosters,deviceExport}.ts` keep all payloads/files/tokens outside Redux (`baseApi.ts` untouched); `CsvImportFlowContext` aborts/resets on identity switch and invalidates `PrintUpdateMetadata` on `trackUploadedRosters`; `DeviceExport` unmounts and closes active shares on identity/session change; 11 planted faults verified in worker report. |
| F5 resource 4 (Notes, reports, assignments, roster edits, totals) | `sr/m3-f5-notes-complete` | `41192e3` | `0cbadb5` | Independent read-only review after follow-up commit `41192e3`: Approve. Salvaged and fixed the 9 draft files from `.swimming-worktrees/m3-f5-notes`; `state/api/{notes,reports,rosterEdits,rosterEditsAssignments,totals}.ts` reuse `sessionsLoader.ts` + `identityCleanup` outside Redux (`baseApi.ts` untouched); `StaffEntriesTransport` separates guest storage and signed-in transport; follow-up `41192e3` added `[generation]` reset of `useRosterEdits` save state/queues/timers, synchronous `withActiveRosterEditsReader` restore, and `Requests.logic.ts` `assignmentSaving` guards; 9 planted faults documented in `docs/swimming-rebuild/frontend/f5-notes.md`. |

### Integrated verification after Phase 1 merges (`0cbadb5`)

- `cd frontend && ./node_modules/.bin/tsc --noEmit`: 0 errors.
- `cd frontend && npm run check:deps`: exit 0 (`741` files, `2,969` resolved edges, 0 new violations, 0 disappeared).
- `cd frontend && npm run test:run -- --maxWorkers=4`: `272` files passed, `2,921` passed and `5` skipped (`rec-tablet` sibling hidden inside sandbox). Reran the 3 `rec-tablet`-dependent files (`completedAttendance.audit.test.ts`, `translate.test.ts`, `lessonSkills.test.ts`) outside sandbox: `3` files, `62` passed, `0` skipped (all `2,926` tests passing, `0` skipped).
- `cd frontend && npm run build`: succeeded (`39` JS chunks, `49` dist assets; main chunk `1,737.84 kB`).
- `cd frontend && npm run test:print-reference` (outside sandbox for Chromium): exit 0, all 7 targets match (`attendance` 23 docs with preserved 46 historical failures, `paired` 1, `odd` 1, `covers` 1, `marking-all` 7, `completed-all` 23, `lesson` 8).


## Recovery from cb1e7be on 14 December 2026

The planner fixes for rows 2, 3 and 6 were already merged at `56c5ca2`. The two browser fixture fixes were also on the review branch. The old Notes and short-lived schema worktrees still contain drafts from earlier integrations. Their files were left in place.

| Work | Local history | Evidence |
| --- | --- | --- |
| M5-11 QA | `c9773a7` and `f16d689`, merged at `2dd56c2` | Recovered the QA branch. Check ports before starting the stack, clear sign-up cookies before testing sign-in, change an actual signature byte and assert the specific Instructor screen. This exposed the old account-type check. |
| M5-7 database | `8fca4f0`, merged at `3498537`, with test fixture correction `90331b0` | Recovered the policy finisher's uncommitted files. Migration 0500 seeds the website from the frozen tablet curriculum. Migration 0900 records the public table matrix and audits policy, privileges, definer exposure and migration order. The default function privilege change also applies to test schemas. The content concurrency barrier needs explicit execution by the authenticated and service test roles. |
| First linked Instructor | `01b04d9`, merged at `1764226`, then `902c2ee` and `624b5a1` | In version 2, R014 and R015 intersect the caller's own active schedule entries with active classes and unarchived session fields. Only capability booleans enter Redux. The old service keeps its account-type behavior. The Account form also restores preferred_location on reload. |

Run `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-auth.mjs` with local PostgreSQL, Chromium, Go and the installed frontend dependencies. This creates synthetic accounts, appoints a programmer and supervisor and sets up two classes through the supervisor's database RPCs. At the database, Go API and browser, a standalone Instructor sees only the linked class. The programmer sees no classes through the personal Instructor endpoint. Unlinking removes access on the next request and the deep link shows the session chooser on reload. The test also verifies profile persistence, origin checks, revocation of a designation and rejection of a tampered session. It does not exercise a scheduling UI or automatic eviction in an already open tab.

### Verification

- The frontend type check, dependency baseline (zero new or disappeared), 272 files with 2,930 passing tests and production build passed. The final account changes passed a further 12 targeted tests and the new-schema Chromium journey. Both curriculum generators left an identical file inventory and hashes in a disposable archive of `cb1e7be` with the tablet sibling.
- Go build, vet and 28 test packages passed. The fake Auth self-test passed all 178 checks. Legacy RLS and migration rollback passed.
- Device Export and Activity Library passed. Instructor, links and tablet Results journeys passed on the legacy and framework stacks. The first candidate Results run timed out waiting for the Attendance and results heading after the live tablet check passed. An isolated repeat passed without changing the test or timeout. The cause is unconfirmed.
- Two identity rehearsals after merging the migrations each passed 134 checks and eight controls with zero skips. Early runs on the uncommitted recovery copies failed the clean-migrations precondition. It was preserved.
- The first integrated schema run revealed that the test-only content race barrier was no longer executable after the policy seal. PostgreSQL logged a permission denial on gate(). With the explicit test grant, all 35 content race checks passed.
- The clean schema rerun without negative controls passed 5,572 checks across 43 migrations and 42 test files. The complete integrated command had already run the content races before the fix landed, so its final summary still records that one failed group. The separate rerun covered all 35 races and 126 content negative controls. The other groups passed in the integrated run, including the 2,406 persona matrix assertions and all 14 policy controls.
- The handoff concurrency harness now counts a missing lock wait as a failure and stops polling when the queued client exits. All 83 short-lived controls and 50 concurrency checks passed, including the simultaneous claims and revocation checks.
- All seven print targets matched the frozen reference. The historical attendance comparison retained its expected 46 differences.

### Remaining scope

Continue the account, Teams and staff screens and the management APIs in A1. R014 and R015 cover the direct-link portion of A2a only. Substitution access, management writes, private workspace integration, the remaining workflow ports and the integrated rollback rehearsal are outstanding. The version 2 gateway and fake Auth are local fixtures. No hosted provider, email delivery or real tablet was exercised. Keep the default compatibility mode in place. Do not roll out this checkpoint. For local rollback, stop the disposable stack and run the old stack against its original database. No new work is copied back.

## Milestone 6, Batch A1 (Modules 1, 2, 3), 14 December 2026

Completed Batch A1 integration on `swimming-rebuild` (coordinator wiring commit `7bc33ac`):

| Step / Module | Branch / Commit | Summary & Test Coverage |
| --- | --- | --- |
| Caller-scoped Teams & account APIs (Modules 1, 2) | `sr/a1-teams-api` (`c8dc345`), merged at `b368e57` | New-mode routes & authz (`teams.go`), `postgrest.py` projections, `authz-qa/teams_test.go`. |
| Scoped staff management & regular lists (Module 3) | `sr/a1-staff-api` (`97163b0`), merged at `f88f786` | `0901_staff_management.sql` (`team_member_names`, `my_pending_team_names`, `staff_lists`, `list_appointments`), `authz/staff.go`, `newmode/staff.go`, `t01_80_staff_management.sql`. |
| Staff management & appointment UI (Module 3) | `sr/a1-staff-ui` (`a9a8a91`), merged at `fea3758` | `features/decksupervisor/Staff/{Staff,Admin,Directory,Controls}.tsx`, `lib/api/staffing/staff.ts`, `Staff.test.tsx`. |
| Coordinator integration, `/staff`, `SwimmingTeams`, E2E QA | `7bc33ac` | `routes.tsx` (`/staff` route + `StaffRoute` gate), `Layout.tsx` capability nav/label, `AuthContext.tsx` & `accountCapabilities.ts`, `SwimmingTeams.tsx` + `SwimmingTeams.test.tsx`, `routes.characterization.test.tsx` (`25` routes + `/staff` access gates), `serverApi.characterization.test.ts` (`lookupTeamAccount`, `staffApi`), `t07_30_team_names.sql`, `gateway.py` team/hold projections, `test-new-schema-auth.mjs` (removed `/api/teams/*` 501 exemption), `test-new-schema-a1.mjs` (UI + API + DB denials, D22 revocation, cross-program Camps isolation). |

### Inventory updates (Batch A1)

| # | Module | New Module / Entry Points | Owner | Tests | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Accounts and profiles | `AuthContext.tsx`, `accountCapabilities.ts`, `shared/pages/{SignIn,Account}`, `newmode/{signin,endpoints}.go` | A1 | `test-new-schema-auth.mjs`, `test-new-schema-a1.mjs`, `authz-qa` | Verified (local fake Auth + new schema) |
| 2 | Teams and invitations | `Team.component.tsx` -> `SwimmingTeams.tsx`, `lib/api/staffing/teams.ts`, `newmode/teams.go`, `authz/teams.go` | A1 | `SwimmingTeams.test.tsx`, `teams_test.go`, `t07_30_team_names.sql`, `test-new-schema-a1.mjs` | Verified (local PG + Go + Chromium) |
| 3 | Staff directory & appointments | `features/decksupervisor/Staff/*` (`/staff`), `lib/api/staffing/staff.ts`, `newmode/staff.go`, `authz/staff.go`, `0901_staff_management.sql` | A1 | `Staff.test.tsx`, `routes.characterization.test.tsx`, `staff_test.go`, `t01_80_staff_management.sql`, `test-new-schema-a1.mjs` | Verified (local PG + Go + Chromium) |

### Verification at `7bc33ac`

- `cd backend && go build ./... && go vet ./... && go test -count=1 ./...`: all packages passed (`authz`, `http`, `newmode`, `authz-qa`, `contract`, etc.).
- `cd frontend && ./node_modules/.bin/tsc --noEmit`: 0 errors.
- `cd frontend && npm run check:deps`: exit 0 (`749` files, `3,003` edges, `0` new, `0` disappeared).
- `cd frontend && npm run test:run -- --maxWorkers=4`: `274` files passed, `2,935` passed, `5` skipped (sandbox `../rec-tablet`); those 3 `rec-tablet`-dependent files (`lessonSkills.test.ts`, `translate.test.ts`, `completedAttendance.audit.test.ts`) ran outside sandbox: `3` files, `62` passed, `0` skipped (`2,940` total passed across the suite, `0` skipped).
- `cd frontend && npm run build`: succeeded (`49` dist assets).
- `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-auth.mjs` (outside sandbox): exit 0.
- `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-a1.mjs` (outside sandbox): exit 0 (Instructor UI/API/DB denials, Central Admin staff/links/holds/programmer scopes, Swimming Programmer directory search/designation/regular lists/Teams/invites, Instructor invite decline/accept/leave without email exposure, Camps cross-program isolation, D22 former-programmer revocation denial + admin revocation).
- `bash scripts/test-schema.sh --skip-negative-controls`: `44` migration files, `44` test files, `5,590` checks passed, `0` failed.

## Milestone 6, Batch A2a (Modules 4, 6, 7, X3), 14 December 2026

Completed Batch A2a on `swimming-rebuild` (API merge `48379f1`, UI merge `4c31062`, E2E QA `724621e`):

| Step / Module | Branch / Commit | Summary & Test Coverage |
| --- | --- | --- |
| Caller-scoped sessions & direct instructor linking APIs (Modules 4, 6) | `sr/a2a-sessions-api` (`fbeac27`, fix `6ead0b5`), merged at `48379f1` | `authz/sessions.go`, `newmode/sessions.go`, `endpoints.go`, `routes.go`, `newmode_test.go` (`120` pairs classified; retired R029/R031 answer `404`), `postgrest.py`, `authz-qa/sessions_test.go`. Independent review caught cross-session `activeCoverageWindow`/`resolveAccess` contamination and missing `centre_name`; fixed in `6ead0b5` via explicit active designation ID matching and session-scoped coverage windows. |
| Capability-driven Dashboard, workspace switching & ManageSessions UI (Modules 4, 6, 7, X3) | `sr/a2a-sessions-ui` (`5f50d6a`, fix `5f8ef40`), merged at `4c31062` | `lib/api/sessions/sessions.ts` (`sessionsApi`), `lib/http/request.ts`, `Dashboard.component.tsx` -> `SwimmingDashboard.tsx`, `ManageSessions.component.tsx` -> `SwimmingManageSessions.tsx`, `swimmingSessions.ts`, `Layout.tsx` + `useCurrentSession.ts` (`enabled: !capabilities`), `Layout.capabilities.test.tsx`, `SwimmingDashboard.test.tsx`, `SwimmingManageSessions.test.tsx`. Independent review caught `access` vs `access_mode` field mismatch and unguarded instructor read; fixed in `5f8ef40` and re-approved. |
| End-to-end A2a QA | `724621e` | `frontend/scripts/schema-qa/test-new-schema-a2a.mjs` (UI + Go API + PG RLS across Plain Instructor, Designated Supervisor, Cedar Swimming Programmer, Cedar Camps Programmer, and Team member). |

### Inventory updates (Batch A2a)

| # | Module | New Module / Entry Points | Owner | Tests | Status |
| --- | --- | --- | --- | --- | --- |
| 4 | Session management | `ManageSessions.component.tsx` -> `SwimmingManageSessions.tsx`, `lib/api/sessions/sessions.ts`, `newmode/sessions.go`, `authz/sessions.go` | A2a | `SwimmingManageSessions.test.tsx`, `sessions_test.go`, `test-new-schema-a2a.mjs` | Verified (local PG + Go + Chromium) |
| 6 | Instructor assignments | `SwimmingManageSessions.tsx` (`InstructorLinkRow`), `sessionsApi.{replaceInstructors,linkInstructor,lookupLinkAccount}`, `newmode/sessions.go` | A2a | `SwimmingManageSessions.test.tsx`, `sessions_test.go`, `test-new-schema-a2a.mjs` | Verified (local PG + Go + Chromium) |
| 7 | Dashboard | `Dashboard.component.tsx` -> `SwimmingDashboard.tsx`, `sessionsApi.mine`, `authz/sessions.go` | A2a | `SwimmingDashboard.test.tsx`, `sessions_test.go`, `test-new-schema-a2a.mjs` | Verified (local PG + Go + Chromium) |
| X3 | Workspace switching & generation | `Dashboard.component.tsx`, `SwimmingDashboard.tsx`, `Layout.tsx` (`enabled: !capabilities`), `InstructorWorkspace` (`key={user.id}`) | A2a | `Layout.capabilities.test.tsx`, `SwimmingDashboard.test.tsx`, `test-new-schema-a2a.mjs` | Verified (local PG + Go + Chromium) |

### Verification at `724621e`

- `cd backend && go build ./... && go vet ./... && go test -count=1 ./...`: all 29 test packages passed (`authz`, `http`, `newmode`, `authz-qa`, `contract`, etc.; default mode & goldens unchanged).
- `cd frontend && ./node_modules/.bin/tsc --noEmit`: 0 errors.
- `cd frontend && npm run check:deps`: exit 0 (`755` files, `3,037` edges, `0` new, `0` disappeared).
- `cd frontend && npm run test:run -- --maxWorkers=4`: `277` files passed, `2,948` passed, `5` skipped (sandbox `../rec-tablet`); those 3 `rec-tablet`-dependent files ran outside sandbox: `3` files, `62` passed, `0` skipped (`2,953` total passed across the suite, `0` skipped).
- `cd frontend && npm run build`: succeeded (`vite build` in `7.11s`).
- `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-a2a.mjs` (outside sandbox): exit 0 (Plain Instructor empty Dashboard & 403/404s; Supervisor session create without Team; instructors & classes; direct exact-email link & immediate unlink; declined Team invite keeps direct link; Team member `select=` ignored & `[]`; Swimming Programmer `oversight`; Camps Programmer denied UI/API/DB; edit + 409 stale revision reload; workspace switch `/` <-> `/instructor`; archive; retired R029/R031 404).
- `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-auth.mjs` (outside sandbox): exit 0.
- `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-a1.mjs` (outside sandbox): exit 0.



## Review recovery from 43af161, 14 December 2026

The A1 and A2a integrations were already committed. The A2a synthetic Chromium, API and database journey passed again on the clean review branch before any integration changes. Four clean, unmerged worktrees remained, with no tracked final review report. The original worktrees and their commits were preserved. Two independent GPT-6.3 Astra reviews considered the API and UI together for each batch. GPT-6.2 Sol handled the implementation changes in isolated worktrees.

| Batch | Recovered API and UI | Review findings to verify |
| --- | --- | --- |
| A2b, module 5 | `642394b`, `7a85265` | Connect navigation in both workspaces. Match coverage and meeting fields. Select the instructor’s own duties. Restrict temporary access by time and distinguish offer details from permission to open work. |
| B3, notes, report builder and X5 | `339f5bb`, `bad8376` | Install production handlers. Align version, revision and draft reads. Refuse stale submissions. Keep late results from crossing sessions. Restrict family templates to applicable sessions. Print one authorized saved report in isolation. |

The two first-pass reviews found blockers in both batches. The first combined database snapshot also exposed two SQL fault tests that could no longer find their target conditions after the submission change. The revised version keeps the targets and locks the template during submission. The repeated content checks caught all 126 planted faults and passed all 35 concurrency checks.

## Current round handoff, 15 December 2026

Local review branch through `5075c7e`. All four recovered worker tips and the print work at `704b092` are ancestors. The combined implementation at `6be1876` includes `470332f` and `1cb7f68`. No hosted changes.

| Batch | Entry points and owners | Evidence and remaining scope |
| --- | --- | --- |
| A2b, module 5 | Supervisor and instructor CoveragePage, instructor session context, coverage and instructor reads. coverage_code committed `079ce8f` and `673cb91`. | Acceptance refreshes the mounted instructor workspace. Mixed assignments lose temporary work at the earliest applicable deadline. The journey checked timed access, replacement, revocation and audit scope. Covered attendance, marks and class printing still depend on C1 and D1. |
| B3, modules 13 and 14 | Staff Notes, reports, session access and dashboard. reports_code committed `6cf6298`. | Instructor and supervisor windows are separate. Scheduled expiry closes the applicable views. Earlier revocation is enforced on the next API request without push to idle tabs. The journey checked note isolation, V1 and V2 publication, stale writes, and fresh saved V1 content in an isolated print frame. Physical output was outside this check. |

journeys added `b4f715e`. A2a, A2b and B3 passed against `4e65556` with these scripts, disposable PostgreSQL, synthetic Auth and Chromium. The frontend suite passed 3,000 tests in 281 files. The subsequent integration correction `9c7be44` removed a stale snake-case fallback and moved two legacy 501 probes off the now-live notes endpoint. Both Go probes and all 10 coverage component tests passed again.

Migration 0904 adds caller-specific coverage windows. The first 47-migration run found a fixture assuming a particular session was first. The corrected positive run passed 5,594 checks in 44 test files including upgrade and replay. Keep the fault-injection results separate from that rerun.

All 393 deliberate fault checks, the concurrency checks and upgrades passed in the initial run. Its only failed file was the fixture above. A single uninterrupted full rerun after correcting the fixture remains outstanding. Final Go build, vet and tests passed, as did TypeScript, dependency checks and the frontend production build with a bundle size warning. Git ancestry and whitespace checks passed.

## B1 and B2 integration, 15 December 2026

The four worker branches were merged locally through `d2a9d2a`. Checkpoint `d9d1d18` preserved 42 modified files and three untracked test files from the interrupted integration. GPT-6.3 Astra reviewed the changes and GPT-6.1 Terra implemented fixes in separate worktrees.

| Scope | Entry points and commits | Verification |
| --- | --- | --- |
| B1, modules 8–10 and 15 | Private workspace, CSV, Rosters, Requests and HandoffPanel. `b2f5464`, `fe1d291`, `63f0052` | Class-scoped handoff keys, matched classes, active scope checks on late imports and claims, local Team cache and guarded session recovery. A consumed handoff requires a new transfer if local saving fails. |
| B2, modules 11–12 and 16–17 | Planner, Schematics, Full Timer tools and Print. `afe061c`, `61ac975`, `ff4503e`, `14b2cb3`, `a5d74af` | Current contact authority on reads and writes, including unchanged polls and explicit clears. Empty creation fields remain valid. Masterlists and Day 1 select authorized private session data or an in-memory roster matching Team and session. |
| Browser and compatibility | `d0ad7c9`, `cad8e97`, `cfefdbb` | The schematic test waits for the active new-schema view. Planner assertions cover restricted reads and contact clears. Account scope accepts PostgreSQL UUID syntax without relaxing work or edit token validation. |

The uninterrupted database rerun passed all 6,133 checks in 47 migrations and 44 test files, including fault injection, upgrades and replay. RLS rollback, device export and activity library checks passed. The three legacy browser journeys passed after the account-ID fix, including instructor links and tablet results after restart. New-schema Auth, A1, A2a, A2b and B3 passed during integration. Go build, vet and the uncached Go suite passed after the planner correction. These checks used disposable local services and synthetic records.

The original B1 browser test opened Rosters without selecting a file. Testing a real synthetic CSV exposed two integration gaps. The shared Swimming session picker now follows the authorized selection in Manage Sessions and targets the same session for editing and archiving (`7983798`, `11a43f1`, `59f16ac`). Handoff lookup and preparation are invalidated when the account, session or lock state changes (`8e816d1`). First writes now request an authorized key directly (`1fe465d`). Missing keys and unauthorized releases both return 403, so waiting for 404 prevented first writes. Reads still require release. The live issuance function reuses existing keys without extending their expiry.

### Integration result through d533c3a

The lock render removes the private roster subtree immediately (`d4c9f7a`). The B1 journey (`972f620`, `4a7fbbf`) selected a real synthetic CSV in Chromium, confirmed enrolment registration, checked API URLs and bodies for the participant, phone and filename, and inspected a local masterlist PDF for the expected participant and phone. Returning to Rosters restored the name, locking removed it immediately and sign-out revoked keys. Ordinary masterlists no longer request an unused schematic (`7a9c27b`). Day 1 still requests the standalone schematic when its cover is disabled (`817a560`).

The full frontend run at `d9e6eda` passed 3,064 tests in 294 files. Auth, A1, A2a, A2b and B3 passed again there. B2 passed with the masterlist change. After the Day 1 correction, 60 print tests, the expanded B1 journey, TypeScript, dependency checks and production build passed. The build retains a large-chunk warning. All three Terra branch tips are ancestors. No hosted operations were performed.

Remaining work includes C1 and C2, D1 and D2, and M7. Verify new-schema schematic covers against the print reference in D1 because they still use the existing layout reader. The ordinary masterlist PDF test does not establish physical output or full print parity. Retain the broader four-import privacy sweep and cross-program acceptance checks for integrated verification. Keep rollout local until the synthetic identity-only cutover and rollback rehearsal and owner approval.

## C1 and C2 working checkpoints, 15 December 2026

Resumed from `2df3569`. The read-only tablet checkout was at `a202064`. The architecture guide had moved source links. After updating those links and regenerating the offline edition, `python3 docs/architecture/build.py --check` passed for ten chapters and 113 sections at `6de1925`.

- A synthetic identity-only switch, interruption, replay and switch-back passed before C1. The legacy server from `6d259dd` built in a separate copy and passed the contract suite, instructor browser, instructor links and tablet restart journey with its own legacy schema. These are baseline results. Old and new systems never shared a database.
- The comparator passed 37 checks. All seven pre-C print targets matched the frozen reference. The historical attendance comparison separately reported the expected 46 differences.
- The first combined C1/C2 check at `f19050d` caught a stale 501 expectation and six lesson editor regressions. The 49-migration snapshot also caught one content fault check whose target assertion had moved. The new count assertion exposed the planted fault before the original assertion ran. The order was corrected for the next run.
- At `0892770`, Go build, vet and the full uncached suite passed. The frontend run had one failure in the expected API export list. C1 follow-up work covers explicit count replacement, booked membership, lock and pending-edit review. C2 browser work covers direct assignment without a Team, custom and library activities, a preset workout and denied access. The rich lesson planning asset is separate from versioned result criteria.

### C integration and D1 checks

| Scope | Local evidence |
| --- | --- |
| C1, modules 18 and 23–25 | `0022237` adds explicit booked membership, totals and forms. `2077853` seeds 21 Swimming maps. `f3e663d` registers booked swimmers from the Rosters screen. `970228c`, `e88a165` and `abb40bb` cover bulk marking, owner recovery and multi-session counts. The browser journey saved attendance, a bulk mark, an outcome and count replacement from a real synthetic file. After the server committed a write but the response was lost, the owner signed in, reviewed the stored operation and retried without changing its revision. |
| C2, modules 19–22 | `d30f0d7`, `f370da9`, `32a1d07`, `8fb1b17`, `91567ec`, `a640fb5` and `1153585`. A linked instructor saved a custom activity, library selection and preset workout and reopened the plan without a Team. Outsider denial and a stale revision were exercised. Valid drafts flush to the original class on editor exit. A save failure after the editor disappears can still leave the user without confirmation. |
| D1, modules 26–28 in progress | `9d03ad2` includes service-only atomic grant issuance and old-token denial checks. `6889785` includes new-schema schedule input and assigned-class printing. This checkpoint does not establish live tablet delivery. |

An immutable snapshot at `4066958` passed the full schema suite with 51 migrations, 47 test files and 6,165 checks. At `11030a7` the frontend passed 3,076 tests, TypeScript, dependency checks and build. Go race tests and three consecutive contract runs passed. Terra addressed Astra's findings about rejected writes and class-restricted workspace keys at `6d47367` and `be076e0`. Generated lesson skills, results curriculum and PDF map seeds reproduced the tracked content in an isolated copy at `e130f61`.

## Verification index for the local review branch

Use the [interface inventory](interface-disposition.md) for the original route and module ownership. The entries below link the decision record to the checks used in this round. They are an index, not a claim that every field or browser has been tested.

| Decisions | Modules | Checks and review findings |
| --- | --- | --- |
| D1, D2, D16, D17, D20 | 4, 6, 7, 29 | `test-new-schema-a2a.mjs`, `test-contextual-help.mjs`, store tests and dependency checks. The help dialog restores keyboard focus and is absent from the planner popout. The shell tests caught that regression. |
| D3, D10, D12–D15, D21–D24 | 1–4, 6, 16, 19–22 | Auth and A1 journeys, staff and appointment database tests, C2 instructor journey. Direct assignment works independently of Team membership. Follow-up `a6fd192` suppresses the exit save when the user explicitly discards a draft. |
| D4, D32 | 13, 14, 19, 25 | B3 publication and isolated print journey, C2 version reads, versioned form map seed and its generator check. Planning skills and Results criteria are separate catalogs. |
| D5–D8, D28–D31 | 8–10, 12, 15, 17, 18, 23–25, 27 | Private workspace tests, B1, B2, C1 supervisor and instructor journeys and the short-lived database suite. The first lock render hides the roster. Late handoff, approval and pending-write callbacks must remain bound to the initiating identity. `28b81a2` also removes an open review on authority loss. |
| D9, D25–D27 | 5–7, 18, 23–28 | A2b, C1 instructor and D1 journeys, coverage and device plan SQL checks. The instructor claim covers one of two classes. The class-sheet popup omits the other class and contact fields. |
| D11, D18, D19 | All saved workflows | Empty database build, upgrades, policy checks, contract tests against both stacks, identity-only rehearsal, release and rollback exercises. The old binary uses the old database. One-use codes do not migrate. |
| D33, D34 | 11, 17, 25, 26 | [Historical review](attendance-review-2894e6a.md), PDF comparator controls and seven reference targets. Compare historical attendance separately. Synthetic browser evidence covers a masterlist, assigned class sheet and version-bound saved report. |
| D8, D11, D27, D31 | 27, 28 | `TestD1TabletRestartRetry` with `REC_TEC_QA_TABLET` pointing to `a202064`, plus the D1 browser journey. A test-only adapter runs in a disposable copy. The browser pairs with a waiting HTTP client. The separate tablet test exercises the pinned Go code, a dropped response, SQLite reopen and a retry. |

### Device, help and rollback work

- Typed tablet packages and one-use approval were integrated through `728ba2d`, `58e28c8` and `6c9829e`. The service validates scope and payload before releasing a grant. The tablet accepts a six-digit code and a configurable server address. The address carries an independent temporary credential. A configured path may remain on the tablet after consumption. The path alone must never grant access to Results. Do not log or publish the live address. Deployment requires proxy redaction, shared throttling and routing that preserves the short-lived approval state across instances.
- The package preview and delivery work through `32a61cc` selects assigned swimmers and lesson content. The instructor class-sheet and account-switch browser proof is in `e84cf3b`. Route-specific guidance arrived in `f85b58d`. The standalone context-help browser test uses the legacy fixture, including keyboard navigation and a 390-pixel viewport.
- The local release run on `fc34817` exercised both stacks and six browser and tablet gates. It omitted container images, hosted shutdown configuration and candidate route metrics. The rollback rehearsal on `601ff46` recorded three coverage requests, one handoff, 63 operation receipts and 62 result records. After writers stopped, both snapshots were unchanged. The new service rejected the old session. The old browser required a fresh sign-in to reopen the selected class and saved lesson. Identity checks passed 134 assertions and detected eight deliberate faults. The template seed comparison uses a pristine new database.
- The first concurrent race and database run at `098be2b` encountered exhausted temporary storage during the multipart probe and a PostgreSQL recovery event. Those attempts are failures. Subsequent runs use a disk-backed scratch area for Go and preserve the same test sizes and assertions.

### Final review and branch cleanup, 15 December 2026

- Terra implemented the changes. Astra reviewed privacy, access, printing and the tablet contract. The previous interrupted database and race attempts were superseded by passing runs. At `7c99272` the schema run passed 6,192 checks across 55 migration files and 49 test files, including the negative controls.
- The combined run on `9fa7153` passed all eleven new-schema journeys from authentication through D1. It also exposed eight failures in two React print test files and a separate Activity Library browser timeout. The test fixtures lacked context provided by the running application. The print fixtures were updated in `c2723d2`.
- Instructor printing now checks the approved session form and mapping before printing (`842e1b4`). Class and week changes immediately invalidate the old marking preview (`a56f83c`). The assigned instructor browser journey printed an authorized Splash 1 card, marking sheet and combined sheet. These are synthetic Chromium checks. Physical printers and other browser engines were not exercised.
- The import and sharing review found malformed quoting could move names into schedule columns. `c79f67b` rejects bad quotes and row widths before mapping and invalidates late planner responses on lock. Astra then found that the next planner share could inherit allowed accounts. `810a6e4` clears those recipients on lock and identity change. Astra rechecked both fixes.
- Branch-only cleanup removed the unreferenced Flask application and empty root npm lock in `58f831e`. The real frontend lock remains. The populated nested Git checkout at `old_app/frontend` was left intact. The standalone schematic CLI, historical SQL, legacy service and rollback fixtures, print references and source assets remain. No other branch or hosted resource was targeted.

### Integrated local handoff · 94ea9b8

All checks below ran from detached copies of the same revision. The subsequent log entry changes documentation only. `837a32c` repaired the isolated Activity Library workspace fixture. `f8d406e` removed the unused macOS server binary, three unrouted CSV handlers and their exclusive parser. Active CSV analysis retains its matching and counting helpers. The retired endpoints still have 404 contract checks.

| Area | Evidence |
| --- | --- |
| Database | `bash scripts/test-rls.sh` and `bash scripts/test-schema.sh` passed. The latter uses `scripts/db-build.sh` with a disposable cluster. 55 migration files, 49 test files, 6,192 checks, zero failures, including upgrades, replay, concurrency and deliberate faults. |
| Backend | From backend, `go build ./...`, `go vet ./...`, `go test -count=1 ./...`, `go test -race -count=1 ./...`, `go test -count=3 ./tests/contract` passed with REC_TEC_QA_TABLET pointing to the pinned checkout. |
| Frontend | TypeScript, dependency direction, 3,112 tests in 309 files and production build passed. Device export and desktop/mobile activity checks passed. Both curriculum generators produced a clean diff. The form seed check and offline architecture check passed (10 chapters and 113 searchable sections). |
| Browser | All twelve `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-*.mjs` journeys run individually passed, including instructor-only access, tablet pairing and privacy imports. Contextual help passed at 1440 and 390 pixels under the legacy fixture. |
| Rollback | `bash scripts/rollback-rehearsal.sh` passed, including `bash scripts/identity-rehearsal.sh` with 134 passes and eight effective fault controls. Stop old writers, snapshot and switch to isolated new services. Pause new writes and account for three coverage requests, one encrypted handoff, 63 unique operation receipts and 62 result records. Restore the previous binary and configuration against the previous database, reauthenticate and confirm the selected lesson. Both paused snapshots stayed unchanged. Keep new work separate for reconciliation. |

The 106 local sr branches are ancestors of the integration. The older m3-f5-notes drafts and m5-shortlived-schema working diff remain in their respective checkouts. Their accepted changes were already integrated via `0cbadb5` and `aa62bb3`. The tablet's existing presentation directory remains untouched.

- PDF verification passed all 37 comparator controls and two consecutive `npm run test:print-reference` runs from frontend. Each matched all seven reference targets. The separate historical attendance comparison reproduced 46 expected differences in each run. See [attendance review](attendance-review-2894e6a.md).
- `bash scripts/release-rehearsal.sh --no-images` passed four failure drills and all six browser, link and tablet gates across legacy and candidate. Health alone missed a broken provider setting. Keep synthetic sign-in in the release checks.
- [Rollout decisions](../architecture/delivery.md#decisions-for-rollout) remain separate. Container images, Fly shutdown behavior, candidate route metrics, hosted identity and real email, recovery-key compatibility, production routing, live account reconciliation and old frontend printing during rollback were not verified. Before rollout, check proxy log redaction and routing or shared enforcement for process-local tablet approval limits. Roster and schedule revisions are not atomically bound to count saves. Unsaved modal edits before the first Results save attempt are outside pending-write recovery.
- Owner review candidates left in place include the nested frontend checkout, standalone schematic maker, loose and historical SQL, source screenshot, Xplor notes, Google sign-in notes, alternate logo assets and historical release notes. These may have standalone, design or archival value. Active legacy paths and fixtures remain necessary for verification and rollback.

## Browser storage hardening, 16 December 2026

Astra agents implemented and reviewed the follow-up to `f5d04c0`. See the [storage inventory](browser-storage.md) and [ID recovery instructions](../../frontend/src/features/decksupervisor/DeviceExport/README.md). The server returns its installed mode only when explicitly requested. Missing verification blocks export. Rebuilt delivery uses the private workspace. Legacy export mappings, guest records and imported Results packages stay in memory. Protected backups retain the identity mappings needed for re-export. Existing plaintext copies require review and verified recovery.

The first health header change broke the legacy contract. Making the version request opt-in restored it. Earlier test runs exposed storage assumptions and required explicit unlock following reload. Fixed-copy Chromium reruns passed after live source changes interrupted the development server. Review also caught guest restores that depended on an old session ID. The revised browser fixture uses production session creation, confirms a different ID after import and checks equivalent exports.

- Go build, vet, full tests, HTTP and authorization race tests passed with the pinned tablet at `a202064`. The contract suite passed.
- TypeScript, dependency direction, production build and 3,124 frontend tests in 313 files passed.
- Chromium verified guest backup recovery, interrupted migration, wrong guest proof, reimport, lock handling and device exports. Rebuilt B1, C1, D1 and privacy import journeys passed on the integrated source. Auth, B2 and instructor C1 also passed during integration.
- Legacy instructor and link journeys, desktop/mobile help and the tablet Results round trip passed. The round trip includes corrections, conflict handling, print output and name reimport after reload.
- No hosted changes or inspection of real browser profiles occurred. The manual multi-tab and browser history rehearsal in the inventory remains separate. Old copies and downloaded class packages must be handled under the owner's retention policy.

## Directory organization, 16 December 2026

Starting from `83cd28c`, phases 1–5 moved 249 files. The [frontend guide](../../frontend/README.md) describes the app, Results and paired API directories. The [QA guide](../qa/computer-use-scenarios/README.md) links to the supervisor and instructor scenarios. The RLS scripts live under [backend/tests/rls](../../backend/tests/rls/). Schema test discovery, the flat schema test layout and ordered migrations stayed in place. Six schema test comments now point to relocated RLS files.

- Compared the before and after file inventory and resolved relative imports. All files were accounted for. Dependency direction reported zero new and zero disappeared edges following the path updates.
- TypeScript, 3,124 frontend tests across 313 files, production build, backend tests, RLS including rollback, all twelve schema browser journeys, instructor and device checks, contextual help, Activity Library and the pinned tablet round trip passed.
- Both curriculum generators reproduced the expected files in an isolated copy with frontend dependencies. All seven PDF targets matched, including the expected separate comparison of 46 historical attendance differences.
- The architecture HTML check passed for 10 chapters and 113 searchable sections. Fourteen unresolved historical Markdown links in older backend and frontend audits and plans also failed on the starting revision. No new broken local Markdown links were found.
