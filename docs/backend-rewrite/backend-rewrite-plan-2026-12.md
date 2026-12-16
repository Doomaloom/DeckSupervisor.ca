# Backend Rewrite Plan: Laravel Go

Status: **proposal, not started.** Written 2026-12-12 from a read-only survey of `backend/` at commit `3d5b80f` (branch `develop`) and a direct read of the official Laravel Go documentation at version 0.3.0. No code was changed to produce it.

Companion document: `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12.md`. The two plans are independent as long as the `/api/*` contract holds. They should not be executed at the same time.

## 1. Decisions already made

| Decision | Outcome |
|---|---|
| Scope | Backend only. The React SPA stays on Vercel and keeps calling the same `/api/*` JSON endpoints. No Inertia. |
| Framework | Laravel Go, the official Laravel project (`go.laravel.com`), first beta 2026-12-02 |
| Hosting | Stays on Fly, one machine, suspend when idle |
| WebSockets for the planner | Prototype first; commit only if the prototype passes (section 11) |

Still open, and gated in this plan: whether the data layer moves from PostgREST to direct Postgres (Stage 3, section 10).

## 2. Goals and non-goals

**Goals**

- Replace hand-rolled HTTP plumbing with the framework's routing, middleware, configuration, error handling, logging and test client.
- Keep every client working with no client change: the web frontend, tablets in the field, and the QA harnesses.
- Make each step shippable and reversible on its own.

**Non-goals for Stages 1 and 2**

- No change to authentication provider, database access path, Row Level Security, SQL functions or schema.
- No change to response bodies, status codes, cookie names or JSON field names.
- No queues, scheduler, mail, broadcasting or Inertia.
- No new infrastructure (no Redis, no second machine).

## 3. Framework facts this plan relies on

Verified against the official docs (`https://laravel.com/go/docs/0.x/…`) and the `laravel/go` starter and `laravel/go-framework` repositories on 2026-12-12.

**Maturity**

- Framework tags so far: v0.1.0, v0.1.1, v0.1.2, v0.2.0, v0.3.0, all within the first week. The docs state that releases before 1.0 may break APIs and configuration. No 1.0 date is published.
- v0.2.0 and v0.3.0 each broke APIs (authorization signatures, cache laziness, the user interface required by auth, fallback routes, CSRF status code).
- There is no rollback for migrations and no documented way to baseline an existing schema.

**Requirements and scaffold**

- Go 1.27 or later. The current module declares Go 1.21 and the Dockerfile builds with 1.21.
- `laravel new` always scaffolds an Inertia, React and Vite frontend and needs Node. There is no documented API-only option. Removing the frontend is manual work.
- The module name of a new app is always `app`. The current module is `cob-aquatics`.
- The starter ships migrations that create `users`, `sessions`, `cache` and `jobs` tables. **The existing database already has a `sessions` table (swim sessions).** The starter migrations must never be run against it.

**HTTP**

- Handlers have the signature `func(r *web.Request) *web.Response`. `web.Request` embeds `*http.Request`.
- Any `http.Handler` can be mounted with `route.Handle("POST /path", h)`; standard middleware adapts with `web.WrapMiddleware`. The app itself is an `http.Handler`.
- Three route groups exist: `Web` (sessions, CSRF, encrypted cookies), `API` (stateless, `/api` prefix, JSON errors) and `Bare` (no session, no CSRF, no prefix). Cookies on `API` and `Bare` routes are sent as written.
- Defaults that differ from today and affect byte-compatibility:

| Framework default | Today | Action |
|---|---|---|
| Errors on `API` routes render as JSON `{"message":…}` | Plain text via `http.Error` | Return `web.Text(msg).WithStatus(code)` directly and install a global `web.Errors.Render` |
| Validation failure is 422 JSON | 400 plain text | Do not use `r.Validate` on legacy routes until the error contract is versioned |
| `TrustHosts` returns 400 for any host other than `APP_URL`'s in production | Any host accepted | Configure or remove; tablets call `decksupervisor.fly.dev` directly and the develop app has a different host |
| `HandleCORS` allows any origin on `api/*` | Only `http://localhost:3000`, with credentials | Configure to match |
| `TrimStrings`, `ConvertEmptyStrings` alter bound input | Input used as sent | Remove both for legacy routes |
| Body limit 2 MiB (JSON), 16 MiB (uploads); 413 over the limit | Per-handler limits up to 65 MiB | Set `.Limits(...)` per route (section 8.4) |
| Per-route timeout 30 s, then 503 | No timeout | Set `.Timeout(...)` per route for uploads and spreadsheet generation |
| `SecurityHeaders` adds `X-Frame-Options` and `X-Content-Type-Options`; every response gets `X-Request-Id` | Neither | Harmless to all known clients; keep |
| Trailing slashes are dropped | 404 on a trailing slash | Harmless; note in the contract tests |
| Health check at `/up` | `/api/health` | Keep `/api/health` as a route; `fly.toml` checks it |
| Unknown `/api` path returns JSON 404 | Falls through to a file server | Harmless; note in the contract tests |

**Not verified in the docs.** Each is a spike item in section 6:

- the signature of `laravel.New`, needed to mount the app inside another server;
- whether `route.Handle` accepts `{param}` and wildcard patterns;
- exact bytes written by `web.Text` and `web.JSON` (trailing newline, `Content-Type` charset, HTML escaping);
- whether a user returned by a stateless guard must be a database model;
- the body of the framework's own 401;
- whether a missing `APP_KEY` blocks boot;
- server read and write timeouts;
- whether the app builds and boots with the frontend removed;
- raw WebSocket support;
- prepared-statement options for a connection pooler (Stage 3 only).

## 4. Current backend

### 4.1 Size

16,024 lines of Go, of which 4,189 are tests.

| Package | Non-test lines | Test lines | Role |
|---|---|---|---|
| `internal/http/handlers` | about 5,240 | 2,771 | 22 handler files |
| `internal/services/schematic` | 1,240 | 0 | XLSX and ZIP generation |
| `tasks` | 1,007 | 571 | CSV roster extraction (not a job runner) |
| `internal/services/plannershare` | 655 | 133 | In-memory planner rooms |
| `internal/services/plannerimport` | 589 | 115 | Planner CSV import |
| `internal/services/customrosters` | 572 | 66 | Custom rosters; has its own HTTP client |
| `internal/services/auth` | 433 | 163 | Supabase auth proxy and cookies |
| `internal/services/deviceshare` | 309 | 134 | In-memory tablet share sessions |
| `internal/services/supabase` | 207 | 30 | PostgREST client |
| `internal/http` (router) | about 140 | about 120 | 97 routes |
| `internal/services/rosterupdates`, `files`, `internal/planner`, `internal/curriculum` | about 200 | about 80 | Small helpers |
| `cmd/server`, `cmd/instructor-qa` | 48 | 0 | Entry points |
| `schematic maker/` | 1,200 | 0 | Separate module; an older standalone CLI the server does not build |

