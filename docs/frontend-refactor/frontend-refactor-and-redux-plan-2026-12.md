# Frontend Refactor and Redux Adoption Plan

Status: **proposal, not started.** Written 2026-12-12 from a read-only survey of `frontend/src` at commit `3d5b80f` (branch `develop`). No code was changed to produce it.

This plan extends the architecture recorded in `frontend-refactor-plan.md` (the 2026-10-08 reorganisation). It does not replace that document's module convention.

Companion document: `docs/backend-rewrite/backend-rewrite-plan-2026-12.md`. The two plans are independent as long as the `/api/*` contract holds. They should not be executed at the same time.

## 1. Decisions already made

| Decision | Outcome |
|---|---|
| State library | Redux Toolkit, with RTK Query for server data |
| `features/results` | Stays a third workspace, documented as consumed by both other workspaces |
| Roster names and other personal data | Stay in browser storage, outside the Redux store; Redux holds change counters only |
| Planner transport | Stays on HTTP polling until a WebSocket prototype passes (see section 9) |
| Backend | Rewritten separately, backend only; the SPA stays on Vercel calling the same `/api/*` JSON endpoints |

## 2. Goals and non-goals

**Goals**

- Restore the ownership rule that `shared/` never imports a feature workspace.
- Remove dead code.
- Give every oversized file clear internal seams and its own sub-directories.
- Sub-divide `lib/` by kind of code.
- Introduce Redux Toolkit without moving any file twice and without changing what is stored in the browser.

**Non-goals**

- No visual or behavioural change, except the listed bug fixes, which ship separately (section 8).
- No change to routes, guards, API payloads, storage keys, event names, or print and download timing.
- No backend change.
- No path aliases. The tree uses relative imports only, and converting to an alias would touch nearly every file and every `vi.mock` path for little gain. Revisit after the plan completes.
- No splitting of large test files (`LessonPlans.test.tsx` at 1,017 lines, `Results.audit.test.tsx` at 750, `InstructorSession.test.tsx` at 507). They move with their modules.

## 3. Current state

### 3.1 Size

| Area | Non-test files | Non-test lines |
|---|---|---|
| `features/decksupervisor` | 141 | 29,132 |
| `shared` | 83 | 9,792 |
| `lib` | 29 | 5,809 |
| `features/instructor` | 41 | 4,004 |
| `features/results` | 15 | 1,487 (but very dense: `Results.component.tsx` is 47 KB in 356 lines) |
| `app` | 9 | 1,419 |
| `components` | 5 | 1,272 |
| `general-components` | 16 | 596 |
| `features/tutorials` | 3 | 419 |
| `types` | 1 | 308 |

Hook usage across the tree: 211 `useState`, 158 `useEffect`, 116 `useMemo`, 0 `useReducer`. About 138 test files.

### 3.2 How state is held today

- **Server data:** fetched per page in `useEffect` and held in `useState`, through four separate fetch wrappers (`lib/serverApi.ts`, `lib/resultsApi.ts`, `lib/customRostersApi.ts`, `lib/authClient.ts`). There is no cache. `useCurrentSession` is used by 30 files and each one fetches independently.
- **Shared client state:** `lib/*Storage.ts` modules write through `lib/browserStorage.ts`, which uses **`window.sessionStorage`** with an in-memory fallback. Data is therefore per tab and gone when the tab closes. Modules announce changes with `window` `CustomEvent`s that hooks subscribe to.
- **Some feature code uses `localStorage` directly:** StaffNotes guest notes, DeviceExport `exportStorage`, and the results `oddities`, `cardAlign` and display-package stores.
- **Contexts:** `AuthContext`, `DayContext`, `CsvImportFlowContext` (600 lines) and `InstructorSessionContext`.
- **Guest mode:** no account; scope id `guest`; all data stays in the browser.

### 3.3 Organisation problems found

**Boundary violations**

- `shared/` imports feature code in 9 non-test files:
  - `shared/attendance-print/{buildLessonPlanMarkingDocument,buildSkillMarkingDocument,visualFixture}.ts` and `shared/pdf/lessonPlan/LessonPlanDocument.tsx` import `features/instructor/LessonPlans/lessonSkills`.
  - `shared/pdf/lessonPlan/lessonPlanContent.ts` imports `features/instructor/ActivityLibrary/activities.json`.
  - `shared/attendance-print/levelProgression.ts` imports `features/results/curriculum.json`; `completedAttendance.ts` imports `results/translate`.
  - `shared/report-cards/reportCards.ts` imports `results/curriculum.json`, `results/translate` and `results/outcomes`.
  - `shared/levels/formatLevelName.ts` imports `features/decksupervisor/Rosters/constants`.
- There is an import cycle: `results/outcomes` → `shared/attendance-print/levelProgression` → `results/curriculum.json`, and `shared/report-cards` → `results/outcomes`.
- `lib/` imports `shared/` (`reportCardSync`, `csv`, `sessionPlanner`, `csvImportReconcile`, `rosterEditsApi`), and through `shared/levels` it depends on a feature indirectly.
- `shared/` imports `app/` in 10 files (the `useCurrent*` hooks, `AuthContext`, `DayContext`).
- `components/Layout/Layout.tsx` imports `Print/services/printCachePrefetch` and `Schematic/utils/layout`.
- `features/results` imports DeviceExport services, `Rosters/{constants,utils}`, `Print/utils/printPayloads`, `instructor/session/InstructorSessionContext` and `lessonSkills`.
- `features/results` and `features/tutorials` are not mentioned in the architecture document.

**Misplaced code**

- `lib/sessionPlanner.ts` (1,862 lines) is imported only by SessionPlanning (8 files).
- `shared/session-management` (about 4,000 lines), `shared/accounts` and `shared/masterlist` are used only by supervisor pages.
- `Schematic/FullTimeRostersPanel` is imported only by `Rosters.component.tsx`.
- `Print/hooks/useSessionInstructors.ts` is used by StaffNotes and is session data, not print code.
- `components/` mixes app chrome with three single-consumer components.
- `lib/api.ts` is roster processing, not an API client. `lib/sessionStorage.ts` is the sessions store and its name clashes with `window.sessionStorage`.

