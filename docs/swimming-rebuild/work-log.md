# Swimming rebuild work log

Coordinator record for the seven-milestone assignment in [the agent handoff](../architecture/handoff.md).

## Setup

- **Review branch.** `swimming-rebuild`, created from `develop` at `69061f96b7265046209a200e857f344b7dadaed4` on 13 December 2026. The guide names `codex/swimming-rebuild`. The owner chose `swimming-rebuild`.
- **Tablet.** `../rec-tablet` at `a202064`, read-only. Worker worktrees reach it through a symlink.
- **Worktrees.** `/home/frank/Documents/rec-tec/.swimming-worktrees/<name>`, one branch each, named `sr/<milestone>-<task>`. The three existing worktrees under `.implementation-worktrees/` are unrelated and untouched.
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
| D · Device Export | `sr/m1-device-export` | `frontend/scripts/test-device-export.mjs` | `a372cdf` | `fba13a7` | Script passes twice in the worker tree and once after merge. Legacy adoption now asserted. Negative control failed as intended. |
| A · TypeScript, part 1 | `sr/m1-typescript` | Five non-print files under `frontend/src/` and `lib/sessionPlanner.test.ts` | `3e36ecd` `6dee166` `534378f` `59f978b` `8f28f76` | `026259e` | tsc down from 12 errors to 2, both in held print files. Vitest 965 passed in 139 files after merge. Part 2 waits for D33. |
| E · Activity Library | `sr/m1-activity-library` | `frontend/scripts/test-activity-library-browser.mjs` | `3e56483` | `04bb14b` | Desktop and mobile passes complete, exit 0 after merge. Cancel and accept paths of the workout confirmation asserted. Real mobile menu used. |
| D33 attendance review | `sr/m1-attendance-review` | `docs/swimming-rebuild/attendance-review-2894e6a.md` | `882def9` | `4215aec` | All 46 rows of the supplied record confirmed, two runs identical. 22 templates keep the current layout. Splash Private must be corrected. No new unexplained discrepancy. Print-related work released. |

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
| Print, two runs each | `marking-all` 7 PDFs and 14 pages, `completed-all` 23 and 47, `paired` 1 and 2, `odd` 1 and 4, `covers` 1 and 4, lesson plans 8 and 22. Every page identical between runs at 144 dpi. |
| Default attendance target | 23 PDFs, 46 pages, identical between runs. Historical comparison fails on all 46 pages (exit 46), recorded as historical. |
| Generators | Both ran with no tracked or untracked changes. |

### Findings from the attendance review beyond the supplied record

- The Splash Private back is clipped at the right edge on both the current and the historical page (Teen/Adult 2 item 8, Teen/Adult 3 item 13, Little Splash 4 item 6, Little Splash 5 item 5). The correction must fix this as well as the split.
- Every standard back starts its first line about 0.19 in from the top edge (historical 0.33 to 0.37 in). Complete on screen. It may fall in some printers' unprintable zone. No printer was tested. Reported as an outstanding risk, layout kept under D34.

## Milestone 2

| Task | Owner branch | Paths | Worker commits | Merge | Result |
| --- | --- | --- | --- | --- | --- |
| CSV import logging | `sr/m2-csv-logging` | `frontend/src/app/CsvImportFlowContext.tsx` and a new logging test | `260359a` | `d580ffe` | Two diagnostic logs removed, two error logs reduced to a fixed message and error class name. Five marker tests, four failed before the fix. Vitest 970 passed in 140 files after merge. |

### Follow-up from the logging fix

Other `console.error` and `console.warn` calls in the frontend pass raw error objects that could carry roster, request or report data. They were listed, not changed. Highest risk: custom roster and roster edit hooks, `Rosters.logic.ts`, `Print.logic.ts`, `ReportCards.logic.ts`, `Requests.logic.ts`, `StaffNotes.logic.ts`, and JSON parse failures in the storage helpers. Address them with the privacy work in milestones 3 and 5.

## Coordinator decisions made without the owner

| Date | Decision | Reason |
| --- | --- | --- |
| 13 Dec 2026 | Started independent milestone 2 work (logging fix, HTTP route inventory, storage characterization) while the attendance review held milestone 1 print work. | The handoff asks to keep independent work moving. None of it touches print files. |
| 13 Dec 2026 | Accepted removal of the roster read that only fed the removed log in the CSV import. | The read could trigger legacy roster adoption as a side effect. Adoption still happens on the next roster read with the same result. |