SQL: about 3,900 lines in `backend/supabase_*.sql` and about 1,860 in `backend/tests/*.sql`.

### 4.2 How it works

- **Entry:** `cmd/server/main.go` builds a gorilla/mux router, adds a static file server, wraps it in `rs/cors` and calls `http.ListenAndServe`. There are no server timeouts, no graceful shutdown, no logging middleware and no panic recovery.
- **Configuration:** none. Code calls `os.Getenv` where it needs a value, on every request.
- **Wiring:** handlers are package-level functions. Each request builds its own clients. Three package globals hold state: `plannerShareService`, `deviceShareService` and `recoveryLimits`.
- **Auth:** the backend proxies Supabase Auth. Tokens live in HttpOnly cookies `decksupervisor_access_token` and `decksupervisor_refresh_token` (`Path=/`, `SameSite=Lax`, `Secure` on HTTPS requests). Every authenticated request validates the token with a network call to `/auth/v1/user` and refreshes if needed. `ErrAuthUnavailable` separates an outage (502) from a rejection (401) so users are not signed out during an outage.
- **Authorization:** mostly in Postgres. About 50 RLS policies and SECURITY DEFINER helpers enforce access because the backend calls PostgREST with the user's token. The service-role key is used in three places: session creation, `result_mint`, and device results.
- **Data access:** PostgREST over HTTP only (`internal/services/supabase/client.go`). No Postgres driver, no ORM. 24 distinct database functions are called (Appendix B).
- **Tablets:** never sign in. They redeem a six-digit code for a package and bearer tokens, then upload and read results with those tokens.
- **Background work:** none beyond `time.AfterFunc` expiry in `deviceshare` and lazy cleanup in `plannershare` and the recovery limiter. All share state is in process memory, which is why the deploy script forces one machine.

### 4.3 Handler inventory

Counts are per file. "User client" is the number of calls that build a PostgREST client from the request cookies, which is also where authentication happens today.

| File | Lines | Test lines | Handlers | User client | `http.Error` | Raw `err.Error()` to client | `map[string]any` uses |
|---|---|---|---|---|---|---|---|
| `app_data.go` | 1,003 | 0 | 20 | 20 | 79 | 34 | 43 |
| `csv_session_candidates.go` | 579 | 366 | 1 (not routed) | 1 | 6 | 2 | 3 |
| `csv_analyze.go` | 574 | 0 | 1 | 1 | 9 | 4 | 1 |
| `planner_shares.go` | 372 | 0 | 13 | 0 | 17 | 5 | 10 |
| `instructor.go` | 319 | 523 | 7 | 7 | 30 | 0 | 32 |
| `recovery.go` | 300 | 224 | 4 | 0 | 23 | 0 | 9 |
| `teams.go` | 262 | 0 | 13 | 13 | 32 | 14 | 22 |
| `staff_entries.go` | 260 | 163 | 8 | 3 | 9 | 1 | 6 |
| `request_assignments.go` | 222 | 0 | 4 | 4 | 19 | 8 | 9 |
| `results_sync.go` | 217 | 176 | 3 | 1 | 12 | 0 | 7 |
| `results_sharing.go` | 211 | 0 | 0 | 1 | 0 | 0 | 9 |
| `device_shares.go` | 170 | 111 | 4 | 1 | 15 | 5 | 1 |
| `custom_rosters.go` | 138 | 0 | 3 | 0 (own service) | 13 | 3 | 0 |
| `auth.go` | 131 | 103 | 4 | 0 | 10 | 2 | 3 |
| `roster_updates.go` | 112 | 92 | 3 | 3 | 8 | 2 | 8 |
| `process_csv.go`, `extract_classes.go` | 145 | 0 | 2 (not routed) | 0 | 5 | 0 | 7 |
| `session_planner_csv.go`, `schematic.go`, `health.go`, helpers | about 280 | 41 | 3 | 0 | 7 | 2 | 2 |

Observations that shape the plan:

- `app_data.go` and `teams.go` have no tests and leak upstream error text in 48 places. They are the riskiest files to port and the ones that gain most.
- `results_sync.go`, `recovery.go` and `device_shares.go` are carefully hardened and well tested. Port them last and change nothing about their behaviour.
- Nine bespoke error writers exist (`resultError`, `writeDeviceShareError`, `writePlannerShareError`, `staffEntryError`, `writeRosterEditError`, `writeSchematicSaveError`, `writeCSVAnalyzeError`, `rosterUpdatesError`, plus plain `http.Error`).
- Rate limiting keys on `r.RemoteAddr` (`recovery.go:45`, `device_shares.go:76` and `:125`). Behind the Fly proxy that is probably the proxy's address, not the client's, so the per-IP limits may be acting as shared limits. This is inferred from the code and not confirmed against production. Treat any fix as a behaviour change.

### 4.4 Environment variables

`SUPABASE_URL`, `SUPABASE_ANON_KEY` (falls back to `VITE_SUPABASE_ANON_KEY`), `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SERVICE_KEY`, `AUTH_RECOVERY_KEY` (base64, 32 bytes), `CUSTOM_ROSTER_PEPPER`, `SUPABASE_RECOVERY_REDIRECT_URL`, `PORT`.

### 4.5 Tests and harnesses

- 118 Go test functions, all in-process with `httptest`. Supabase is faked with `httptest.NewServer` and `t.Setenv("SUPABASE_URL")`. No live database.
- `scripts/test-rls.sh` runs `backend/tests/rls/rls_*.sql` on a disposable local Postgres.
- `scripts/instructor-qa.sh` builds `cmd/instructor-qa` and runs it against `backend/tests/instructor-qa/provider.py`, a fake auth and PostgREST provider over real local Postgres RLS.
- `scripts/test-results-roundtrip.sh` drives the tablet repository's live round-trip test against a running backend.
- `docs/backend-test-cases.md` is out of date (it says there are no tests).

## 5. Contracts that must not change

### 5.1 Web frontend

- All 97 routes in Appendix A: paths, methods, JSON field names (a mix of snake_case and camelCase), status codes.
- Cookie names, attributes and lifetime behaviour. Refreshed cookies are stored only on `GET /api/auth/session`; the browser schedules that call from `expires_at`.
- `GET /api/auth/session` returns `{token_type, expires_in, expires_at, user:{id,email}}`.
- Error bodies are plain text. `authClient.ts` compares the trimmed body to `Unauthorized`. `resultsApi.ts` maps 401, 403 and 5xx to different messages, and a 404 from `result-identities` means "not registered".
- A 502 on an auth outage must stay a 502, not a 401.
- User ids are Supabase `auth.users` UUIDs and key the browser's storage scopes.

### 5.2 Tablets in the field

These cannot be updated in step with a deploy.

