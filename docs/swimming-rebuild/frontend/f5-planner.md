# F5, resource 7: Planner (shared rooms, polling, local planner store)

Base 9ff0176, branch `sr/m3-f5-planner`. Scope: row 7 of the F5 table of `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md` ("Keep HTTP polling and existing mutation endpoints. Keep full snapshots outside Redux. Isolate the correctness changes below from the structural moves") and the section "Planner fixes in separate changes". Frontend only. No backend, package, storage-format or transport change.

## Decision: nothing of the planner goes into Redux; no RTK Query endpoint

A shared-room answer (`GET /api/planner-shares/:code`, `backend/internal/services/plannershare/service.go`) carries the whole dataset (participant names, call records and notes), the participant list with display names, the callback phone number and the cc email. All of it stays in component state of `usePlannerShareSession`. No consumer needs ids or flags alone (the only other reader of `?share=` is `Layout`, which reads the URL), so **no endpoint, no tag type, no store field was added**; `baseApi.ts` is untouched. The local planner dataset (`cob:<scope>:sessionPlannerDataset`, session storage) is written only by local edits and imports; the tests pin that polling, joining and leaving never write it, and (row 1) that a late shared answer can no longer reach it.

`state/api/planning/plannerRoom.ts` (new) holds the small testable pieces: `startRoomPoll` (the one poll loop, request numbering), `createGenerationCounter`, and the identity epoch registered with `state/identityCleanup`.

## What was done, in order

| Commit | Content |
|---|---|
| 93909b4 | Part A: characterization tests (new file `usePlannerShareSession.lifecycle.characterization.test.tsx`), defects marked `KNOWN DEFECT (plan: Planner fixes)`. |
| bc5b4b8 | Part A: the poll loop moved unchanged into `state/api/planning/plannerRoom.ts#startRoomPoll`. Same requests, same order, same 4000 ms interval, same `active` guard. |
| 8f49393 | Part B row 1: generations. |
| 4307aef | Part B row 4: same version. |
| e63095e | Part C row 2: single active poll (`inFlight` guard on 4000 ms cadence), `createRoomSyncCoordinator` write serialization and `writeSequence` poll-overlap invalidation across `usePlannerShareSession` and `SessionPlanning.logic`. |
| 3c96f0b | Part C row 3: lower-version poll snapshots discarded within the current room generation (shared between polls and confirmed mutations, reset on new generation). |
| 6494683 | Part C row 6: transient failure classification (`readWithHttpStatus`, `isTransientRoomFailure`) for network errors, HTTP `429`, and `5xx`; keep membership and last valid dataset, surface reconnecting message, and retry with bounded exponential backoff (`8000 -> 16000 -> 32000` ms, reset to `4000` ms on recovery). |

Existing coverage that was already on the base (checked, not duplicated): `usePlannerShareSession.characterization` (storage keys), `usePlannerShareSession.polling.characterization` (cadence, no heartbeat call, failures, join, leave, close, link to a missing room, poll after a mutation), `plannerQuery.characterization` (`?share=`, `?popout=1`), `serverApi.characterization` (the export list).

## The plan's table: row, commit, state

| Plan row | Commit | State |
|---|---|---|
| 1 Enter, leave, close, rejoin, account switch, code change | 8f49393 | Done |
| 2 Poll overlaps a mutation | e63095e | Done |
| 3 Lower version | 3c96f0b | Done |
| 4 Same version | 4307aef | Done |
| 5 Higher version or initial snapshot | none | Nothing to change: already conforms (below) |
| 6 Network failure, 429, 5xx | 6494683 | Done |
| (7th plan row: 401, 404, 403 on a membership check / edit) | 6494683 | Done: 401/403/404 on poll drop membership; 403 on an edit keeps membership (tested) |

### Updated assertions for Rows 2, 3, and 6 (revised plan lines 156, 157, 160)