**Dead code (verified by import search)**

| Item | Lines | Note |
|---|---|---|
| Planner CSV parsers and helpers in `lib/sessionPlanner.ts` | about 780 | Parsing moved to `/api/session-planner/analyze`. Confirm backend parity before deleting. |
| `Print/SchematicPrintTable/` | 248 | No importers in code, scripts or tests |
| `lib/csv.ts` | 127 | No importers |
| `shared/masterlist/FormattingOptionsPanel/` | 118 | No importers |
| `useFullTimeSchematicView.ts` lines 624–698 | 75 | Builds values nothing consumes |
| `lib/supabaseClient.ts`, `browserStorage.supabaseSessionStorage` | small | Also removes the `@supabase/supabase-js` dependency and two `VITE_SUPABASE_*` typings |
| `instructor/Attendance/Attendance.logic.ts` | small | `useInstructorPlaceholderLogic` is never imported |
| `general-components/examples/` | small | Referenced only by a README |
| `serverApi`: `fetchCsvSessionCandidates`, `heartbeatPlannerShare`, `fetchInstructorAssignments`, `linkInstructorAssignment` | small | No references, including tests |
| `sessionPlanner`: `getPlannerFillPercent`, `summarizePlannerCalls` | small | No references |
| `Print.logic`: `buildPdfFilename`, `toFileToken` | small | Unused exports |

`lib/legacyInstructorPdfCacheCleanup.ts` and `storage.ts`'s `adoptLegacyStudents` are **live migrations**, not dead code. `shared/attendance-print/visualFixture.ts` is loaded by `frontend/attendance-print-fixture.html`.

**Duplicated helpers**

- `SessionPlanning/utils/plannerDrag.ts` and `Schematic/utils/drag.ts` are the same apart from naming.
- `tabButtonClass` is defined four times (Rosters, Requests, Schematic, StaffNotes).
- `sortCoursesByStart` appears in `useSchematicBoard.ts` and `Schematic/utils/layout.ts`.
- `createId` appears in `StaffNotes.logic.ts` and `useSessionReports.ts`.
- The anchor-download pattern is hand-written in three places although `lib/browserPrint.ts` exports `downloadBlob`.
- `Print.logic.ts` has its own `buildSchematicPayload` and `buildRosterGroupsForDay` beside the ones in `Print/utils/printPayloads.ts`.
- `requestsAnalysis.ts` has its own day map beside `shared/session/sessionDays.ts`.
- `fetchMySessions` and `fetchTeamSessions` are each fetched separately from three or four places.

**Files over about 400 lines**

| File | Lines | Distinct responsibilities |
|---|---|---|
| `lib/sessionPlanner.ts` | 1,862 | CSV parsing (dead), dataset normalise and merge, storage, pure update functions, save-state format, selectors |
| `Print/Print.logic.ts` | 1,364 | Constants, option and modal state, two near-identical debounced previews, duplicate payload builders, six print workflows |
| `shared/session-management/hooks/useManageSessionForm.ts` | 1,212 | Pure roster helpers, 16 `useState`, instructor rows, five load effects, a 330-line save, autosave, overlap warning |
| `lib/serverApi.ts` | 1,136 | 76 functions across about 17 resources |
| `Rosters/Rosters.logic.ts` | 1,011 | Part-time view plus the whole full-time workflow |
| `SessionPlanning/PlannerDetailsPanel/PlannerDetailsPanel.component.tsx` | 875 | Summary, status group, planned move, alternatives, waitlist contacts, inline debounced notes field |
| `components/Layout/Layout.tsx` | 872 | Desktop and mobile navigation, profile completion form, custom-roster sync, PDF prefetch, legacy cleanup |
| `Rosters/fullTimePlanning.ts` | 752 | Request CSV parsing, fuzzy matching and auto-assign, day schedule maths |
| `Schematic/hooks/useFullTimeSchematicView.ts` | 722 | Team session loading, option derivation, DB-to-column mapping, dead block |
| `StaffNotes/report/sections/StaffSection/StaffSection.component.tsx` | 689 | Four sub-sections in one JSX function |
| `SessionPlanning/SessionPlanning.logic.ts` | 656 | Dataset load, five near-identical share-or-local mutations, import, call workflow, save-state file, planned changes |
| `Print/utils/printPayloads.ts` | 643 | Labels and dates, holiday calendar, roster grouping, masterlist body, schematic payload |
| `SessionPlanning/PlannerCallModal/PlannerCallModal.component.tsx` | 620 | Mode toggle, two scripts, alternatives, outcome buttons |
| `app/csv-import/CsvImportFlowContext.tsx` | 600 | About 420 lines of async import pipeline plus modal state |
| `StaffNotes/report/sections/SafetyFacilitySection/…component.tsx` | 598 | Four row lists using one repeated pattern; no logic file |
| `StaffNotes/hooks/useSessionReports.ts` | 588 | Report state, CRUD, autosave, PDF export, guest mirror |
| `StaffNotes/StaffNotes.logic.ts` | 552 | Tabs, guest loading, DB loading, note and todo CRUD |
| `SessionPlanning/PlannerHeader/PlannerHeader.component.tsx` | 529 | Import tools, share setup, join form, live session panel |
| `Requests/Requests.logic.ts` | 515 | CSV upload and analysis plus assignment CRUD and auto-assign |
| `instructor/LessonPlans/LessonEditor/LessonEditor.component.tsx` | 513 | Page shell plus an inline 290-line table row |
| `Schematic/hooks/useSchematicBoard.ts` | 513 | Cohesive; leave alone |
| `Requests/requestsAnalysis.ts` | 468 | Pure parsing; loose at the feature root |
| `instructor/…/WorkoutBuilderModal.component.tsx` | 452 | Dialog shell, section editor, inline set row, preview |
| `Team/Team.component.tsx` | 442 | Three views; calls the API and storage directly |
| `shared/pdf/sessionReport/SessionReportDocument.tsx` | 440 | Cohesive; leave alone |
| `LessonEditor.logic.ts` | 434 | Load, save, autosave, row edits, pointer and keyboard drag |
| `features/results/Results.component.tsx` | 356 (47 KB) | Data loader, attendance queue, corrections, identity reconcile, printing, oddity review, marking |