- Paths: `POST /api/device-shares/redeem`, `POST /api/device-results/upload`, `GET /api/device-results`.
- Host: `https://decksupervisor.fly.dev`, hard-coded in the tablet. The Fly app name must not change.
- Bearer tokens: `Authorization: Bearer` plus 64 hex characters (total header length 71 is checked).
- Redeem response shape `{package, sync:{schemaVersion:1, sessionId, datasetId, instructorId, courses, uploadToken, readToken, expiresAt}}` and the `ClassPackage` shape (`kind:"rec-tablet-classes"`, schema version 1).
- Tablets require HTTP **200 exactly**, refuse redirects, and cap responses at 16 MB.
- Redeem failures: 404, 403 and 410 mean "code not recognised"; 429 is handled separately.
- Receipt statuses `accepted`, `already_accepted`, `pending_review`, `rejected`.
- Full contract: `docs/results-sync-contract.md`.

### 5.3 Harnesses and hosting

- `GET /api/health` (checked by `fly.toml`).
- `frontend/vercel.json` rewrites `/api/*` to `decksupervisor.fly.dev` and, for `test.decksupervisor.ca`, to `decksupervisor-develop.fly.dev`.
- `cmd/instructor-qa` or an equivalent entry point, used by `scripts/instructor-qa.sh` and `frontend/vite.instructor-qa.config.ts`.

## 6. Stage 0: gates and spikes

Nothing in Stages 1 to 3 starts until this stage is done.

### 6.1 Go or no-go gates

| Gate | Passes when |
|---|---|
| Framework stability | Laravel Go has reached 1.0, **or** the owner accepts following a pre-1.0 API with a breaking release roughly every few days |
| Byte-compatibility | Spike S1 shows the framework can return today's exact responses |
| Backend-only build | Spike S2 shows the app builds and boots with the frontend removed |
| Safety net | The contract suite (6.3) exists and is green against the current backend |

Stage 1 does not depend on the framework and can start as soon as the contract suite exists.

### 6.2 Spikes

Each spike is a throwaway branch, time-boxed to a day, ending in a short written result. None of them touches the hosted database or deploys.

| Spike | Question | Method |
|---|---|---|
| S1 Response bytes | Do `web.Text` and `web.JSON` produce the same bytes and headers as `http.Error` and `json.NewEncoder`? What does the built-in 401 look like? Can `web.Errors.Render` make every framework-generated error plain text? | Port `GET /api/health`, `POST /api/auth/sign-in` and one error path; diff against the current binary |
| S2 Backend-only scaffold | Does a new app build with `resources/js`, `package.json`, Vite config, the `Web` routes and the welcome handler removed? What must stay in `resources/` and `public/`? Does it boot with no `DATABASE_URL` and no `APP_KEY`? | `laravel new`, strip, `go build`, run |
| S3 Mounting legacy code | Does `route.Handle` accept `{id}` and method patterns, and does `r.PathValue` work in a mounted standard handler? What is the signature of `laravel.New`? | Mount three existing handlers unchanged |
| S4 Auth guard | Can a stateless guard return a plain struct that is not a database model? Can a middleware set refreshed cookies and distinguish 401 from 502? | Port the cookie identity check behind one route |
| S5 Kernel configuration | Exact code to configure `TrustHosts`, `HandleCORS`, proxies, and to remove `TrimStrings` and `ConvertEmptyStrings`; server read and write timeouts | Read framework source; confirm by request |
| S6 Test client | Can `tests.New(t)` run with no database, and can services be replaced so the existing fake Supabase `httptest` servers still work? | Port two existing tests |
| S7 WebSocket transport | See section 11 | Separate prototype |

### 6.3 Contract suite

A black-box HTTP test suite that runs unchanged against **both** the current binary and the new one, with the same fake Supabase behind each, and compares:

- status code;
- body bytes;
- `Content-Type`;
- `Set-Cookie` name, value and attributes;
- for the three tablet endpoints, the absence of redirects and the exact 200.

Coverage targets:

- every method and path pair in Appendix A, with at least one success case;
- the error cases clients depend on (section 5.1 and 5.2): 401 with body `Unauthorized`, 502 on auth outage, the results 401, 403, 404 and 5xx cases, redeem 404, 403, 410 and 429, body-too-large responses;
- cookie behaviour on sign-in, session refresh and sign-out.

Build it from what exists: the `httptest` fake-Supabase fixtures in the handler tests, and `backend/tests/instructor-qa/provider.py` for flows that need real RLS. Record golden responses from the current backend and commit them. `app_data.go` and `teams.go` have no tests today, so their golden files are the first real coverage they get.

## 7. Stage 1: prepare the current codebase

This stage ships to production on the current stack, in small releases. Every item removes a piece of hand-rolled plumbing in a way that makes the later port mechanical. If the rewrite is postponed, this work still stands.

| Step | Change | Why it helps the port |
|---|---|---|
| 1.1 | Raise Go to 1.27 in `go.mod` and the Dockerfile | Required by the framework; unlocks standard-library route patterns |
| 1.2 | Replace gorilla/mux with `http.ServeMux` patterns (`"PATCH /api/teams/{id}"`) and `r.PathValue`; drop the dependency | Handlers stop depending on a router and can be mounted anywhere |
| 1.3 | Add a `config` struct loaded once at start; validate required values at boot | Maps directly to the framework's typed config |
| 1.4 | Add a `Services` struct built once in `main` (auth service, PostgREST client factory, planner share, device share, custom rosters, recovery limiter) and pass it to handlers; remove the three package globals and the per-request env reads | Maps directly to `services/services.go` |
| 1.5 | Add one authentication middleware that performs today's cookie check once, stores the session and a user-scoped client in the request context, and writes today's exact 401 and 502 responses; apply it to route groups | Removes about 56 repeated blocks; becomes the framework guard |
| 1.6 | Introduce one error helper that preserves each existing status and body; replace the nine bespoke writers one file at a time | One place to change when the error contract is versioned later |
| 1.7 | Move logic out of handler files into packages: CSV analysis and session matching (about 1,150 lines in `csv_analyze.go` and `csv_session_candidates.go`), lesson-plan validation in `instructor.go` and `lesson_workout.go`, session-location helpers | Handlers become thin; domain code carries over untouched |
| 1.8 | Make `customrosters` use the shared PostgREST client | Removes the duplicate HTTP client |
| 1.9 | Add `http.Server` timeouts, graceful shutdown, panic recovery and structured request logging | Brings behaviour close to the framework's defaults before the switch |
| 1.10 | Remove dead code after confirming with the owner: the unrouted `ProcessCSV`, `ExtractClasses` and `CSVSessionCandidates` handlers, the stale untracked `backend/server` binary, and the duplicate `backend/schematic maker/` CLI | Less to port |
| 1.11 | Rewrite `docs/backend-test-cases.md` to describe the tests that exist | Accurate baseline |

