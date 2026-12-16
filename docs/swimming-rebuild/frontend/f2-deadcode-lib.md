# F2 (first part): dead code removal and `lib/` organisation

Branch `sr/m3-f2-deadcode-lib`, based on `1fe5d54`. Zero behaviour change. Base numbers: 194 test files, 2,063 tests, 49 files in `dist/assets`.

## Phase 1: removals

Every candidate came from section 3.3 of the older plan and was re-proved against the current tree: a resolved-import scan (TypeScript compiler API, static, type, re-export, dynamic, `vi.mock` edges, `import.meta.glob`, `?raw`/`?url`), plus a text search of `frontend/scripts`, root `scripts/`, `index.html`, HTML fixtures, `vite.config.*`, `package.json`, READMEs, `backend/` and `../rec-tablet`. A second scan lists every export with zero importers (source and tests); a third finds files with zero inbound edges. After each batch the scans were re-run to find newly orphaned code.

| Removed | Proof of no consumer (last consumers) | Tests removed | Effect |
|---|---|---|---|
| `Print/SchematicPrintTable/` (component + logic) | zero inbound edges; only the plan text names it | none | -248 lines |
| `masterlist/FormattingOptionsPanel/`, then `masterlist/utils.ts` (`optionClass`, only importer was the panel), `emptyInstructor`, `columnOptionItems`, `ColumnOptionItem` | zero importers; the panel's other imports (`constants`, `MasterlistLayoutControls`) stay live through the Print modals | none | |
| `Attendance.logic.ts` (`useInstructorPlaceholderLogic`) | single export, never imported | none | |
| `general-components/examples/GeneralComponentsExample.tsx` | no file references it (the README no longer mentions it) | none | |
| `lib/csv.ts` (`parseStudentsFromCsv`) | zero importers; live CSV helpers are `shared/csv/` | none | |
| `Print.logic`: `buildPdfFilename`, `toFileToken` | zero importers; `toFileToken` read only by `buildPdfFilename` | none | |
| `StaffNotes/constants.normalizeSeason`; `session-management/types`: `SessionFormState`, `SessionIdentityResult`; `sessionIdentity.getSessionSourceLocations`; `reportCardSync.isUnassignedInstructor` (+ `UNASSIGNED_LABEL`); `shared/session/sourceLocations.sessionIncludesSourceLocation`; `print/attendance/types.AttendancePrintPage`; `results/completedPrint.CompletedBatch`; `results/translate`: `currentSkillsFedBy`, `oldSkillsOf` | zero importers and zero in-file uses (tsc confirms) | none | |
| `serverApi`: `fetchCsvSessionCandidates`, `heartbeatPlannerShare`, `fetchInstructorAssignments`, `linkInstructorAssignment`, type `InstructorAssignment` | no importer, no string reference in src, scripts or backend callers; tests only mention them in `typeof import()` mock typings | none | |
| `lib/sessionPlanner.ts`: `parseSessionPlannerCsv`, `parseEmptyClassesPlannerCsv`, row types `CsvParticipantRow`/`CsvEmptyClassRow`, `dayMap`, 14 private helpers (`normalizeDay`, `parsePositiveNumber`, `parseAttendeeStatus`, `parseAttendeeName`, `parseEventSchedule`, `parseDateString`, `getSeasonAndYearFromDates`, `extractTimeAndDate`, `formatTime12h`, `buildEventTimeRange`, `normalizeFacilityKey`, `buildSessionKey`, `buildClassKey`) and the imports they needed | parsers have zero importers in source and tests; the active two-file import is `fetchSessionPlannerAnalyze` -> `/api/session-planner/analyze` (`SessionPlanning.logic.ts`), pinned by `SessionPlanning.import.characterization.test.tsx`; the backend handler `backend/internal/http/handlers/session_planner_csv.go` has its own tests. Helpers were selected by reachability from every export that still has an importer (script, not line ranges) | none (no test covered the parsers) | file 1,855 -> 1,072 lines; planner tests (140) pass before and after |
| `useFullTimeSchematicView`: returned fields `fullTimeRosterItems`, `fullTimeRosterDayOptions`, `fullTimeRosterLevelOptions`, `filterFullTimeRosters`, `selectedSessionSchematic` and the four builders, the `FullTimeRosterItem` type and 4 imports only they used | see the field table below | none | |
| `lib/supabaseClient.ts`, `browserStorage.supabaseSessionStorage`, `@supabase/supabase-js` and 9 transitive packages, `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` typings | see Supabase section | 1 test case (`browserStorage` adapter "Supabase session adapter delegates...": its only subject was the removed adapter) | |

