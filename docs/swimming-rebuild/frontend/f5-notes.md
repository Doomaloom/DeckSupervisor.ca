# F5 resource 4: notes, reports, assignments, roster edits and totals

Base `e3e6b9c`, branch `sr/m3-f5-notes-complete`. Scope: row 4 of the F5 table in `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Frontend only. No backend, package, storage format, or transport change; no RTK Query endpoint and no tag was added (`baseApi.ts` is untouched).

## Decision in one paragraph

Every response of this resource carries personal data (free text in notes and reports, author names and emails, employee names, instructor names in assignments and totals, and unsalted SHA-256 swimmer name hashes in roster edits). Nothing from them goes into Redux. Five account-scoped loaders OUTSIDE Redux (`state/api/staffing/notes.ts`, `reports.ts`, `rosterEditsAssignments.ts`, `rosterEdits.ts`, `totals.ts`) reuse `sessionsLoader.ts` (`sharedRead`, `sessionReadKey`, `SupersededReadError`, `identityCleanup`) and `sessionsScope.ts` (`useSessionLoaderScope`, `useSessionGeneration`) to deduplicate concurrent in-flight reads, clone answers per caller, drop late answers/failures on identity change, and bump per-resource write epochs on writes via `lib/notesDataEvents.ts`. In `StaffNotes`, guest `localStorage` vs signed-in transport now sit behind one `StaffEntriesTransport` interface (`StaffNotes/staffEntriesTransport.ts`) while preserving autosave, retries, and queued edits.

## Classification (from actual Go handlers)

| Response | Go handler & shape (`backend/internal/http/handlers/`) | Personal data | Where it lives |
|---|---|---|---|
| `GET /api/session-notes` | `staff_entries.go` (`SessionNotes`): `{ notes: [{ id, session_id, created_by, created_at, note_type, text, employee_name, done, author?, session? }] }` | Free text (`text`), employee names (`employee_name`), author `first_name`/`last_name`/`email` | Shared loader `state/api/staffing/notes.ts` outside Redux (in-flight only), then component state |
| `GET /api/session-reports` | `staff_entries.go` (`SessionReports`): `{ reports: [{ id, session_id, created_by, created_at, updated_at, title, report_data, author?, session? }] }` | Free text (`title`, `report_data` feedback/coaching/safety/staff entries), author names & email | Shared loader `state/api/reporting/reports.ts` outside Redux (in-flight only), then component state |
| `GET /api/request-assignments` | `request_assignments.go` (`GetRequestAssignments`): `{ assignments: [{ id, eventId, term, location, instructor, createdAt, updatedAt }] }` | Instructor names (`instructor`), free-text `location` | Shared loader `state/api/rosters/rosterEditsAssignments.ts` outside Redux (in-flight only), then hook state |
| `GET /api/roster-edits?sessionId=` | `roster_edits.go` (`GetRosterEdits`): `{ rosterEdits: [{ code, level }], studentEdits: [{ code, student_name_hash, level }] }` | `student_name_hash` (unsalted SHA-256 of normalized swimmer name — confirmation oracle) | Shared loader `state/api/rosters/rosterEdits.ts` outside Redux (in-flight only), then applied to `sessionStorage` / hook state |
| `GET /api/report-cards/totals?session=&teamId=` | `report_cards.go` (`ReportCardTotals`): `{ totals: [{ instructor, number_of_report_cards }] }` | Instructor names (`instructor`) | Shared loader `state/api/reporting/totals.ts` outside Redux (in-flight only), then hook state |
| Store (Redux) | `selection.sessionId`, `auth.generation`, `auth.status` (F3/F4) | None (ids, counters, enum) | Read via `useCurrentSession`, `useSessionLoaderScope`, and `useSessionGeneration` |

## Loader design & write-epoch invalidation

All five loaders pass `[generation, userId.toLowerCase(), kind, ...scopingArgs, epoch]` into `sessionReadKey` + `sharedRead` (`sessionsLoader.ts`):

| Loader | Scoping arguments in key | Write-epoch trigger |
|---|---|---|
| `loadSessionNotes` (`state/api/staffing/notes.ts`) | `session` + lower-cased `sessionId`, OR `team` + lower-cased `teamId`, lower-cased `season`, `year` (tab excluded because request does not depend on tab) | `invalidateNotes()` via `onNotesDataWritten("notes")` on `createSessionNote`, `updateSessionNote`, `deleteSessionNote` success, and directly in `createRemoteStaffEntriesTransport` |
| `loadSessionReports` (`state/api/reporting/reports.ts`) | Same as `loadSessionNotes` | `invalidateReports()` via `onNotesDataWritten("reports")` on `createSessionReport`, `updateSessionReport`, `deleteSessionReport` success, and directly in `createRemoteStaffEntriesTransport` |
| `loadRequestAssignments` (`state/api/rosters/rosterEditsAssignments.ts`) | `filters?.term ?? ""`, `filters?.location ?? ""` | `invalidateAssignments()` via `onNotesDataWritten("assignments")` on `createRequestAssignment`, `updateRequestAssignment`, `deleteRequestAssignment` success, and in `Requests.logic.ts` |
| `loadRosterEdits` (`state/api/rosters/rosterEdits.ts`) | Lower-cased `sessionId` | `invalidateRosterEdits()` on write start AND settlement in `useRosterEdits.ts`, plus `onNotesDataWritten("roster-edits")` on `upsertRosterLevelEdit`, `upsertRosterStudentLevelEdit`, `deleteRosterStudentLevelEdit`, `setRosterClassLevel` success |
| `loadReportCardTotals` (`state/api/reporting/totals.ts`) | Lower-cased `teamId`, `sessionLabel` | `invalidateTotals()` via `onNotesDataWritten("totals")` when `syncReportCards` succeeds (unless `status === "blocked_unassigned"`), and in `ReportCards.logic.ts` |

Additional protections:
- **Guest vs signed-in seam (`StaffEntriesTransport`)**: `StaffNotes/staffEntriesTransport.ts` defines one `StaffEntriesTransport` interface with `createGuestStaffEntriesTransport` (`localStorage` via `buildStorageKey`) and `createRemoteStaffEntriesTransport` (`loadSessionNotes`, `loadSessionReports`, `serverApi` mutations). `useRosterEdits.ts` preserves guest `sessionStorage` writes vs signed-in queued server saves.
- **No stuck loading flags & no stale writes**: `Requests.logic.ts` (`assignmentsLoading`, `assignmentSaving`), `ReportCards.logic.ts` (`employeeTotalsLoading`), `StaffNotes.logic.ts`, and `useRosterData.ts` catch `isSupersededRead(error)` silently without leaving loading flags `true`. `StaffNotes.logic.ts` tracks `notesWriteSeqRef` so a pre-write `loadNotes` settling after an optimistic/post-write add/delete/toggle cannot overwrite the post-write state. `useRosterEdits.ts` resets `inFlight`, `retries`, `afterFailedClass`, `queues`, `savedTimers`, and `saveStates` on `generation` change, and `useRosterEdits.ts` / `useSessionReports.ts` check `startedGeneration === generationRef.current` before applying late write completions to UI state or `sessionStorage`.
- **`applySavedLevelEditsToStoredRoster` compatibility**: `useRosterEdits.ts` uses `withRosterEditsLoaderScope(scopeOf(), ...)` + `lib/notesDataEvents.ts` so `applySavedLevelEditsToStoredRoster` captures `getActiveRosterEditsReader()` synchronously before its first `await` (and `withActiveRosterEditsReader` restores the previous reader synchronously in `try/finally`, preventing overlapping async calls from leaking the reader) while keeping its exact 4-argument call signature pinned by `useRosterEdits.test.ts` and retaining direct `fetchRosterEdits` fallback for standalone callers (`Print.logic.ts`, `rosterEdits.test.ts`).

## Appendix B: Resource 4 API exports

| Export (`lib/serverApi.ts` / `lib/api/`) | Disposition | Notes |
|---|---|---|
| `fetchSessionNotes` | adapted | Called through `loadSessionNotes` (`state/api/staffing/notes.ts`); signature and HTTP request unchanged |
| `createSessionNote`, `updateSessionNote`, `deleteSessionNote` | adapted | Request unchanged; emit `notifyNotesDataWritten("notes")` after success |
| `fetchSessionReports` | adapted | Called through `loadSessionReports` (`state/api/reporting/reports.ts`); signature and HTTP request unchanged |
| `createSessionReport`, `updateSessionReport`, `deleteSessionReport` | adapted | Request unchanged; emit `notifyNotesDataWritten("reports")` after success |
| `fetchRequestAssignments` | adapted | Called through `loadRequestAssignments` (`state/api/rosters/rosterEditsAssignments.ts`); signature and HTTP request unchanged |
| `createRequestAssignment`, `updateRequestAssignment`, `deleteRequestAssignment` | adapted | Request unchanged; emit `notifyNotesDataWritten("assignments")` after success |
| `fetchRosterEdits` | adapted | Called through `loadRosterEdits` (`state/api/rosters/rosterEdits.ts`) in `useRosterData`, `ReportCards`, and `useRosterEdits` reload; retained direct in `Print.logic.ts` (Resource 3) and `rosterEdits.test.ts` |
| `upsertRosterLevelEdit`, `upsertRosterStudentLevelEdit`, `deleteRosterStudentLevelEdit`, `setRosterClassLevel` | adapted | Request unchanged; emit `notifyNotesDataWritten("roster-edits")` after success |
| `fetchRosterLevelEdits`, `fetchRosterStudentEdits` (`lib/api/rosters/rosterEdits.ts`) | retained | Kept as compatibility exports for existing module unit mocks (`useRosterData.test.ts`, `ReportCardsSchematic.test.tsx`); migrated callers now use `loadRosterEdits` (1 GET instead of 2) |
| `applySavedLevelEditsToStoredRoster`, `hashStudentNames`, `applyPersistedLevelEdits` | adapted / retained | `applySavedLevelEditsToStoredRoster` reads via `getActiveRosterEditsReader() ?? fetchRosterEdits` so `useRosterEdits` shares `loadRosterEdits` without changing its 4-arg signature |
| `fetchReportCardTotals` | adapted | Called through `loadReportCardTotals` (`state/api/reporting/totals.ts`); signature and HTTP request unchanged |
| `syncReportCards`, `syncReportCardsForDay` | adapted | Request unchanged; `syncReportCards` emits `notifyNotesDataWritten("totals")` after success when `status !== "blocked_unassigned"` |

No export was removed from `lib/serverApi.ts` (`serverApi.characterization.test.ts` passes unchanged).

## Request counts, before and after

| Scenario | Before | After | Source |
|---|---|---|---|
| `StaffNotes`: mount notes read | 1 GET | 1 GET | `StaffNotes.requests.characterization.test.tsx` |
| `StaffNotes`: StrictMode mount notes read | 2 GET | 1 GET | `StaffNotes.requests.characterization.test.tsx` (`F5: was 2`) |
| `StaffNotes`: switch to Todo tab, then Report tab | +1 notes GET, +1 reports GET | unchanged | `StaffNotes.requests.characterization.test.tsx` |
| `StaffNotes`: add note (no extra GET after write) | 1 POST, 0 extra GET | unchanged | `StaffNotes.requests.characterization.test.tsx` |
| `StaffNotes`: guest mode | 0 | 0 | `StaffNotes.guest.characterization.test.tsx` |
| `Requests`: mount assignments read | 1 GET | 1 GET | `Requests.requests.characterization.test.tsx` |
| `Requests`: StrictMode mount assignments read | 2 GET | 1 GET | `Requests.requests.characterization.test.tsx` (`F5: was 2`) |
| `Requests`: create / delete assignment | 1 POST / 1 DELETE, 0 extra GET | unchanged | `Requests.requests.characterization.test.tsx` |
| `ReportCards`: full-time totals mount | 1 GET | 1 GET | `ReportCards.requests.characterization.test.tsx` |
| `ReportCards`: full-time totals StrictMode mount | 2 GET | 1 GET | `ReportCards.requests.characterization.test.tsx` (`F5: was 2`) |
| `ReportCards`: part-time owner roster-edits read | 2 GET | 1 GET | `ReportCards.requests.characterization.test.tsx` (`F5: was 2`) |
| `Rosters` (`useRosterData`): signed-in roster-edits read | 2 GET | 1 GET | `useRosterData.requests.characterization.test.tsx` (`F5: was 2`) |
| `Rosters` (`useRosterData`): StrictMode roster-edits read | 2 GET | 1 GET | `useRosterData.requests.characterization.test.tsx` (`F5: was 2`) |
| `Rosters` (`useRosterData`): guest mode | 0 | 0 | `useRosterData.requests.characterization.test.tsx` |
| `Print` (`applySavedLevelEditsToStoredRoster`): standalone call | 1 GET | 1 GET | `useRosterData.requests.characterization.test.tsx` |

## Existing tests edited

**None.** Zero pre-existing test files or fixtures were modified.

In our own newly added characterization files (committed at `597339f` before production edits), 5 deduplicated request-count expectations (6 assertions total across the 4 files) were updated from `2` to `1` in commit `2e5e258` with `// F5: was 2` comments as concurrent identical reads now share one HTTP request:
- `ReportCards.requests.characterization.test.tsx` (lines 84, 113)
- `Requests.requests.characterization.test.tsx` (line 43)
- `useRosterData.requests.characterization.test.tsx` (lines 45, 59)
- `StaffNotes.requests.characterization.test.tsx` (line 167)

