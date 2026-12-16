# Backend rewrite with Laravel Go

Revised proposal · 12 December 2026 · baseline `b0e5772` on `develop`

**Implementation update · 13 December 2026.** Start with the [agent handoff](../architecture/handoff.md). Keep the current schema and Go API fixed for compatibility work. The [decision record](../architecture/decisions.md) selects Laravel Go under D18 and keeps Supabase Auth and PostgreSQL under D19. Complete the compatibility port before connecting the new application schema. The live release steps in B5 remain outside the local branch.

[Audit and evidence](backend-rewrite-audit-2026-12.md) · [Original proposal and route appendix](backend-rewrite-plan-2026-12.md) · [Companion frontend plan](../frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md)

**First deliverable — a passing local compatibility suite for the existing server.** The first release candidate should prove that both the SPA and field tablets work against an unchanged API. The selected framework must pass the compatibility checks below. This document proposes work. No migration, rollout or database change has been performed.

## Scope and decisions

- Keep the SPA on Vercel, the public API on the existing Fly hosts, one suspendable machine and the same browser and tablet URLs. Preserve Supabase Auth, caller-scoped PostgREST, RLS, grants, SQL and schema. Keep recovery keys and existing sessions usable across a rollback.
- Target Laravel Go for HTTP infrastructure. Evaluate the [original v0.3.0 tag](https://github.com/laravel/go-framework/releases/tag/v0.3.0) in isolation. Recheck the exact pin, Go toolchain and compatibility before adopting it. The owner accepts beta upgrade risk. Pin one tested version for the port.
- Sequence the two projects. Repair shared test scripts in a separate frontend test change first. Freeze its accepted commit as the web client for this migration. After the frontend refactor, recapture both client and server baselines before starting B2. Never change both sides of a contract to get a passing diff.
- Keep polling throughout. Keep new transport and direct PostgreSQL access outside this port. Implement the selected identity, access and schema changes separately under milestones 5–6 of the handoff, with their own tests.

## Delivery order

| Step | Work allowed | Exit evidence |
|---|---|---|
| B0 | Baseline, test repairs and deterministic fixtures | Repeatable local gates, including a browser read after a tablet upload and restart |
| B1 | Characterize the unchanged HTTP stack | All 100 method/path pairs covered, negative controls catch a deliberate mismatch |
| B2 | Prepare current Go code in small, reversible changes | Each change passes B1 against the frozen baseline. No framework dependency |
| B3 | Qualify a pinned Laravel Go build in isolation | Written build, HTTP, operational and rollback results for the actual pin |
| B4 | Migrate one route family at a time behind a local candidate entry point | Complete two-binary comparison and end-to-end checks, with the old binary still buildable |
| B5 | Rehearse, deploy by approval, observe, retire temporary routing | Verified release and rollback on isolated data, then production sign-off |

Run B3 on the prepared B2 toolchain. A failed compatibility check leaves B2 usable. Isolate the affected route and keep independent work moving.

## B0 — establish a reliable baseline

1. Record the exact website and tablet commits, module and Docker toolchains, Node, Chromium, PostgreSQL, and fixture versions. Follow the [branch setup](../architecture/handoff.md#prepare-the-branch). The coordinator stays on the new review branch in the original checkout. Use isolated worker worktrees for assigned changes and clean test runs. Keep captures outside tracked paths.
2. Fix the parallel case variable in [the CSV extraction test](../../backend/tasks/extract_classes_test.go#L296-L309) under the existing Go language version. Verify every table case executes its own inputs. Run vet before upgrading the module. The existing tests pass despite this gap.
3. Apply the [print review prerequisite](../architecture/delivery.md#attendance-print-review) to any print-related edits, including tests. Restore the browser checks listed in [the frontend audit](../frontend-refactor/frontend-refactor-and-redux-audit-2026-12.md) separately. Keep tablet evidence, restart, browser corrections, conflict resolution, print assertions and cross-account denial. Verify actual assertions ran. A server readiness check alone proves little.
4. Preserve `cmd/instructor-qa` and its hard-coded local provider. The [wrapper](../../scripts/instructor-qa.sh) builds it, starts services, passes a restart function to its child and cleans up. Keep every fixture synthetic. Ensure ports 18080–18082 are free. Leave unrelated servers alone. When a candidate is introduced, let the wrapper select its binary explicitly for both startup and restart. Fail if the requested build is absent.
5. Build baseline binaries from an immutable revision. Record the command, image digest if available, target architecture, and client revision. Test the deployed composition, including the file fallback and CORS, separately from the bare QA router.

### Repeatable gates

Run from the repository root with local Go dependencies, installed frontend dependencies, PostgreSQL tools, Python, Node and Chromium. The round trip expects `../rec-tablet` or a matching local checkout selected by `REC_TEC_QA_TABLET`. Run the three QA commands **serially** in a disposable checkout. The scripts write evidence under `tmp/` and the RLS script retains its temporary database.

```bash
(cd backend && go build ./... && go vet ./... && go test -count=1 ./...)
bash scripts/test-rls.sh
mkdir -p tmp/backend-qa
bash scripts/instructor-qa.sh node frontend/scripts/browser-tests/test-instructor-browser.mjs tmp/backend-qa/instructor
QA_OUTPUT_DIR="$PWD/tmp/backend-qa/links" bash scripts/instructor-qa.sh node frontend/scripts/browser-tests/test-instructor-links.mjs
bash scripts/instructor-qa.sh bash scripts/test-results-roundtrip.sh
```

Run build, vet, Go tests and affected contracts per change. Run the entire list on each integrated stage and each release candidate. Add `go test -race -count=1 ./...` in `backend/` before accepting shared service or concurrency changes. Check the frontend diff against the frozen integration base, including committed changes. Keep browser repairs outside the backend diff. Never paste raw harness output containing credentials or fixture records into a review.

## B1 — freeze the HTTP contract

### Build the reference suite

Use [the route table](backend-rewrite-plan-2026-12.md#appendix-a-route-table) for names and [router.go](../../backend/internal/http/router.go) for registration. The policies below correct the appendix's inferred auth labels.

1. Walk the existing router in a test, extracting path templates and expanding methods before installing the static fallback. Freeze the sorted set. Expect 35 GET, 47 POST, 4 PUT, 6 PATCH and 8 DELETE. Split GET/PUT identities, GET/POST results and GET/PUT weekly plans. Compare the candidate's **set** to this fixture. Counts alone can hide substitutions.
2. Add a black-box runner under `backend/tests/contract/` with one manifest row per pair. Record template, concrete fixture, caller, body mode, expected policy, upstream interactions and comparison strategy. Run the same scenarios against two separately seeded local stacks. No production captures, hosted credentials, mirrored writes or redirects followed by the test client.
3. Use deterministic `httptest` Auth/PostgREST fakes for HTTP behaviour, recording method, resource, projected fields, filters, expected credential class and side effects. Reject unexpected calls. Use disposable PostgreSQL for real permission, transaction and durability checks. Extend fakes deliberately where [provider.py](../../backend/tests/instructor-qa/provider.py) lacks coverage.
4. Require a successful case per pair, denial per protected operation, and malformed, unavailable and stale-state cases where applicable. Include mixed inputs, such as invalid JSON without credentials, to freeze **which error wins**. Confirm a deliberate status, cookie and missing-operation change fails the suite, then remove those controls from the candidate.
5. Run the baseline twice from reset state before comparing the candidate. Require zero unexplained differences. Store only synthetic expected outputs with placeholders for generated values. Never rewrite fixtures to make a candidate pass.

### Comparison rules

| Surface | Required assertions |
|---|---|
| Stable responses | Exact status, bytes, casing, whitespace, newline, omitted versus null fields, empty arrays, 204 body, content type and charset. Check `Cache-Control`, `Content-Disposition`, `Location`, `Vary`, CORS and repeated cookie headers. |
| Collections | Preserve order by default, especially for operation receipts. Document exceptions where the baseline itself has variable order. For example, [current teams](../../backend/internal/http/handlers/app_data.go#L224-L234) iterates a Go map. Compare all fields by team ID and reject duplicates or missing entries. |
| Generated fields | Allowlist specific fields. Verify type, length, time window, uniqueness, binding and replay using that run's returned values. Use a controlled clock where available. Compare all remaining bytes or fields. Never persist bearer values, share IDs, codes, recovery cookies or raw uploads. |
| Spreadsheet and ZIP | Compare download headers, filename pattern and date, entry names, workbook sheets, cell values, order, formatting and merged ranges. Ignore only proven variable archive metadata. Verify single and multi-file results. |
| Routing | Test `/api/health` exact JSON without a newline, wrong verbs, HEAD, OPTIONS, trailing and duplicate slashes, escaped segments and unknown paths. Keep [both retired CSV routes](../../backend/internal/http/router_test.go#L118-L127) returning 404. Probe local static files and the production image without `frontend/dist`. |
| Browser and proxy | Test direct Fly hostnames, Vercel rewrites including the test host, localhost and rejected origins, credentials, allowed methods and headers, preflight and forwarded HTTPS. Freeze planner link construction and current rate-limiter keys. Record only route templates in logs. |

### Identity and data policy

| Family | Cases required before porting |
|---|---|
| Login, session and logout | Sign-in, signup with and without a session, access-only, refresh-only, denied and unavailable provider. Preserve `{session,user}` on session success, 401 with clearing on refusal, 503 without clearing on outage and best-effort sign-out with 204. Ordinary data requests can refresh internally without setting browser cookies. |
| Cookies and recovery | Test `decksupervisor_access_token` and `decksupervisor_refresh_token` on `/`, HttpOnly, SameSite=Lax, Secure on HTTPS, expiry and removal. Test the separate `decksupervisor_recovery` cookie at `/api/auth/recovery`, sealed data, rate limits, expiry, one-use grant, failed reset, retry and successful clearing. |
| Ordinary user operations | Verify each handler's existing auth and error mapping. Keep user-bound clients and RLS. Exercise owner, member, shared read-only, roster-edit permission, unassigned and cross-account cases. Session creation must derive the creator and check the target team before the privileged insert. |
| Custom rosters | Test bearer precedence, cookie fallback, malformed header, owner/session filters, read/edit RPCs and fallback on RPC errors. Preserve the caller's bearer, API-key selection and name hashing. No shared user state. |
| Imports and planner | CSV analysis may operate as guest. Test full-time team selection, term matching and optional identity. Planner analysis and schematic export are public. Planner create/join derive guest status. Subsequent calls check participant and host rights. Leaving, closing, expiry and host transfer must remain distinct. |
| Device sharing | Login required to create, 503 on initial auth outage. Verify bound package checks, stripped reserved keys, import-only unbound redemption, independent grants per redemption, heartbeat/close by host token and continued validity of existing grants after close. |
| Results | Cookies scope browser operations. Device sync uses separate read/upload capabilities and service-side validation. Preserve missing registry 404, outage 502, stale conflict 409, revoke 204 and scoped reads. Check one transaction per operation, mixed receipts, duplicate IDs, rejected retry and tombstones. |

Keep the [results contract](../results-sync-contract.md) together with [current outcome tests](../../backend/tests/rls/rls_results_sync.sql#L673-L738). A website `outcome:<enrollmentId>` may contain `pass`, `nextLevel` and `hideResult`. Verify authorized writes, conflicts and deletes. Device writes must fail and device records, conflicts and history must omit outcomes. Check old and current curricula. Never substitute an administrator token for a caller to make a test pass.

### Size and timing matrix

Measure in bytes, including multipart boundaries. Exercise just below, at and over each enforced limit with validly shaped data. Record actual decoder behaviour including trailing values, unknown fields and partial reads. A framework 413 or timeout must never silently replace a handler response.

| Handler or transfer | Current constraint |
|---|---|
| Recovery request / verify / reset | 4 KiB / 4 KiB / 8 KiB |
| Instructor assignment PATCH / weekly plan PUT | 4 KiB / 3 MiB, up to 200 plan rows |
| Roster hashes / print update resolution | 16 MiB / 1 MiB |
| Roster analysis / planner analysis | 32 MiB each for the entire multipart body. Planner requires both `activity_summary_file` and `roster_file` |
| Schematic maker | Multipart memory threshold 32 MiB. No explicit total request cap in this handler. Test disk spill and cleanup |
| Device create / redeem, heartbeat, close | 65 MiB creation request, 64 MiB session, 10 MiB per stored package, up to 64 packages. Other three requests use 64 KiB |
| Result identity writes / results writes / conflict resolution | 2 MiB / 2 MiB with 1–200 operations / 1 KiB |
| Other JSON, including planner snapshots sent on create | Inventory uncapped reads. Test above the framework default, including a realistic synthetic populated planner. Any new cap requires its own change |
| Tablet responses | Direct HTTP 200 without redirect. Redeem reads 10 MiB plus 2 KiB including wrapper, with a 25-second client timeout. Upload/read responses must fit 16 MiB. Test near-limit **bound** replies with repeated sync metadata |

Measure slow uploads, generation, concurrent requests and a 200-operation batch with delayed fake RPCs. Test client cancellation and a retry after a partial commit. Keep operation IDs stable. Record memory, latency and shutdown behaviour on a host comparable to the 1 GB Fly machine before setting deadlines.

## B2 — prepare the Go server

Ship independently reviewable changes in this order. Keep `cob-aquatics`, `cmd/server`, SQL paths, QA commands and the original mux usable.

1. Upgrade the module and Docker builder together on a dedicated change. Check the selected image actually builds the Linux binary. Compare behaviour against the original toolchain and rerun the CSV table test. Preserve the separate CLI module.
2. Extract a constructor for the production stack and a typed configuration loader. Preserve environment aliases, feature-specific failure timing, local QA overrides and tests that set environment per test. Introduce a transport factory and process-scoped planner, share and recovery services. Construct request identities per call. Test concurrent unrelated users and two isolated test apps.
3. Isolate route parameter access. Keep the legacy mux until the candidate can supply equivalent values. Avoid converting the public router twice. Extract common response writers only where their status, error text and headers agree. Retain specific failure policies.
4. Split `app_data.go` mechanically before work on separate areas. Extract CSV matching, location rules, plan and workout validation with tests. Retain helpers called by `AnalyzeCSV` even if an old endpoint is unrouted. Preserve the relative CSV fixture used by [the tasks tests](../../backend/tasks/all_levels_fixture_test.go). Keep custom roster client changes separate until the B1 credential tests pass.
5. Add redacted route-template metrics and lifecycle tests. Treat new timeouts, panic responses, IP/proxy changes and error sanitization as explicit operational changes. Do not combine them with a compatibility port. Record follow-up decisions on the tracked `backend/server`, separate CLI and unused handlers.

## B3 — qualify the framework

Run local spikes against the same pin without hosted secrets, migrations or deployment. Keep the candidate entry point separate. Prefer embedding [the framework handler](https://github.com/laravel/go-framework/blob/v0.3.0/laravel.go#L449) in the existing module. If an isolated starter is needed, exclude frontend assets, sample users, jobs, session tables, migrations and generated agent instructions from the application diff. Production already has a swim `sessions` table.

| Probe | Pass evidence |
|---|---|
| Boot and shutdown | Reproducible backend-only build, no Node or `DATABASE_URL`, no schema writes. Establish actual key and filesystem needs. Test production mode, health, readiness, signal handling, request cancellation and cleanup for both entry points. |
| Mounting | Test GET health, a parameterized route, mixed-method plans, a multipart request and a tablet endpoint with [standard handlers](https://github.com/laravel/go-framework/blob/v0.3.0/routing/router.go#L144-L162). Verify path variables, prefix applied once, fallbacks, headers and repeated cookies on a real HTTP server. |
| Middleware | Keep stateless routing. Match CORS, hosts and proxy trust. Disable legacy method overrides, trimming and empty conversion. Explicitly handle path normalization before the kernel where needed. Test raw handlers and native handlers separately against the matrix. |
| Response and timing | Preserve the old writers until alternatives pass. Prove parsing order, [limits and timeouts](https://github.com/laravel/go-framework/blob/v0.3.0/routing/limits.go), streaming writes and error bodies. Check failures after bytes were written. Ensure access logs, panic reports and traces exclude sensitive paths and request data. |
| Testability and value | Run old handler tests unchanged and a sample of framework tests with disposable fakes. Compare operational complexity, measured resource use and duplicated plumbing with B2. Record what adoption buys, remaining adapters, version maintenance and release risks. |

**Check.** Verify the candidate can preserve the contract incrementally and the rollback build works. Resolve failures or report the exact blocker and retain B2 as a reference. Keep the reviewed pin throughout the port. Requalify deliberate upgrades separately.

## B4 — port by family

Use a single registration inventory. For a partial candidate, select either legacy or candidate handling **before** serving a request. No fallback after execution, no duplicated writes. Route every accepted family through the same process-scoped stores. Run both binaries against isolated fixtures for every increment. Keep legacy standard handlers when native conversion would change the contract.

| Order | Original appendix rows | Pairs | Focus |
|---|---|---:|---|
| 1 | 97 | 1 | Health, full middleware and fallback |
| 2 | 1–4, 7–10 | 8 | Auth, sign-out, recovery and cookie round trips |
| 3 | 5–6, 11–35 | 27 | Account, profile, teams, requests, sessions, invites and sharing |
| 4 | 36–56 | 21 | Staff entries, report cards, schematics, roster edits and print updates |
| 5 | 57–62, 89–96 | 15 | Imports, XLSX/ZIP, custom rosters, instructor reads and writes |
| 6 | 76–88 | 13 | Planner lifecycle and two concurrent participants |
| 7 | 63–66, 67–75 | 15 | Device shares, then results. Rerun tablet, browser and RLS gates after each |
| **Total** | **97 registrations** | **100** | **Every operation has one owner** |

For each family, review handlers and dependency changes separately, then test the merged candidate. The integration lead owns shared routing, configuration, module files, Docker and QA wiring. Keep one editor per file. The verifier checks results against the frozen baseline. Reviewers challenge test changes, user/service identity and hidden defaults. Preserve owner approval for merging to `develop` and separate approval for deployment.

## B5 — rehearsal, release and rollback

1. Before any develop write, verify environment separation, provider target, secrets and data ownership without exposing values. If shared with production, keep destructive and outage tests local. Limit any approved smoke writes to reserved test data. No migrations or release commands.
2. Keep port 8080 and `/api/health`. Compare the image and [Fly settings](../../fly.toml), confirm [the deploy script's](../../scripts/deploy-fly.sh) target explicitly, and exercise shutdown before the machine kill deadline. Record previous image digest, configuration, approval, operator and rollback command. Test a rollback on isolated data.
3. Verify the [test-host rewrite](../../frontend/vercel.json), direct API, CORS, sign-in across expiry, recovery, role separation, planner collaboration, large imports, spreadsheet download and redeem/upload/read. Use a configurable test client for develop. The stock local harness targets loopback. Confirm cookies and durable grants work in both upgrade directions.
4. Agree on a monitoring interval and permitted latency/error changes from the B2 baseline before release. Announce a quiet window for in-memory share loss. Deploy one approved image. Observe route-template status counts, successful tablet flows, receipt rejection reasons by category, auth outages, cold start, memory and latency. Expected 401/403/404/429 cases are part of the contract.
5. Stop immediately for an unexpected authorization result, cookie clearing, missing receipt, tablet incompatibility, failed health check or breached agreed limit. Restore the previous image **and configuration**, recheck health and the synthetic flows, and reconcile uncertain writes by operation ID. Never replay writes blindly. A rollback cannot restore volatile rooms or undo committed data. Retire the fallback only after the agreed observation window and review.

## After the compatibility port

**Planner transport.** Compare polling, SSE and WebSocket in a separate approved prototype. Use a synthetic two-browser room, validate participant and host authorization, keep liveness updates, test proxy upgrade, origin and credential handling, facility network, suspend/wake, active connection capacity and idle cost. A connection drop should resynchronize a surviving room. A process replacement should report room loss and offer rejoin or return to local work. Test equal-version host changes as described in the [frontend plan](../frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md). Keep polling if any criterion fails. Never send an unchanged response based on dataset version alone.

**Database.** Keep the current database stable during the HTTP port. After B4, follow the [new schema design](../architecture/database.md) and the [identity-only rehearsal](../architecture/delivery.md#4-rehearse-the-identity-only-cutover) in an isolated environment. Use one migration history, least-privilege roles, verified caller identity and permission tests. Retain Supabase Auth. No live transfer is part of this plan.