Un-exported (kept, `export` keyword dropped) because nothing outside the file imports them: lib 4, shared 21, workflows 11 symbols (commits `2e34976`, `a63fe81`, `b7bd292`). Not touched on purpose: storage modules (names fixed by Appendix A and the storage tests), `serverApi` and `rosterEditsApi` types (F5 inventory), `sessionPlanner`, `authClient`, `types/`, `shared/pdf/types.ts`, `app/`, `general-components/index.ts` (public barrel).

### Supabase client removal

- No emitted chunk contains the client. In the base build (`dist-base`) none of `GoTrueClient`, `PostgrestClient`, `RealtimeClient`, `StorageClient`, `x-client-info`, `@supabase` occurs; the only `supabase` string is the tutorial bucket URL. The client was unimported, so it was tree-shaken.
- Tutorial playback does not use it: `shared/tutorials/tutorialVideos.ts` builds `https://<project>.supabase.co/storage/v1/object/public/tutorial-videos/<file>` (or `VITE_TUTORIAL_VIDEOS_URL`) as plain URLs; `TutorialLibrary.test.tsx` passes.
- Typings removed (only `supabaseClient.ts` read them): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` in `src/vite-env.d.ts`. Kept: `VITE_TUTORIAL_VIDEOS_URL`. `.env*` untouched. Backend fallbacks (`backend/internal/config`, `VITE_SUPABASE_ANON_KEY` alias) and root scripts untouched.
- `npm uninstall @supabase/supabase-js --offline` (frontend only): `package.json` -1 line, `package-lock.json` -127 lines: removed `@supabase/{auth,functions,postgrest,realtime,storage,supabase}-js`, `@types/phoenix`, `@types/ws`, `iceberg-js`, `ws`; `@types/node` and `undici-types` became dev-only. The root `package-lock.json` has no entries. `npm ci --offline --ignore-scripts` in a scratch copy installs cleanly (255 packages) with no `@supabase` folder.

### Schematic hook fields (`useFullTimeSchematicView`)

Only caller: `Schematic.logic.ts` (passes the object whole as `fullTimeView` to `Schematic.component.tsx`, which reads fields by dotted access); `Schematic.test.tsx` mocks the hook.

| Field | Reader | Kept |
|---|---|---|
| `loadingSessions`, `loadingSchematics`, `days`, `selectedDay` (also `Schematic.logic`), `setSelectedDay`, `locationOptions`, `selectedLocationKey`, `setSelectedLocationKey`, `selectedSession`, `hasDbSchematic`, `hasExtractedClassesForLocation`, `hasMappedSchematicColumns`, `canRenderBoard`, `termSessions`, `columns`, `instructors`, `timeLabels`, `scheduleHeightRem`, `scheduleStartMinutes`, `schematicSessionLabel` | `Schematic.component.tsx` | yes (same order) |
| `selectedSessionSchematic` | none (value stays internal, read by `hasDbSchematic` and the course mapping) | field removed |
| `fullTimeRosterItems`, `fullTimeRosterDayOptions`, `fullTimeRosterLevelOptions`, `filterFullTimeRosters` | none | removed with their builders |

The hook's state, effects and subscriptions (`studentsByDay` etc.) are unchanged; only pure `useMemo` values nobody read were removed.

### Left in place and listed

- Zero importers, but referenced by a test (tests' subject): `sessionPlanner.getPlannerFillPercent`, `summarizePlannerCalls` (dataset characterization test), `authClient.getCurrentSession`, `storage.setFormatOptions`/`updateStudentForDay`/`clearDayData`, plus ~75 exports used only by tests (full list reproducible with the export scan).
- `rosterEdits.upsertRosterLevelEdit` (wrapper, no importer) and the `serverApi` function it wraps: left for the F5 resource inventory.
- `workflows/swimming/print/attendance/index.ts`: a barrel with zero importers, not on the checklist.
- 109 symbols in 43 `features/` files that are exported but only used inside their own file (area workers own these files and will move them; un-exporting would only create merge conflicts):

- `decksupervisor/DeviceExport/ExportSession/ExportSession.logic.ts`: ShareStatus
- `decksupervisor/DeviceExport/services/exportPackage.ts`: parseDate, ExportLessonPlan, ClassPackage
- `decksupervisor/FullTimerTools/FullTimerTools.logic.ts`: toTitleCase, TeamSessionRow, SessionTermOption, seasonRank
- `decksupervisor/Print/Day1OptionsModal/Day1OptionsModal.logic.ts`: Day1Options
- `decksupervisor/Print/MasterlistOptionsModal/MasterlistOptionsModal.logic.ts`: MasterlistExtras, OptionsGroupKey
- `decksupervisor/Print/Print.logic.ts`: MASTERLIST_FONT_SIZE_MIN, MASTERLIST_FONT_SIZE_MAX, clampMasterlistFontSize, clampSchematicScalePercent, BlockedPrintJob
- `decksupervisor/Print/SchematicOptionsModal/SchematicOptionsModal.logic.ts`: SchematicOptions
- `decksupervisor/Print/utils/printPayloads.ts`: buildRosterGroupsForPrint, SchematicPdfPayload, MasterlistPdfPayload, SchematicPrefetchPayload, formatGeneratedDate, getSessionWeek, formatMonthDay
- `decksupervisor/ReportCards/utils.ts`: LevelCount, InstructorSummary, EmployeeReportCardRow
- `decksupervisor/Requests/Requests.logic.ts`: LoadedRequestsFile, LoadedRosterFile, AssignmentDraft, emptyAssignmentDraft
- `decksupervisor/Requests/requestsAnalysis.ts`: RequestCsvRow, RequestMatch, UnmatchedRequest, InstructorRequestCount, ClassRequestSummary, DayRequestSummary
- `decksupervisor/Rosters/CustomRostersPanel/CustomRostersPanel.logic.ts`: buildTimeKey
- `decksupervisor/Rosters/FullTimeInstructorAssignmentsPanel/FullTimeInstructorAssignmentsPanel.logic.ts`: DayPeriod
- `decksupervisor/Rosters/FullTimeRequestListPanel/FullTimeRequestListPanel.logic.ts`: FullTimeRequestDraft
- `decksupervisor/Rosters/Rosters.logic.ts`: convertClassRosterToItem, FullTimeRosterItem, StoredFullTimeRosters, FullTimeRequestDraft, emptyFullTimeRequestDraft
- `decksupervisor/Rosters/SwitchBackDialog/SwitchBackDialog.component.tsx`: OwnLevelSwimmer
- `decksupervisor/Rosters/fullTimePlanning.ts`: sanitizeInstructorNames, buildStudentsForDay, buildInstructorMapForDay, findCommonBreakMinute, formatMinutesAsClock
- `decksupervisor/Rosters/hooks/useRosterEdits.ts`: SaveFailure
- `decksupervisor/Rosters/utils.ts`: AttendancePrintItem
- `decksupervisor/Schematic/utils/layout.ts`: RequestAwareLayout
- `decksupervisor/SessionPlanning/PlannerPlannedChangesModal/PlannerPlannedChangesModal.logic.ts`: PlannedChangeRow, PlannedChangeGroup
- `decksupervisor/StaffNotes/StaffNotes.logic.ts`: createId
- `decksupervisor/StaffNotes/constants.ts`: dayNames, getSessionYear
- `decksupervisor/StaffNotes/report/types.ts`: UpdateReportDraft
- `decksupervisor/StaffNotes/types.ts`: NoteTabKey, ReportTabKey, InstructorCoverEntry, ChallengingTimeEntry, NewClassLayoutEntry, SafetyConcernEntry, DeckSetupEntry, ParentFeedbackEntry, AdminWorkEntry, InitiativeEntry
- `decksupervisor/Team/Team.logic.ts`: TeamEntry, ProfileResult, InviteEntry, MemberEntry, SessionEntry
- `decksupervisor/masterlist/constants.ts`: FormatOptionItem
- `decksupervisor/session-management/sessionTimeInference.ts`: matchesSessionIdentity, InferredSessionWindow
- `instructor/InstructorHome/InstructorHome.logic.ts`: normalizedDay
- `instructor/LessonPlans/LessonEditor/EquipmentPicker/EquipmentPicker.component.tsx`: equipmentChoices
- `instructor/LessonPlans/LessonEditor/LessonEditor.logic.ts`: planContent, withDefaultWorkout, RowDrag
- `instructor/LessonPlans/LessonEditor/WorkoutBuilderModal/workoutPresets.ts`: WorkoutPreset
- `results/AttendanceDays.tsx`: AttendanceDaysProps
- `results/MarkReportCardModal.tsx`: MarkNavTarget, MarkTab
- `results/PrintOptionsModal.tsx`: PrintTab, ReportCardChoices, PrintOptionsModalProps
- `results/ReportCardOdditiesModal.tsx`: OdditySwimmerGroup, OdditiesClassGroup, ReportCardOdditiesModalProps
- `results/ResultsClassCard.tsx`: ResultsClassCardProps
- `results/StudentProgressModal.tsx`: StudentProgressModalProps
- `results/cardAlign.ts`: cleanCardAlign
- `results/cardMarking.ts`: CardMarkInput
- `results/completedPrint.ts`: assertClassPrintable, CompletedSwimmer, SkippedSwimmer, ReportCardClass
- `results/oddities.ts`: EquivalentGroup, OddityCriterion, EXCLUDED_CRITERIA, PlanNames, CriteriaChange, CriteriaPlanOptions, CriteriaPlan
- `results/outcomes.ts`: outcomeRecordId

## Phase 2: `lib/` organisation

### Inventory (before) and destination

| File(s) | Purpose | Importers (src / test) | Destination |
|---|---|---|---|
| `serverApi.ts` | 76 request functions over ~17 resources + shared `request` | 56 / 41 | split; **stays at `lib/serverApi.ts` as the barrel** |
| `resultsApi.ts` | Results sync client (own fetch, typed errors) | 12 / 20 | `lib/api/results/results.ts` |
| `customRostersApi.ts` | custom roster requests | 2 / 2 | `lib/api/rosters/customRosters.ts` |
| `rosterEditsApi.ts` | roster edit requests + local roster storage updates | 5 / 4 | `lib/api/rosters/rosterEdits.ts` |
| `reportCardSync.ts`, `rosterPrintUpdates.ts` | orchestration over `serverApi` (+ storage) | 2 / 2, 6 / 8 | `lib/api/` (same names) |
| `authClient.ts` | cookie auth client, refresh, listeners | 3 / 4 | `lib/auth/authClient.ts` |
| `browserStorage`, `storageScope`, `storage`, `sessionStorage`, `teamStorage`, `termStorage`, `extractedClassesStorage`, `csvImportDatasetStorage`, `loadedRosterSession` | scoped browser storage stores | 3-24 / 1-41 | `lib/storage/` (names kept) |
| `printPdfCache`, `lessonPlanCache`, `legacyInstructorPdfCacheCleanup` | IndexedDB print cache; lesson plan memory cache; legacy cache cleanup (live migration) | 3, 1, 1 | `lib/cache/`, `lib/cache/migrations/` |
| `browserPrint`, `recoverStaleDeployment`, `appNotice` | popups/blob URLs; stale deployment reload; notice event | 3, 1, 12 | `lib/browser/` |
| `api.ts`, `csvImportReconcile.ts` | roster processing / CSV dataset reconciliation (not an API client) | 3 / 4, 2 / 0 | `shared/rosters/rosterProcessing.ts`, `shared/rosters/csvImportReconcile.ts` |
| `sessionPlanner.ts` (+4 tests) | planner dataset logic, used only by SessionPlanning | 8 / 4 | stays: the Planner area worker moves it (F1 split proposal) |
| `time.ts`, `torontoDate.ts` | text time extraction, Toronto date | 6, 4 | stay: `shared/schedule/time.ts` already exists with different content and modules may not be merged |

Not renamed: `sessionStorage.ts` (the plan suggests `sessionsStore`) and the other storage files keep their names; renaming is a separate, purely cosmetic change that would touch every mock path again.

### Final tree

```
lib/
  serverApi.ts            barrel: export * from ./api/<resource> (path pinned, see below)
  http/request.ts         the one request wrapper (exported; byte-identical body)
  api/
    account.ts teams.ts sessions.ts csvAnalysis.ts requestAssignments.ts staffEntries.ts plannerShares.ts
    reportCards.ts schematics.ts rosterLevelEdits.ts printUpdates.ts deviceShares.ts instructor.ts
                          ^ barrel members: importable only from serverApi.ts and lib/api/
    results.ts customRosters.ts rosterEdits.ts reportCardSync.ts rosterPrintUpdates.ts  (+ tests)
                          ^ standalone clients: consumers import and mock them directly, as before
  auth/authClient.ts (+ test)
  storage/ browserStorage storageScope storage sessionStorage teamStorage termStorage
           extractedClassesStorage csvImportDatasetStorage loadedRosterSession (+ their tests)
  cache/   printPdfCache lessonPlanCache (+ tests), migrations/legacyInstructorPdfCacheCleanup (+ tests)
  browser/ browserPrint recoverStaleDeployment appNotice (+ tests)
  sessionPlanner.ts (+ tests), time.ts, torontoDate.ts