### 3.4 Already well organised: leave alone

- `general-components/` (12 primitives, imports nothing outside itself).
- `Schematic/utils/*`, `CourseCard`, `InstructorColumn`, `SchematicBoard`, `useSchematicBoard`, `useSchematicSchedule`.
- The Rosters hooks folder, `RosterCard` and the small presentational folders.
- `SessionPlanning/utils`, `PlannerBoard`, `usePlannerViewModel`.
- DeviceExport services and their audit tests; `exportPackage.ts`.
- `Print/services`, the Print modal folders, `PrintModalShell`, `SchematicScaleControl`, `OptionsGroup`.
- Dashboard, ManageSessions and ReportCards structure.
- `shared/pdf`, `shared/attendance-print` templates, `shared/report-cards/maps`, `shared/pages`, `shared/session`, `schedule`, `csv`, `workouts`, `components/TimeRail`.
- Instructor ActivityLibrary, MyClasses, InstructorHome, PrintPlans and PlanSelection modules.
- `lib/printPdfCache.ts` and `lib/browserPrint.ts`.

## 4. Target structure

```
src/
  app/                 main.tsx, App.tsx, routes.tsx, store.ts, AppProviders.tsx
    layout/            AppLayout/, SidebarNav/, MobileNav/, ProfileCompletionModal/, AppNoticeBanner/
    csv-import/        CsvImportFlowContext (slimmed), CsvSessionImportModal/
  state/               state layer that shared and features may import
    rootReducer.ts     combineSlices; features inject their own slices
    hooks.ts
    api/baseApi.ts     createApi, one baseQuery, tag types
    auth/  scope/  selection/  notices/  localData/  preferences/
    persistence/       keys.ts (descriptor table), persistListener.ts
  lib/
    http/              request.ts (one wrapper, typed errors)
    api/               one file per resource; serverApi.ts kept as a re-export barrel
    auth/              authClient.ts
    storage/           browserStorage, storageScope, rosterStore, sessionsStore, team/term/… stores
    cache/             printPdfCache, migrations/legacyInstructorPdfCacheCleanup
    browser/           browserPrint, recoverStaleDeployment
  shared/
    curriculum/        planning/ (lesson skills), results/ (curriculum JSON, translate), activities.json,
                       levelProgression.ts, outcome.ts
    levels/            + levelOptions.ts
    styles/            formClasses.ts (selectClass, inputClass, tabButtonClass)
    rosters/           rosterProcessing.ts (from lib/api.ts), levelEdits.ts
    tutorials/         TutorialLibrary/, TutorialLibraryButton/, tutorialVideos.ts
    schedule/          + boardDrag.ts, time.ts, torontoDate.ts
    …                  pdf, attendance-print, report-cards, pages, session, csv, workouts, components (unchanged)
  features/
    decksupervisor/
      session-management/   (from shared/, with SourceLocationsInput/)
      accounts/  masterlist/ (from shared/)
      hooks/useSessionInstructors.ts
      Rosters/
        FullTimeRosters/    component, logic, test; FullTimeSchedule/, FullTimeRequestListPanel/,
                            FullTimeInstructorAssignmentsPanel/, FullTimeRostersPanel/, planning/, hooks/
      SessionPlanning/
        domain/             plannerDataset, plannerUpdates, plannerSaveState, plannerSelectors, plannerStorage
        hooks/              usePlannerMutations, usePlannerStateFile, usePlannedChanges, usePlannerShareSession
        PlannerDetailsPanel/{PlannerNotesField,PlannedMoveDestination,AlternativeClassList,WaitlistContacts}/
        PlannerCallModal/{CallScript,CallAlternatives,CallOutcome}/
        PlannerHeader/{PlannerImportTools,ShareSetupForm,JoinSharedPlanner,SharedSessionPanel}/
      Print/               constants.ts; hooks/{usePdfPreview,usePrintOptions}; services/printJobs.ts;
                           utils/{printLabels,printRosterGroups,masterlistPayload,schematicPayload}; PrintPopupBlockedNotice/
      StaffNotes/          report/sections/ReportRowList/; StaffSection/{PerformanceList,StrengthWeaknessList,
                           SuccessionPlans,InstructorCovers}/; hooks/{useReportDraft,useReportMutations,useStaffNotesData}
      Requests/            utils/requestsAnalysis.ts; hooks/{useRequestsAnalysis,useRequestAssignments}
      Team/                TeamAdminView/, TeamMemberShareView/
    instructor/
      session/InstructorSession/   context and logic in convention form
      LessonPlans/LessonEditor/{LessonRowEditor/ActivityCell,useRowDrag,lessonPlanSerialization}
      LessonPlans/…/WorkoutBuilderModal/WorkoutSectionEditor/WorkoutSetRow/
    results/
      Results/             Results.component.tsx, Results.logic.ts, hooks/, the four Results.*.test.tsx
      ResultsClassCard/  AttendanceDays/  MarkReportCardModal/  PrintOptionsModal/
      ReportCardOdditiesModal/  StudentProgressModal/
      domain/              cardMarking, oddities (rules only), outcomes, completedPrint, identity, progress
      persistence/         cardAlign, ignored oddities, display packages
      adapters/deviceExport.ts   the single place results imports supervisor code
```

`components/` is removed once empty. `general-components/` stays where it is.

## 5. Phased plan

Every phase ends green on the gates in section 7 before the next begins. Phases 0 to 3 contain no behaviour change.

### Phase 0: baseline and safety nets

1. Commit or stash the uncommitted work currently in `features/results` so the plan starts from a clean tree.
2. Record baselines: the Vitest summary, the type-check result, the production build's chunk list, and rendered PDFs for the parity check (the October reorganisation compared 59 rendered pages).
3. Add a **frozen-names test** that asserts every storage key string and event name in Appendix A. It must fail if any of them changes.
4. Add characterisation tests for the SessionPlanning domain code. `lib/sessionPlanner.ts` has no unit tests and `SessionPlanning.test.tsx` is 25 lines, so the move in Phase 2 is otherwise unprotected.
5. Confirm backend parity for planner CSV parsing against `backend/internal/http/handlers/session_planner_csv_test.go` before the parsers are deleted.