Each step is verified by `go test ./...`, the contract suite, `scripts/test-rls.sh` and `scripts/instructor-qa.sh`. Steps 1.2 to 1.6 change no response.

## 8. Stage 2: port to Laravel Go

### 8.1 Target layout

Derived from the official starter tree with the frontend removed. Exact contents of `resources/` and `public/` depend on spike S2.

```
backend/
  main.go                       laravel.Run(bootstrap.Options())
  go.mod                        module app, Go 1.27
  bootstrap/app.go              Options: Routes, middleware, Errors, Configure, Services, Ticks
  routes/api.go                 all /api routes, grouped by area
  handlers/
    health/  auth/  recovery/  account/  teams/  requests/  sessions/
    notes/  reports/  reportcards/  schematics/  rosters/  csvimport/
    customrosters/  deviceshares/  results/  plannershares/  instructor/
  middleware/
    identity.go                 cookie identity; 401 and 502 exactly as today
    legacyerrors.go             plain-text rendering for every error
  services/services.go          config, PostgREST client factory, auth service,
                                planner share, device share, custom rosters, recovery limiter
  internal/                     carried over from the current module
    supabase/  authsvc/  plannershare/  plannerimport/  deviceshare/
    customrosters/  rosterupdates/  schematic/  csvextract/ (was tasks/)
    csvanalyze/  curriculum/  planner/  files/
  commands/                     empty, or the curriculum generator
  database/
    migrations/migrations.go    empty registry in Stage 2
    seeders/seeders.go          empty
  sql/                          the existing supabase_*.sql scripts, moved out of the backend root
  tests/
    tests.go                    tests.New(t) with no database
    feature/                    ported handler tests
    contract/                   the contract suite and golden files
    rls/                        the existing rls_*.sql
    instructor-qa/              provider.py
  storage/  public/             runtime directories the framework expects
  AGENTS.md  CLAUDE.md  .agents/   shipped by the starter (includes the upgrade procedure)
```

Notes:

- Delete the starter's `users`, `sessions`, `cache` and `jobs` migrations, `models/user.go` and its factory in the first commit. With no `DATABASE_URL`, the queue runs synchronously and the cache is in memory, which is what Stage 2 wants.
- The module rename from `cob-aquatics` to `app` rewrites every internal import path. Do it once, mechanically, in the scaffold step.
- Review the starter's `AGENTS.md` and `CLAUDE.md` before keeping them; they will steer any coding agent working in `backend/`.

### 8.2 Kernel configuration

Set once in `bootstrap/app.go`, verified by the contract suite before any handler is ported:

- Routes registered with the `/api` prefix on the stateless group; `GET /api/health` kept alongside the built-in `/up`.
- `TrustHosts` set to accept the Fly hostnames for both apps, or removed.
- `HandleCORS` limited to `http://localhost:3000` with credentials.
- `TrimStrings` and `ConvertEmptyStrings` removed.
- Proxy trust configured for Fly. Because rate limiting keys on the client address, decide deliberately whether to keep today's effective behaviour or start using the real client IP; the second is a behaviour change.
- `web.Errors.Render` returning plain text for every error, including unmatched routes, oversized bodies, timeouts and recovered panics.
- `LOG_FORMAT=json`; request lines enabled in production with `LOG_LEVEL=info,web=debug`.

### 8.3 Porting pattern

For each area:

1. Convert each handler from `func(w, r)` to `func(r *web.Request) *web.Response`. Read the body from `r.Body` exactly as now; return `web.JSON(v)` or `web.Text(msg).WithStatus(code)`.
2. Do not use `r.Validate` or `r.Bind` on existing routes. Their failure format differs from today's. Typed request structs are welcome; decode them with the same decoder settings as today.
3. Take dependencies from `services.From(ctx)`.
4. Take the signed-in session and user-scoped client from the identity middleware.
5. Port the area's tests to `tests.New(t)`, replacing the PostgREST client factory in services with one that points at the existing `httptest` fake.
6. Run the contract suite for the area. A difference is a bug in the port.

If spike S3 shows that existing handlers can be mounted unchanged with `route.Handle`, start Stage 2 by mounting **all** Stage 1 handlers that way, ship that, and then convert areas to native handlers one at a time. That turns Stage 2 into a series of small releases. If S3 fails, port on a branch and release once.

### 8.4 Port order and per-route settings

Easiest and best-tested first; the tablet endpoints last, when the pattern is proven.

| Order | Area | Routes | Source files | Special settings |
|---|---|---|---|---|
| 1 | Health | 1 | `health.go` | None |
| 2 | Auth and session | 4 | `auth.go`, `services/auth` | Cookie attributes must match exactly; public routes |
| 3 | Password recovery | 4 | `recovery.go` | Body limits 4 KiB and 8 KiB; AES-GCM sealed cookie; in-memory limiter kept as is |
| 4 | Account and profile | 2 | `app_data.go` | First use of the identity middleware |
| 5 | Teams and invites | 13 | `teams.go` | No existing tests; rely on golden files |
| 6 | Request assignments | 4 | `request_assignments.go` | |
| 7 | Sessions and shares | 8 | `app_data.go`, `teams.go` | Session create uses the service-role client after a Go-side check |
| 8 | Notes and reports | 8 | `staff_entries.go` | Shared generic helpers |
| 9 | Report cards and schematics | 5 | `app_data.go` | `writeSchematicSaveError` semantics |
| 10 | Roster edits and print updates | 8 | `app_data.go`, `roster_updates.go` | |
| 11 | Instructor | 8 | `instructor.go`, `lesson_workout.go` | Best-tested area (523 test lines) |
| 12 | Custom rosters | 3 | `custom_rosters.go`, `services/customrosters` | Requests carry student names; never log bodies |
| 13 | CSV and spreadsheet | 3 | `csv_analyze.go`, `session_planner_csv.go`, `schematic.go` | Multipart; raise `.Limits` (schematic maker parses up to 32 MiB) and `.Timeout`; file download response |
| 14 | Planner shares | 13 | `planner_shares.go`, `services/plannershare` | Guests allowed; in-memory rooms registered as one service instance |
| 15 | Device shares | 4 | `device_shares.go`, `services/deviceshare` | Create accepts up to 65 MiB; redeem is frozen by tablets |
| 16 | Results sync | 9 patterns | `results_sync.go`, `results_sharing.go` | Frozen by tablets; three handlers branch on method and path suffix today and may be split into one handler per route |

In-memory state in Stage 2: `plannershare`, `deviceshare` and the recovery limiter stay as they are, held as single instances in services. Their expiry may move to the framework's in-process `Ticks`, but that is optional. Do **not** replace the limiters with the framework's `rate` package in this stage; the limits and lockout rules would change.

### 8.5 Tests