## Behaviour changes and plan line licensing each

| Change | Plan licence |
|---|---|
| Concurrent identical reads share one HTTP request (StrictMode mounts and `fetchRosterLevelEdits` + `fetchRosterStudentEdits` pairs drop from 2 GETs to 1 GET) | F5 shared rule: "Keep a single shared, account-scoped loader outside Redux where a complete response contains personal data. Preserve error handling, request deduplication and stale-response protection" |
| Identity switch (`A -> B`) clears prior account's assignments, employee totals, notes, and reports immediately, drops superseded in-flight reads (`SupersededReadError`), clears loading flags, and skips late save cache writes | F3/F5 scope isolation & shared-transport rules: late answer after identity change is never shown; loading flags do not stay stuck; zero cross-scope storage writes |
| Successful writes bump the resource's write epoch so subsequent reads never join pre-write in-flight reads | F5 row 4 & shared loader invalidation: write-epoch invalidation after writes |
| Pre-write `loadNotes` settling after a note/todo write does not overwrite post-write state | F5 row 4: preserve post-write state without extra GET |

## Behaviour to UUID / store-path mirror test table

| Non-UUID characterization / unit behaviour | UUID / real-store mirror test |
|---|---|
| `StaffNotes`: signed-in load notes, add note, toggle todo, autosave report (`StaffNotes.requests.characterization.test.tsx`, `StaffNotes.test.tsx`) | `Notes.uuid.test.tsx` -> `StaffNotes: loads notes, adds a note, toggles todo, autosaves report using UUID sessionId from the store` |
| `StaffNotes`: full-time team + term notes (`StaffNotes.requests.characterization.test.tsx`) | `Notes.uuid.test.tsx` -> `StaffNotes full-time UUID team + term: reads team notes and ReportCards full-time UUID team totals (including null totals)` |
| `StaffNotes`: `guest -> A -> B -> A` delayed answers, same-user refresh, outage with markers, sign-out & guest isolation (`StaffNotes.guest.characterization.test.tsx`, `StaffNotes.requests.characterization.test.tsx`) | `app/__tests__/store/store.notes.flow.test.tsx` -> `isolates guest local storage and accounts A/B across delayed reads, refresh, and outage` |
| `Requests`: load, create, delete, refused/error handling (`Requests.requests.characterization.test.tsx`, `Requests.test.tsx`) | `Notes.uuid.test.tsx` -> `Requests with real store: loads, creates, surfaces refused create, and deletes through the shared loader` |
| `Requests`: `A -> B` delayed read, same-user refresh, `assignmentsLoading` never stuck, unmount while pending | `app/__tests__/store/store.notes.flow.test.tsx` -> `drops superseded reads without leaving assignmentsLoading stuck and does not refetch on same-user refresh` & `clears assignmentsLoading when superseded directly by clearSessionLoader and handles unmount while pending` |
| `ReportCards`: full-time totals, null totals, `A -> B` delayed read (`ReportCards.requests.characterization.test.tsx`, `ReportCards.test.tsx`) | `Notes.uuid.test.tsx` -> `StaffNotes full-time UUID team + term...`; `app/__tests__/store/store.notes.flow.test.tsx` -> `full-time A -> B clears employeeTotalsLoading, drops stale totals, and keeps instructor names out of Redux` |
| `ReportCards`: part-time owner roster-edits, schematic, sync, `blocked_unassigned` (`ReportCards.requests.characterization.test.tsx`, `ReportCardsSchematic.test.tsx`) | `app/__tests__/store/store.notes.flow.test.tsx` -> `part-time UUID sessionId reads roster-edits once and syncs report cards through the store`; `Notes.uuid.test.tsx` -> `ReportCards: full-time UUID team loads totals and part-time UUID session surfaces blocked_unassigned warning` |
| `Rosters`: `useRosterData` & `useRosterEdits` load, optimistic save, failure + retry, cross-account late save guard (`useRosterData.requests.characterization.test.tsx`, `useRosterEdits.requests.characterization.test.tsx`) | `Notes.uuid.test.tsx` -> `Rosters: loads saved edits once for UUID sessionId and queues optimistic edits + retry on failure`; `app/__tests__/store/store.notes.flow.test.tsx` -> `drops late roster-edit reads and late save confirmations after an identity change` |