### Phase 1: deletions

Delete every item in the dead-code table in section 3.3, remove `@supabase/supabase-js` from `package.json`, and remove the two `VITE_SUPABASE_*` typings. Fix the `routes.tsx` import that names the Attendance page `InstructorPlaceholder`. Update the stale paths in the ActivityLibrary README.

### Phase 2: boundaries

Order matters: 2a first, because it touches scripts.

**2a. `shared/curriculum/`**

| From | To |
|---|---|
| `instructor/LessonPlans/{lessonSkills.ts, lessonSkills.json, legacyLessonSkills.json, lessonSkills.test.ts}` | `shared/curriculum/planning/` |
| `results/{curriculum.json, curriculum-previous.json, curriculum-migration.json, translate.ts, translate.test.ts}` | `shared/curriculum/results/` |
| `shared/attendance-print/levelProgression.ts` and its test | `shared/curriculum/levelProgression.ts` |
| `results/outcomes.ts`: `Outcome`, `levelName`, `levelPassed`, `recommendedLevel` | `shared/curriculum/outcome.ts` (record planning stays in results) |
| `instructor/ActivityLibrary/activities.json` | `shared/curriculum/activities.json` |

Update in the same commit, because they read or write the old paths:

- `frontend/scripts/generators/generate-results-curriculum.mjs` (line 10)
- `frontend/scripts/generators/generate-lesson-skills.mjs` (lines 57, 97)
- `frontend/scripts/browser-tests/test-lesson-plan-pdf.mjs` (lines 16, 19, 25)
- `frontend/scripts/browser-tests/test-activity-library-browser.mjs` (lines 10, 66–68)
- `frontend/attendance-print-fixture.html` (line 10) keeps loading `visualFixture`
- the ActivityLibrary and report-cards READMEs

**2b. Levels and style tokens**

- `levelOptionGroups` from `Rosters/constants` → `shared/levels/levelOptions.ts`.
- `selectClass`, `inputClass`, `tabButtonClass` → `shared/styles/formClasses.ts`; remove the four local copies of `tabButtonClass`.
- `StoredCourseLayout` type → `shared/schedule`.
- Keep re-exports from `Rosters/constants` so existing imports keep working.

**2c. Results adapter and documentation**

- Create `results/adapters/deviceExport.ts` re-exporting what results uses from DeviceExport (`exportPackage`, `resultRegistry`, `exportStorage`, `loadExportCourses`).
- Update `frontend-refactor-plan.md` to document `features/results` as a third workspace and to state which imports it is allowed.

**2d. Tutorials** → `shared/tutorials/` in convention form.

Exit check: a search for `features/` inside `shared/` and `lib/` returns nothing outside tests.

### Phase 3: mechanical moves

All moves keep a re-export file at the old path until Phase 7, so consumers do not have to change in the same commit.

1. **`lib/` sub-division** into `http`, `api`, `auth`, `storage`, `cache`, `browser` (see section 4). `serverApi.ts` becomes a barrel that re-exports per-resource files. Rename `lib/api.ts` → `shared/rosters/rosterProcessing.ts`, `storage.ts` → `storage/rosterStore.ts`, `sessionStorage.ts` → `storage/sessionsStore.ts`. Move `reportCardSync` → `shared/report-cards`, `csvImportReconcile` → `shared/csv`, `time.ts` and `torontoDate.ts` → `shared/schedule`.
2. **`lib/sessionPlanner.ts`** → `SessionPlanning/domain/` as five files. Planner types move with it and are re-exported from `types/app.ts`.
3. **Supervisor-only shared folders:** `shared/session-management`, `shared/accounts`, `shared/masterlist` → `features/decksupervisor/`. `components/SourceLocationsInput` moves into `session-management/`.
4. **`components/`:** Layout and AppNoticeBanner → `app/layout/`; `CsvSessionImportModal` → `app/csv-import/`; `PrintPopupBlockedNotice` → `Print/`.
5. **Results:** module folders, `domain/` and `persistence/` as in section 4. Keep the named exports `SupervisorResults`, `InstructorResults` and `ResultsView`.
6. **Rosters:** create `Rosters/FullTimeRosters/` and move the four full-time panels under it, including `Schematic/FullTimeRostersPanel`.
7. **Small moves:** `Requests/requestsAnalysis.ts` → `Requests/utils/`; `Print/hooks/useSessionInstructors.ts` → `decksupervisor/hooks/`; DeviceExport's `panel` and `message` helpers → `DeviceExport/utils.ts`; generic drag helpers → `shared/schedule/boardDrag.ts`.

`vi.mock` resolves a module by path. A consumer that switches to a new path silently escapes a test that mocks the old one, so **a consumer's import and its test change in the same commit**.

### Phase 4: splits of presentation and pure logic

Only code that Redux will not rewrite is split here. Data-loading hooks wait for Phase 6 (see section 6.5).

