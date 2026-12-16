# F5 resource 5: CSV, custom rosters and Device Export

Base `e3e6b9c`, branch `sr/m3-f5-csv-complete`. Scope: row 5 of the F5 table in `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Frontend only. No backend, package, slice, bridge, storage key or event change; no RTK Query endpoint and no tag type was added (`baseApi.ts` is untouched).

## Decision in one paragraph

Every request and response of Resource 5 carries personal or private data: `File` objects, student names/phones/ages, instructor names, free-text lesson plans, six-digit share codes, `hostToken`s, and `rec-tablet` export packages/registries. Nothing from Resource 5 enters Redux. Compute-only CSV/spreadsheet uploads stay in services with `registerIdentitySweeper` + `AbortController` guards (`state/api/rosters/csvAnalysis.ts`) so late answers or error text never cross an identity change. Concurrent custom-roster resolves (`state/api/rosters/customRosters.ts`) and Device Export lesson-plan reads (`state/api/devices/deviceExport.ts`) share in-flight requests outside Redux through `accountLoader.ts` (`sharedRead`, `invalidateShared`) and `schematicsLoader.ts`, gated by `selectIdentityAndSelectionReady` and `selectSessionSelection` when a Redux store is present while preserving the no-store/unrepresentable fallback. `CsvImportFlowContext` also dispatches `baseApi.util.invalidateTags(["PrintUpdateMetadata"])` after `trackUploadedRosters` succeeds, closing the F4 roster-tracking invalidation item.

## Classification (from the actual Go handlers)

| Endpoint / Operation | Handler (`backend/internal/http/handlers/`) | Request / Response Shape | Personal / Private Data | Where it lives |
|---|---|---|---|---|
| `POST /api/analyzeCSV` (`fetchCsvAnalyze`) | `csv_analyze.go` `(*API).AnalyzeCSV` | Multipart `csv_file` (`File`), optional `teamId`, `termSeason`, `termYear`, `day` (no manual `Content-Type` header); returns `meta`, `rosters`, `extracted`, `candidates`, `rostersByCandidateKey` | `File`, swimmer names/phones/ages, instructor names, `sourceFileName`, `matchedSession` | Outside Redux (`state/api/rosters/csvAnalysis.ts` identity guard + `CsvImportFlowContext` local state) |
| `POST /api/session-planner/analyze` (`fetchSessionPlannerAnalyze`) | `session_planner_csv.go` `AnalyzeSessionPlannerCSV` | Multipart `activity_summary_file`, `roster_file`; returns `dataset` and `meta` | `File`s, participant names/contacts, instructor names | Outside Redux (compute-only POST, optional `signal?`) |
| `POST /api/schematic-maker` (`FullTimerTools`) | `schematic.go` `SchematicMaker` | Multipart `csv_file`; returns binary workbook (`Content-Type`, `Content-Disposition: attachment; filename=...`, `Blob`) | `File`, binary workbook `Blob` | Outside Redux (`FullTimerTools.logic.ts`) |
| `POST /api/sessions/:id/roster-hashes` (`syncRosterClassHashes`, `trackUploadedRosters`) | `roster_updates.go` `(*API).SyncRosterClassHashes` | JSON `{ classes }`; returns `{ classes: [{ code, roster_hash, class_details }] }` | Swimmer names/phones in request, `instructor` in `class_details` | Outside Redux; `CsvImportFlowContext` invalidates `PrintUpdateMetadata` on success |
| `POST /api/custom-rosters/resolve` (`resolveCustomRosters`) | `custom_rosters.go` `(*API).ResolveCustomRosters` | JSON `{ sessionId, day, students: [{ id, name }] }`; returns `{ rosters: CustomRoster[] }` | Swimmer names in body, `instructor` and `serviceName` in response | Shared loader outside Redux (`state/api/rosters/customRosters.ts` via `accountLoader.ts`) |
| `POST /api/custom-rosters`, `DELETE /api/custom-rosters/:id?sessionId=` | `custom_rosters.go` `SaveCustomRoster`, `DeleteCustomRoster` | Save carries `studentNames`, `instructor`; delete returns `204 No Content` | Swimmer and instructor names | Write service + `invalidateCustomRosters(userId)` |
| `GET /api/sessions/:id/device-lesson-plans` (`fetchDeviceLessonPlans`) | `instructor.go` `(*API).DeviceLessonPlans` | Returns `{ plans: DeviceLessonPlan[] }` with `code`, `instructor`, `level`, `rows` | Instructor names and free-text lesson rows | Shared loader outside Redux (`state/api/devices/deviceExport.ts` via `accountLoader.ts`) |
| `POST /api/device-shares`, `.../heartbeat`, `.../close` | `device_shares.go` `CreateDeviceShare`, `HeartbeatDeviceShare`, `CloseDeviceShare` | Request/response carry `packages` (swimmers, instructors), `hostToken`, `codes` (`close` uses `keepalive: true`, `204`) | Swimmer/instructor names, share codes, `hostToken`, export packages | Outside Redux (`ExportSession.logic.ts`, `DeviceExport.component.tsx` keyed by `generation`) |

## Appendix B: exports of this resource

| Export (`lib/api` / `lib/serverApi`) | Disposition | Notes |
|---|---|---|
| `fetchCsvAnalyze` | Adapted | Added optional `signal?: AbortSignal`; request without `signal` is byte-identical (`headers: undefined` so browser sets multipart boundary). Wrapped by `analyzeCsvForScope` in `CsvImportFlowContext`. |
| `fetchSessionPlannerAnalyze` | Adapted | Added optional `signal?: AbortSignal`; request without `signal` is byte-identical. Consumer `SessionPlanning.logic` belongs to Resource 7. |
| `syncRosterClassHashes` (`lib/api/rosters/printUpdates.ts`), `trackUploadedRosters`, `trackMatchedSessionRosters` (`lib/api/rosters/rosterPrintUpdates.ts`) | Retained | Request unchanged; `CsvImportFlowContext` invalidates `PrintUpdateMetadata` tag after `trackUploadedRosters` succeeds. |
| `resolveCustomRosters` (`lib/api/rosters/customRosters.ts`) | Adapted | Added optional `signal?: AbortSignal`; `useCustomRosters` reads via `loadCustomRosters` (`state/api/rosters/customRosters.ts` over `accountLoader.ts`). `Layout.tsx` (Resource 2) left untouched as pinned by `Layout.effects.characterization.test.tsx`. |
| `saveCustomRoster`, `deleteCustomRoster` (`lib/api/rosters/customRosters.ts`) | Retained | Exact request shapes preserved; `useCustomRosters` calls `invalidateCustomRosters(userId)` on success. |
| `fetchDeviceLessonPlans` (`lib/api/staffing/instructor.ts`) | Adapted | Added optional `signal?: AbortSignal`; `loadExportPlans` reads via `loadDeviceLessonPlans` (`state/api/devices/deviceExport.ts` over `accountLoader.ts`). |
| `createDeviceShare`, `heartbeatDeviceShare` (`lib/api/devices/deviceShares.ts`) | Adapted | Added optional `signal?: AbortSignal`; request without `signal` is byte-identical. |
| `closeDeviceShare` (`lib/api/devices/deviceShares.ts`) | Retained | Preserves `keepalive: true` and `204` handling so unmount/identity-switch cleanup completes even on page leave. |

No export was added to or removed from `lib/serverApi.ts` (`serverApi.characterization.test.ts` passes unchanged).

## Behaviour -> mirror-test table

| Behaviour | Characterization / Non-store Test | UUID / Store-Gated Mirror Test |
|---|---|---|
| Multipart field names & browser-set boundary (`headers: undefined`) for `/api/analyzeCSV`, `/api/session-planner/analyze`, `/api/schematic-maker` | `lib/api/rosters/csvAnalysis.characterization.test.ts`, `SessionPlanning.import.characterization.test.tsx`, `FullTimerTools.characterization.test.tsx` | `state/api/rosters/csvResource.test.ts` (`analyzeCsvForScope` without/with `signal`), `app/__tests__/store/store.csv.flow.test.tsx` |
| Binary spreadsheet download (`Content-Disposition` filename & `.zip` fallback, `blob()`, object URL lifecycle) | `FullTimerTools.characterization.test.tsx` | Not store-gated (compute-only POST, outside Redux) |
| Full-time upload scope & filters (day, service name, search by code/student/phone, filter reset on re-upload) | `features/decksupervisor/Rosters/Rosters.fullTime.characterization.test.tsx`, `CsvImportFlowContext.characterization.test.tsx` | Not store-gated (`Rosters.logic.ts` local state) |
| CSV import flow (`createSession`, `trackUploadedRosters`, `PrintUpdateMetadata` invalidation, schematic/report-card sync, late identity-switch isolation) | `CsvImportFlowContext.test.tsx`, `CsvImportFlowContext.logging.test.tsx`, `CsvImportFlowContext.characterization.test.tsx` | `app/__tests__/store/store.csv.flow.test.tsx` (`guest -> A -> B -> A`, `PrintUpdateMetadata` refetch, `recorder.scan()` 0 markers) |
| Custom roster reads/writes (resolve payload, optimistic save, delete-before-post, failure notice, StrictMode dedupe, store gate, late-response suppression) | `useCustomRosters.test.ts`, `useCustomRosters.requests.characterization.test.tsx` | `features/decksupervisor/Rosters/hooks/useCustomRosters.uuid.test.tsx`, `state/api/rosters/csvResource.test.ts`, `app/__tests__/store/store.csv.flow.test.tsx` |
| Device Export (enrollment registration before publication, backup/restore, heartbeat & `keepalive` close cleanup, identity-change unmount, late-response/outage suppression) | `DeviceExport.test.tsx`, `ExportSession.share.test.tsx`, `DeviceExport.characterization.test.tsx`, `exportStorage.characterization.test.ts`, `loadExportCourses.test.ts`, `loadExportPlans.test.ts` | `features/decksupervisor/DeviceExport/DeviceExport.uuid.test.tsx`, `state/api/rosters/csvResource.test.ts`, `app/__tests__/store/store.csv.flow.test.tsx` |

## Request counts, before and after

| Scenario | Before | After |
|---|---|---|
| `useCustomRosters` cold load (signed in) | 1 `POST /api/custom-rosters/resolve` | 1 |
| `useCustomRosters` under StrictMode (concurrent mount) | 2 `POST /api/custom-rosters/resolve` | 1 (deduplicated via `accountLoader.ts`) |
| `useCustomRosters` guest or missing session | 0 | 0 |
| `useCustomRosters` same-user token refresh | 0 (when `user.id` unchanged) | 0 (`useEffect` keys on `userId` & `studentsKey`) |
| `DeviceExport` `loadExportCourses` + `loadExportPlans` (signed in) | 1 schematic GET + 1 roster-edits GET + 1 result-identities GET + 1 device-lesson-plans GET | Same (concurrent `loadSchematic` / `loadDeviceLessonPlans` deduplicated) |
| `CsvImportFlowContext` after `trackUploadedRosters` | 0 `PrintUpdateMetadata` invalidation | Invalidates `PrintUpdateMetadata` once (active subscriber refetches once) |

## Existing tests edited

None. Zero pre-existing test files or fixtures were modified. (In `CsvImportFlowContext.characterization.test.tsx`, added in commit 1 of this branch, the late-response test and two `fetchCsvAnalyze` spy assertions were updated in the migration commit to match the added `AbortSignal` and identity-switch reset.)

## Behaviour changes and the plan line that licenses each

| Change | Plan Line |
|---|---|
| Concurrent identical `useCustomRosters` resolves and `device-lesson-plans` reads deduplicate in flight | Plan F5 preamble: "request deduplication" |
| `useCustomRosters` and `DeviceExport` wait for `selectIdentityAndSelectionReady` and matching `selectSessionSelection` when a Redux store is present (with fallback for unrepresentable/no-store views) | Plan F3 protocol ("Gate user-specific queries and renders until identity and authorization resolve") & `frontend-f5.md` |
| Late responses/errors after an identity change are dropped across `CsvImportFlowContext` (aborted, modal reset), `useCustomRosters` (list cleared, no console error or localStorage fallback), and `DeviceExport` (unmounts active share via `generation` key, clears loading/error, closes any orphaned share) | Plan F3 protocol ("On a real identity change, block old reads and increment the generation. Retire subscriptions, abort obsolete reads... Guard callbacks...") & F5 preamble ("stale-response protection") |
| `CsvImportFlowContext` invalidates `PrintUpdateMetadata` after `trackUploadedRosters` succeeds | Plan F4 / `f4-pilot.md` ("invalidate on roster tracking changes") |
| `useCustomRosters` effects depend on primitive `userId` and student `(id, name)` signature rather than unstable object/array references | Plan F3 ("An ordinary token refresh for the same user does not clear unrelated caches or drafts") |

## Planted faults

Script and log stored in conversation scratch: `run-faults.mjs` / `planted-faults.json`. Every fault was restored immediately and verified clean.

| ID | Fault | Failing Test |
|---|---|---|
| F1 | `customRosterReadKey` omits `generation` | `csvResource.test.ts > separates keys by generation, userId (case-insensitive), day, sessionId (case-insensitive), students, and writeEpoch` |
| F2 | `customRosterReadKey` omits scoping argument `day` | `csvResource.test.ts > separates keys by generation, userId (case-insensitive), day, sessionId (case-insensitive), students, and writeEpoch` |
| F3 | `selectCustomRosterGate` gates on selection only (ignores `auth.status === "unresolved"`) | `csvResource.test.ts > selectCustomRosterGate requires identity resolved, selection loaded, authenticated, and reads selectSessionSelection` |
| F4 | `loadCustomRosters` skips `startedIn !== identityEpoch` check on resolved response | `csvResource.test.ts > invalidateCustomRosters ends joining for prior in-flight reads, and identity sweep drops late answers/errors` |
| F5 | `loadCustomRosters` returns shared array without `copyRosters` | `csvResource.test.ts > deduplicates concurrent identical reads, clones answers per caller, and keeps nothing after settle` |
| F6 | `invalidateCustomRosters` skips `writeEpoch` / `invalidateShared` | `csvResource.test.ts > invalidateCustomRosters ends joining for prior in-flight reads, and identity sweep drops late answers/errors` |
| F7 | `analyzeCsvForScope` skips `startedIn !== identityEpoch` check | `csvResource.test.ts > rejects both resolved data and server error text with SupersededCsvOperationError after identity sweep` |
| F8 | `CsvImportFlowContext` skips `PrintUpdateMetadata` invalidation after `trackUploadedRosters` | `store.csv.flow.test.tsx > scans 0 markers across Redux actions/state/cache/console, isolates delayed responses across guest -> A -> B -> A, and keeps storage writes out of store/bridge` |
| F9 | `fetchCsvAnalyze` sets manual `Content-Type: multipart/form-data` header | `csvAnalysis.characterization.test.ts > POSTs FormData with csv_file first, credentials: include, and no manual Content-Type header (browser sets boundary)` |
| F10 | `DeviceExport.logic` skips `!gate.ready` check | `DeviceExport.uuid.test.tsx > waits on unresolved store or mismatched store UUID before loading export courses` |
| F11 | `loadDeviceLessonPlans` skips `startedIn !== identityEpoch` check on resolved response | `csvResource.test.ts > deduplicates concurrent device-lesson-plans reads, scopes keys, and drops superseded answers` |

## Checks

Run after the final commit from `frontend/`:

| Check | Result |
|---|---|
| `./node_modules/.bin/tsc --noEmit` | 0 errors |
| `npm run check:deps` | 0 new, 0 disappeared (727 files, 2,862 resolved edges) |
| `npm run test:run -- --maxWorkers=4` | 265 / 265 files passed; 2,848 passed, 5 skipped (2,853 total) |
| `npm run build` | 39 JS chunks (`index-Cz14SgsT.js`: 1,733.01 kB minified / 417.77 kB gzip) |
