# Delivery and verification

A structural refactor must leave a swimming class and its marks intact. The proposed cutover has a different test. Under [D10 and D11](decisions.md), staff retain independent DeckSupervisor accounts and verified identity links. The new schema starts with no operational records or inherited access. This design authorizes no transfer, deployment or deletion.

## What carries forward

The [original frontend plan](../frontend-refactor/frontend-refactor-and-redux-plan-2026-12.md) and [original backend plan](../backend-rewrite/backend-rewrite-plan-2026-12.md) surveyed `3d5b80f`. They assumed Redux Toolkit and Laravel Go respectively. Both relied on preserving the current API and running separately.

The [revised frontend plan](../frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md) and [revised backend plan](../backend-rewrite/backend-rewrite-plan-2026-12-revised.md) use `b0e5772`. Keep their test repairs, small changes and comparisons against an unchanged counterpart. Use the [selected stack](decisions.md#q5-backend-and-delivery) and the updated branch sequence when an older proposal differs. The only change through `69061f9` adds a [bulk option for partly marked skills](../../frontend/src/features/results/modals/MarkReportCardModal.test.tsx) and its implementation. Include it in the next baseline.

## Implementation sequence

### 1. Establish a reference for the current system

Begin with the [agent handoff](handoff.md). The coordinator switches the existing website checkout to a new review branch from `develop`. Follow the [commit and merge instructions](handoff.md#commit-as-work-progresses) throughout all seven milestones. Its first milestone repairs the checks that later work depends on. Passing those repairs leaves the wider behavioural tests and HTTP comparisons below to complete.

Use F0 and B0–B1 from the revised plans. Pin the website, tablet and tools. Repair checks flagged by the [frontend audit](../frontend-refactor/frontend-refactor-and-redux-audit-2026-12.md) and [backend audit](../backend-rewrite/backend-rewrite-audit-2026-12.md). Complete the [attendance review](#attendance-print-review) before editing anything print-related. Keep historical comparisons separate from the two unchanged print runs used to detect new differences. Demonstrate that a deliberately changed page or HTTP response fails comparison.

### 2. Isolate immediate privacy fixes

The [import flow](../../frontend/src/app/csv-import/CsvImportFlowContext.tsx) logs filenames and student details. Remove that output in an isolated change. Exercise successful and failed imports with synthetic data, inspect diagnostics and confirm the same classes load. Use the corrected build for subsequent comparisons. Production logs, retention and database settings remain unverified.

### 3. Check structural changes against the reference

Move one Swimming responsibility with its tests and consumers. Keep the server fixed. Compare supervisor, instructor and Results routes, drafts, storage keys, polling and prints. Verify existing enrolments and corrections survive a tablet retry and API restart. Use the same server while organising the remaining Swimming modules and introducing Redux Toolkit. For the [Laravel Go port](backend.md#qualify-one-pinned-build), hold both clients fixed and compare server responses, including authentication outages. Use each established reference only within that stage. Explicitly catalogue intended differences before building the new APIs, access rules and storage lifecycle.

### 4. Rehearse the identity-only cutover

Use synthetic accounts and an isolated [new schema](database.md). Exercise [sign-in and recovery](authentication.md) without an organization-managed account. Reconcile account IDs and verified staff links individually. Match by stable identifiers. Hold missing or conflicting links for review, even when names or emails agree. Apply the [Instructor default](decisions.md#q7-identity-and-sign-in-policy) afresh. An unlinked account gets no staff access. Confirm disabled accounts stay disabled.

Interrupt and repeat the transfer. Check for missing or duplicate identities and verify zero inherited roles, Teams, assignments, shares, schedules, rosters, Results or reports. Test a one-time setup for an independently verified central admin. Test that the first public registrant cannot claim it. Create responsibilities afresh and test denied access before granting each scope.

Rehearse pausing old writes and accounting for pending work before switching systems. Reject old sessions, recovery links, tablet grants and queued writes at the new service. Test a stale tab, a shared browser with [legacy roster data](../../frontend/src/lib/storage/storage.ts) and a disconnected tablet returning under another instructor. Keep old local copies isolated. Flag unresolved edits for review in the original system. Never silently discard them or replay them into new classes.

### 5. Verify fresh work in the new schema

Create two Saturday Swimming sessions with new assignments. Import approved source files locally. Reimport tests below concern records created since cutover. An identical class code confers no link to prior marks.

| Scenario | Expected evidence |
| --- | --- |
| Public registration | Retry an interrupted signup. Verify one Instructor role, no staff listing and no access to shared records, including request assignments. A profile edit cannot change roles or employment status. |
| Independent use | A guest imports and prints in the open page without recovery. Sign in as an Instructor, use personal tools and a directly linked class, decline a Team invitation and keep the class. Run a designated supervisor's own session without a Team. |
| Appointments | Let the central admin appoint a programmer. Have that programmer designate a part-time supervisor. Deny a programmer appointing another programmer, a supervisor appointing a peer and a designation for someone without verified part-time status. |
| Revocation and recovery | A local programmer can end a local assignment. Only the appointing programmer while still responsible, or a central admin, can revoke citywide eligibility. Verify password sign-in without mandatory MFA for each role, reauthentication on sensitive actions and revoked sessions after recovery. |
| Role growth | Add a hypothetical Camps group leader. First verify that the code alone grants nothing. Then allow check-in for one assigned group. Check that existing Swimming permissions and other Camps groups remain unchanged. |
| Browser imports | Exercise roster, Requests, planner and schematic files, including malformed rows. Inspect [downstream requests](privacy.md) for custom groups, print hashes, totals, sharing and exports. Only approved fields leave the browser. |
| Identity and Results | Reorder rows and repeat the import. Keep new enrolment IDs stable, avoid [name-bearing IDs](../../frontend/src/shared/rosters/rosterProcessing.ts) and require review of ambiguous matches. Retry a new tablet edit after restart. It applies once to the correct swimmer. |
| Access and coverage | Deny a Swimming programmer Camps at the same centre and Swimming outside their assigned area. Test absences for both duties. A named substitute accepts in the app without manager approval. Check the 30-minute limits on either side of the shift, late acceptance, refusal, cancellation by either party before start, manager intervention at any time and fresh acceptance for replacements. Retain history. |
| Covered duties | The instructor sees assigned names, takes attendance, marks skills and prints class sheets. Deny contacts, roster management and bulk exports. A supervisor substitute can perform those tasks only for the covered work. |
| Citywide Swimming eligibility | Designate [Alex](staffing.md#a-saturday-in-the-north-family) once at Cedar. At Lake, allow only the covered Swimming shift. Check that Alex remains eligible after coverage ends, cannot reopen the shift and gains no Skating or Camps rights. |
| Recovery and handoff | Run [all privacy tests](privacy.md#privacy-tests-for-the-proposal). Race claims, sign out and revoke access. Verify that idle and offline periods leave the page open. Check the 8-hour roster limit, 24-hour reviewed edits and single-use 15-minute transfer independently. After sign-out, an assigned programmer sees schedules and totals immediately. Names require local reimport or explicit handoff. |
| Reporting | Verify [Saturday counts](backend.md#two-sessions-on-the-same-weekday) of seven and five total twelve. Publish a Swimming report for one family. Deny a Camps programmer in the same family and a Swimming programmer elsewhere. Replace the author, publish a second version and reopen an older submission with its original questions and answers. Verify program-specific report cards separately. |

## Decisions for rollout

The implementation branch ends with local verification and a rehearsal report. Actual administrator provisioning, hosted identity settings, release timing, rollback ownership, user communications and disposal of the old system require a separate rollout plan. The coordinator must report any check that depends on a hosted setting as unverified until it can be observed.

## Stop and rollback

Revert structural changes independently. Stop cutover for mismatched identities, inherited privileges, unexpected transfers or unaccounted writes. Rehearse restoring the original service before accepting new writes. Once new work exists, pause writes on both sides and preserve each system's records for review. Resume only after verifying account changes, permissions and pending work. If recovery is unsafe, keep the affected action unavailable and tell staff why.

**Never silently resume CSV uploads** or restore expired sessions. Excluding records from transfer gives no permission to delete source data, backups, browser copies or tablet queues. Any disposal needs separate approval.

## Attendance print review

**Decision · 13 December 2026 · [D33 and D34](decisions.md#q5-backend-and-delivery).** Preserve the reviewed current layout of 22 attendance templates. Correct Splash Private on a separate implementation commit. The [page-by-page record](assets/attendance-review.csv) identifies all 46 pages, their measurements and their targets. The handoff archive also contains `DeckSupervisor-print-review.html`. Open that file directly to compare each front and back offline.

### What changed before this refactor

The [historical fixtures](../../frontend/test-fixtures/pdf-parity/historical/manifest.json) are from `c315c45`. A fresh run of `npm run test:attendance-html-visual` in an unchanged `69061f9` frontend produced 23 two-page documents. Every page is still 11 × 8.5 inches. **All 46 pages failed the historical comparison** at the existing thresholds. All 46 current page images also matched both earlier audit renders at `b0e5772` byte for byte. This difference predates the proposed refactor.

The review compared both sides visually and counted words and numbers per page with Poppler. Those counts agree on all 44 pages of the 22 standard templates. That check ignores order, punctuation and case. It cannot prove that every line is visible. Only Splash Private showed skills breaking across the two sides in this review. No physical printer was tested.

| Template group | Pages | Observations and target |
| --- | --- | --- |
| Little Splash 1–5 | 10 | Grid margins, vertical headings and day wrapping differ. Keep current placement. Recheck the long labels in levels 2 and 3. |
| Parent and Tot 1–3 | 6 | Front row height and spacing on the back differ. Preserve each level's own headings and day labels. |
| Splash 1, 2A, 2B, 3–6 | 14 | Front grids move slightly. Back columns start higher and use different spacing. Keep the current layouts and check the distinct 2A and 2B skill lists. |
| Splash 7–9 and Splash Fitness | 8 | Preserve the current column flow. The dense Splash 8 back reaches much closer to the lower edge than Fitness. Check every last line. |
| Teen/Adult 1–3 | 6 | The three instruction columns use more vertical space. Retain the current grid and check long rotated headings and the last item in each column. |
| Splash Private | 2 | **Correct before accepting.** On the current front, the Splash 1, Splash 7 and Teen/Adult 2 headings appear below the roster with part of the first lines. The back starts mid-line. The historical back also has long text tight to the right edge. |

### Before changing print code or tests

1. Have a reviewer verify the branch's unchanged output against this record before editing print code, styles, mappings, browser assertions or the comparator. Use the [render script](../../frontend/scripts/browser-tests/run-attendance-html-visual.mjs), keep two fresh runs separate and inspect both sides at readable scale. Record the revision, tools, hashes, reviewer, differences and disposition per fixture. Investigate discrepancies from this review first. Keep independent work moving.
2. For the 22 standard templates check the full grid, all day labels, rotated headers, instructions, writing space and edges. Once verified, use the current layout as the comparison target. No historical restoration is requested. Preserve the [original comparison](../../scripts/pdf-parity/compare-pdfs.sh) as separate evidence. Do not weaken its thresholds, replace its files or label its failures a pass.
3. For [Splash Private](../../frontend/src/workflows/swimming/print/attendance/templates/SplashPrivate.html), reproduce the split in a failing test. Check the [front and back boundary](../../frontend/src/workflows/swimming/print/attendance/templateDom.ts) and [print styles](../../frontend/src/workflows/swimming/print/attendance/attendanceCompatibility.css). Require exactly two landscape Letter pages. The front holds the roster grid. All skill headings and complete lines must fit legibly on the back, once each, in the intended order. Compare with the template text and inspect the actual raster, including the first lines and the rightmost column. Do not bless either broken page as the new reference.
4. Review the correction separately, rerender twice and require identical results. Recheck all 22 unaffected templates, paired and odd jobs, and instructor covers. Freeze the corrected private pair only after it passes. Any new unexplained difference blocks the affected work.

**Reproduction details.** The review used Chromium 159.0.8154.58, `pdftoppm` 26.05.0 at 144 dpi, `pdftotext` 26.11.0 and ImageMagick 7.1.2-36. Each page in the record is a 1584 × 1224 PNG. The existing comparison requires SSIM of at least 0.98 and normalized RMSE of at most 0.05. PNG hashes help identify an exact run. Recheck rendering tools before attributing a hash change to an application edit.