| Suite | Stage 2 action |
|---|---|
| Contract suite | Unchanged; runs against both binaries until cutover |
| 118 handler tests | Ported area by area to the framework test client; fakes stay as `httptest` servers |
| Domain package tests (`tasks`, `plannershare`, `deviceshare`, `plannerimport`, `customrosters`, `auth`) | Move with their packages; only import paths change |
| RLS SQL tests | Unchanged; `scripts/test-rls.sh` updated for the new `sql/` and `tests/rls/` paths |
| Instructor QA | `cmd/instructor-qa` replaced by an env file or a command that starts the app against the fake provider; `scripts/instructor-qa.sh` updated |
| Tablet round trip | `scripts/test-results-roundtrip.sh` against a local instance |

### 8.6 What Stage 2 delivers

- Route groups with one identity middleware instead of 56 repeated checks.
- One error path instead of nine.
- Typed configuration validated at boot.
- Structured logs with request ids, panic recovery, graceful shutdown.
- A test client and fake clock.
- Framework upgrade procedure in the repository.

What it does not deliver: any change in what the database or the auth provider does. That is Stage 3.

## 9. Deployment

### 9.1 Changes

| Item | Today | After Stage 2 |
|---|---|---|
| Dockerfile Go version | 1.21 | 1.27 |
| Build | `go build ./cmd/server` → `/app/server` | `go build -o app .` in `backend/`; no Node step |
| Image contents | Binary and CA certificates | Binary, CA certificates, empty `storage/` and `public/` (or `APP_BASE_PATH`) |
| Port | `PORT`, default 8080 | `SERVER_HOST=0.0.0.0`, `SERVER_PORT=8080` |
| New environment | | `APP_ENV=production`, `APP_DEBUG=false`, `APP_URL`, `APP_KEY` (secret), `LOG_FORMAT=json` |
| Existing secrets | Six Supabase and app secrets | Unchanged |
| Health check | `GET /api/health` | Unchanged |
| Shutdown | Immediate | Drains up to 20 s; set `kill_timeout` in `fly.toml` above that |
| Release command | None | None in Stage 2 (no migrations) |
| Machine count | One, forced by `scripts/deploy-fly.sh` | Unchanged |
| Vercel | Proxies `/api/*` | Unchanged |

Cost is unchanged: one `shared-cpu-1x` 1 GB machine that suspends when idle.

### 9.2 Cutover

1. Deploy the new image to `decksupervisor-develop`.
2. Test through `test.decksupervisor.ca`: sign-in, session refresh across an expiry, every page, a planner share with two browsers, a device export.
3. Pair a tablet (or the headless tablet harness) against the develop host and run a full redeem, upload and read.
4. Deploy to `decksupervisor` in a quiet period. Active planner and device shares are dropped, as on any deploy today.
5. Watch logs for 4xx and 5xx rates and for any tablet endpoint returning a status other than 200.

**Rollback:** redeploy the previous image. Stage 2 changes no schema and no stored data, and the cookies hold Supabase tokens that both versions accept, so signed-in users stay signed in in both directions.

**Before step 2,** confirm whether the develop and production apps point at the same database. If they do, every test write on develop is a write to production data, and testing must be limited to the session reserved for testing.

## 10. Stage 3: data layer (optional, not scheduled)

Stage 3 replaces PostgREST-over-HTTP with a direct Postgres connection. It is where the framework's models, migrations, policies, database cache and queues become available, and where most of the risk is. Do not start it unless Stage 2 leaves a problem that only this fixes.

### 10.1 Decisions required first

| Decision | Options | Notes |
|---|---|---|
| Authorization | (a) Keep RLS: open a transaction per request and set the role and JWT claims before any query. (b) Connect as a privileged role and re-implement about 50 policies as Go abilities. | (a) is what `provider.py` does in the QA harness, but the framework has no documented helper for per-transaction settings. (b) is a security-critical rewrite with no automatic equivalence check. |
| Auth provider | Keep Supabase Auth, or move to framework sessions | Moving requires migrating users with their ids intact; RLS and browser storage scopes are keyed on them |
| Schema ownership | Baseline about 3,900 lines of SQL and about 60 functions into migrations, or keep scripts manual | No documented baseline procedure; a schema dump loads only when the migrations table is empty; there are no down migrations |
| Table name collision | The framework's session and cache tables versus the existing `sessions` table | Needs a separate schema or renamed framework tables |
| Connection path | Direct connection or pooler | Prepared-statement behaviour through a transaction-mode pooler is unverified |
| Results logic | Keep in PL/pgSQL (recommended) or move to Go | `supabase_results_sync.sql` is 947 lines and validated against the tablet's curriculum catalog |
| Develop database | Separate database for develop, or migrations only from production deploys | Required before migrations run on deploy |

### 10.2 What it would unlock

- Share state in a database-backed cache, so deploys and suspends no longer drop active shares and a second machine becomes possible.
- A reproducible schema.
- Queues and scheduled work, at the cost of an always-on worker.

### 10.3 What it would cost

- The 118 handler tests fake PostgREST over HTTP and would need rewriting against a test database.
- Rollback stops being "redeploy the old image" once a deploy changes the schema.
- An authorization model that is currently enforced by the database for every client would have to be proven equivalent.

## 11. WebSocket prototype

The planner today polls `GET /api/planner-shares/{code}` every 4 seconds and receives the whole room. The owner wants to move it to WebSockets, **subject to this prototype passing.**

### 11.1 Questions the prototype must answer

| # | Question | Why it matters |
|---|---|---|
| 1 | Does a WebSocket upgrade pass through the Vercel rewrite from `decksupervisor.ca/api/…` to Fly? | If not, the browser must connect to Fly directly and the login cookies will not accompany the socket |
| 2 | With `auto_stop_machines = "suspend"`, does an open socket keep the machine awake, and what does the client see when the machine suspends or a deploy replaces it? | Decides cost and whether reconnect logic is mandatory |
| 3 | Can the framework host a raw WebSocket handler (`route.Handle` with the route timeout disabled)? | The framework's own Reverb server runs as a separate process, is documented as not scaling across servers, and expects managed hosting in production; it does not fit one suspending Fly machine |
| 4 | Do sockets survive on the networks staff actually use at facilities? | Filtering proxies sometimes block upgrades |
| 5 | Is Server-Sent Events a simpler fit? | One-way push over plain HTTP, existing POST endpoints unchanged, automatic browser reconnect; the framework documents event streams |

### 11.2 Shape

- A throwaway endpoint on a branch, echoing a counter every second, plus a throwaway page that connects, shows connection state, and logs disconnects and reconnects.
- Authentication by share code and participant id, as the polling endpoint does today, so the result does not depend on cookies.
- Deployed only to the develop app, and only with the owner's go-ahead.
- Run the same test with an SSE endpoint.

### 11.3 Pass criteria