| File | Split |
|---|---|
| `Print.logic.ts` | `constants.ts`; `hooks/usePdfPreview.ts` (one hook for both previews); `hooks/usePrintOptions.ts`; `services/printJobs.ts` (plain async functions that receive an already-opened window); `Print.logic.ts` keeps the handlers |
| `Print/utils/printPayloads.ts` | `printLabels`, `printRosterGroups`, `masterlistPayload`, `schematicPayload`; `printPayloads.ts` stays as a re-export for results and the 469-line test |
| `useManageSessionForm.ts` | `utils/manageSessionRosterSync.ts` (pure); `useSessionEditFields.ts` (`useReducer`); `useSessionInstructorRows.ts`; `inferSessionTimes.ts`; `saveSessionEdits.ts` (guest and server functions); `sessionOverlap.ts` (pure). Public return shape unchanged. Apply the same reducer approach to `useNewSessionForm.ts`. |
| `Rosters.logic.ts` | Part-time view stays (about 150 lines). Full-time code moves to `FullTimeRosters.logic.ts` with `hooks/useFullTimeRequests.ts` and `hooks/useFullTimeInstructorAssignments.ts`. Storage helpers move into `fullTimeStorage.ts`. |
| `Rosters/fullTimePlanning.ts` | `planning/requestCsv.ts`, `planning/requestMatching.ts`, `planning/daySchedule.ts` |
| `PlannerDetailsPanel`, `PlannerCallModal`, `PlannerHeader` | Sub-component folders as in section 4. Rename the leftover `props1`/`props2` parameters. |
| `Layout.tsx` | `AppLayout` shell, `SidebarNav`, `MobileNav`, `ProfileCompletionModal`. Side effects (custom-roster sync, PDF prefetch, legacy cleanup) move to hooks; the prefetch hook lives in `Print/` so `app/layout` stops importing two feature modules directly. |
| `StaffSection`, `SafetyFacilitySection` | New generic `ReportRowList/`; four sub-section components each |
| `Results.component.tsx` | `Results.logic.ts` plus pure helpers into `domain/` and storage into `persistence/`. The data loader and attendance queue move as-is into hooks and are converted in Phase 6. |
| `LessonEditor` | `LessonRowEditor/` with `ActivityCell`; `useRowDrag.ts`; `lessonPlanSerialization.ts` |
| `WorkoutBuilderModal` | `WorkoutSectionEditor/WorkoutSetRow/` |
| `Team.component.tsx` | `TeamAdminView/`, `TeamMemberShareView/`; API and storage calls move to logic |
| `useFullTimeSchematicView.ts` | Optional: `mapDbSchematicColumns.ts` (pure, testable) |
| `Requests.logic.ts` | `hooks/useRequestsAnalysis.ts` and `hooks/useRequestAssignments.ts` |

### Phase 5: Redux foundation

1. Add `@reduxjs/toolkit` and `react-redux`.
2. Create `app/store.ts` and `state/` as in section 4. Wrap the app in a Provider in `main.tsx`.
3. Add a store wrapper to `test/render.tsx`'s `customRender` (used by 9 tests today, with no wrapper).
4. Build `state/persistence/`: a descriptor table (key, backend, scoped or not, normalise function, version) and one listener that hydrates on store creation and on every scope change, and writes through `browserStorage` and `getScopedKey`.
5. Build `lib/http/request.ts` as the single fetch wrapper, with the results error mapping as an option, and `state/api/baseApi.ts` on top of it.

Nothing consumes the store yet at the end of this phase.

### Phase 6: Redux adoption

**6a. Event channels, one at a time, in this order**

| Order | Channel today | Becomes |
|---|---|---|
| 1 | `decksupervisor:app-notice` | `notices/shown` |
| 2 | `cob:storage-scope-changed` | `scope/changed`; a listener resets RTK Query state and re-hydrates persisted state |
| 3 | `cob:current-session-changed`, `cob:current-team-changed`, `cob:current-term-changed`, `selectedDay` | `selection/*Selected`; replaces `DayContext` |
| 4 | scoped `students-updated`, `extracted-classes-updated`, `extracted-classes-by-session-updated` | `localData/rosterChanged`, `localData/extractedClassesChanged` (revision counters) |
| 5 | `instructor-draft` | `instructorUi/draftDirtyChanged` |
| 6 | `authClient` listener set | `auth/sessionChanged` |

Storage writes stay exactly as they are. Each `CustomEvent` is deleted only when nothing subscribes to it. `useAuth`, `useCurrentSession`, `useCurrentTeam` and `useCurrentTerm` remain as facades at their current paths.

**6b. RTK Query, one resource at a time**

Each resource starts with `queryFn: () => existingFetcher()` so the 24 tests that mock `lib/serverApi` keep passing. Its tests then move to a preloaded store or a request mock, and its export leaves the barrel.

| Order | Resource | Notes |
|---|---|---|
| 1 | Account, profile, teams, invites | Team page is the first full conversion: self-contained, tests only mock `serverApi`, and it removes the duplicated `activeTeamId` |
| 2 | Sessions (`fetchMySessions`, `fetchTeamSessions`, `fetchCurrentSession`, shares, instructors) | Must be a shared API slice; removes the per-consumer fetch in `useCurrentSession` |
| 3 | Instructor (sessions, classes, lesson plans) | Replaces `InstructorSessionContext` and makes `lessonPlanCache` unnecessary |
| 4 | Session notes and reports | Guest mode needs one seam (see 6.4) |
| 5 | Request assignments; CSV analysis as mutations with no invalidation | |
| 6 | Roster edits, print updates, schematics, report cards | `useRosterEdits`' save queue stays a hook |
| 7 | Results (`resultsApi`) | Tag per `classId`; the attendance tap queue stays custom logic over a mutation |
| 8 | Device shares | Heartbeat stays an effect |
| 9 | Planner share | See section 9 |

**6c. Data-loading hooks deferred from Phase 4** are rewritten as each resource converts: `Team.logic.ts`, `StaffNotes.logic.ts` and `useSessionReports.ts`, `SessionPlanning.logic.ts` mutations, the Results loader, the reference-data effects in `useManageSessionForm`, `CsvImportFlowContext`'s pipeline (to a thunk in `shared/csv-import/`).

### Phase 7: cleanup

Remove the re-export shims and the `serverApi` barrel entries that have no consumers, delete `components/`, retire `lessonPlanCache`, and rewrite `frontend-refactor-plan.md` and `frontend-function-inventory.md` to describe the new layout.

## 6. Redux design

### 6.1 Slices

