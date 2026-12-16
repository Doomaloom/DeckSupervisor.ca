# F2 area: Planner

## Module map

Before: `lib/sessionPlanner.ts` (1,066 lines, after the dead parsers were removed; the 9-module proposal in `f1-boundaries.md` was for the 1,855-line file, whose parser modules no longer exist) plus four tests in `lib/`. Every importer was inside `features/decksupervisor/SessionPlanning/**`, so nothing stays neutral in `lib/` and the file is removed.

After (`features/decksupervisor/SessionPlanning/planner/`, whole functions, bodies byte-identical; only `export` added to helpers shared between the new files):

| File | Lines | Owns |
|---|---|---|
| `dataset.ts` | 227 | class bounds, sorting, lane assignment, move/call-record/dataset normalisation |
| `persistence.ts` | 32 | scoped storage key `sessionPlannerDataset`, `loadPlannerDataset`, `savePlannerDataset` |
| `merge.ts` | 158 | `mergePlannerDatasets` and its helpers |
| `updates.ts` | 112 | `updatePlannerClass*`, `updatePlannerCallRecord` |
| `saveState.ts` | 382 | save-state version/types, build/parse/apply, text and share payload, input normalisers |
| `selectors.ts` | 129 | alternative classes (+ `PlannerAlternativeGroups`), move target label, call summary |
| `presentation.ts` | 40 | capacity band, fill percent, call status options |
| `index.ts` | 8 | the area's public surface (consumers and tests import `./planner`) |

`getCapacityBand` (private) moved with its only caller `getPlannerClassCapacityBand` into `presentation.ts`. The planner DTOs were already in `types/planner.ts`; `lib/api/planning/plannerShares.ts` does not import any `sessionPlanner` type, so no type had to move and nothing in `lib/api` was edited.

The four tests (`sessionPlanner*.test.ts`) moved to `planner/` with import-path changes only.

## Pinning tests

- Dataset load/save, storage key and scope: `planner/sessionPlanner.characterization.test.ts`.
- Merge, updates (planned moves), call records, selectors, capacity bands: `planner/sessionPlanner.dataset.characterization.test.ts`, `planner/sessionPlanner.test.ts`.
- Save state build/parse/apply/text/share payload: `planner/sessionPlanner.saveState.characterization.test.ts`.
- Share session, polling, popout: `hooks/usePlannerShareSession(.polling).characterization.test.tsx`; query params: `app/__tests__/navigation/plannerQuery.characterization.test.tsx`.
- Two-file import through `/api/session-planner/analyze`: `SessionPlanning.import.characterization.test.tsx`.

## Not split, and why

- `SessionPlanning.logic.ts` (656 lines) is one hook, `useSessionPlanningLogic`, with no pure module-level helper to extract; splitting it would change hook-call order or callback identity, which no test pins at that granularity.
- `SessionPlanning.component.tsx` is 227 lines; the panels (`PlannerBoard`, `PlannerHeader`, `PlannerDetailsPanel`, `PlannerCallModal`, `PlannerPlannedChangesModal`) already exist as separate folders. `PlannerDetailsPanel.component.tsx` (875) and `PlannerCallModal.component.tsx` (620) were left: only `PlannerDetailsPanel.test.tsx` pins any output.
- Un-exported `PlannedChangeRow`/`PlannedChangeGroup` (no importer).

## Inputs for F3-F5

- Server data: planner share session (`usePlannerShareSession`, polled), analyze response.
- Browser-held: the local planner dataset (`sessionPlannerDataset`, scoped key) via `persistence.ts`; popout flag from the URL.
- Local draft / selection: `selectedDay`, `selectedLocation`, `selectedClassKey`, active call participant, call script mode, panel open flags, status and error messages in `SessionPlanning.logic.ts`.
- Pure and migration-independent: `planner/*` except `persistence.ts`.
