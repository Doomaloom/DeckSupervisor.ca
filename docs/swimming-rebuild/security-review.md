# Local security review, 16 December 2026

Eight Astra reviewers examined control implementations and existing tests around revision `e3bf686`. This is a source review with selected local checks. Production settings, hosted credentials, live provider behavior and third-party dependency advisories were outside this review. It does not certify release readiness.

## Browser storage follow-up

The original review below describes the pre-fix version. New export registries now stay in page memory, and downloadable ID backups use passphrase encryption. The [storage inventory](browser-storage.md) lists the affected caches and remaining historical copies. See [the recovery instructions](../../frontend/src/features/decksupervisor/DeviceExport/README.md) before clearing a browser profile. The app does not silently delete existing records.

Device Exports asks the installed backend for its mode using `/api/health?include=data-version`. The ordinary health response stays unchanged. When mode or authorization cannot be confirmed the page blocks export. A deployment must serve the updated backend before the updated frontend can enable exports.

## Original priorities before rollout

1. **Verify private data handling on shared devices.** [DeviceExport](../../frontend/src/features/decksupervisor/DeviceExport/DeviceExport.component.tsx) selects ExportSession when loading has finished and account capabilities are undefined. That path puts participant names in [registry entries](../../frontend/src/features/decksupervisor/DeviceExport/services/exportPackage.ts) and writes the account-scoped registry to [localStorage](../../frontend/src/features/decksupervisor/DeviceExport/services/exportStorage.ts). Account scoping does not encrypt it. [PrivateExport](../../frontend/src/features/decksupervisor/DeviceExport/PrivateExport.tsx) instead loads the private roster through the workspace. Confirm missing capabilities and guest behavior, and verify logout and account switching against old browser profiles. Plan migration to opaque IDs or protected storage while preserving identity mappings. Do not silently discard existing exports or queues.
2. **Confirm the deployed mode and identity boundary.** [Configuration](../../backend/internal/config/newmode.go) defaults to legacy mode. Verify DATA_VERSION=2, approved HTTPS origins, proxy header handling, consistent signing keys and clocks, hosted grants and auth triggers. Exercise recovery, sign-out, role revocation and reauthentication with the actual provider in staging.
3. **Verify behavior across service instances.** Pairing, planner rooms and some request limits use process-local state. Confirm the routing and enforcement design for multiple replicas and restarts. Confirm proxy and application logs exclude pairing credentials, codes and names.
4. **Require release evidence.** Verify the exact image and frontend build intended for release. Confirm dependency advisory review, image provenance and a tested rollback with in-flight writes. Health alone does not establish successful provider sign-in.

## Evidence by area

| Area | Repository evidence | Further verification |
| --- | --- | --- |
| Authentication and session boundaries | [Authorization QA](../../backend/tests/authz-qa/) covers origins, cookie handling, expiry, multiple tabs and account binding. [Recovery](../../backend/internal/http/handlers/recovery.go) handles recovery requests. | Check provider reset behavior and termination of prior sessions, including concurrent refresh. |
| Permissions and database isolation | [Scope predicates](../../backend/migrations/0009_helper_predicates.sql), [assignment policies](../../backend/migrations/0150_schedule_grants_policies.sql) and [catalog audit](../../backend/tests/schema/final_10_catalog_audit.sql) check role, place, program and database permissions. | Compare deployed roles and grants with the tested schema. Legacy RLS instructions apply only to the old database. |
| Browser privacy | [Workspace tests](../../frontend/src/app/providers/PrivateWorkspaceContext.test.tsx) cover guest memory, encrypted storage, locking and identity changes. | Exercise sleep, history navigation, interrupted logout, cross-tab lock and coverage expiry offline. |
| Import and output handling | [CSV parsing](../../frontend/src/shared/csv/localRosterCsv.ts), [logging tests](../../frontend/src/app/csv-import/CsvImportFlowContext.logging.test.tsx) and [attendance rendering](../../frontend/src/workflows/swimming/print/attendance/templateDom.ts) cover selected validation, logging and text handling. | Check all export formats, spreadsheet formula handling and downloaded-file retention separately. |
| Tablet and sharing | [Typed claims](../../backend/migrations/0911_typed_tablet_handoffs.sql), [tablet service](../../backend/internal/http/newmode/tablet.go) and [restart test](../../backend/tests/authz-qa/d1_tablet_test.go) cover scope, one-time claims and retries. | Repeat with the pinned client and verify hosted revocation and multi-instance behavior. |
| Build and dependencies | [Frontend lockfile](../../frontend/package-lock.json), [Go checksums](../../backend/go.sum) and [release rehearsal](../../scripts/release-rehearsal.sh) record dependencies and build checks. | Pin toolchains and image digests, retain provenance and require explicit passes for release gates that can skip. |
| Operations | [Fly configuration](../../fly.toml) selects the [server image](../../backend/Dockerfile). The [server tests](../../backend/cmd/server/main_test.go) document lifecycle behavior. | Verify actual shutdown deadlines, availability, log retention and rate limiting. Candidate-only behavior cannot be assumed for the selected server. |
| API boundaries | [Route guard](../../backend/internal/http/newmode/newmode.go), [request decoding](../../backend/internal/http/newmode/endpoints.go), [error mapping](../../backend/internal/authz/errors.go) and [roster tests](../../backend/internal/http/newmode/rosters_test.go) cover route classification, input shape, fixed errors and field minimization. | Check route-specific exceptions and deployed mode before relying on these controls. |

## Checks run after archiving

The coordinator reran seven backend packages covering the guard, new mode, authorization, request metrics, tablet rendezvous, HTTP handlers and planner imports. All passed. Seven focused frontend suites passed 65 tests covering workspace isolation, account switching, Redux privacy, import logging, print handling and exports. Go module integrity passed. The frontend dependency direction check reported no change to its existing baseline. Neither check assesses known security advisories.

The legacy RLS and instructor QA setup passed. The identity rehearsal initially rejected a modified migration README in the working tree. With the archive committed, it passed all 134 checks and eight controls. The earlier full rewrite verification is recorded in the [work log](work-log.md).