| Slice | Holds | Persisted |
|---|---|---|
| `auth` | status, user, session expiry, profile; selectors for `isGuest`, account type, workflow capabilities | No (cookies hold the tokens) |
| `scope` | current scope id (`<userId>` or `guest`) | `cob:storageScope`, session storage, unscoped |
| `selection` | selected day, current session id, team id, term key | Existing keys, session storage, scoped |
| `notices` | notice queue | No |
| `localData` | revision counters keyed by session and day | No |
| `preferences` | `formatOptions`, `masterlistDraftOptions`, `reportCardAlign` | Existing keys and backends |
| `instructorUi` | instructor session id, draft-dirty flag | `instructor-session:<userId>` in session storage |
| `fullTimeRosters` | full-time rosters, instructor assignments and request lists by team and term | Existing unscoped `cob:full-time-*` keys |
| `plannerDataset` | local planner state, built from the existing pure `updatePlanner*` functions | See 6.3 |
| `plannerShare` | code, participant id, transport, status, version, error; `shareProfile` sub-state | `plannerShare*` keys, unscoped |

### 6.2 Persistence rules

- Use the custom descriptor-driven listener, not `redux-persist`.
- Every key string stays byte-identical, so no user data needs migrating.
- Every key stays in the backend it uses today. Roster rows are session-storage only as a privacy property; do not promote them to `localStorage`.
- Look up `window.sessionStorage` and `window.localStorage` at call time, never at module load, so the 19 tests that stub storage keep working.
- Guest mode is scope `guest`. Keep today's behaviour of not merging guest data into an account on sign-in.

### 6.3 What stays out of the store

- **Personal data:** `studentsBySession`, planner participants, CSV datasets and result display packages (up to 10 MB) stay in `lib/storage` as the source of truth. Redux holds a revision counter; hooks such as `useStudentsForDay` read storage, memoised on the revision. This keeps names out of devtools and state snapshots.
- **`resolveCustomRosters`** carries student names in its request body. Make it a mutation, or a query with a hashed cache key, so names do not become RTK Query cache keys.
- File objects, DOM and popup references, IndexedDB PDF blobs, cookies and tokens, form drafts, drag state and router location.
- **PDF generation** stays imperative. It produces blobs tied to a popup opened during a click.

### 6.4 Guest mode

StaffNotes has two code paths today because guests store notes in `localStorage` and signed-in users store them on the server. Hide the difference behind one seam, either a custom `baseQuery` adapter or a persisted slice, so components see a single API. Decide per resource during Phase 6b.

### 6.5 What this means for the splits

A hook that is mostly fetch-and-set-state is rewritten by RTK Query, so splitting it first is wasted work. Phase 4 therefore splits presentation, pure functions and form state only. Forms use `useReducer` plus the existing autosave hook; a form library would fight the snapshot-equality autosave in `useManageSessionForm`.

## 7. Verification gates

Run after every merge to the integration branch.

| Gate | Command or method | Catches |
|---|---|---|
| Unit and component tests | `npm run test:run` in `frontend/` | Regressions, escaped mocks |
| Types | `npx tsc --noEmit` in `frontend/` (confirm it is clean at baseline in Phase 0) | Broken imports after moves |
| Build and code-splitting | `npm run build`, then compare the chunk list with the baseline | A dynamic `import()` that became static |
| Attendance print visuals | `npm run test:attendance-html-visual` | Print template regressions |
| PDF parity | `scripts/pdf-parity/compare-pdfs.sh` against the Phase 0 renders | Payload or renderer drift |
| Frozen names | The test added in Phase 0 | A changed storage key or event name |
| Boundary rule | Search for `features/` imports under `shared/` and `lib/` | New violations |
| Script paths | `node scripts/generators/generate-results-curriculum.mjs` and `generate-lesson-skills.mjs` produce no diff | Scripts still pointing at old paths |
| Browser scripts | `frontend/scripts/browser-tests/test-*.mjs`, run by the lead against a local instance | Print popup, download and deep-link behaviour |

**Rules that no gate fully enforces**

- Every print handler opens its window synchronously before the first `await`. Moved job functions take the window as an argument. A dynamic `import()` or an async wrapper before the open will make browsers block the popup. Affected lines in `Print.logic.ts` today: 696, 866, 961, 1050 and 1220–1224 (Day 1 opens three windows).
- The print cache key is `JSON.stringify(payload)`, so payload property order is part of the contract.
- Keep the `blockedPrintJob` retry closure, object-URL revocation in previews, and `PDF_RENDERER_VERSION` hashing.
- Downloads that already happen after an `await` (DeviceExport export and backup, FullTimerTools, StaffNotes PDF) keep that behaviour; do not add async steps before them.
- Keep the `?share=`, `?popout=1` and `?session=` query parameters.
- Keep `outcome:<enrollmentId>` record ids and the `RESULTS_*` message strings, which tests assert.
- `DeviceExport/fixtures.ts` is loaded by path from `scripts/browser-tests/test-device-export.mjs` (line 16). Do not move it.

## 8. Bugs found during the survey

These are behaviour changes. Ship each as its own change, not inside a move or a split.

| Bug | Evidence | Confidence |
|---|---|---|
| Planner share ignores the server's `version`, so a poll already in flight can overwrite a newer mutation response | `version` is only displayed, at `PlannerHeader.component.tsx:331` | Verified in code |
| A single failed planner poll removes the participant id and ejects the user from the share | `usePlannerShareSession.ts`, the catch block in the polling effect | Verified in code |
| Schematic PDF prefetch probably never hits, because the page builds a payload with a `deckSupervisorName` field the prefetch builder lacks | Two `buildSchematicPayload` implementations | Inferred, not observed |
| Team page refetches owned teams whenever the active team changes | Effect at `Team.logic.ts:80` lists `activeTeamId` as a dependency | Verified in code |
| `useCurrentSession` fetches once per consumer (30 files) | `app/hooks/useCurrentSession.ts` | Verified in code; fixed by Phase 6b step 2 |
| `FullTimerTools.logic.ts:217` calls `fetch("/api/schematic-maker")` directly | Bypasses `serverApi` | Verified in code |

## 9. Planner share and the WebSocket prototype

The planner converts last in Phase 6b, in a way that does not depend on the transport:

- One reducer, `plannerShare/snapshotReceived(session)`, accepts a snapshot only if its `version` is greater than the stored one. This fixes the first bug in section 8.
- Polling is an RTK Query endpoint with `pollingInterval: 4000`. A socket, if adopted, attaches in the same endpoint's `onCacheEntryAdded` and dispatches the same action.
- Mutations apply the existing pure `plannerUpdates` functions optimistically, then reconcile with the server snapshot or roll back.
- Local (unshared) mode uses the same functions against the `plannerDataset` slice.