| Row | Updated / added test assertions (revised plan citation) | File |
|---|---|---|
| 2 | `"single active poll guard: skips ticks while a poll is in flight and resumes on the 4000 ms cadence once it settles"`; `"an older poll started before a mutation is dropped and does not overwrite the mutation's dataset (hook level, host saving details)"`; `"a planned move saved through the shared session stays when an earlier poll lands afterwards (page level)"`; `"conflicting writes are serialized so the second write waits for the first to settle"` (revised plan line 156) | `hooks/usePlannerShareSession.polling.characterization.test.tsx` |
| 2 | `"single active poll at the SAME version: a slow poll skips the 4000 ms tick instead of overlapping, then the next tick updates the participant list"` (revised plan line 156) | `hooks/usePlannerShareSession.lifecycle.characterization.test.tsx` |
| 3 | `"lower-version poll response is discarded: an older version never replaces a newer one"`; `"a poll started after a mutation that returns a lower version than the mutation applied is discarded"` (revised plan line 157) | `hooks/usePlannerShareSession.polling.characterization.test.tsx` |
| 6 | `status %i: keeps membership, surfaces reconnecting, and retries with bounded exponential backoff` for `429, 500, 502, 503`; `"a network error (fetch rejects) keeps membership, surfaces reconnecting, and retries with backoff"`; `"a transient failure on a later poll keeps membership and last valid dataset, shows reconnecting, retries, and resets to 4000 ms on recovery"`; `"a 403 failure during an edit keeps membership and continues polling"` (revised plan lines 160–161) | `hooks/usePlannerShareSession.polling.characterization.test.tsx` |

### Row 1: one generation per room view

A generation is one (room code, participant id) view per identity epoch. Join, start, close, detail saves and the six shared writes of `SessionPlanning.logic` capture the generation before the request and change nothing when it has moved on when the answer or the error arrives. Leave starts a new generation immediately; close does after success.

User-visible difference:

| Situation | Before | After |
|---|---|---|
| A write (move, status, lanes, metadata, call record, save-state, details) completes after the user left the room | The shared dataset and session came back on screen; the next local edit saved the **shared** dataset into the local planner store | Nothing changes; the local view stays |
| A join or write fails after the user moved on | The old room's error text appeared on the new screen | No error |
| The code in the URL changes to a room the user has no membership for | The session of the old room stayed in memory and the new code was polled once with the **old room's participant id** | Session cleared, no poll until the new code's own participant id is stored |
| A join completes after the code changed | The old room's session was shown and its participant id was made the new code's id | The membership is stored for its own code only; the view is untouched |
| Account switch (identity registry) | The room, stored participant ids, shared dataset and poll loop survived; the next poll went out with account A's participant id | Stored `plannerShareParticipant:*` ids are removed, session and participant cleared, shared dataset replaced by `null` (only if the user was in a room), polling stops, late answers and writes of A change nothing |
| New room after another | Applied (nothing compared) | Applied: the request numbering belongs to the room view |

Not changed: display name, location overrides, phone and cc email are stored under their own keys and are not removed on an identity change (they are the supervisor's own call-script preferences and a host's overrides copied from a session). Proposal for the owner of identity cleanup: decide whether they should be cleared with the account.

### Row 4: same version

The poll loop numbers its requests. An answer whose version equals the version already applied and whose request is older than the request already applied is dropped. Polls overlap today (no in-flight guard), so before this an older answer arriving last put the older participant list, last-seen times and host back.

Done: the ordering guard per room view (reset by a new generation); in-order fresh answers at the same version still update participants, last-seen and host rights (a host transfer is tested); a host's unsaved local edits are kept (pinned).
Not done: "request a fresh snapshot on ambiguous ordering" (no ambiguity remains once the older answer is dropped; the next tick is at most four seconds away); the guard covers polls only, not a poll that overlaps a mutation (row 2).

### Row 5: higher version or initial snapshot

Already conforms: the first answer and any later answer are applied as the authoritative dataset with the current participants, and `setError("")` clears the transient error (pinned in my file, "a successful answer clears the error"). Reset of the version on a new room is part of row 1 (the request numbering is per room view). No commit.

## F1 list for the planner (all on base)