shared/rosters/ rosterProcessing.ts csvImportReconcile.ts
```

### Barrel design and why interception keeps working

- `frontend/scripts/browser-tests/test-activity-library-browser.mjs` runs a Vite plugin whose `load(id)` hook replaces the modules whose id ends with `/src/app/providers/AuthContext.tsx` and `/src/lib/serverApi.ts` with fixed text. A replaced module's own imports are never loaded. 33 tests `vi.mock` the same barrel path with factories.
- So the barrel stays at `lib/serverApi.ts` and is the only importer of the per-resource modules. Consumers still import `lib/serverApi`; the real fetch code is reachable only through it. The scripts' pattern strings are unchanged (nothing in `frontend/scripts` was edited).
- Checked mechanically: a Vite SSR load of `LessonPlans.component.tsx` with the script's exact replacement for `AuthContext.tsx` and `serverApi.ts` (scratch script, no browser) loads exactly one module under `src/lib/`: `lib/serverApi.ts`. No `lib/api/*`, `lib/http/*` or `lessonPlanCache` is pulled in, as before the split.
- Enforcement: new `check:deps` rule `api-barrel-private` (enforced, baseline 0). The barrel's members are computed from `lib/serverApi.ts`'s own re-export edges into `lib/api/`; any edge (static, type, dynamic, `vi.mock`) from anywhere else except `lib/api/` itself fails. Negative control: a probe file importing `../lib/api/staffing/teams` exits 1 with `NEW api-barrel-private`; removing it exits 0. The rule disappears with the barrel when F5 migrates consumers resource by resource.
- Evaluation order: `lib/serverApi.ts` used to import `lessonPlanCache` first. The barrel re-exports `./api/instructor` first, so `lessonPlanCache` still evaluates before the other resources (it reads the storage scope at load).
- Body identity: the 13 resource files and `http/request.ts` contain the original statements verbatim; the only edit is `export` on `request` and `RequestOptions`. Compared against the previous file: 974 non-import lines, identical as multisets.
- New `lib/serverApi.characterization.test.ts` pins the barrel's exact export list (72 functions, reviewed literal from the unsplit file). It was written after the split (not before, as the brief asks) but run and passed against the unsplit code too, in a temporary worktree at `56c5bd3`. Per-function URLs are pinned only where a real-`serverApi` test exists; the split is otherwise verified by the line-multiset identity above.
- Real-`serverApi` characterization tests (wire format, `LessonEditor.autosave`, `SessionPlanning.import`, planner share polling, roster edits, layout shell) run unchanged against the split barrel.

### Import cycle `lessonPlanCache` / `rosterPrintUpdates` / `serverApi`

All three edges back to `serverApi` are `import type` and are erased at runtime, so there is no runtime cycle before or after. After the moves: `cache/lessonPlanCache.ts` has `import type { LessonPlan } from "../serverApi"` (the barrel, so the private-module rule is respected); `api/printUpdates.ts` has `import type { RosterClassHash, RosterPrintUpdate } from "./rosterPrintUpdates"` (a barrel member importing a standalone client, type only); `api/rosterPrintUpdates.ts` imports the barrel at runtime. Pure moves do not change evaluation order or add edges.

### Commits (Phase 2)

One category per commit: `cc1850d` split barrel + rule, `2899727` auth, `f77029b` storage (19 files, 88 consumers updated), `e561475` cache, `b95be01` browser, `e4b62cd` standalone API clients, `1d8bdac` roster processing. Moves use `git mv`; every relative import, dynamic import, `vi.mock`/`vi.doMock`/`vi.importActual` path and `typeof import()` type in `src` was rewritten by a scripted TypeScript-AST pass and verified by `tsc` and the full suite.

## Checks

| Check | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `npm run test:run` | 194 files before; 195 after. Tests 2,063 - 1 (removed Supabase adapter case) + 2 (barrel export list) = 2,064 |
| `npm run build` | 49 files in `dist/assets`, same names; only `index` changes: 1,612.66 kB -> 1,611.71 kB (-0.95 kB, the removed hook builders); phase 2 changes no byte (sizes identical to phase 1) |
| `npm run check:deps` | exit 0, baselines unchanged, new enforced rule `api-barrel-private` at 0 |
| `npm run test:print-reference` | all 7 targets match after phase 1 and after phase 2 (attendance historical comparison: 46 failures, expected) |
| `git diff --stat 1fe5d54 HEAD -- frontend/test-fixtures backend` | empty |

Negative controls (temporary, restored): `credentials: "include"` -> `"omit"` in `lib/http/request.ts` fails 3 tests (`LessonEditor.autosave.characterization`: "loads with GET ... credentials include" and "the first edit saves exactly 100 ms later with PUT"; `usePlannerShareSession.polling.characterization`: "polls GET /api/planner-shares/..."); a broken import in `lib/api/staffing/teams.ts` fails `tsc` (TS2307); a probe file importing `lib/api/staffing/teams` fails `check:deps`. Removing the "dead" files is the state of the branch: build and the whole suite pass without them.

Browser scripts that would additionally cover these changes (not run): `test-activity-library-browser.mjs` (replaces `AuthContext.tsx` and `serverApi.ts` by filename: unchanged paths), `test-instructor-browser.mjs`, `test-instructor-links.mjs`, `test-results-browser.mjs`, `test-device-export.mjs`, `test-lesson-plan-pdf.mjs`.

Bugs seen and not fixed: none new. Observed: `lessonPlanCache` reads the storage scope once at module load (`let scope = getStorageScope()`), so evaluation order matters; kept first as before.