**The WebSocket move is gated on a prototype.** The prototype, its pass criteria and the hosting questions are specified in the backend plan (section "WebSocket prototype"). The frontend half of that prototype is a throwaway page that opens a socket to the backend through the production-style proxy path and reports whether it connects, stays connected, and reconnects after a server restart. Do not build the production socket client until the prototype passes.

## 10. Agent swarm plan for implementation

### 10.1 Operating model

- **One lead session** owns the integration branch, runs the gates, resolves conflicts and talks to the owner. The lead does not write feature code during a wave.
- **Worker agents** each get one lane: a named set of files they alone may edit, in their own git worktree on their own branch. Two writers never touch the same file.
- **One reviewer agent per wave**, read-only, given the diff and this plan but not the worker's own summary, so its read is independent.
- **One verifier agent per wave** runs the gates on the merged result and reports output verbatim.
- **The owner approves each wave** before it merges to `develop`. Bug fixes from section 8 go to the owner as separate changes.

**Model guidance:** mechanical moves and deletions suit a faster, cheaper model. Splits that need care (Print, `useManageSessionForm`, Results), the Redux foundation and the planner slice suit the most capable model. Reviewers should be the most capable model.

**Concurrency:** at most four writers at once. More than that and the lead cannot review merges carefully.

### 10.2 Standing rules for every agent

Put these in every brief.

1. Edit only the files in your lane. If you need a change outside it, stop and report to the lead.
2. No behaviour change. If you find a bug, report it; do not fix it.
3. Do not change any storage key, event name, route, query parameter, API payload or exported name listed in Appendix A or section 7.
4. Do not start dev servers, connect to any hosted database, or deploy. The owner may have servers running on ports 8080 and 3000; leave them alone.
5. When you move a module, leave a re-export at the old path, and change a consumer's import in the same commit as that consumer's test.
6. Run `npm run test:run` and `npx tsc --noEmit` before reporting, and paste the real output. If something fails, say so.
7. Commit on your lane branch with plain messages in the repository's existing style and no tool attribution lines. Do not push and do not open pull requests.
8. Return your report as message text: files changed, moves made (from → to), anything skipped and why, and gate output.

### 10.3 Waves

| Wave | Phase | Lanes (parallel unless marked) | Writers | Notes |
|---|---|---|---|---|
| W0 | 0 | A: baselines and frozen-names test. B: SessionPlanning domain characterisation tests. | 2 | Lead confirms the tree is clean first |
| W1 | 1 | A: deletions under `lib/`, `shared/`, `general-components/`, `package.json`. B: deletions under `features/`. | 2 | Small; one reviewer |
| W2 | 2 | A: `shared/curriculum` and the scripts (**runs first, alone**). Then B: levels and style tokens. C: results adapter and docs. D: tutorials. | 1, then 3 | A touches scripts and JSON that B to D import |
| W3 | 3 | A: `lib/` sub-division with shims. B: SessionPlanning `domain/`. C: shared → decksupervisor moves and `components/` dissolution. D: results module folders. E: Rosters `FullTimeRosters/` and the small moves. | 4 at a time | The lead alone edits `app/routes.tsx` and `app/main.tsx` |
| W4 | 4 | A: Print. B: session-management forms. C: Rosters logic and planning. D: the three Planner components. E: Layout. F: StaffNotes sections. G: Results. H: LessonEditor and WorkoutBuilder. I: Team views and Requests. | 4 at a time, two rounds | Each lane is one feature folder, so lanes are naturally disjoint |
| W5 | 5 | One lane: store, `state/`, persistence, `lib/http`, test wrapper. | 1 | Serial; reviewed twice (design, then code) |
| W6 | 6a | Channels in the order of section 6a. Notices can run beside scope and selection; the rest are serial. | 1 to 2 | They share the `useCurrent*` hooks |
| W7 | 6b, 6c | Sessions API slice first, alone. Then per-resource lanes: account and teams; instructor; notes and reports; requests; rosters, schematics and report cards; results; device shares. | 1, then 4 at a time | Each lane owns its API slice file, the feature's data hooks and their tests |
| W8 | 6b step 9 | One lane: planner share slice with the version check, on polling. | 1 | WebSocket client only after the prototype passes |
| W9 | 7 | A: remove shims and barrel entries. B: documentation. | 2 | Final full gate run |

### 10.4 Lane ownership for the contested files

These files are imported widely and would cause conflicts if several lanes edited them.

| File | Sole editor |
|---|---|
| `app/routes.tsx`, `app/main.tsx`, `app/App.tsx` | Lead |
| `lib/serverApi.ts` (barrel) | W3 lane A, then the lead during W7 |
| `types/app.ts` | W3 lane B for planner types; otherwise the lead |
| `test/render.tsx`, `test/storage.ts` | W5 lane |
| `package.json`, `package-lock.json` | W1 lane A, then W5 lane |
| `frontend/scripts/*`, `attendance-print-fixture.html` | W2 lane A |
| `docs/frontend-refactor/*` | W2 lane C, then W9 lane B |

### 10.5 Merge and review procedure per wave

1. Lead cuts lane branches from the integration branch and gives each worker its brief: lane files, the relevant section of this plan, and the standing rules.
2. Workers report. The lead merges lanes in a fixed order (the order listed in the wave), running `npm run test:run` and `npx tsc --noEmit` after each merge.
3. The verifier runs the full gate list on the merged result.
4. The reviewer reads the merged diff against this plan and checks specifically for: an `await` before a print window opens, changed key or event strings, a consumer whose import moved without its test, a dynamic import that became static, and edits outside a lane.
5. The lead summarises for the owner: what moved, gate output, reviewer findings, anything deferred.
6. The owner approves; the lead merges the integration branch to `develop`.

### 10.6 Stop conditions

Stop the wave and ask the owner when:

