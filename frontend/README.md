# Frontend guide

The supervisor and instructor workspaces share one React application. A useful way to follow a change is to start at the URL, find its screen, then trace the data that screen reads.

## From a URL to a screen

1. [index.html](index.html) loads [main.tsx](src/app/main.tsx). It creates one Redux store and wraps the application with providers for the store, signed-in account, private workspace and selected day.
2. [App.tsx](src/app/App.tsx) selects the instructor layout for `/instructor` paths and the main layout for supervisor pages. Password recovery uses a simpler layout. Both workspaces can use the CSV import flow.
3. [routes.tsx](src/app/routes.tsx) maps URLs to screens. For example, `/print` opens the supervisor print page and `/instructor/print` opens the instructor print page. The server enforces access independently of which links the user sees.
4. Under [features](src/features/), a `.component.tsx` file generally renders a screen and a `.logic.ts` hook coordinates its data and actions. Some screens keep those jobs together.

## Where to make a change

| Directory under src | Responsibility |
| --- | --- |
| [app](src/app/) | Routing, layouts, account and workspace providers, current session and startup |
| [features](src/features/) | Supervisor and instructor screens, coverage and Results. Look here first for a change to a user action. |
| [state](src/state/) | Redux slices and RTK Query endpoints. The bridge keeps selected account, day, team and session information in sync with existing browser services. |
| [lib](src/lib/) | HTTP, auth, storage and browser helpers. [serverApi.ts](src/lib/serverApi.ts) re-exports service functions from api/. Some screens call them directly. Other screens use state/api endpoints that call those services. |
| [platform/private-workspace](src/platform/private-workspace/) | Encrypted local records, keys, locking, expiry and pending edits. [PrivateWorkspaceContext](src/app/providers/PrivateWorkspaceContext.tsx) connects this service to React. |
| [shared](src/shared/) | Helpers used across screens, including rosters, CSV, schedules, tutorials and PDF rendering |
| [workflows/swimming](src/workflows/swimming/) | Swimming-specific curriculum, attendance templates, lesson printing, approved report-card maps and form verification |
| [general-components](src/general-components/) | Portable controls without session or roster knowledge |
| [shared/components](src/shared/components/) | Controls used across this app, including the print popup notice, colour toggle and time rail |
| [styles](src/styles/), [types](src/types/), [test](src/test/) | Global styling, TypeScript definitions and shared test setup. Most tests sit next to the code they cover. |

## Finding related files

- [App providers](src/app/providers/) supply state to React. [Hooks](src/app/hooks/) read the current session, team and term. The [CSV import flow](src/app/csv-import/) includes guest session creation. [App tests](src/app/__tests__/) cover navigation, store behavior, teams and integration.
- [Results](src/features/results/) keeps the screen and its public entry point together. Use [assessment](src/features/results/assessment/) for marks and progress, [identity](src/features/results/identity/) for matching, [printing](src/features/results/printing/) for output, and [modals](src/features/results/modals/) or [components](src/features/results/components/) for UI. Screen-level tests live in [__tests__](src/features/results/__tests__/).
- The [HTTP services](src/lib/api/) and [state loaders](src/state/api/) share domain names. For example, [the Results client](src/lib/api/results/results.ts) sends requests and [the Results read guard](src/state/api/results/resultsReads.ts) checks whether a response is still current.
- Keep unit tests beside the code they exercise. Use a feature's test directory for scenarios that span multiple modules.

## Phone and desktop views

Start at the page that loads the data. It owns the selection, permissions, drafts and saves across screen sizes. Look beside it for the views that use those values.

| Change | Files to open |
| --- | --- |
| Navigation | [Supervisor layout](src/app/layout/Layout.tsx) and [instructor workspace](src/features/instructor/InstructorLayout/InstructorWorkspace/InstructorWorkspace.component.tsx) each compose a phone header and a desktop sidebar. The sidebar becomes the phone drawer. [useNavigationDrawer](src/app/layout/useNavigationDrawer.ts) handles focus and restores the page when the drawer closes. |
| Roster list or cards | [Rosters](src/features/decksupervisor/Rosters/Rosters.component.tsx) chooses [DesktopRosters](src/features/decksupervisor/Rosters/DesktopRosters.tsx) or [MobileRosters](src/features/decksupervisor/Rosters/MobileRosters.tsx). Both receive the same roster model. |
| Swimmer actions | [ResultsSwimmerRows](src/features/results/components/ResultsSwimmerRows.tsx) has separate phone and desktop rows. Both reuse the same marking and print controls. [Layout tests](src/features/results/__tests__/Results.layout.test.tsx) cover switching width mid-edit. |
| Shared forms | [Manage Sessions](src/features/decksupervisor/ManageSessions/) groups the schedule, class and instructor editors. [Staff Notes](src/features/decksupervisor/StaffNotes/) separates notes from reports. [Coverage](src/features/coverage/) groups offers, shifts, duties and history. |