- Connects through the production-style path, or a direct-to-Fly path with an agreed authentication scheme.
- Reconnects and resynchronises after a forced machine restart without user action.
- Idle cost is understood and acceptable.
- Works on at least one facility network.

### 11.4 Outcomes

| Result | Action |
|---|---|
| WebSocket passes | Build the socket transport after Stage 2 and after the frontend's planner slice exists; keep polling as the fallback |
| Only SSE passes | Use SSE for push and keep the POST endpoints |
| Neither passes | Keep polling; add the version check and return a small "unchanged" response when the version matches |

Whatever the outcome, the client must start honouring the room `version` the server already sends (it currently ignores it), and a single failed poll must stop ejecting the participant. Both are tracked in the frontend plan.

## 12. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| A pre-1.0 framework release breaks the port mid-way | High | Stage 0 gate; pin the framework version; upgrade only between areas; Stage 1 has no framework dependency |
| A response differs by a byte and a tablet rejects it | Medium | Contract suite with golden files; tablet endpoints ported last; tablet harness before cutover |
| `TrustHosts` or CORS defaults reject real traffic | Medium | Kernel configuration verified before any handler is ported |
| Starter migrations run against the existing database | Low, severe | Delete them in the scaffold commit; no `DATABASE_URL` in Stage 2; no release command |
| Default body limits or timeouts reject large uploads | Medium | Per-route `.Limits` and `.Timeout`; contract cases for the largest payloads |
| Input trimming changes passwords or notes | Low, severe | Remove `TrimStrings` and `ConvertEmptyStrings` |
| Untested files (`app_data.go`, `teams.go`) regress | Medium | Golden files recorded before any change |
| Raw upstream error text leaks to users | Exists today | Preserved for parity in Stage 2; fix as a separate, deliberate change with the frontend |
| The frontend cannot be removed from the starter cleanly | Unknown | Spike S2 |

## 13. Agent swarm plan for implementation

### 13.1 Operating model

- **One lead session** owns the integration branch, runs the gates, merges lanes and reports to the owner. It does not write handler code during a wave.
- **Worker agents** each own a lane: a named set of files, in their own git worktree on their own branch. Two writers never touch the same file.
- **One reviewer agent per wave**, read-only, given the diff and this plan but not the worker's summary.
- **One verifier agent per wave** runs the gates and reports output verbatim.
- **The owner approves every merge to `develop` and every deploy.** Agents never deploy.

**Model guidance:** use the most capable model for the contract suite, the spikes, the identity middleware, the tablet-facing areas and all reviews. Mechanical conversions (router swap, import rewrites, error-helper substitution) suit a faster model.

**Concurrency:** at most four writers at once.

### 13.2 Standing rules for every agent

1. Edit only the files in your lane. If you need a change elsewhere, stop and report.
2. No response may change. Status codes, bodies, headers and cookies stay byte-identical unless your brief names a specific change. If you find a bug, report it; do not fix it.
3. Never connect to a hosted database or auth provider. Use the `httptest` fakes, `backend/tests/instructor-qa/provider.py` and the disposable local Postgres started by `scripts/test-rls.sh`.
4. Never run `migrate`, never set `DATABASE_URL`, never deploy, never change Fly or Vercel configuration.
5. Do not start or stop servers on ports 8080 or 3000; the owner may be using them. Use another port for any local instance.
6. Never log or print request bodies, tokens, cookies or environment values.
7. Do not edit anything under `frontend/` or the tablet repository.
8. Run `go build ./...`, `go vet ./...`, `go test ./...` and the contract suite before reporting, and paste the real output. If something fails, say so.
9. Commit on your lane branch with plain messages in the repository's existing style and no tool attribution lines. Do not push and do not open pull requests.
10. Return your report as message text: files changed, what was ported, anything skipped and why, and gate output.

### 13.3 Waves

| Wave | Stage | Lanes (parallel unless marked) | Writers | Exit |
|---|---|---|---|---|
| B0 | 0 | A: contract suite harness and golden files for auth, account, teams, sessions. B: golden files for rosters, notes, reports, instructor, CSV. C: golden files for device shares, results, planner shares, recovery. | 3 | Suite green against the current binary; every route in Appendix A covered |
| B1 | 0 | Spikes S1 to S6, one agent each, on throwaway branches. S7 separately when the owner schedules it. | 3 at a time | A written result per spike; owner decides the gates in 6.1 |
| B2 | 1 | Serial, one lane at a time, because each touches most handler files: 1.1 Go version → 1.2 router → 1.3 config → 1.4 services → 1.5 identity middleware. | 1 | Contract suite green after each step; each step released |
| B3 | 1 | A: error helper in `app_data.go`. B: error helper in `teams.go`, `request_assignments.go`, `staff_entries.go`. C: extract CSV analysis into a package. D: extract lesson-plan validation; `customrosters` onto the shared client. | 4 | Contract suite green |
| B4 | 1 | A: server timeouts, shutdown, recovery, logging. B: dead-code removal and docs (after owner confirmation). | 2 | Stage 1 complete and in production |
| B5 | 2 | One lane: scaffold, strip the frontend, module rename, kernel configuration, identity middleware, error renderer, services wiring, test bootstrap. | 1 | Health and auth pass the contract suite on the new binary; reviewed twice |
| B6 | 2 | Areas 3 to 8 from section 8.4. Lanes: A recovery; B account, teams and requests; C sessions and shares; D notes and reports. | 4 | Contract suite green for those areas |
| B7 | 2 | Areas 9 to 13. Lanes: A report cards, schematics and roster edits; B instructor; C custom rosters; D CSV and spreadsheet. | 4 | Contract suite green |
| B8 | 2 | Areas 14 to 16, **serial**: planner shares, then device shares, then results sync. | 1 at a time | Contract suite green; tablet round trip passes locally |
| B9 | 2 | A: harness scripts (`instructor-qa`, `test-rls.sh` paths). B: Dockerfile and `fly.toml` changes, prepared but not applied. C: documentation. | 3 | Owner reviews the deploy changes |
| B10 | 2 | Lead only: develop deploy and cutover per section 9.2, each step on the owner's instruction. | 0 | Production on the new binary |

Stage 3 has no swarm plan. It needs the decisions in section 10.1 first and should be planned on its own.

### 13.4 Lane ownership for the contested files

| File | Sole editor |
|---|---|
| `backend/go.mod`, `go.sum` | The single lane of B2, then B5; the lead afterwards |
| Router (`internal/http/router.go`, later `routes/api.go`) | B2 lane, then B5 lane; in B6 to B8 the lead adds each area's routes when merging |
| `bootstrap/app.go`, `services/services.go`, `middleware/*` | B5 lane; later changes through the lead |
| `app_data.go` | One lane at a time; in B6 and B7 it is split by area before the wave starts so lanes do not share it |
| `tests/contract/**` | B0 lanes; afterwards read-only for workers. A worker who believes a golden file is wrong reports it. |
| `backend/Dockerfile`, `fly.toml`, `scripts/*` | B9 lanes |
| `docs/**` | B4 lane B, B9 lane C |

