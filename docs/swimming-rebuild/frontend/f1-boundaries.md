# F1 final boundaries (frontend dependency direction)

State at the end of step F1 (items 1 to 5). Rules are enforced by `frontend/scripts/check-dependency-direction.mjs` (`npm run check:deps`) against `frontend/scripts/dependency-direction-baseline.json`. The baseline may only shrink.

## Enforced rules

| Rule | Meaning | Baseline |
|---|---|---|
| `neutral-to-feature` | `shared/`, `lib/`, `types/`, `state/` must not import `features/` or `workflows/` | 0 |
| `neutral-ui-to-feature` | `components/`, `general-components/` must not import `features/` or `workflows/` | 0 |
| `workflow-to-feature` | `workflows/` must not import `features/` | 1 (test only, see below) |
| `results-domain` | Non-test files of `features/results` must not import `features/decksupervisor` or `features/instructor`, except `features/results/adapters/deviceExport.ts`, and that file only toward `features/decksupervisor/DeviceExport/services/` | 0 |

The checker resolves imports with the TypeScript compiler and counts static, type, re-export, dynamic, glob, JSON and `vi.mock` edges. `results-domain` ignores `*.test.ts(x)` files: Results tests seed and mock the real Device Export services and keep those edges (informational).

`workflow-to-feature` baseline entry: `workflows/swimming/print/lesson-plan/lessonPlanContent.test.ts` imports `activities` and `activityText` from `features/instructor/ActivityLibrary/activityLibrary.ts` to build its input rows from the real library. It is a test of a workflow that needs the instructor activity catalog. It clears when F2 moves the activity library model (the `activityLibrary.ts` catalog helpers, which read `workflows/swimming/curriculum/activities.json`) next to that catalog, or when the test builds its rows from the JSON directly.

## Stable entry points

| Name | Import from |
|---|---|
| `SupervisorResults` (route `/results`) | `frontend/src/features/results/index.ts` (implemented in `Results.component.tsx`; `app/routes.tsx` and the route tests still use the `Results.component` path) |
| `ResultsView` | `frontend/src/features/results/index.ts` |
| `InstructorResults` (rendered by `/instructor/attendance` through `Attendance`) | `frontend/src/features/instructor/Attendance/InstructorResults.component.tsx` |

`InstructorResults` lives in the instructor workspace because it is the only Results component that needs instructor hooks. Results never imports it.

## What each wrapper passes into `ResultsView`

| Prop | `SupervisorResults` | `InstructorResults` |
|---|---|---|
| `session` | the current session from `useCurrentSession` | the instructor session from `useInstructorSession`, normalised (`team_id: null`, `created_by: ''`, empty `source_locations` and `instructors`, null start and end times when absent) |
| `supervisor` | `true` | not passed (false: no grants request, no registry recovery, phone layout without filters) |
| `ownClassIds` | not passed (all classes) | `classes.map(c => c.id)` of the signed-in instructor |
| `onUploadCsv` | not passed | starts the roster CSV upload into the selected session through `useCsvImportFlow().requestCsvFile` |
| `key` | `` `${user?.id}:${session.id}` `` | `` `${user?.id}:${sessionId}` `` |

Guests: `SupervisorResults` shows the import-only notice and never mounts `ResultsView`. `InstructorResults` has no guest branch (the instructor routes are signed-in only).

## The one allowed adapter path (Device Export)

`frontend/src/features/results/adapters/deviceExport.ts` re-exports by name, from `features/decksupervisor/DeviceExport/services/`:

- `loadExportCourses` (class package loader)
- `loadRegistry`, `saveRegistry` (local registry store)
- `newRegistry`, types `ExportCourse`, `ExportRegistry`
- `recoverRegistry`, `courseSourceId`, `studentMatchKey`, `matchesKey` (result registry and identity matching)

Typed by the re-exported signatures themselves; adding a name means editing this one file and this document. `Results.component.tsx` and `identity.ts` import Device Export only here. Re-exports keep module identity, so `vi.mock` by the service path still applies.

## Neutral homes created in F1 for things Results shares

| Symbol | Now in |
|---|---|
| `Outcome`, `levelName`, `levelPassed`, `recommendedLevel` | `workflows/swimming/curriculum/progression/outcome.ts` (report cards import it there; `features/results/assessment/outcomes.ts` re-exports it for Results code and its test; record planning and corrections stay in `outcomes.ts`) |
| `buildSessionTitle` | `shared/session/sessionTitle.ts` (`Print/utils/printPayloads.ts` re-exports it) |
| `compareStudentNames` | `shared/students/compareStudentNames.ts` |
| Device Export test data (`session`, `classes`, `students`) | `src/test/deviceExportFixtures.ts` (also read by `scripts/browser-tests/test-device-export.mjs`) |
| Planner API types | `src/types/planner.ts` (`types/app.ts` no longer exports them) |

