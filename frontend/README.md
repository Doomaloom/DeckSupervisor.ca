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
| [platform/private-workspace](src/platform/private-workspace/) | Encrypted local records, keys, locking, expiry and pending edits. [PrivateWorkspaceContext](src/app/PrivateWorkspaceContext.tsx) connects this service to React. |
| [shared](src/shared/) | Helpers used across screens, including rosters, CSV, schedules, tutorials and PDF rendering |
| [workflows/swimming](src/workflows/swimming/) | Swimming-specific curriculum, attendance templates, lesson printing, approved report-card maps and form verification |
| [general-components](src/general-components/) | Portable controls without session or roster knowledge |
| [components](src/components/) | The popup-blocked notice used by Rosters and Print. App-specific shared controls also live in shared/components. |
| [styles](src/styles/), [types](src/types/), [test](src/test/) | Global styling, TypeScript definitions and shared test setup. Most tests sit next to the code they cover. |

## Example of how the pieces interact

For supervisor printing, follow [Print.logic.ts](src/features/decksupervisor/Print/Print.logic.ts). In the rebuilt workflow it reads the selected session and day, loads the private roster through [v2RosterSync](src/features/decksupervisor/Rosters/v2RosterSync.ts), and combines it with class information in [privatePrintAdapter](src/features/decksupervisor/Print/utils/privatePrintAdapter.ts). The choice of output determines the renderer. Instructor sheets use [attendance templates](src/workflows/swimming/print/attendance/), while masterlists use [shared PDF code](src/shared/pdf/masterlist/). If the wrong class appears, start with selection and filtering. If the correct class prints with the wrong layout, start with the renderer.

The [RTK Query cache](src/state/api/baseApi.ts) lives in memory. A private roster has its own storage and lock lifecycle. Clearing a query cache alone cannot replace workspace locking. Legacy reads still support the previous schema and rollback tests.

## Tablet export and recovery

[Device Export](src/features/decksupervisor/DeviceExport/DeviceExport.logic.ts) checks the server version, account and session before choosing an export flow. The rebuilt workflow uses [PrivateExport](src/features/decksupervisor/DeviceExport/PrivateExport.tsx). Legacy export IDs stay in memory and use [encrypted ID backups](src/features/decksupervisor/DeviceExport/README.md) for portable recovery. [ExportRegistryLifecycle](src/app/ExportRegistryLifecycle.tsx) handles cleanup and the recovery prompt for older browsers. The [storage inventory](../docs/swimming-rebuild/browser-storage.md) records which other data can survive a reload.

## Outside src

- [public](public/) contains static assets served by URL. Report-card images can be selected through maps, so a filename search alone can miss their use.
- [scripts](scripts/) contains generators, browser journeys and dependency checks. [test-fixtures](test-fixtures/) and [attendance-print-fixture.html](attendance-print-fixture.html) support reproducible tests.
- [package.json](package.json) defines commands. Vite builds the application, Vitest runs tests and Tailwind supplies styles. Run `npm run check:deps`, `npm run test:run` and `npm run build` here.
- Local node_modules, dist and tmp directories hold dependencies, build output and scratch files. The [archive](../archive/) is outside the application.

## Pruning review

The December 2026 review found no in-repository consumer of [the attendance re-export file](src/workflows/swimming/print/attendance/index.ts). [selectPrintStudents](src/features/decksupervisor/Print/utils/selectPrintStudents.ts) was referenced only by its own test. Preserve the identity and session isolation assertions against the active print path before retiring that test. The 23 historical attendance templates and the separate weekly marking template serve different purposes. All 38 report-card images were referenced by their maps.
