# F5, resource 6: Results (reads)

Base 9ff0176, branch `sr/m3-f5-results`. Scope: row 6 of the F5 table of `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Frontend only. No backend, package, storage or transport change. The write side is not touched.

## Decision: nothing of this resource goes into Redux, and there is no endpoint

Every response of this resource was read against its handler and `frontend/src/lib/api/results/results.ts`.

| Read | Response | Where it lives | Why |
|---|---|---|---|
| `GET /api/sessions/:id/result-identities` (registry) | dataset id, per class: source id, class id, instructor id, lesson dates, per swimmer: source id, **enrollment id, match key** (opaque hash of name and contact) | The view's own state, as before | Enrollment ids and name-derived match keys. |
| `GET /api/sessions/:id/results?classId=` | records (attendance, attempts, outcomes: marks, outcomes, lesson dates), conflicts (incoming and current values), history | The view's own state | Participant marks and attendance, all keyed by enrollment id. |
| `GET /api/sessions/:id/result-grants` | grant id, instructor id, expiry, revoked | The view's own state (supervisor only) | Instructor ids tied to access. |
| `GET /api/sessions/:id/result-classes` | class id, code, instructor id | Device Export service (not this view) | Not read by Results. |

Not even ids, counts or revisions of enrollments are cached in the store. The only question is whether a consumer needs a projection (ids, counts, revisions, timestamps, flags per class) from Redux. None does: the page renders from its own state, no other screen shows results counts, and nothing reads Results from the store. An endpoint with no consumer would be dead code, so **no RTK Query endpoint, no tag type (`baseApi.ts` is untouched), no slice and no store field was added.** If a later screen needs "classes with unreviewed conflicts" a projection of class id, a count and a timestamp can be added next to `state/api/results/resultsReads.ts`.

Consequence for the F4 gate: there is no selection gate (`selectIdentityAndSelectionReady`), no generation in a key and no UUID mirror test. Those exist to scope a store cache. The scope here is the F3 identity sweep (`registerIdentitySweeper`) plus the page's own key (`user:session`), as in `f5-teams.md`. The old tests that render `ResultsView` without a store are not a fallback path: this component never read the store, so they exercise production.

## What was added and changed

| File | Change |
|---|---|
| `frontend/src/state/api/results/resultsReads.ts` (new) | `ResultsReadGuard`: per mounted view, holds only counters and the ids of assigned classes (no records, no store, no request, no storage). `begin/live/claim` for full loads, `beginClass/admitsClassRead` for single-class re-reads, `revoked`, plus the pure helpers `snapshotWithout`, `withoutClasses`, `assignmentKey`. The F3 sweeper bumps an identity epoch. The classification above is its header comment. |
| `frontend/src/features/results/Results.component.tsx` | READ paths only: guard creation and configuration, `refresh()` (ticket, guarded early and final apply), `refreshClass()` (ticket and guard before the merge), load effect deps `[session.id, supervisor]`, two small effects (role reset, assignment reset). Nothing inside the write functions. |
| `frontend/src/features/results/assessment/resultsByClass.ts` | Unchanged. |
| `frontend/src/lib/api/results/results.ts` | Unchanged. No `signal` parameter was added: nothing aborts a read (an abort would be a new request init and would reject every joiner with an unavailable text), so it would be unused. |

The write side, proved by `git diff 9ff0176 -- <file>`: `sendAttendance`, `queueAttendance`, `submit`, `correction`, `attendance`, `saveMarks`, `saveMarksFor`, `markAttendanceDay`, `reconcile`, `importNames`, `applyFix`, `printJob`, `printCompleted`, `printCards` are byte-identical (the only hunks of `Results.component.tsx` are listed in the table above). `identity.ts`, `adapters/deviceExport.ts`, `cardMarking.ts`, `outcomes.ts`, `oddities.ts`, `completedPrint.ts`, `lib/api/results/results.ts` have an empty diff.

## The guards: what held, what did not, what holds now

Characterized first in `Results.guards.characterization.test.tsx` (commits 81d6383, 49782a6; the file was then renamed to `Results.guards.test.tsx` with the GAP tests rewritten, the HOLDS tests unchanged).

| Guard (plan) | Before | After |
|---|---|---|
| Account, through the page key `user:session` (production) | Held: a remount drops the old load (`mounted`). | Unchanged (HOLDS test). |
| Account, an identity change that does not remount | **Gap**: the old identity's slower answer was applied. | An identity sweep invalidates every load begun before it; the answer is dropped and the loading flag clears. |
| Role | **Gap**: a role flip on a mounted view neither read again nor dropped the old role's answer. | A load belongs to the role it began in; a flip reads again as the new role and resets what was read for the other. (Not a production path: the two pages are separate routes.) |
| Session, full load | **Gap, left as it is**: a `session` prop change without a remount lets the old session's slower answer overwrite (pinned by `Results.sync.characterization`, "without a remount, switching the session id ..."). In production the key remounts. | Same. See "Blocked by a pinned test" below. |
| Session, single-class re-read | Not guarded. | Refused when the session changed. |
| Dataset, two overlapping full loads | **Gap**: the older one finishing last replaced the newer. | The later-started load of the same session wins; an older one is dropped (also in its early registry apply). |
| Dataset, single-class re-read | Not guarded. | Applied only to the dataset it began under. |
| Assignment, `ownClassIds` shrinks | **Gap**: the revoked class stayed on screen with its data; nothing was reset. | The class, its records, conflicts and history, and an open progress, marking or print popup for it disappear at once, with no request. |
| Assignment, a load that began before the revocation | **Gap**: its answer for the revoked class was applied. | Removed from the registry and the data at the final apply (and the early apply). |
| Class, single-class re-read of a revoked or unlisted class | **Gap**: merged (its conflict showed). | Refused. |
| Concurrency four, order, count | Held (`Results.sync.characterization`). | Unchanged; counts also pinned with and without StrictMode (3 tests, identical before and after). |
| Supervisor and instructor views share nothing | Held (no cache). | Unchanged, pinned: a supervisor then an instructor on the same session each make their own requests, the instructor none for grants. |

An older full load that began before a local correction and is not superseded could still replace that class. It is not reachable: attendance and marking controls are disabled while any load or action is running (`busy`); the only way to tap during a load is StrictMode's double mount, and there the later load supersedes. No code was added for it.

### Blocked by a pinned test (needs the coordinator)

- `Results.sync.characterization` "without a remount, switching the session id lets the OLD session's slower answer overwrite ..." pins the session gap of a full load. A one-line session comparison in `ResultsReadGuard.live` would close it, but that test would fail and the brief forbids editing it. The guard is written so that the supersession rule compares the session first, so closing the gap changes nothing else. Production is not exposed (key `user:session`).
- `Results.sync.characterization` "a class re-read that was requested before a later tap was stored overwrites that tap's record" pins the stale single-class slice over a later local tap. Closing it ("An old response cannot overwrite a corrected class" for re-reads) means changing that pinned behaviour. Left as is.

## Results acceptance cases: each case and the test that pins it

All pass unchanged after the change (none of the listed files was edited).

| Case (plan) | Pinned by |
|---|---|
| One active request per enrollment/date, fold waiting changes into the latest | `Results.sync` "taps made while a write is in flight are folded ...", "tapping away and back ...", "two different statuses in a row ...", `Results.audit` "serialises rapid taps on one day ..." |
| Accepted revision used for the next operation | `Results.sync` "an accepted tap is applied to the page from the receipt: the next tap is based on the receipt's revision ...", `Results.audit` "marks attendance with the contract record ID and first-revision base, then corrects against the accepted revision" |
| `accepted`, `already_accepted`, `pending_review`, `rejected` | `Results.sync` "an already_accepted receipt counts as saved ...", "accepted + already_accepted + pending_review ...", "... + rejected without a reason ...", "a 'conflict' receipt inside the batch ..." |
| Lost responses | `Results.sync` "when the first request was actually stored but its answer was lost ...", "a tap that fails on a dropped connection ..." |
| Stale conflicts | `Results.audit` "sends the displayed revision when resolving a conflict and surfaces a stale-revision rejection ...", `Results.sync` "a 409 shows the server text and reloads ..." |
| Split batches at 200, per-operation outcomes | NEW (before the change): `results.requests.characterization.test.ts` "splits a batch at 200 operations ...", "exactly 200 operations is one request and none is no request"; `Results.sync` "fewer receipts than operations is a failure ...", `Results.audit` partial-success tests |
| Immutable enrollment and operation ids | `Results.sync` "the select sends one operation with a fresh UUID per press ...", "a first tap sends exactly this operation ..." |
| Tombstones | `Results.audit` "displays tombstones as deleted, keeps them out of progress, and deletes through an audited delete operation" |
| Conflict review, `expectedRevision` | `Results.test` "lets supervisors choose conflict resolution ...", `Results.audit` "sends the displayed revision when resolving a conflict ...", `Results.sync` "Keep current POSTs {choice, expectedRevision} ...", "a refusal (403) ...", "a 409 ..." |
| Unassigned instructors | `Results.audit` "shows only the classes linked to the signed-in account in the Instructor view", `Results.sync` "an instructor never asks for grants and only the classes in ownClassIds are read" |
| Reassigned instructors, "an old response cannot overwrite a corrected class" | NEW: `Results.guards.test.tsx` (assignment, class, dataset, corrected class); characterized before the change |
| Wrong local packages | `Results.audit` "resolves names from a local class package ... rejects a package from another dataset", "never silently matches a changed signature ...", `deviceIdentity.characterization.test.ts` |
| Read-only historical translations, mixed curricula | `Results.audit` "builds completed sheets from accepted server-successful records only and ignores records of unknown curriculum versions", `completedPrint.test.ts`, `workflows/.../translate.test.ts` |
| `outcome:<enrollmentId>`, pass and next-level overrides, delete-to-clear | `outcomes.test.ts`, `completedPrint.test.ts` "hands the saved override ...", `Results.audit` override tests |
| Partial success when only an override is refused | `Results.audit` "before the server accepts overrides: saves the ticks, explains in plain words, puts the override back ..." |
| `hideResult` hides the sheet result, recommendation and highlights, keeps attendance and marks | `completedAttendance.test.ts` "leaves the result, register-in level and highlights off a hideResult swimmer only ...", `MarkReportCardModal.test.tsx`, `outcomes.test.ts` |
| Report cards ignore `hideResult` | NEW (before the change): `completedPrint.hideResult.test.ts` |
| Keep-checks default before and after editing a partial skill | `MarkReportCardModal.test.tsx` "defaults to not keeping after unticking a box of a full skill ...", `cardMarking.test.ts` |
| Website outcomes out of the tablet contract; disposable cross-client check | Backend/contract. **Cross-client check is owed**: the browser and tablet scripts under `scripts/` were not run; the coordinator runs them serially on a disposable stack after Results, instructor or export changes. |
| Never refresh merely to print | NEW (before the change): `Results.print.noreads.test.tsx` (supervisor and instructor: opening, switching tabs, closing, printing sheets, printing report cards, a failed print, a blocked popup: zero requests). `Results.printing.characterization` unchanged. |
| Shared transport: registry 404 absent, 401/403/409/5xx messages, request shapes | NEW: `results.requests.characterization.test.ts` (exact `init` of every function, each status and text, network failure, 204) next to `results.test.ts` |

## Appendix B: exports of `lib/api/results/results.ts`

| Export | Status |
|---|---|
| `fetchResultRegistry`, `fetchResultClasses`, `fetchResults`, `fetchResultGrants` | Retained. Same request; no `signal` (decision above). `fetchResultClasses` belongs to Device Export. |
| `putResultRegistry`, `reconcileResultIdentity`, `submitResult`, `submitResults` (batches of 200), `resolveResultConflict`, `revokeResultGrant` | Retained, untouched (write side). |
| `resultRequest`, `ResultRequestError`, `RESULTS_UNAVAILABLE`, `RESULTS_FORBIDDEN`, the types | Retained. |
| `features/results/assessment/resultsByClass.ts` | Retained, untouched. |

Nothing adapted or removed.

## Existing tests edited

None. No existing test gained a wrapper: no component reads the store. New test files only: `lib/api/results/results.requests.characterization.test.ts`, `features/results/__tests__/Results.guards.test.tsx` (13 tests; started as `.characterization.test.tsx`), `Results.print.noreads.test.tsx`, `completedPrint.hideResult.test.ts`, `state/api/results/resultsReads.test.ts`.

## Behaviour changes and their license

All follow plan row 6: "guarded by account, role, session, dataset, assignment and class. Reset on revocation." and the acceptance line "An old response cannot overwrite a corrected class."

1. An identity change that does not remount drops the old answers (account).
2. A role change on a mounted view reads again and resets (role).
3. An older full load no longer replaces a newer one of the same session (dataset).
4. A single-class re-read is applied only for the same dataset, session, role, a listed class and an assigned class (dataset, class, session).
5. A class revoked from an instructor disappears with its data and popups (including narrowing or closing an open batch print modal without leaving the page inert), and answers for it are dropped (assignment, reset on revocation). A newly assigned class is not added until Refresh, as before.
6. Superseded or identity-swept loads cannot write a stale error or clear `busy` while a newer load is in flight (follow-up after independent review).

No change to requests (URL, method, headers, order, count, concurrency), storage, texts or the user-visible flow in any production path (the page keys by user and session; the role is fixed per route; `ownClassIds` changes only when the instructor's assignment changes).

## Deviations a reviewer may dispute

- No Redux, no endpoint, no gate (see the decision). If the reviewer requires the F4 gate, an endpoint of class ids and counts would have to be justified first.
- `ownClassIds` ids are compared exactly, as today, not lower-cased: lower-casing could show classes that are hidden today.
- The session gap of a full load and the stale re-read over a tap are left (pinned).
- `busy` is not reference-counted globally, though each load now checks `guard.isLatest(ticket)` before clearing `busy` or writing errors so an earlier-settling superseded load cannot prematurely clear `busy` or leak a stale error.
- The guard is read in render (`configure`), like the existing `dataRef.current = data`.

## Not done

The cross-client browser/tablet check (disposable stack, coordinator, serial).