## Remaining informational edges

`cross-workspace` (24 edges, from 38 at the start of this step; 5 non-test):

| Class | Edges | Cleared by |
|---|---|---|
| Instructor wrapper composing Results: `InstructorResults.component.tsx` to `results/index.ts` | 1 | Kept by design: the instructor workspace composes the Results entry point (allowed direction) |
| The Device Export adapter re-exports | 4 | Kept by design: the single allowed adapter path |
| Results tests importing or mocking the real Device Export services (`exportPackage`, `exportStorage`, `loadExportCourses`, `resultRegistry`) | 18 | Kept: tests exercise the real services they mock. F2 may point static imports at the adapter |
| `Results.guest.test.tsx` mocking `InstructorSessionContext` (no longer imported by `SupervisorResults`; harmless) | 1 | F2, when the Results tests are reorganised |

`app-import` (130 edges, from 127; informational): files outside `app/` importing `app/` (AuthContext, `useCurrentSession`, `CsvImportFlowContext`, mocks). The three new edges are the moved wrapper (`AuthContext`, `CsvImportFlowContext`, already counted for Results before) and two type imports in `shared/session/sessionTitle.ts` that `printPayloads.ts` held before. They clear in F3 (store ownership: session, auth and CSV import state move out of `app/` context files).

## Proposal: splitting `lib/sessionPlanner.ts` (1,855 lines; not done now)

`lib/sessionPlanner.ts` mixes parsing, normalisation, persistence, merging, mutation helpers, save-state and presentation helpers. It imports only `lib/` and `shared/csv` helpers and `types/planner`, so the split is mechanical (whole functions, byte-identical, `lib/sessionPlanner.ts` kept as a re-export barrel until consumers move, then removed). Proposed modules under `lib/sessionPlanner/`:

| Module | Contents (current line ranges) |
|---|---|
| `parse/csvCommon.ts` | `normalizeDay`, `parsePositiveNumber`, `parseAttendeeStatus`, `parseAttendeeName`, `parseEventSchedule`, `parseDateString`, `getSeasonAndYearFromDates`, `extractTimeAndDate`, `formatTime12h`, `buildEventTimeRange`, `normalizeFacilityKey`, `buildSessionKey`, `buildClassKey` (101 to 356) |
| `parse/sessionCsv.ts` | `parseSessionPlannerCsv` (534 to 759) |
| `parse/emptyClassesCsv.ts` | `parseEmptyClassesPlannerCsv` (760 to 1012) |
| `normalize.ts` | `getPlannerClassBounds`, `sortPlannerClasses`, `normalizePlannerClassLanes`, `getCapacityBand`, `normalizePlannerClassMove`, `normalizePlannerClassEntry`, `normalizePlannerCallRecord`, `normalizePlannerDataset` (357 to 533, 1013 to 1074) |
| `persistence.ts` | `plannerDatasetKey`, `loadPlannerDataset`, `savePlannerDataset` (12, 1075 to 1100) |
| `merge.ts` | `mergeUnique`, `mergeSourceFileNames`, `hasParticipantData`, `mergePlannerClass`, `mergePlannerDatasets` (1101 to 1256) |
| `updates.ts` | `updatePlannerClassStatus`, `...Move`, `...Metadata`, `...Lanes`, `updatePlannerCallRecord` (1257 to 1366) |
| `saveState.ts` | `PLANNER_SAVE_STATE_VERSION`, save-state types, `buildPlannerSaveState`, `parsePlannerSaveState`, `applyPlannerSaveState`, `plannerSaveStateToText`, `plannerSaveStateToSharePayload` and the `normalize*` helpers they use (13 to 47, 1367 to 1625, 1771 to 1855) |
| `presentation.ts` | `getPlannerClassCapacityBand`, `getPlannerFillPercent`, `getPlannerAlternativeClasses`, `getPlannerMoveTargetLabel`, `summarizePlannerCalls`, `plannerCallStatusOptions`, `PlannerAlternativeGroups` (48 to 100, 1626 to 1770) |

Order of work: first `persistence.ts` and `saveState.ts` (the characterization tests `sessionPlanner.saveState.characterization.test.ts` and `sessionPlanner.dataset.characterization.test.ts` pin them), then parsers, then the rest. The presentation module is the one a later step may move into `features/decksupervisor/SessionPlanning/utils/` because only that feature uses it.
