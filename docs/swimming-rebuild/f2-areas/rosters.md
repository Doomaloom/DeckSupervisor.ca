# F2 area split: session forms, Requests and Rosters

Area: `features/decksupervisor/{session-management,ManageSessions,Requests,Rosters,Schematic}`. Base 4c748fc. All moves are whole declarations, byte-identical (only `export` added or removed); consumers keep their import paths except where noted.

## Module map

| File | Before (lines) | After (lines) | Owns |
|---|---|---|---|
| `session-management/hooks/useManageSessionForm.ts` | 1,212 | 1,040 | the hook (16 `useState`, load effects, save, autosave, overlap warning) |
| `session-management/utils/manageSessionRosterSync.ts` | - | 178 (new) | `buildAssignedInstructorMap`, `applyAssignedInstructorsToRosters`, `getRemovedCodeDependencyMessage`, `restoreEditedStudentLevels`, `refreshImportedSessionDataForSession` |
| `Rosters/Rosters.logic.ts` | 1,011 | 928 | `useRostersLogic` (part-time view and the full-time workflow) |
| `Rosters/fullTimeStorage.ts` | 71 | 102 | adds `StoredFullTimeRosters`, `getFullTimeRostersStorageKey`, `saveStoredFullTimeRosters` |
| `Rosters/fullTimeRosterItems.ts` | - | 61 (new) | `FullTimeRosterItem`, `FullTimeRequestDraft`, `emptyFullTimeRequestDraft`, `convertClassRosterToItem` |
| `Rosters/fullTimePlanning.ts` | 752 | 4 | barrel: `export *` of the four modules below |
| `Rosters/planning/normalizeStoredState.ts` | - | 123 (new) | reason options, empty day assignments, assignment and request-entry normalisers |
| `Rosters/planning/requestCsv.ts` | - | 76 (new) | `parseFullTimeRequestCsv`, `createRequestId` |
| `Rosters/planning/requestMatching.ts` | - | 388 (new) | name normalisation, Levenshtein, phone/name matching, auto-assign, request counts, roster-instructor sync |
| `Rosters/planning/daySchedule.ts` | - | 168 (new) | `sortDayKeys`, day students/instructors/columns, common break, AM/PM periods |
| `Requests/Requests.logic.ts` | 515 | 491 | `tabButtonClass`, `useRequestsLogic` |
| `Requests/requestsTypes.ts` | - | 30 (new) | `LoadedRequestsFile`, `LoadedRosterFile`, `AssignmentDraft`, `emptyAssignmentDraft` |
| `Requests/requestsAnalysis.ts` | 468 | 179 | `analyzeInstructorRequests`, day index; re-exports the three CSV names it used to define |
| `Requests/requestsCsv.ts` | - | 241 (new) | day map, `normalizePersonName`, `normalizeDayToken`, `parseRequestsCsv` |
| `Requests/requestsAnalysisTypes.ts` | - | 55 (new) | result types |
| `Schematic/hooks/useSchematicBoard.ts` | 513 | 462 | the hook |
| `Schematic/utils/boardMoves.ts` | - | 54 (new) | `sortCoursesByStart`, `clearSelectionAndDrag`, `findSwapCandidatesForBlock` |
| `Schematic/hooks/useFullTimeSchematicView.ts` | 639 | 565 | the hook |
| `Schematic/utils/fullTimeSchematicSessions.ts` | - | 78 (new) | row types, location normalisers, `buildBookedCountByCode` |

Un-exported (used only in their own file, no importer, no `vi.mock` by name): `matchesSessionIdentity`, `InferredSessionWindow`, `AttendancePrintItem` (Rosters/utils), `SaveFailure`, `OwnLevelSwimmer`, `DayPeriod`, `buildTimeKey`, `RequestAwareLayout`, `FullTimeRequestListPanel.logic`'s `FullTimeRequestDraft`; after the splits also `sanitizeInstructorNames`, `buildStudentsForDay`, `buildInstructorMapForDay`, `findCommonBreakMinute`, `formatMinutesAsClock`, and the three result types only used inside `requestsAnalysisTypes.ts`.

## Pinning tests

- Roster-sync helpers (dirty-state/level-edit restoration, cross-day dependency messages, CSV refresh): `manageSessionRosterSync.characterization.test.ts` (new, first commit), `restoreEditedStudentLevels.test.ts`, `restoreClassLevel.test.ts`. No test exercises the real `useManageSessionForm` (`ManageSessions.test.tsx` mocks it), which is why the hook body was not split.
- Request parsing, matching, auto-assign order, instructor votes, AM/PM periods: `fullTimePlanning.test.ts`; stored shapes and keys: `fullTimeStorage.characterization.test.ts`; roster edits and requests: `useRosterEdits*.test.*`, `useCustomRosters*.test.*`, `Rosters.test.tsx`.
- Requests CSV and analysis: `requestsAnalysis.test.ts`, `Requests.test.tsx`.
- Drag and swap: `drag.test.ts`, `useSchematicSchedule.drag.test.tsx`, `useCoursePointerDrag.test.tsx`; the swap-candidate helpers had no direct test, so `useSchematicBoard.helpers.characterization.test.ts` was added first. Booked-count and location helpers: `useFullTimeSchematicView.helpers.characterization.test.ts` (added first).

## Deliberately not split

- `useManageSessionForm` (1,040 lines left), `useNewSessionForm`, `useRostersLogic` (928), `useRequestsLogic`: each is one hook whose state, effects and save closures share refs (`activeScope`, `mounted`, `persistedSession`, `lastLoadedSessionIdRef`) and `setState` callbacks that persist inside the updater. Splitting them changes the number or order of hook calls or callback identity, and no test renders the real `useManageSessionForm`. The plan's further steps (`useSessionEditFields` reducer, `useFullTimeRequests`, `useFullTimeInstructorAssignments`, `useRequestsAnalysis`, `sessionOverlap`, `saveSessionEdits`) need rewrites of closures or new hook-level tests; they belong with F3-F5, where those effects are rewritten anyway. The overlap warning and save body are inline inside the hook, not whole declarations.
- `useSchematicSchedule`, `useDashboardScope`, `useSessionAutosave`: no top-level pure helpers to lift.

## Inputs for F3-F5

- Server data: current session and team (via `useCurrentSession`/`useCurrentTeam`), `fetchMySessions` (`ownedSessions`), `fetchSessionInstructors`, `fetchCurrentTeams`, request assignments (`fetchRequestAssignments`), schematics and team sessions in `useFullTimeSchematicView`, `fetchCsvAnalyze` results (private bodies stay in services; `File` objects never in the store).
- Selection: `currentSessionId`, active tabs, filters (`fullTimeDayFilter`, level, search), selected schematic course codes.
- Local draft: all `edit*` fields in `useManageSessionForm` and the new-session form fields (reducer candidates, the snapshot is compared by `useSessionAutosave`), `fullTimeRequestDraft`, `assignmentDraft`, instructor rows (`editInstructors`, `persistedInstructors` ref).
- Browser-held (keep exact storage backends): scoped students, schedules, instructor courses, custom rosters, CSV import dataset and extracted classes (`cob:<scope>:` keys), `cob:full-time-rosters:<team>`, `cob:full-time-instructor-assignments:<team>:<term>`, `cob:full-time-request-list:<team>:<term>`, guest sessions.
- Refs and flags that must stay outside any store: `mounted`, `activeScope`, `persistedSession`, `inferredTimesSessionIdRef`, `lastLoadedSessionIdRef`.