| Item | Where |
|---|---|
| Import of two files, success, empty classes, server rejection, network failure, not JSON, replace and merge | `SessionPlanning.import.characterization.test.tsx` |
| Malformed server answers | same (no meta, non-JSON) |
| Unmatched classes and call records | `sessionPlanner.saveState.characterization.test.ts` ("skips everything and changes nothing") |
| Merge | `sessionPlanner.dataset.characterization.test.ts` |
| Lanes, moves, status, metadata, call updates, alternatives | `sessionPlanner.dataset.characterization.test.ts` |
| Save-state v1 export, round trip, malformed or wrong-version files | `sessionPlanner.saveState.characterization.test.ts` |
| Link to a missing room | `usePlannerShareSession.polling.characterization.test.tsx`, `SessionPlanning.test.tsx` |

Nothing was missing for F1.

## Appendix B: exports of this resource (`lib/api/planning/plannerShares.ts`)

All retained unchanged (method, URL, body and headers pinned in my test file for the poll and the details write; the others are pinned by the polling tests): `createPlannerShare`, `joinPlannerShare`, `fetchPlannerShare`, `leavePlannerShare`, `closePlannerShare`, `updatePlannerShareClassStatus`, `updatePlannerShareClassLanes`, `updatePlannerShareClassMove`, `updatePlannerShareClassMetadata`, `updatePlannerShareCallRecord`, `updatePlannerShareDetails`, `applyPlannerShareSaveState`. Removed: none. No `signal` was added.

## Tests, and the faults planted against each fix

Test file (new): `frontend/src/features/decksupervisor/SessionPlanning/hooks/usePlannerShareSession.lifecycle.characterization.test.tsx`. No existing test was edited.

Logs of the runs are in the evidence directory `.swimming-worktrees/evidence/m3-f5-planner/` (`row1-fault*.log`, `row4-fault*.log`).

| Row | Planted fault | Failing test |
|---|---|---|
| 1 | Details save applies without the generation check | "a details save that completes after leave changes nothing", "... FAILS after leave shows no error", "a write and a join of account A ... after the switch" |
| 1 | Leave does not start a generation | "a details save that completes while the leave request is still pending changes nothing" |
| 1 | No generation bump on code or participant change | "a join that completes after the code changed ...", "a join that fails after the code changed", "a close that fails after the code changed", account-switch write test |
| 1 | Page-level move applies without the check | "page level: a move saved before leaving completes after it" |
| 1 | Identity sweep does not bump the epoch | the three account-switch tests |
| 1 | Identity sweep does not remove stored ids | "an identity change drops the room, the stored participant ids ...", "a write and a join of account A ..." |
| 1 | Participant id not tied to its code | "another code: ...", "a code without a stored participant ...", "a new room starting at version 1 ..." |
| 4 | `versionOf` not wired | "two overlapping polls at the SAME version ..." |
| 4 | Drop any same-version answer (no sequence) | "in order, same version ...", "an older same-version answer is dropped only against a NEWER request", and two existing tests |
| 4 | Sequence comparison inverted | five tests including the overlap test |
| 4 | Guard also drops lower versions (an attempt at row 3) | the existing "every poll response is applied as-is" test, which shows why row 3 is blocked |
| 2 | Remove `inFlight` and write-overlap check in `startRoomPoll` (`plannerRoom.ts`) | `"single active poll guard: skips ticks while a poll is in flight and resumes on the 4000 ms cadence once it settles"`, `"single active poll at the SAME version: a slow poll skips the 4000 ms tick instead of overlapping, then the next tick updates the participant list"` (2 failed) |
| 3 | Remove `< currentAppliedVersion` check in `startRoomPoll` (`plannerRoom.ts`) | `"lower-version poll response is discarded: an older version never replaces a newer one"`, `"a poll started after a mutation that returns a lower version than the mutation applied is discarded"` (2 failed) |
| 6 | Make `isTransientRoomFailure` return `false` (`plannerRoom.ts`) | `status 429/500/502/503: keeps membership, surfaces reconnecting, and retries with bounded exponential backoff`, `"a network error (fetch rejects) keeps membership, surfaces reconnecting, and retries with backoff"`, `"a transient failure on a later poll keeps membership and last valid dataset, shows reconnecting, retries, and resets to 4000 ms on recovery"` (6 failed) |

## Unverified

Real browser behaviour; real identity change through the identity middleware (the sweep was exercised through `sweepOnIdentityChange`); server 45-second stale participant rule, 30-minute abandoned room grace and 24-hour expiry (backend, not exercised here); a backend restart losing a room.