## Planted faults (all restored after verification)

| # | Fault planted | Failing test |
|---|---|---|
| 1 | `state/api/staffing/notes.ts`: omitted `generation` from `sessionReadKey` (hardcoded `0`) | `notesLoaders.test.ts` -> `separates reads by generation, userId, and every scoping argument` |
| 2 | `state/api/reporting/totals.ts`: omitted `sessionLabel` from `sessionReadKey` | `notesLoaders.test.ts` -> `separates reads by generation, userId, and every scoping argument` |
| 3 | `state/api/rosters/rosterEditsAssignments.ts`: omitted `filters?.term` and `filters?.location` from `sessionReadKey` | `notesLoaders.test.ts` -> `separates reads by generation, userId, and every scoping argument` |
| 4 | `state/api/staffing/notes.ts`: made `invalidateNotes` a no-op | `notesLoaders.test.ts` -> `write-epoch invalidation prevents post-write reads from joining pre-write in-flight reads` |
| 5 | `lib/api/staffing/staffEntries.ts`: removed `notifyNotesDataWritten("notes")` from `createSessionNote` | `notesLoaders.test.ts` -> `createSessionNote preserves exact request init and notifies once on success` |
| 6 | `Requests.logic.ts`: disabled `if (isSupersededRead(loadError))` guard | `store.notes.flow.test.tsx` -> `clears assignmentsLoading when superseded directly by clearSessionLoader and handles unmount while pending` |
| 7 | `useRosterEdits.ts`: removed `startedGeneration !== generationRef.current` check after `await plan.persist?.()` | `store.notes.flow.test.tsx` -> `drops late roster-edit reads and late save confirmations after an identity change` |
| 8 | `StaffNotes.logic.ts`: removed `startedWriteSeq !== notesWriteSeqRef.current` guard in `load` | `StaffNotes.requests.characterization.test.tsx` -> `adds and toggles a todo: POST {note_type: todo, done: false}, PATCH {done: true}` |
| 9 | `StaffNotes.logic.ts`: bypassed `isGuest` transport branch so guests hit remote transport | `StaffNotes.guest.characterization.test.tsx` -> 5 guest tests failed |

## Checks

| Check | Result |
|---|---|
| `./node_modules/.bin/tsc --noEmit` | clean (exit 0) |
| `npm run check:deps` | 0 new, 0 disappeared (`729` files, `2831` edges) |
| `npm run build` | `39` JS chunks; main chunk `index-Db3jrP6P.js` `1,732.13 kB` (`417.10 kB` gzip) |
| `npm run test:run -- --maxWorkers=4` | `263` files passed (`263`), `2,884` tests passed, `5` pre-existing skipped (`2,889` total) |