Because `app_data.go` holds handlers for five areas, the first task of wave B6 is a lead-run mechanical split of that file into one file per area, with no other change.

### 13.5 Gates

Run by the verifier after every merge to the integration branch.

| Gate | Command |
|---|---|
| Build and vet | `go build ./...` and `go vet ./...` in `backend/` |
| Unit and handler tests | `go test ./...` in `backend/` |
| Contract suite | Against the binary under test; in Stage 2, against both binaries with a diff |
| RLS | `scripts/test-rls.sh` |
| Instructor QA | `scripts/instructor-qa.sh` |
| Tablet round trip | `scripts/test-results-roundtrip.sh` against a local instance on a spare port |
| Frontend untouched | `git diff --stat` shows nothing under `frontend/` |

### 13.6 Merge and review procedure per wave

1. The lead cuts lane branches and briefs each worker with its files, the relevant section of this plan, and the standing rules.
2. Workers report. The lead merges lanes in the listed order, running build, tests and the contract suite after each.
3. The verifier runs every gate on the merged result.
4. The reviewer reads the merged diff and checks specifically for: a changed status, body, header or cookie; `r.Validate` or `r.Bind` on a legacy route; a default body limit or timeout left on an upload route; request data in a log line; a service built per request; any database or deploy configuration.
5. The lead summarises for the owner: what was ported, gate output, reviewer findings, anything deferred.
6. The owner approves the merge to `develop`. Deploys are a separate approval.

### 13.7 Stop conditions

Stop the wave and ask the owner when:

- the contract suite shows a difference that cannot be removed without changing the golden file;
- a new framework release lands mid-wave;
- a spike answers "no" to a question a later wave depends on;
- a worker needs to change the frontend, the tablet, the database or the deploy configuration;
- any gate fails for a reason that is not a simple fix inside the lane.

## Appendix A: route table

Auth column: **C** cookie session required; **C?** cookie session used when present; **P** public; **G** guests allowed (planner participant id); **T** tablet bearer token or share code. Entries marked with an asterisk were inferred from the handler file and must be confirmed while building the contract suite.

