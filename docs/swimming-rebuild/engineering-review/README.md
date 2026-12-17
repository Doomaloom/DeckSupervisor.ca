# Engineering review · Swimming rebuild

## How to read this review

Twenty-four Astra reviewers examined the frontend and backend by feature at `ff35006`. Each report identifies the files sampled, what already worked well, and the changes its reviewer proposed. The review covered application workflows, database migrations, tests, and both stacks’ architecture. Generated assets, archived sources and every individual file were outside the scope of a line-by-line audit.

Eight fresh Astra assessors checked the 87 comments against the code, tests and project decisions. They accepted 86 within the scopes recorded below and found one duplicate. [R09-1](R09.md#r09-1--connect-the-print-queue-to-the-v2-contract) describes the same queue issues as [R18-1 and R18-2](R18.md). No comment was rejected outright. The responses explain narrower decisions, including the lower severity of [R23-1](R23.md), advisory scheduling warnings in [R11](R11.md), and the existing revision guarantee used instead of a new roster RPC in [R05](R05.md).

A third group of 21 Astra implementers worked from those decisions. Each entry retains the original comment, the assessor’s response and the implementer’s note. The notes describe checks completed at handoff. The integrated results below supersede any outstanding test requests in those notes. Counts include the duplicate’s cross-reference.

## Where to start

- **Lost edits and concurrent changes.** Start with [session revision checks](R05.md), [coverage reassignment](R07.md), [lesson draft reconciliation](R14.md) and [attendance and Results](R16.md).
- **Private data.** Review [authentication](R01.md), [offline expiry and same-account unlock](R02.md), [CSV identity](R08.md), and [assignment changes during handoff](R23.md).
- **Maintainability.** Review [HTTP failure handling](R04.md), [the grant manifest](R21.md), [migration runner checks](R22.md), and [backend extension points](R24.md).
- **Output accuracy.** See [curriculum selection](R15.md), [report counts](R17.md), and [print queue freshness](R18.md).

## Deployment and decisions for maintainers

- Apply the nine new migrations in numeric order before the updated API. Deploy the client with that API. Class replacement now needs the expected revision, and print and planner clients consume new response fields. A password provider outage intentionally returns 503 with retry guidance. A policy rejection remains 400.
- Before migration 0919, check for duplicate shifts with the same centre, program and start and end instants. The migration stops on duplicates. Reconcile them with their meetings and duties before retrying. Reassigning an instructor ends the affected coverage request as a unit, following the existing supervisor precedent.
- The new import keys preserve Unicode distinctions. Old lossy hashes cannot reliably identify a swimmer. Use authorized source rosters to resolve ambiguous historical associations. This work did not inspect or remap live records.
- Instructor overlaps trigger a warning and still allow a save. A fresh password sign-in opens the first workspace once. Reload or lock requires renewed verification. Logout clears local data immediately and allows up to 1.5 seconds for best-effort remote key revocation.
- Maintain `app_private.expected_fn_grants` when changing function grants or signatures. Keep expectations independent of observed permissions.

## Integrated verification

Local checks used disposable PostgreSQL databases, synthetic accounts, a local authentication substitute, Chromium and the sibling tablet client at `a202064`. The suites ran in stages, with affected journeys repeated after integration fixes. No production deployment, live provider test or physical tablet test was performed.

| Area | Result |
| --- | --- |
| New-schema browser journeys | All twelve passed across the staged runs, including supervisor and instructor Results, curriculum publishing, tablet approval, privacy imports and logout. |
| Backend | Go build, vet, the complete test suite and race detection passed, including authorization and contract scenarios. |
| Database | All 6,265 checks passed across 64 migrations and 52 test files, including upgrades, replay, negative controls and concurrency. The separate row-level security suite passed with rollback. |
| Frontend | All 3,260 tests passed across 317 files. TypeScript and the production build passed. Dependency checks showed no new or removed baseline violations. Vite still warns about chunks over 500 kB. |
| Printing | All seven approved targets matched. The separate historical attendance comparison retained its expected 46 differences. |
| Legacy browser and interoperability | Device export, activity library, instructor links, instructor browser, contextual help and tablet Results round trip passed. |
| Documentation | Architecture links and the generated report-card seed passed their consistency checks. |

### Integration findings

A delayed session read could overwrite the browser cookie after a successful password challenge and trigger a 401 during tablet pairing. [R02](R02.md) now preserves a verified active same-account session and renews an expired session. The D1 journey checks the account lookup and pairing responses through package retrieval. Both C1 journeys verify the difference between a fresh sign-in and a reload.

Other integration fixes covered the class replacement access matrix, bulk roster overrides followed by individual edits, the password reset outage response, and activity library test doubles. No print references or dependency baselines were changed.

## Feature reports

Line numbers in review comments refer to `ff35006`.

| Review | Area | Comments | Decisions | Responses from implementers |
| --- | --- | ---: | ---: | ---: |
| R01 | [Authentication and recovery](R01.md) | 4 | 4 | 4 |
| R02 | [Private workspace and browser storage](R02.md) | 4 | 4 | 4 |
| R03 | [Navigation, dashboards and shared UI](R03.md) | 4 | 4 | 4 |
| R04 | [Redux, HTTP clients and query lifecycle](R04.md) | 3 | 3 | 3 |
| R05 | [Session creation, editing and instructor assignments](R05.md) | 4 | 4 | 4 |
| R06 | [Teams, staff and appointments](R06.md) | 4 | 4 | 4 |
| R07 | [Coverage and duty scope](R07.md) | 3 | 3 | 3 |
| R08 | [CSV parsing and imports](R08.md) | 4 | 4 | 4 |
| R09 | [Rosters, grouping and level edits](R09.md) | 4 | 4 | 4 |
| R10 | [Requests and full-time tools](R10.md) | 4 | 4 | 4 |
| R11 | [Schematics and scheduling](R11.md) | 4 | 4 | 4 |
| R12 | [Session planning and collaboration](R12.md) | 4 | 4 | 4 |
| R13 | [Staff notes and session reports](R13.md) | 4 | 4 | 4 |
| R14 | [Instructor classes and lesson planning](R14.md) | 4 | 4 | 4 |
| R15 | [Activity library, workouts and curriculum](R15.md) | 4 | 4 | 4 |
| R16 | [Attendance, Results and conflict handling](R16.md) | 4 | 4 | 4 |
| R17 | [Report cards, assessment and progress](R17.md) | 4 | 4 | 4 |
| R18 | [Printing and PDFs](R18.md) | 4 | 4 | 4 |
| R19 | [Device exports, pairing and tablet synchronization](R19.md) | 3 | 3 | 3 |
| R20 | [HTTP server, configuration and transport](R20.md) | 3 | 3 | 3 |
| R21 | [Authorization and database policy](R21.md) | 2 | 2 | 2 |
| R22 | [Migrations, rehearsal and verification infrastructure](R22.md) | 3 | 3 | 3 |
| R23 | [Frontend architecture, readability and reuse](R23.md) | 3 | 3 | 3 |
| R24 | [Backend architecture, readability and extension](R24.md) | 3 | 3 | 3 |
