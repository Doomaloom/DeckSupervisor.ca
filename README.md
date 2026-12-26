# DeckSupervisor

A full-stack operations platform for aquatics programs, built to turn raw roster exports into actionable schedules, print packets, and team-wide reporting workflows.

[Run the searchable docs site](docs/README.md) · [Swimming design guide and interactive ERD](docs/design/index.html) · Open the downloaded HTML file in a browser. [Markdown chapters and build instructions](docs/design/README.md)

[Workflow dashboard](docs/workflow-optimization.html) · [Follow a workflow through the code](docs/workflow-code-guide.md) · [Browser timings and API request counts](docs/workflow-performance.md)

## Run a local session

With Go, Python 3, Node.js, the frontend dependencies and PostgreSQL tools
(`initdb`, `pg_ctl`, `psql`) installed, run `bash scripts/schema-qa.sh` from
the repository root. Open the URL it prints. The launcher creates a disposable
database, local providers and temporary account settings. Press Enter in the
terminal to stop it and remove its test data.

### Use Safari with Rex closed

The [private preview adapter](scripts/private-preview.mjs) supports a
dedicated Tailscale node with HTTPS enabled. The phone needs an active
Tailscale connection under the same account as that node. It can use Safari
directly while Rex is closed. The app and documentation must be running on
their usual local ports.

Start the adapter with `node scripts/private-preview.mjs /path/to/tailscale /path/to/tailscaled.sock`.
On that same node, use Tailscale Serve to route HTTPS port 443 to
`http://127.0.0.1:18950` and HTTPS port 8443 to `http://127.0.0.1:18951`.
The adapter checks the account provided by Serve and accepts the node's exact
HTTPS hostname. Open the node's full HTTPS address for the app and append
`:8443/` for the docs. Keep these previews private and use only test data.

### Test on an iPhone with Rex

For a fresh phone session, run `bash scripts/phone-qa.sh` instead of the
standard local launcher. It uses the same local ports. Once the phone preview
is ready, bring Rex to the foreground and run this in another terminal.

```sh
rex -C iPhone open http://127.0.0.1:18089/sign-in
```

Choose **Sign in as supervisor**, **Sign in as instructor**, or **Sign in as
full-time staff** to open a temporary test account. The full-time staff shortcut
uses the Cedar Pool programmer account. The supervisor and instructor share
the Cedar Pool session. Use synthetic data only. Reopen the link through
Rex if the connection drops. Press Ctrl+C in the launcher to stop and remove
the disposable database. The [docs site](docs/README.md) runs separately.

## Configure the API

The server uses the [current migrations](backend/migrations/README.md). Start
with a dedicated database and follow that guide. The SQL under `archive/`
belongs to an earlier schema and must stay out of this database.

- Configure `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`.
  Older installations can still use the anon and service-role aliases.
- Set `ALLOWED_ORIGINS` to the exact browser origins, separated by commas.
  Include the scheme and port when applicable, such as `http://localhost:3000`.
- Set `SESSION_ENVELOPE_KEY` to 32 random bytes encoded in standard base64.
  Keep this server secret stable across restarts and replicas.
- Leave `DATA_VERSION` unset. Existing deployments with `DATA_VERSION=2` are
  accepted. Any other value stops startup.

[Server configuration](backend/internal/config/session_settings.go) validates
these settings before serving traffic. The [HTTP contract guide](backend/tests/contract/README.md)
explains how to check the API with synthetic providers.

## Project Overview

DeckSupervisor solves a real operational problem: program supervisors often juggle disconnected tools for lesson scheduling, attendance sheets, instructor coverage, and report card planning.
This project consolidates those workflows into a single product with role-aware access, data boundaries, and consistent print output.

The app supports:

- Session planning by day, season, term, location, and instructor roster
- Schematic management for visual schedule organization
- Roster workflows including level edits and custom group creation
- Print center automation for instructor packets, masterlists, and schematic covers
- Report cards by instructor, employee or team term
- Team operations including invites and same-day session sharing for coverage

## Product Scope

### Session Lifecycle

- Create/select sessions with day, season/year, date range, location, and instructors
- Track current session context across the app
- Show actions for the selected session and the current account’s permissions

### Schematic Workflow

- Build or view day-based schedule columns
- Drag/drop-friendly organization of classes by instructor and time
- Save schematic state and generate print-ready schematic PDFs with orientation and highlight options

### Roster Workflow

- Parse roster CSVs into class groupings
- Edit roster-level and student-level classifications
- Create custom rosters that combine source classes for operational flexibility

### Print Workflow

- Generate attendance PDFs from roster data
- Generate masterlist PDFs with format controls
- Build instructor-specific packets and combine documents into print batches
- Add optional schematic cover pages and blank inserts for packet consistency

### Team Workflow

- Team managers can invite staff and manage memberships
- Staff can arrange coverage for a session on a specific date
- Shared users receive explicit permissions (including optional roster edit access)

## Architecture

### Frontend

- React + TypeScript + Vite
- Route-driven SPA with feature modules (dashboard, rosters, schematic, print, report cards, team, auth)
- Context-based app state (auth, day/session/team/term selection)
- Tailwind-based UI system with a consistent visual language (rounded cards, high-contrast controls, utility-first styling)

### Backend

- Go (`net/http` + `gorilla/mux`)
- API for authentication, enrolment matching, persistence, sharing and spreadsheet exports
- The browser parses roster CSVs and renders and assembles PDFs

### Data and Identity

- Supabase Auth + Postgres
- Account profiles and role metadata
- Team, session, schematic, sharing, and report-card records
- Shared operational records in the database
- Private roster data in the browser workspace

### Deployment Topology

