# Backend rewrite audit

12 December 2026 · DeckSupervisor · `develop` at `b0e5772`

[Original proposal](backend-rewrite-plan-2026-12.md) · [Revised execution plan](backend-rewrite-plan-2026-12-revised.md) · [Frontend audit](../frontend-refactor/frontend-refactor-and-redux-audit-2026-12.md)

**Recommendation — start with contract tests and repair the test harness. Hold the router and authentication changes.** The current proposal would change what browsers see during an outage, reject some valid uploads and let a failed framework spike turn into a single large cutover. The Laravel Go target, single Fly machine, Supabase Auth, PostgREST and RLS can all stay.

The original survey used `3d5b80f`. I compared the checked-in proposals with the current router, handlers, SQL, SPA, local tablet checkout (`a202064`), scripts and the framework source at the proposed tag. The section references below refer to the original plan. Hosted configuration and production traffic were outside this audit.

## What changed in the plan

| Original proposal | Revised step | Practical effect |
|---|---|---|
| Stage 0 gates and spikes | [B0](backend-rewrite-plan-2026-12-revised.md#b0--establish-a-reliable-baseline) and [B1](backend-rewrite-plan-2026-12-revised.md#b1--freeze-the-http-contract) | Repair failed checks first. Establish the current behaviour for every method and path, including errors, upload limits and cookie handling. |
| Stage 1 preparation | [B2](backend-rewrite-plan-2026-12-revised.md#b2--prepare-the-go-server) | Keep mux, preserve each handler's failure policy and isolate user credentials. Avoid an intermediate router rewrite. |
| Framework spike and Stage 2 | [B3](backend-rewrite-plan-2026-12-revised.md#b3--qualify-the-framework) and [B4](backend-rewrite-plan-2026-12-revised.md#b4--port-by-family) | Qualify Laravel Go separately. Port seven groups against a working reference build. Stop if incremental mounting fails. |
| Cutover, WebSockets and Stage 3 | [B5](backend-rewrite-plan-2026-12-revised.md#b5--rehearsal-release-and-rollback) and [deferred decisions](backend-rewrite-plan-2026-12-revised.md#deferred-decisions) | Rehearse image and configuration rollback, account for lost rooms and keep polling and database changes independent. |

## Changes required before migration

### Preserve the actual login contract · §§4.2, 5.1, 6.3, 7

**Blocker.** A single 401/502 middleware would break several routes. The [auth outage tests](../../backend/internal/http/handlers/auth_outage_test.go) already assert three distinct outcomes.

| Request | Behaviour to preserve |
|---|---|
| `GET /api/auth/session` | Success returns **both** `session` and `user`. Provider unavailability returns 503 without changing cookies. Rejection returns 401 with `Unauthorized\n` and expires both cookies. |
| `POST /api/auth/sign-out` | Best-effort local logout, then cookie clearing and 204 even without a valid session when the service is configured. A mandatory guard would prevent clearing. |
| Device share creation | Initial identity outage returns 503. A missing login has its own 401 message. A later package binding failure returns 403. |
| Browser results | Identity outage returns a results-specific 502. A missing registry returns 404. A missing upstream RPC maps to 502. |
| Account, teams and CSV | Account and team handlers map client creation errors to 401. CSV analysis falls back to guest processing on client creation failure. |

The SPA's [background refresh](../../frontend/src/lib/authClient.ts) trims the error message. The explicit refresh path compares the untrimmed text and clears local state on error. A change to the newline can change control flow. The [revised plan](backend-rewrite-plan-2026-12-revised.md#b1--freeze-the-http-contract) separates identity lookup from response policy, including the order of validation and authentication. Uniform outage handling would be a separate product change.

### Keep the caller's credentials throughout a request · §§4.2, 7, Appendix A

**Blocker.** The three custom roster routes accept an explicit bearer token first and cookies when the header is absent. [The service](../../backend/internal/services/customrosters/service.go) also reads the service key for `apikey`, sends the user's bearer for scoped operations, uses a pepper for names and has fallback reads when access RPCs fail. Counting only calls to `NewServiceClientFromEnv` misses this path. Replacing it with either a cookie-only guard or an administrative client changes access.

The revision requires positive and negative caller tests before sharing transport code. The same rule covers [session creation](../../backend/internal/http/handlers/app_data.go), [package binding and redemption](../../backend/internal/http/handlers/results_sharing.go) and [token-based sync](../../backend/internal/http/handlers/results_sync.go). A shared transport can be process-wide. A verified user's token must stay request-local.

### Count operations and test the deployed handler · §§4.1, 6.3, 8, Appendix A

The appendix matches all **97 registrations** in [router.go](../../backend/internal/http/router.go). Those expand to **100 method/path pairs**. Rows 69, 72 and 96 each register two verbs. The revised plan checks exact pairs, including success, denial and failure cases, before any route changes. It retains the appendix as an inventory.

I reproduced [the server's CORS and file fallback](../../backend/cmd/server/main.go) with an in-process recorder and no frontend files, matching the [image layout](../../backend/Dockerfile). Health returned 200 and `{"status":"ok"}` without a newline. Trailing-slash, HEAD and POST health probes returned 404. A permitted preflight returned 204. The double-slash health path redirected with 301. QA uses [the bare router](../../backend/cmd/instructor-qa/main.go). A bare-router test alone misses these differences. [Go's method patterns](https://go.dev/blog/routing-enhancements) also let GET match HEAD.

The revision keeps mux during preparation, isolates parameter lookup, and compares complete HTTP stacks. Stable bytes remain exact. Random capabilities, cookie expiry, timestamps and generated archives need explicit invariants and replay with each run's own values. Recording raw cookies and tokens would both leak data and produce unreliable tests.

### Test framework behaviour already visible in source · §§3, 6.2, 8.2–8.4

The [published v0.3.0 tag](https://github.com/laravel/go-framework/releases/tag/v0.3.0) resolved to `dd3169b0f6b76af4b5de96b4a7ca2f7c3ba928a8`. These are source checks, without a running Laravel app.

| Verified at that tag | Consequence for the revision |
|---|---|
| [Application constructor](https://github.com/laravel/go-framework/blob/v0.3.0/laravel.go#L449) and [ServeHTTP](https://github.com/laravel/go-framework/blob/v0.3.0/laravel.go#L688) support an embedded handler. [Routes](https://github.com/laravel/go-framework/blob/v0.3.0/routing/router.go#L144-L162) accept a method pattern and a standard handler. | Prototype a second **local** entry point in the existing module. Keep a working legacy build. No production dependency on a starter rename or file moves. |
| [Text and JSON](https://github.com/laravel/go-framework/blob/v0.3.0/web/response.go#L63-L86) use the supplied bytes and `json.Marshal`. [Go's encoder](https://pkg.go.dev/encoding/json#Encoder.Encode) appends a newline. | The proposed direct returns already differ for ordinary errors and encoded responses. Keep current writers first. Compare complete bodies and headers before native conversion. |
| [Global middleware](https://github.com/laravel/go-framework/blob/v0.3.0/laravel.go#L1003-L1015) includes method overrides. The [kernel](https://github.com/laravel/go-framework/blob/v0.3.0/web/kernel.go#L292-L341) trims paths and wraps request bodies. The [pipeline](https://github.com/laravel/go-framework/blob/v0.3.0/routing/table.go#L243-L266) parses input before native handlers. [Standard handlers](https://github.com/laravel/go-framework/blob/v0.3.0/web/body.go#L26-L42) skip automatic body parsing, with [query limits](https://github.com/laravel/go-framework/blob/v0.3.0/web/input.go#L38-L69) still in play. | Test method overrides, pre-router path handling, body and field limits, malformed requests and multipart streams on **both** paths. Removing string transforms alone is insufficient. |
| [Wrapped handlers](https://github.com/laravel/go-framework/blob/v0.3.0/web/standard.go#L9-L24) write after middleware returns. [Request logging](https://github.com/laravel/go-framework/blob/v0.3.0/web/kernel.go#L136-L161) includes the actual URL path. | Test late writes, cancellation and panic behaviour. Keep raw path logs off. A planner share code is in the path. |

A failed compatibility probe now leaves the current binary in service. No all-at-once fallback. Framework acceptance gates only the framework stage, resolving the contradictory Stage 0 and Stage 1 start conditions.

### Separate request size, package size and response size · §§5.2, 8.4

**Blocker.** [Schematic maker](../../backend/internal/http/handlers/schematic.go) calls [ParseMultipartForm](https://pkg.go.dev/net/http#Request.ParseMultipartForm). Its 32 MiB argument is a file-memory threshold. The two CSV endpoints actually cap the entire request at 32 MiB. The proposal also misses the 3 MiB plan write and 16 MiB roster hash write. Changing a decoder failure from 400 to a framework 413 breaks parity. The revision includes a limit matrix and boundary cases.

In the sibling tablet's `src/workflows/swimming/`, `transfer/package.go` limits a class package to 10 MiB. `transfer/share.go` reads up to that plus 2,048 bytes for redemption and uses a 25-second client with default redirect handling. Only `repository/sync.go` explicitly refuses redirects and caps responses at 16 MiB. The API should still return 200 directly for all three successes. The client understands 410, while [the current handler](../../backend/internal/http/handlers/device_shares.go) has no 410 mapping. A signed-in unbound package redeems without `sync`. The 65 MiB creation envelope is a different limit again.

### Protect website-only outcomes and existing tests · §§4.3–4.5, 5, 8.5

[The older sync overview](../results-sync-contract.md) describes attendance and attempts. The [current SQL regression](../../backend/tests/rls/rls_results_sync.sql#L673-L738) also covers website-only `outcome` records, including `hideResult` added after the survey. Tablet uploads must refuse these. Tablet snapshots must omit them from records, history and conflicts. Preserve independent operation receipts, conflict revisions and rejected-operation retries during a port.

There are 118 top-level Go test functions across the module, including 72 handler, 6 router, 27 service and 13 task tests. [Roster edit tests](../../backend/internal/http/handlers/roster_edits_test.go) and [schematic error tests](../../backend/internal/http/handlers/schematic_save_errors_test.go) cover parts of `app_data.go`. Preserve those tests. Add missing account, team and session coverage. The [QA provider](../../backend/tests/instructor-qa/provider.py) implements a subset of writes and relationships. It cannot supply the entire contract suite.

### Repair the release checks and rehearse rollback · §§7, 9, 11, 13

| Local check | Result at the audited commit |
|---|---|
| Go 1.27.4, existing `go 1.21` directive | Build and uncached tests passed. Vet failed with seven captures of the same table variable in [extract_classes_test.go](../../backend/tasks/extract_classes_test.go#L296-L309). An isolated `go 1.27` manifest passed task tests and vet. Fix the test on the old baseline first. |
| `bash scripts/test-rls.sh` | Passed on disposable PostgreSQL, including the injected rollback failure. |
| `bash scripts/instructor-qa.sh bash scripts/test-results-roundtrip.sh` | Tablet test and database/API restart passed. Browser timed out at [line 30](../../frontend/scripts/browser-tests/test-results-browser.mjs#L30) waiting for a Class dropdown. [Results now renders class cards](../../frontend/src/features/results/components/ResultsClassCard.tsx#L36). |
| Instructor browser and links scripts via separate disposable fixtures | Timed out on the Instructor View link and mobile Collapse sidebar control respectively. See the [frontend findings](../frontend-refactor/frontend-refactor-and-redux-audit-2026-12.md). |

Both test shell files are mode 100644. The QA wrapper without a child command waits for input. The revision gives runnable commands, requires the UI harness repairs as a separate prerequisite and preserves the loopback-only entry point. It also retains SQL paths used by scripts and relative SQL includes. `git ls-files -s backend/server` confirms that the binary is tracked. Removing it or the separate schematic CLI requires its own decision.

[Planner rooms](../../backend/internal/services/plannershare/service.go) and device shares are in memory. A restart can destroy a room. A transport can reconnect to a live room or report a lost one. It cannot restore a lost room on its own. The revision distinguishes these outcomes, keeps polling, and requires an owner-approved release with a tested image rollback. Rollback cannot undo valid writes or restore lost rooms.