- a gate fails and the cause is not a simple path fix;
- a worker needs to change behaviour to finish its lane;
- PDF parity differs from the baseline;
- two lanes turn out to need the same file;
- a storage key or event name would have to change.

## Appendix A: names that must not change

**Events**

| Event | Emitted by |
|---|---|
| `cob:storage-scope-changed` | `lib/storageScope.ts` |
| `cob:current-session-changed` | `lib/sessionStorage.ts` |
| `cob:current-team-changed` | `lib/teamStorage.ts` |
| `cob:current-term-changed` | `lib/termStorage.ts` |
| `cob:<scope>:students-updated` (the name itself is scoped) | `lib/storage.ts` |
| scoped `extracted-classes-updated`, `extracted-classes-by-session-updated` | `lib/extractedClassesStorage.ts` |
| `decksupervisor:app-notice` | `lib/appNotice.ts` (11 emitters) |
| `instructor-draft` | `LessonEditor.logic.ts` |

**Session storage, scoped (`cob:<userId or guest>:…`)**

`sessions`, `currentSessionId`, `currentTeamId`, `currentTermKey`, `selectedDay`, `studentsBySession`, `studentsByDay` (legacy, still migrated), `instructorsByDay`, `schedulesByDay`, `instructorCoursesByDay`, `customRostersByDay`, `formatOptions`, `masterlistDraftOptions`, `extractedClassesByScope`, `extractedClassesBySession`, `csvImportDatasetsBySession`, `loadedRosterSession:<day>`, `print-update-rosters:<sessionId>`, `sessionPlannerDataset`.

**Session storage, unscoped**

`cob:storageScope`, `instructor-session:<userId>`, `plannerShareParticipant:<code>`, `plannerShareDisplayName`, `plannerShareLocationOverrides`, `plannerSharePhoneNumber`, `plannerShareCcEmail`, `cob:full-time-rosters:<team>`, `cob:full-time-instructor-assignments:<team>:<term>`, `cob:full-time-request-list:<team>:<term>`, `deployment-recovery:<url>`.

**Local storage**

Scoped: `notes::<sessionId>::<tab>`, `rec-tablet-export:<sessionId>`, `result-display-package:<sessionId>`, `results-oddities-ignored:<sessionId>`. Unscoped: `decksupervisor.reportCardAlign`, the legacy-cleanup flag.

**IndexedDB**

`decksupervisor-print-pdf-cache`.

Confirm each string against the code when writing the frozen-names test in Phase 0; this list was compiled by survey and the test is the authority afterwards.

## Appendix B: API functions by resource

Q = query, M = mutation. Totals for `serverApi`: 28 queries, 48 mutations.

| Resource | Queries | Mutations |
|---|---|---|
| Account and profile | `fetchAccountData` | `updateProfile` |
| Teams | `fetchCurrentTeams`, `fetchOwnedTeams`, `fetchMemberTeams`, `fetchTeamDetails`, `fetchTeamMembers`, `searchInvitableProfiles` | `createTeam`, `updateTeam`, `removeTeamMember` |
| Team invites | | `createTeamInvite`, `acceptTeamInvite`, `declineTeamInvite`, `revokeTeamInvite` |
| Sessions | `fetchCurrentSession`, `fetchMySessions`, `fetchTeamSessions`, `fetchSharedSessionsToday`, `fetchSessionInstructors`, `searchLinkableProfiles` | `createSession`, `updateSession`, `deleteSession`, `createSessionShare` |
| CSV analysis | | `fetchCsvAnalyze`, `fetchSessionPlannerAnalyze` (compute only, no invalidation) |
| Request assignments | `fetchRequestAssignments` | create, update, delete |
| Session notes | fetch | create, update, delete |
| Session reports | fetch | create, update, delete |
| Planner shares | `fetchPlannerShare` (polled) | create, join, leave, close, six `updatePlannerShare*`, `applyPlannerShareSaveState` |
| Report cards | `fetchReportCardTotals` | `syncReportCards` |
| Schematics | `fetchSchematic`, `fetchSchematics` | `upsertSchematic` |
| Roster edits | `fetchRosterEdits` | four upsert, delete and set calls |
| Print updates | `fetchRosterPrintUpdates` | `syncRosterClassHashes`, `resolveRosterPrintUpdates` |
| Device shares | | create, heartbeat, close |
| Instructor | `fetchInstructorSessions`, `fetchInstructorClasses`, `fetchLessonPlan`, `fetchDeviceLessonPlans` | `saveLessonPlan` |
| Results (`resultsApi`) | `fetchResultRegistry`, `fetchResultClasses`, `fetchResults`, `fetchResultGrants` | `putResultRegistry`, `reconcileResultIdentity`, `submitResult`, `submitResults` (batches of 200), `resolveResultConflict`, `revokeResultGrant` |
| Custom rosters (`customRostersApi`) | `resolveCustomRosters` (POST; body contains names) | `saveCustomRoster`, `deleteCustomRoster` |

## Appendix C: test dependencies to respect

- `vi.mock` targets by count: `lib/serverApi` 24, `app/providers/AuthContext` 14, `useCurrentSession` 7, `useCurrentTerm` 7, `useCurrentTeam` 6, `appNotice` 5, `DayContext` 4, `resultsApi` 4, `rosterPrintUpdates` 3, `rosterEditsApi` 3, `authClient` 3, `storage` 2.
- Path-specific mocks that must follow their files: `app/__tests__/navigation/routes.test.tsx` (lines 19, 20, 28), `Print.test.tsx` (lines 9, 10), `StaffNotes.test.tsx:50`, `Rosters.test.tsx` (lines 14–15), `Schematic.test.tsx:50`, the session-management hook mocks in the Dashboard and ManageSessions tests, `../../results/Results.component`, `../session/useInstructorClasses`, `../session/InstructorSessionContext`, and the `shared/report-cards/reportCards`, `attendance-print` and `pdf` mocks.
- `test/storage.ts` `installLocalStorage` is used by 15 tests and stubs `localStorage` only; 19 tests touch `sessionStorage` directly.
- `test/render.tsx` `customRender` is used by 9 tests and has no provider wrapper today.