Use one responsive component when only spacing or the number of columns changes. When actions or navigation differ, keep the views in the feature and put shared logic above the split. Resize the page with an edit in progress and check that it survives without an extra API request.

## Example of how the pieces interact

For supervisor printing, follow [Print.logic.ts](src/features/decksupervisor/Print/Print.logic.ts). It reads the selected session and day, loads the private roster through [roster sync](src/features/decksupervisor/Rosters/rosterSync.ts), and combines it with class information in [privatePrintAdapter](src/features/decksupervisor/Print/utils/privatePrintAdapter.ts). The choice of output determines the renderer. Instructor sheets use [attendance templates](src/workflows/swimming/print/attendance/), while masterlists use [shared PDF code](src/shared/pdf/masterlist/). If the wrong class appears, start with selection and filtering. If the correct class prints with the wrong layout, start with the renderer.

The [RTK Query cache](src/state/api/baseApi.ts) lives in memory. A private roster has its own storage and lock lifecycle. Clearing a query cache alone cannot replace workspace locking.

## Full Timer Tools schematic exports

Upload the complete Activity Registration Summary once. The [CSV reader](src/features/decksupervisor/FullTimerTools/schematicCsv.ts) checks the entire file in chunks and retains only schedule fields. Malformed rows stop the import before the first request. The browser keeps the extracted classes and the resulting download in memory.

The [download helper](src/features/decksupervisor/FullTimerTools/schematicDownload.ts) measures the UTF-8 JSON payload. Each [API request](../backend/internal/http/schematics.go) can contain up to 1 MiB and produce up to 500 workbooks. These limits apply per request. The browser splits larger exports automatically, keeps facilities together when possible and numbers the parts of an oversized facility. One workbook downloads as XLSX. Multiple workbooks download together in a ZIP.

## Tablet export and recovery

[Device Export](src/features/decksupervisor/DeviceExport/DeviceExport.logic.ts) checks the active account, workspace and session. [PrivateExport](src/features/decksupervisor/DeviceExport/PrivateExport.tsx) matches enrolments and loads saved plans for signed-in tablet handoffs. Guests can [download instructor classes](src/features/decksupervisor/DeviceExport/README.md#guest-class-downloads) locally. [ExportRegistryLifecycle](src/app/providers/ExportRegistryLifecycle.tsx) handles cleanup and recovery of older export IDs. The [storage inventory](../docs/swimming-rebuild/browser-storage.md) describes which data can survive a reload.

## Outside src

- [public](public/) contains static assets served by URL. Report-card images can be selected through maps, so a filename search alone can miss their use.
- [scripts](scripts/) contains [generators](scripts/generators/), [schema QA](scripts/schema-qa/), [browser checks](scripts/browser-tests/) and [benchmarks](scripts/benchmarks/). [test-fixtures](test-fixtures/) and [attendance-print-fixture.html](attendance-print-fixture.html) support reproducible tests.
- [package.json](package.json) defines commands. Vite builds the application, Vitest runs tests and Tailwind supplies styles. Run `npm run check:deps`, `npm run test:run` and `npm run build` here.
- Local node_modules, dist and tmp directories hold dependencies, build output and scratch files. The [archive](../archive/) is outside the application.

## Checking who appears on a printout

[privatePrintStudents](src/features/decksupervisor/Print/utils/privatePrintAdapter.ts#L10) copies only printable fields from students in the permitted classes. The [adapter tests](src/features/decksupervisor/Print/utils/privatePrintAdapter.test.ts) check the fields on sheets and masterlists. The [Print tests](src/features/decksupervisor/Print/Print.private.test.tsx) cover the full workspace and session selection.