| # | Method | Path | Handler | Auth |
|---|---|---|---|---|
| 1 | POST | `/api/auth/sign-in` | `SignIn` | P |
| 2 | POST | `/api/auth/sign-up` | `SignUp` | P |
| 3 | GET | `/api/auth/session` | `Session` | C |
| 4 | POST | `/api/auth/sign-out` | `SignOut` | C |
| 5 | GET | `/api/account` | `AccountData` | C |
| 6 | PUT | `/api/profile` | `UpdateProfile` | C |
| 7 | POST | `/api/auth/recovery/request` | `RequestPasswordRecovery` | P |
| 8 | POST | `/api/auth/recovery/verify` | `VerifyPasswordRecovery` | P |
| 9 | GET | `/api/auth/recovery/status` | `PasswordRecoveryStatus` | P |
| 10 | POST | `/api/auth/recovery/reset` | `ResetRecoveredPassword` | P |
| 11 | GET | `/api/teams/current` | `CurrentTeams` | C |
| 12 | GET | `/api/request-assignments` | `GetRequestAssignments` | C |
| 13 | POST | `/api/request-assignments` | `CreateRequestAssignment` | C |
| 14 | PATCH | `/api/request-assignments/{id}` | `UpdateRequestAssignment` | C |
| 15 | DELETE | `/api/request-assignments/{id}` | `DeleteRequestAssignment` | C |
| 16 | GET | `/api/teams/owned` | `OwnedTeams` | C |
| 17 | GET | `/api/teams/member` | `MemberTeams` | C |
| 18 | POST | `/api/teams` | `CreateTeam` | C |
| 19 | PATCH | `/api/teams/{id}` | `UpdateTeam` | C |
| 20 | GET | `/api/teams/{id}/details` | `TeamDetails` | C |
| 21 | GET | `/api/teams/{id}/members` | `TeamMembers` | C |
| 22 | DELETE | `/api/teams/{id}/members/{userId}` | `RemoveTeamMember` | C |
| 23 | GET | `/api/teams/{id}/invitable-profiles` | `SearchInvitableProfiles` | C |
| 24 | POST | `/api/teams/{id}/invites` | `CreateTeamInvite` | C |
| 25 | POST | `/api/team-invites/{id}/accept` | `AcceptTeamInvite` | C |
| 26 | POST | `/api/team-invites/{id}/decline` | `DeclineTeamInvite` | C |
| 27 | POST | `/api/team-invites/{id}/revoke` | `RevokeTeamInvite` | C |
| 28 | POST | `/api/session-shares` | `CreateSessionShare` | C |
| 29 | GET | `/api/session-shares/today` | `SharedSessionsToday` | C |
| 30 | GET | `/api/sessions/mine` | `MySessions` | C |
| 31 | POST | `/api/sessions` | `CreateSession` | C (then service role) |
| 32 | GET | `/api/sessions/current/{id}` | `CurrentSession` | C |
| 33 | PATCH | `/api/sessions/{id}` | `UpdateSession` | C |
| 34 | DELETE | `/api/sessions/{id}` | `DeleteSession` | C |
| 35 | GET | `/api/teams/{id}/sessions` | `TeamSessions` | C |
| 36 | GET | `/api/session-notes` | `SessionNotes` | C |
| 37 | POST | `/api/session-notes` | `CreateSessionNote` | C |
| 38 | PATCH | `/api/session-notes/{id}` | `UpdateSessionNote` | C |
| 39 | DELETE | `/api/session-notes/{id}` | `DeleteSessionNote` | C |
| 40 | GET | `/api/session-reports` | `SessionReports` | C |
| 41 | POST | `/api/session-reports` | `CreateSessionReport` | C |
| 42 | PATCH | `/api/session-reports/{id}` | `UpdateSessionReport` | C |
| 43 | DELETE | `/api/session-reports/{id}` | `DeleteSessionReport` | C |
| 44 | GET | `/api/report-cards/totals` | `ReportCardTotals` | C |
| 45 | POST | `/api/report-cards/sync` | `SyncReportCards` | C |
| 46 | GET | `/api/schematics/{sessionId}` | `GetSchematic` | C |
| 47 | PUT | `/api/schematics/{sessionId}` | `UpsertSchematic` | C |
| 48 | GET | `/api/schematics` | `GetSchematics` | C |
| 49 | POST | `/api/sessions/{sessionId}/roster-hashes` | `SyncRosterClassHashes` | C |
| 50 | GET | `/api/sessions/{sessionId}/print-updates` | `GetRosterPrintUpdates` | C |
| 51 | POST | `/api/sessions/{sessionId}/print-updates/resolve` | `ResolveRosterPrintUpdates` | C |
| 52 | GET | `/api/roster-edits` | `GetRosterEdits` | C |
| 53 | POST | `/api/roster-edits/level` | `UpsertRosterLevelEdit` | C |
| 54 | POST | `/api/roster-edits/student` | `UpsertRosterStudentLevelEdit` | C |
| 55 | DELETE | `/api/roster-edits/student` | `DeleteRosterStudentLevelEdit` | C |
| 56 | POST | `/api/roster-edits/class` | `SetRosterClassLevel` | C |
| 57 | POST | `/api/analyzeCSV` | `AnalyzeCSV` | C?* (multipart) |
| 58 | POST | `/api/session-planner/analyze` | `AnalyzeSessionPlannerCSV` | P* (multipart) |
| 59 | POST | `/api/schematic-maker` | `SchematicMaker` | P* (multipart up to 32 MiB; file response) |
| 60 | POST | `/api/custom-rosters` | `SaveCustomRoster` | C |
| 61 | POST | `/api/custom-rosters/resolve` | `ResolveCustomRosters` | C |
| 62 | DELETE | `/api/custom-rosters/{id}` | `DeleteCustomRoster` | C |
| 63 | POST | `/api/device-shares` | `CreateDeviceShare` | C (body up to 65 MiB) |
| 64 | POST | `/api/device-shares/redeem` | `RedeemDeviceShare` | T (code; frozen) |
| 65 | POST | `/api/device-shares/{id}/heartbeat` | `HeartbeatDeviceShare` | Host token* |
| 66 | POST | `/api/device-shares/{id}/close` | `CloseDeviceShare` | Host token* |
| 67 | POST | `/api/device-results/upload` | `Results` | T (frozen) |
| 68 | GET | `/api/device-results` | `Results` | T (frozen) |
| 69 | GET, PUT | `/api/sessions/{sessionId}/result-identities` | `ResultsRegistry` | C |
| 70 | POST | `/api/sessions/{sessionId}/result-identities/reconcile` | `ResultsRegistry` | C |
| 71 | GET | `/api/sessions/{sessionId}/result-classes` | `ResultsAdmin` | C |
| 72 | GET, POST | `/api/sessions/{sessionId}/results` | `Results` | C |
| 73 | POST | `/api/sessions/{sessionId}/results/conflicts/{conflictId}/resolve` | `ResultsAdmin` | C |
| 74 | GET | `/api/sessions/{sessionId}/result-grants` | `ResultsAdmin` | C |
| 75 | DELETE | `/api/sessions/{sessionId}/result-grants/{grantId}` | `ResultsAdmin` | C |
| 76 | POST | `/api/planner-shares` | `CreatePlannerShare` | G |
| 77 | GET | `/api/planner-shares/{code}` | `GetPlannerShare` | G |
| 78 | POST | `/api/planner-shares/{code}/join` | `JoinPlannerShare` | G |
| 79 | POST | `/api/planner-shares/{code}/heartbeat` | `HeartbeatPlannerShare` | G |
| 80 | POST | `/api/planner-shares/{code}/leave` | `LeavePlannerShare` | G |
| 81 | POST | `/api/planner-shares/{code}/close` | `ClosePlannerShare` | G |
| 82 | POST | `/api/planner-shares/{code}/class-status` | `UpdatePlannerShareClassStatus` | G |
| 83 | POST | `/api/planner-shares/{code}/class-lanes` | `UpdatePlannerShareClassLanes` | G |
| 84 | POST | `/api/planner-shares/{code}/class-move` | `UpdatePlannerShareClassMove` | G |
| 85 | POST | `/api/planner-shares/{code}/class-metadata` | `UpdatePlannerShareClassMetadata` | G |
| 86 | POST | `/api/planner-shares/{code}/call-record` | `UpdatePlannerShareCallRecord` | G |
| 87 | POST | `/api/planner-shares/{code}/details` | `UpdatePlannerShareDetails` | G |
| 88 | POST | `/api/planner-shares/{code}/save-state` | `ApplyPlannerShareSaveState` | G |
| 89 | GET | `/api/instructor/sessions` | `InstructorSessions` | C |
| 90 | GET | `/api/instructor/sessions/{sessionId}/classes` | `InstructorClasses` | C |
| 91 | GET | `/api/sessions/{sessionId}/instructors` | `SessionInstructorRoster` | C |
| 92 | GET | `/api/sessions/{sessionId}/linkable-profiles` | `SearchLinkableProfiles` | C |
| 93 | GET | `/api/sessions/{sessionId}/device-lesson-plans` | `DeviceLessonPlans` | C |
| 94 | GET | `/api/sessions/{sessionId}/instructor-assignments` | `InstructorAssignments` | C |
| 95 | PATCH | `/api/sessions/{sessionId}/instructor-assignments/{assignmentId}` | `InstructorAssignments` | C |
| 96 | GET, PUT | `/api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}` | `InstructorPlan` | C |
| 97 | GET | `/api/health` | `Health` | P |

The frontend never calls `POST /api/planner-shares/{code}/heartbeat`; its client function is unused. Keep the route until the owner decides otherwise.

## Appendix B: database functions called by the backend

`accept_team_invite`, `can_edit_session`, `can_plan_class`, `can_read_session`, `claim_recovery_grant`, `decline_team_invite`, `finish_recovery_grant`, `instructor_assignment_accounts`, `instructor_sessions`, `link_session_instructor_assignment`, `register_recovery_grant`, `resolve_roster_print_updates`, `result_admin`, `result_apply`, `result_mint`, `result_registry`, `result_snapshot`, `revoke_team_invite`, `save_instructor_schematic`, `save_session_with_instructors`, `search_invitable_part_time_profiles`, `search_linkable_part_time_profiles`, `session_instructor_roster`, `sync_roster_class_hashes`.

Stages 1 and 2 keep calling these through PostgREST exactly as today.

## Appendix C: what carries over unchanged

| Package | Lines | Notes |
|---|---|---|
| `tasks` (CSV roster extraction) | 1,007 | Rename to `csvextract`; tests move with it |
| `services/schematic` | 1,240 | No tests today; add a golden-file test before moving |
| CSV analysis and session matching | about 1,150 | Extracted from handler files in step 1.7 |
| `services/plannershare` | 655 | In-memory; one instance in services |
| `services/plannerimport` | 589 | |
| `services/customrosters` | 572 | After step 1.8 |
| `services/auth` | 433 | Cookie and outage behaviour unchanged |
| `services/deviceshare` | 309 | In-memory; one instance in services |
| `services/supabase` | 207 | The PostgREST client stays in Stages 1 and 2 |
| Small helpers | about 300 | `rosterupdates`, `files`, `planner`, `curriculum`, lesson-plan validation |