- Frontend deployed separately from API
- Frontend rewrites `/api/*` to backend service
- `test.decksupervisor.ca` routes API requests to `decksupervisor-develop.fly.dev`; other frontend hosts use `decksupervisor.fly.dev`. The test-host rule in `frontend/vercel.json` must precede the default API rewrite. Redeploy the develop frontend after changing these rules.
- Backend containerized as a small Go + CA-certificates image
- Fly runs one shared-CPU/1 GB Machine that suspends to zero while idle

## Fly Deploy Notes

The Fly app builds from `fly.toml` using `backend/Dockerfile`.
To keep deploys fast:

- `.dockerignore` excludes the frontend tree, local binaries, temp output, and sample files from the Docker build context
- the backend Dockerfile uses BuildKit cache mounts for Go module and build caches
- the runtime stage contains only the statically compiled server and CA certificates

### Deploy

Follow the [hosted deployment guide](docs/hosted-deployment.md) to set up private
environment files and review migrations. From a clean `develop` checkout, run

```bash
./scripts/deploy.sh develop --dry-run
./scripts/deploy.sh develop
```

Production requires a separately pinned database, `main` and interactive confirmation.
The old helpers now route through the same checks. The frontend deploys separately.

`auto_stop_machines = "suspend"`, `auto_start_machines = true`, and `min_machines_running = 0` let the API suspend fully when idle. The first API request after an idle period can take longer while Fly resumes the Machine; subsequent requests use the already-running process. Frontend PDF preview, generation, and packet assembly do not wake the API.

## How a session works

### Account and permissions

Home requests the account and both session lists together. Protected views
wait for permissions that match the active account. A person can supervise
one session and teach another. The selected session determines which classes
they can open and which changes they can save. The server checks access again
for each protected operation.

### Rosters and results

The browser parses a CSV locally. Roster sync matches the local rows to
enrolment IDs so attendance and results stay attached to the right swimmer
after a reimport. Names and phone numbers stay out of the matching request.
A guest can work locally. Signed-in users can reopen encrypted roster data
after the workspace verifies the account and retrieves the permitted keys.
The [roster walkthrough](docs/workflow-code-guide.md#import-a-csv-and-sync-a-roster)
includes an example with two bookings and a waitlisted swimmer.

### Printing

Print loads the selected session, edits, saved layout and queue status
together. The browser combines those records with the local students in the
authorized classes. Contact details are available only for authorized output.
The browser also renders the PDFs, rotates pages, inserts blanks and merges
packets. The [frontend guide](frontend/README.md) links to the renderers and
the phone and desktop views.

## Technical Highlights

- Flexible CSV normalization for inconsistent export formats
- Feature-level frontend architecture with typed models and reusable hooks
- End-to-end print orchestration (single, batch, merged, highlighted, oriented)
- Document utility layer for merge, rotate, blank insertion, and filename sanitization
- Team collaboration model with invitation and date-scoped coverage access
- Deployment split with API rewrite strategy and containerized backend

### PDF visual parity tests

Historical PDF comparisons require Chromium, Liberation fonts, Poppler (`pdfinfo` and
`pdftoppm`), and ImageMagick 7. Current and diagnostic files belong under
`tmp/pdf-parity/`; only synthetic historical goldens and their manifest are committed.
Regenerate pinned historical attendance goldens with
`scripts/pdf-parity/generate-historical.sh`; the script exports the pinned tree and runs
the isolated Go harness without restoring Chromium dependencies to production.
Run `cd frontend && npm run test:pdf-visual` after producing the current fixture set.
Failures retain both rasterized pages and a highlighted difference image. Contact sheets
can be rebuilt with `scripts/pdf-parity/contact-sheets.sh`.

### Lesson plan skill catalog

Instructor lesson plans use the skills extracted by Rec Tablet. To refresh the
frontend skill options, API level validation, and database level constraint after
a catalog change, run `npm run generate:lesson-skills` from `frontend` with the
sibling `rec-tablet` checkout available. Commit the generated files together.

Before deploying the updated lesson-plan API and frontend, apply
`archive/backend/supabase_lesson_plan_curriculum.sql` after `archive/backend/supabase_lesson_plans.sql`.
The migration can be reapplied and leaves existing plans with a null curriculum
level. Private and unrecognized classes choose one curriculum for the weekly plan;
that choice is saved with the plan. Existing saved skill text is retained.

### Instructor session titles

Reapply `archive/backend/supabase_instructor.sql` before deploying the instructor title
update. Its transaction recreates `instructor_sessions()` with the session start
and end times and restores the authenticated-only grants. The instructor view
uses the same title formatter as the supervisor view; sessions without times
continue to show their day, season, and year.

### Instructor skill marking sheets

In the instructor Print view, choose **Marking** and a lesson week to
preview and print an attendance-style marking sheet. The dedicated HTML template
retains the attendance layout: student-name rows on the left and rotated criteria columns across the top.
Daily attendance fields are omitted. Names are filled from locally loaded or
uploaded roster data for the same account, session, and class; otherwise rows
remain blank. All classes with saved plans print together, each starting a new sheet. Only each saved
plan's skills are included (once each, in plan order), each immediately followed
by its sub-skills. Private classes use the curriculum saved with the plan; custom
skills without reference criteria show “Subskills unavailable”. The compact layout fits up to 32 criteria on one sheet, with continuation sheets
for denser plans or larger classes. Every sheet repeats the class metadata and
applicable student names. Missing plans cannot be
printed and printing never creates a plan. The browser print dialog supports
printing or saving as PDF, using the same workflow as attendance sheets.

Run the instructor PrintPlans and Swimming attendance print Vitest tests, then
`npm run test:attendance-html-visual -- marking-all` from `frontend` to generate
synthetic marking fixtures for visual inspection.
