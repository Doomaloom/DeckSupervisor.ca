# B3: qualification of go.laravel.com v0.3.0

Scope: local spikes only, no hosted service, secret, migration, Docker or database. The legacy server (`cmd/server`) is untouched. The candidate is a second entry point, `backend/cmd/candidate`, built from `backend/internal/candidate`, that embeds the framework in the existing module and mounts the existing `net/http` handlers through the framework's standard-handler support. It shares `handlers.API` (and so the process-scoped stores) with the legacy router, which stays the only place routes are declared.

Result in one line: **PROCEED WITH CONDITIONS.** The full contract suite passes against the candidate binary with no difference, but only because every framework default is switched off and the framework is used as a mounting layer; the native response writers, native error pages and the framework's own server loop would each change the contract and are not used.

## Verdict

| Measure | Result |
| --- | --- |
| Contract suite against `cmd/candidate` binary, `CONTRACT_FROZEN_DEFECTS=enforce` | pass, 0 failures (3,964 scenarios plus 62 top-level tests, about 172 s) |
| Same, `report` mode | pass, 0 failures, 0 frozen defects "not reproduced" (214 entries: 77 internal-address-leak, 5 panic-drops-connection, 106 stdlib-text, 3 temp-file-leak, 23 transport-retry) |
| Contract suite in process (legacy), whole `go test ./...` | pass, zero golden changes |
| `go test -race ./internal/candidate/... ./cmd/candidate/...` | pass |
| Difference classes against legacy through the contract suite | none |
| Difference classes if the framework's native features are used (measured, not adopted) | 5, see "Native handlers" |

Note on what "no difference" means for files: the XLSX and ZIP contract scenarios compare decoded content (cell values, merged ranges, fill colours, archive members), not bytes. A byte comparison of the schematic XLSX/ZIP output was made separately by the reviewer (see "Which of these reach the legacy binary").

Evidence logs are kept outside the tree in the evidence directory `m4-b3-qualify/final/` (gzipped contract logs, race log, benchmark).

## Composition

Request path, outermost first:

1. Legacy CORS (`rs/cors`, same options as `internal/app`): `AllowedOrigins` from `app.DefaultAllowedOrigins`, methods GET POST PUT PATCH DELETE OPTIONS, headers `*`, credentials on.
2. A tiny gorilla `mux.Router` with one `PathPrefix("/")`, used only for mux's path cleaning (301 for `//`, `.`, `..`), exactly as legacy order does.
3. Owner selector (see B4 below): the legacy router or the framework kernel.
4. Framework kernel (`laravel.New` with `Routes.Bare`, no middleware): every legacy `(method, template)` registered with `route.Handle("METHOD /template", h)` with `Limits` all `web.NoLimit` and `Timeout(0)`, plus a catch-all `/{rest...}` handing everything else to the legacy static `http.FileServer`.
5. Adapter per route: restores the URL, headers and Host the client sent, feeds `routeparams.WithSource` from `r.PathValue`, gives the handler the server's real `ResponseWriter` back (see MaxBytesReader), answers HEAD on GET-only routes with the static handler as legacy does.

Files: `candidate.go` (assembly), `inventory.go` (route inventory read from the legacy router by `mux.Walk`), `shadows.go` (conflict groups), `writer.go` (request-id strip), `logging.go` (redacting logger), `serve.go` (plain `net/http` server with graceful stop and the legacy-prefix selector).

## Dependency changes forced by the framework (`backend/go.mod`, `go.sum`)

Direct:

| Module | Before | After |
| --- | --- | --- |
| go.laravel.com | absent | v0.3.0 |
| github.com/rs/cors | v1.10.1 | v1.11.1 required, **pinned back to v1.10.1 by `replace`** (see below) |
| gorilla/mux, excelize, gota | v1.8.0, v2.8.1, v0.12.0 | unchanged |

Indirect, changed: golang.org/x/crypto v0.19.0 to v0.59.0; golang.org/x/net v0.21.0 to v0.62.0; golang.org/x/text v0.17.0 to v0.44.0; gonum.org/v1/gonum v0.9.1 to v0.17.0; golang.org/x/image v0.19.0 to v0.25.0 (no longer a go.mod line, resolved through the graph).

Indirect, added: cenkalti/backoff/v5 v5.0.3, cespare/xxhash/v2 v2.3.0, gabriel-vasile/mimetype v1.4.16, gertd/go-pluralize v0.2.1, go-logr/logr v1.4.4, go-logr/stdr v1.2.2, google/go-cmp v0.7.0, google/uuid v1.6.0, grpc-ecosystem/grpc-gateway/v2 v2.30.0, joho/godotenv v1.5.1, redis/go-redis/v9 v9.23.0, go.opentelemetry.io/auto/sdk v1.2.1, otel v1.47.0 (and otel/log, metric, sdk, trace, exporters/otlp/otlptrace and otlptracehttp, all v1.47.0), otel proto/otlp v1.11.0, go.uber.org/atomic v1.12.0, golang.org/x/sys v0.50.0, golang.org/x/term v0.48.0, google.golang.org/genproto/googleapis/api and rpc (20260928230214-8a89bd6388cc), google.golang.org/grpc v1.83.2, google.golang.org/protobuf v1.36.12.

Size: go.sum 105 lines to 202; `go list -m all` 155 modules; the framework module source is 12 MB in the module cache. `go mod tidy` leaves no diff; `go mod verify` passes. Licences of the added modules read from their licence files: go.laravel.com MIT; MIT: mimetype, go-pluralize, godotenv, backoff, uber atomic, xxhash; BSD-style: go-redis, uuid, protobuf, grpc-gateway; Apache-2.0: grpc, opentelemetry, logr. No copyleft found.

Which of these reach the legacy binary. The earlier claim "none, `go list -deps ./cmd/server` is unchanged" was wrong. Measured by building `./cmd/server` from `git archive` copies of the base (2e629df) and of this branch's tip (same flags: `CGO_ENABLED=0 -trimpath -buildvcs=false -ldflags="-s -w"`, `GOPROXY=off`, read-only modules) and comparing `go version -m` and `go list -deps`:

| Module linked by `cmd/server` | Base | Tip |
| --- | --- | --- |
| github.com/rs/cors | v1.10.1 | v1.10.1 code (go.mod requires v1.11.1, `replace` selects v1.10.1; `go version -m` lists both lines) |
| golang.org/x/crypto | v0.19.0 | v0.59.0 |
| golang.org/x/net | v0.21.0 | v0.62.0 |
| golang.org/x/text | v0.17.0 | v0.44.0 |
| gonum.org/v1/gonum | v0.9.1 | v0.17.0 |
| gota, gorilla/mux, mohae/deepcopy, richardlehane/mscfb and msoleps, xuri/efp, excelize, nfp | same | same |

So four of the 13 modules the legacy binary links change version (x/crypto, x/net, x/text, gonum), the legacy non-standard package count goes from 76 to 77 (one gonum package is added, `gonum.org/v1/gonum/optimize/convex/lp`), the binary changes (10,940,576 B at base, 10,944,672 B at tip; not byte-identical), and the production `backend/Dockerfile` builds from this `go.mod` and `go.sum`. What the legacy binary does not link, at base or tip: golang.org/x/image (resolved at v0.25.0 in the graph but no legacy package imports it), go.laravel.com, grpc, OpenTelemetry, redis, protobuf. The candidate binary links 366 non-standard packages and 40 modules, including redis, grpc and OpenTelemetry code it never uses: the framework's root package imports them unconditionally.

Evidence that the changed dependencies do not change what the legacy binary produces: the contract suite and `go test ./...` pass from the tip, and the reviewer's differential built legacy at base and at tip and compared the raw schematic XLSX and ZIP output for five inputs: byte-identical. That is five inputs, not a proof; the x/net and x/text bumps in particular touch code on the HTTP and encoding paths, and a legacy release from this `go.mod` should be treated as a dependency upgrade (with its own review and vulnerability scan), not as an unchanged binary. Lists for both builds are in the evidence directory (`m4-b3-qualify/review-fixes/`).

### The rs/cors pin (claim verified)

The framework requires rs/cors v1.11.1. Built with it (a scratch `-modfile` without the `replace`), exactly one thing in the whole tree changes: contract scenario `health_cors_preflight_allowed` fails, `header Access-Control-Allow-Headers[0]: want "Content-Type", got "content-type"`. With `AllowedHeaders: ["*"]` v1.11.1 echoes the requested header names lower-cased; v1.10.1 echoes them as sent. All other tests, including every other CORS scenario and the 756-request CORS probe, pass on both versions. This is a wire change browsers ignore (header names are case-insensitive), but the golden is byte-exact, so the `replace` keeps legacy bytes and the golden unchanged.

Compatibility of the pin: `go build ./...` resolves and passes with `go.mod` requiring v1.11.1 and replacing it by v1.10.1 (MVS still sees the requirement; the replace chooses the code). The framework's CORS middleware (`middleware/cors.go`) compiles against v1.10.1 and the candidate disables it anyway. What is verified: the framework's CORS middleware compiles against v1.10.1, the framework's `cors.New` runs at init on v1.10.1 without error, and the candidate disables the framework's CORS middleware (`m.Global, m.Web, m.API = nil`) so only the legacy outer handler answers CORS. What is not verified: the framework's own CORS path on v1.10.1. In `TestProbeMiddlewareDefaultsOn` the default stack did not open CORS on the probe's `/echo` route (the test logs "default CORS did not open /echo (only api/*)"), and no probe exercised a framework CORS response under `api/*`; the default stack was run with CORS included, but its CORS behaviour on v1.10.1 was not observed. Cost: the replace must be carried until the golden is deliberately changed, and `go mod tidy` keeps the v1.11.1 line. Decision for the owner: accept the lower-cased echo and drop the pin, or keep the pin.

## Probe table

Legend: PASS, PASS WITH ADAPTER (needs candidate code), FAIL.

### 1. Boot and shutdown

| Cell | Verdict | Evidence |
| --- | --- | --- |
| Reproducible backend-only build | PASS | `TestProbeBootReproducibleBuild`: two builds with `-trimpath -buildvcs=false` byte-identical (candidate sha256 `f549b091...ad0403`, 36,966,560 bytes; legacy `61d311f8...cd612d`, 10,944,672). No Node, no `DATABASE_URL` anywhere in the build. |
| No `DATABASE_URL`, no schema writes | PASS | The candidate's config is built from an explicit map (`config.FromEnv(config.NewEnv(vars))`), so neither the process environment nor a `.env` is read. `TestProbeBootProcess` sets hostile `APP_ENV=local`, `APP_DEBUG`, `DATABASE_URL`, `SESSION_DRIVER=database`, `CACHE_STORE=redis`, `REDIS_URL`, `QUEUE_CONNECTION`, OTLP endpoint and a hostile `.env`: the binary serves, ignores all, connects to nothing. |
| No files written at start | PASS | Empty temp working directory, empty HOME, TMPDIR=work: directory listings identical before and after start and after exit. Open path-backed descriptors: only `/dev/null` and a cgroup file. |
| Production mode | PASS WITH ADAPTER | `APP_ENV=production`, `APP_DEBUG=false` are always set first in the candidate's own env map; callers can override only through `Options.Env`. Debug mode (error pages with stacks) is unreachable from the process environment. |
| Health | PASS | Served by the legacy handler (`GET /api/health`, `{"status":"ok"}`, no `X-Request-Id`). The framework's own `Health` path option is left unset, so the framework adds no route. |
| Readiness | n/a | Legacy has none and the plan names none; the framework option is liveness only (a 200 on a configured path). Not adopted. |
| SIGTERM and SIGINT | PASS WITH ADAPTER | Exit status 0 on both. The framework's own `Serve` cannot sit behind the legacy CORS and path cleaning, so the candidate uses a plain `http.Server` (no timeouts, like legacy) with `ServeStd`: stop accepting, wait up to 20 s. Legacy has no graceful stop at all; this is an addition and an operational change to record for B5. |
| Request cancellation | PASS | `TestProbeResponseCancellation`: a client disconnect cancels the handler's context in both stacks (about 0 s). |
| Cleanup | PASS | `TestProbeBootGracefulShutdown`: an in-flight request finishes with its own answer, new connections are refused. `TestProbeBootNoLeaksNoGlobals`: goroutines 4 after 5 construct-close cycles and 4 after 30; slog default, process environment and working directory untouched. |
| Legacy and candidate side by side | PASS | `TestProbeBootTwoInstances`: one legacy and two candidate apps with different configuration in one process share nothing. A planner share is really created on candidate A (asserted 2xx, valid synthetic payload), A reads it back, B and legacy answer 404 for the same code. By construction (not separately tested): the framework keeps no package-level application state (each `laravel.New` is independent) and stores belong to the `handlers.API` each is built over. |

Everything the framework creates or requires, with the candidate configuration: no environment key is required (all default); no file or directory is created (no `.env`, no storage dir, no database file; the local disk mounts, normally `/storage`, are removed, see Mounting); no network connection is opened at start (redis, OTLP, database drivers are only linked); the framework needs no `APP_KEY` because sessions, cookies and encryption are not used (the framework without a key was exercised by every test above). If a key were needed later, absence would fail only the feature that uses it.

### 2. Mounting

| Cell | Verdict | Evidence |
| --- | --- | --- |
| GET `/api/health` | PASS | Byte-identical status, headers, body (`TestProbeMountingRouteTable` and the contract `health` family: 9 sub-scenarios). |
| Route table | PASS WITH ADAPTER | 100 legacy pairs become 91 framework registrations in one conflict group (`TestProbeInventoryEqualsFrozenSet`: the mounted set equals the frozen `routes.txt`, as a set). Reason: the framework's router is `net/http.ServeMux`, which refuses overlapping patterns; legacy `GET /api/sessions/current/{id}` overlaps nine `GET /api/sessions/{sessionId}/<literal>` routes. `shadows.go` registers one generalised pattern and lets a small mux router pick the member by the legacy registration-order rule. Anything new with the same shape will need the same treatment. |
| Parameterised route, `routeparams.WithSource` fed by path variables | PASS WITH ADAPTER | parameter requests identical (percent-encoded segments with upper and lower hex, encoded slash, trailing slash, empty segment, unicode and non-ASCII upper case, mixed-case ASCII, spaces); the variant table includes `AbC`, `ÉÀ`, `%2F` against `%2f`, `%C3%89`, so that case folding of a path value is detected (a planted `strings.ToLower` on the value in `adapt` fails `TestProbeMountingParameters`): values come out unescaped and untrimmed as mux gives them. Adapter: the framework matches on the escaped path while mux matches on the decoded one, so the kernel is given the canonical encoding of the decoded path and the handler gets the original URL back. |
| Mixed methods, unregistered method | PASS WITH ADAPTER | Unregistered method on a registered path: legacy answers from the static fallback (404 `page not found`, not 405). A catch-all `/{rest...}` to the static handler reproduces it; HEAD on a GET-only route is routed to the static handler because the framework answers HEAD from GET patterns. |
| Multipart upload | PASS | `TestProbeResponseMultipart`: 1, 31, 33, 48 MiB multipart through the mounted handler; files above the 32 MiB memory limit spill to TMPDIR (spilled 0, 0, 1, 1), as in legacy. Contract: all imports families pass. |
| Tablet endpoints (device share create, redeem, upload) | PASS | Contract `res`/results families including the two 64 MiB create steps and 10 MiB packages pass against the binary (608 results sub-scenarios). |
| `/api` prefix once | PASS | `TestProbeMountingPrefixOnce`: no `/api/api/...` and no double registration. |
| Fallback, static dir missing | PASS | Exact legacy `404 page not found` (text/plain, nosniff). Dir present: file serving, index, directory listing, byte-identical (`TestProbeMountingFallback`, `TestProbeMountingStaticOrder`). |
| Local disk mount | PASS WITH ADAPTER | The framework registers each local disk (default `/storage`, GET and PUT) as native fallback routes that would shadow the static fallback. The candidate sets `Mount = ""` on every local disk. |
| Headers and repeated `Set-Cookie` in order, real HTTP server | PASS | `TestProbeMountingHeadersAndCookies`; contract sign-in and recovery scenarios (cookie round trips) pass. |
| Path table of odd paths on a real server | PASS WITH ADAPTER | `TestProbeMountingPathTable`: 6,272 requests, redirects not followed, 0 differences. Needs the mux cleaner in front (item 2 of Composition) and a trailing-slash guard: the framework always removes one trailing slash before routing, so `/api/health/` would reach `/api/health`; the candidate answers from the static handler as legacy does. |

### 3. Middleware

| Cell | Verdict | Evidence |
| --- | --- | --- |
| Default stack listed and everything altering requests or responses disabled | PASS | `TestProbeMiddlewareDefaultsOn` records, on the same requests, what the defaults do: security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`), `X-Request-Id`, an untrusted-host check (400 HTML), forwarded-header stripping and host rewriting, CORS for `api/*`, method override, string trimming, empty-to-null. Candidate sets `m.Global, m.Web, m.API, m.Proxies = nil`. `TestProbeMiddlewareStateless`: handler-visible request and client-visible response identical, no cookie, no session, no CSRF behaviour. |
| CORS byte-identical | PASS | Not the framework's: the legacy `rs/cors` handler (v1.10.1) is the outermost layer. `TestProbeMiddlewareCORS`: 756 requests (allowed origin `http://localhost:3000`, credentials, preflight, disallowed origin, `Vary`) identical. |
| Proxy headers ignored as legacy | PASS WITH ADAPTER | The framework deletes `Forwarded` and `X-Forwarded-*` from untrusted peers and may rewrite Host; legacy handlers read `X-Forwarded-Proto`. Disabled through `Proxies = nil`, and the adapter hands the handler the original headers, Host and URL. Limiters key on the `RemoteAddr` host as before. |
| Method override, trimming, empty-to-null | PASS | Off (nothing registered); requests with `_method` and padded or empty JSON strings reach handlers unchanged. |
| Path normalisation, redirects equal to mux | PASS WITH ADAPTER | See path table; redirects come from the mux cleaner in front. |
| Raw vs native handlers | PASS (raw) / see below (native) | Raw `net/http` handlers are byte-identical. Native handlers are measured separately below and are not adopted. |

### 4. Response and timing

| Cell | Verdict | Evidence |
| --- | --- | --- |
| Body read, buffered or limited before the handler | PASS with `NoLimit` | `TestProbeResponseBodyOrder`, `TestProbeResponseNativeLimits`. With default limits the framework enforces 2 MB (`Limits.Body`) for JSON and 16 MB for multipart in front of the handler, with an HTML error page (413, or 400 for 1 MiB on a native route). The candidate sets every limit to `web.NoLimit` on every mounted route and the catch-all: the 64 MiB routes and 32 MiB multipart behave as legacy, with the handler's own `MaxBytesReader` texts. |
| Limits and timeouts equal legacy (none) | PASS | `Limits{Body, Uploads, Fields, Files: NoLimit}` and `Timeout(0)` per route; the server loop is the plain `http.Server` with no timeouts. The framework's own server configuration is not used. |
| Streaming and flush | PASS | `TestProbeResponseStreaming`: `Flush` reaches the client through the candidate writers (`stripWriter.Flush` via `http.ResponseController`). |
| Framework error bodies | Differ, not exposed | The framework's own 404, 405, 413, 500 and panic pages are HTML (`text/html; charset=utf-8`, or JSON `{"message":"Server Error"}` for JSON clients) where legacy sends plain text. In the candidate they cannot occur for mounted routes: 404 comes from the legacy static handler, 405 never arises (catch-all), 413 is the handler's text, and a mounted handler's panic is not turned into a 500 (next row). Native routes would show the HTML. |
| Handler panic drops the connection (5 frozen-defect entries) | PASS | `TestProbeResponsePanic`: `/panic` and `/abort` produce `EOF` with no status in both stacks; `/panic-after` (panic after bytes) gives status 200 with a truncated body `partial` in both. All 5 `panic-drops-connection` entries reproduce against the binary. The framework's standard-handler wrapper does not recover. A native handler panic is recovered (500 plus a logged stack), which would change the contract. |
| Failures after bytes were written | PASS | As above; the `stripWriter` removes `X-Request-Id` before the first write only. |
| Logs and traces carry no secrets | PASS WITH ADAPTER | `TestProbeResponseLogPrivacy` sends a request with secret-looking path, query, cookie, Authorization and body. Raw framework logging at debug level logs the request path (`GET /<secret> 404`) and the `path` attribute of error reports. The candidate logger (`logging.go`) is warn level and rewrites the message to `GET [path] 404` and `path`, `url`, `uri`, `query` attributes to `[redacted]`; none of the secrets appears at warn or debug. Note: `net/http` itself logs a panic value and stack for a panicking handler (`http: panic serving`), identically for legacy; the framework's own panic report also carries the panic value and a source location, which is application text, not request data. No OpenTelemetry exporter is configured, so there are no traces. The redaction of the request line now matches any path (spaces, tabs, newlines, query strings); `TestRequestLineRedaction`. `TestProbeResponseLogPrivacy` runs against the candidate's own `frameworkOptions` (only the logger and three probe routes are added). |

### 5. Testability and value

| Cell | Verdict | Evidence |
| --- | --- | --- |
| Existing handler tests against candidate-mounted handlers | PASS | Handlers are unchanged `net/http` handlers; `go test ./...` passes for every package. The contract suite runs every scenario and stateful test against the candidate binary. |
| Framework test helpers with disposable fakes | PASS | `TestProbeTestabilityFrameworkClient`: the framework's `laraveltest` client drives the mounted legacy handlers over a disposable config, no server, no database. |
| Full contract suite against `cmd/candidate` | PASS | Numbers above and per-family below. |

Per-family counts of passing sub-scenarios against the candidate binary (name prefix of the `TestScenarios/candidate/...` sub-tests; every one passed, none failed): account 37, health 9, imports 709, invites 98, planner 273, profile 50, recovery 145, results (res) 608, retired 2, rosters (re, rh, pu, sc, sm) 299+78+107+139+60, session 20, sessions 440, sign-in 71, staff 440, teams 379. The `res` figure includes the device share, tablet and bound-grant flows.

### Native handlers (measured, not adopted)

`TestProbeMountingNativeDifferences` registers the same paths natively (`route.Get`, `web.JSON`) and compares with legacy over the odd-path table. Difference classes, with examples:

| Class | Count | Example |
| --- | --- | --- |
| `X-Request-Id` added to every response | 192 | `GET /` |
| mux path-cleaning 301 not issued | 52 | `GET //`: status 404 instead of 301, `Location: /` missing |
| HEAD answered by GET routes | 5 | `HEAD /storage/x` content type and nosniff differ |
| trailing slash trimmed before routing | 2 | `GET /h/` |
| other (error page text) | 6 | `GET /storage/x` HTML 404 instead of `404 page not found` |

Plus `Vary: Origin` ordering and request id on `/api/health` when written with `web.JSON` (`TestProbeMiddlewareNativeHandler`). So: keep legacy standard handlers (B4 rule); native conversion changes the contract for error bodies, request ids and `Content-Type` details.

## Restored and not restored

The adapter gives a mounted handler the request as the client sent it, but not everything the framework touched is undone.

Restored: URL (including `RawPath`), headers (so `Forwarded` and `X-Forwarded-*` reach the handler), Host, the server's own `ResponseWriter`, path values through `routeparams.WithSource`, absence of `X-Request-Id`.

Not restored, framework-owned during a mounted request:

- The request body is wrapped by the framework's `limitedBody` (limit set to `web.NoLimit`, so no cut-off, but the body is not the server's original reader type).
- `Request.Pattern` (the matched `ServeMux` pattern, for grouped entries the generalised pattern) and the request context (framework values, the candidate's `originalRequest` and `originalWriter` keys) are the framework's. No legacy handler reads them today; one that did would need a seam.

Known limitation, status in the framework's access log and spans: because handlers get the raw writer, the framework's status writer never sees the status. Its per-request debug line and its spans therefore record status 200 for every mounted route (the reviewer saw `GET /t 200 status=200` for a handler that wrote 418). Nothing is wrong on the wire, and the candidate logs at warn level with no tracing, so nothing wrong is emitted today; but if the framework's request logging, metrics or tracing were adopted for observability, the status would have to be captured by a writer that also implements the `MaxBytesReader` hook (a wrapper exposing the unexported interface cannot be written outside `net/http`; adoption would need a handler-side change such as the `handlers.limitBody` unwrap helper, or the framework to forward it).

## MaxBytesReader and the wrapped writer

`http.MaxBytesReader` asserts an unexported interface (`requestTooLarge`) on the exact `ResponseWriter` it receives, not through `Unwrap`. The framework's own `statusWriter` does expose `Unwrap()` (`web/kernel.go:269`), but the standard library does not follow it, so a handler behind the framework would lose the clean connection close. The candidate avoids this without touching handlers: the adapter hands the legacy handler the server's original writer (stored in the request context), after deleting the request id header that the framework put on the shared map. Measured with that workaround disabled (a local, reverted edit, binary built to a temp dir): the whole contract suite still passed against it, including `imports_csv_body_33mib`, so on this host 0 scenarios are affected; the reset is a timing effect (it depends on how much of the oversized body the client has already written), so it is a flakiness risk rather than a deterministic failure. The workaround is cheap and stays. When the `handlers.limitBody` helper (unwraps via `Unwrap()`) lands, the workaround can go, but it must then be rechecked that the helper also unwraps `stripWriter`, which implements `Unwrap`.

## Performance and size

Machine: 12 threads, Linux x86-64, Go 1.27, loopback.

| Measure | Legacy | Candidate |
| --- | --- | --- |
| Binary, `CGO_ENABLED=0 -buildvcs=false -trimpath -ldflags="-s -w"` | 10,944,672 B | 36,966,560 B (3.4x, +26 MB) |
| Start to first healthy answer | 14 ms | 14 to 15 ms |
| Idle RSS after first request | about 11.6 MB | about 28.5 MB |
| RSS after 500 requests | about 14.7 MB | about 29.8 MB |
| Threads | 8 to 10 | 15 to 17 |
| `GET /api/health` in process, per request | 4.3 to 5.4 µs, 7.1 KB, 28 allocs | 10.4 to 18 µs, 11.6 KB, 65 allocs |
| One JSON route, per request | 7.1 to 8.8 µs, 10.9 KB, 34 allocs | 12.3 to 13.2 µs, 15.9 KB, 75 allocs |

Per-request overhead is about 6 µs and 4.5 KB; negligible next to upstream Supabase round trips, but the memory is a larger share of the 1 GB Fly machine: +17 MB at idle. Start time and RSS figures come from the interrupted earlier run's measurement (six runs each of the legacy and candidate binaries, health plus 500 requests, read from `/proc`); they were not repeated in this session. The benchmarks were repeated (3 runs).

## What adoption buys now

Nothing for the HTTP contract: the framework adds code that must be switched off (security headers, request ids, host checks, method override, trimming, limits, timeouts, session and CSRF, error pages, the server loop). What the mounting layer provides today is an incremental route registration API (`route.Handle` with per-route limits and timeouts) and the test client. The value is in future features (queues, scheduler, cache, database layer, auth, validation, OpenTelemetry) that this backend either does not need while it has no database connection of its own, or that B4 and the later database work would adopt deliberately. Costs: +26 MB binary, +17 MB RSS, 155 modules in the graph (go.sum 105 to 202 lines) with their security update stream, a v0.x API with no stability promise, one forced `replace`, and adapters listed below.

Remaining adapters (all in `internal/candidate`, none in handlers): conflict grouping (`shadows.go`); decoded-path routing and original URL restore; trailing-slash guard; mux path cleaning in front; HEAD on GET-only routes; unmounted local-disk routes; request-id strip; raw writer for `MaxBytesReader`; redacting logger; plain server loop with graceful stop; production env pinned.

Maintenance and release risks: v0.3.0 is pre-1.0 and every minor may change `Options`, `Routes`, `Limits` or defaults, any of which could silently re-enable a default we switch off (mitigation: the default-stack probe and the contract suite run on every bump; requalify deliberately as the plan says); the framework forces newer x/crypto, x/net, x/text, grpc and OpenTelemetry into the module (the legacy binary links the newer x/crypto, x/net, x/text and gonum, see above, but none of grpc, OpenTelemetry, redis or x/image; the candidate links all of them); `go.laravel.com` imports redis, grpc and OTLP unconditionally, so they are in the binary and in the vulnerability surface even when unused; the rs/cors replace must be revisited with every bump; the router is `ServeMux`, so new overlapping route shapes need grouping; the framework's own Serve would add timeouts, a different shutdown and the default stack, which is why it is not used.

## Seams added to existing code

None. No file under `internal/http`, `internal/app`, `internal/config`, `cmd/server`, `tests/contract`, `Dockerfile` or `frontend` was edited by the candidate work (the contract-suite files in the branch diff come from merging `swimming-rebuild`). The candidate reads existing exported functions only: `httpapi.NewRouterFor`, `handlers.NewAPI`, `routeparams.WithSource`, `app.DefaultStaticDir`, `app.DefaultAllowedOrigins`, `transport.NewWithRoundTripper`.

## Proposed B4 mechanism: one inventory, owner chosen before serving

1. The inventory is the legacy router: `InventoryOf(router)` walks it once and yields one `Entry{Method, Template, Handler}` per pair, in registration order. There is no second table, so a route cannot exist in one stack only; `TestProbeInventoryEqualsFrozenSet` checks the mounted set equals the frozen 100 pairs.
2. The owner of each entry is decided once at construction by `Options.Legacy(entry)`, which `cmd/candidate` takes from `CANDIDATE_LEGACY` (comma-separated template prefixes; empty means the candidate owns everything). Per family in B4 order this is a list of prefixes that stay legacy. Entries that are legacy-owned are not registered in the framework at all.
3. At request time the selector matches the request against the legacy router first; a legacy-owned template goes to the legacy router, everything else to the framework kernel. The decision is made before any handler runs and nothing is retried on the other stack, so there are no duplicated writes. `TestProbeSelector` covers the selector with synthetic handlers (all-legacy, all-candidate, a split conflict group, one family legacy); `TestMixedOwnershipSharesStores` runs the real 100-route inventory over one `handlers.API` with a mixed `Options.Legacy` and a recorder that names the stack that served each request.
4. Both stacks are built over one `handlers.API`, so the process-scoped planner, share and recovery stores are common. Proven by test: with the real inventory and a mixed split, a planner share created through a framework-owned route is read, joined and read again through legacy-owned routes, and the reverse (`TestMixedOwnershipSharesStores`, both directions, recorder asserts the stack per request); the same through the real candidate binary started with `CANDIDATE_LEGACY=/api/planner-shares/{code}` (`TestProbeBootLegacyEnv`); two separate apps share nothing (`TestProbeBootTwoInstances`, with a share really created). Holds by construction only: the device-share, recovery limiter and other stores are shared the same way (one `handlers.API`), but no test crosses the stack boundary with them.

   `CANDIDATE_LEGACY` is validated at startup. The binary exits non-zero with a message when an element is empty, lacks the leading `/`, contains whitespace, control characters, `?` or `#`, or when a prefix matches no inventory entry; and it logs one line, `routes owned by framework=N legacy=M`, with no request data (`TestParsePrefixes`, `TestLegacyPrefixValidation`, `TestProbeBootLegacyEnv`). A prefix is a plain string prefix of the mux template, not a path-segment match: `/api/teams` also captures `/api/teams-x` if one existed.
5. The binary choice for rollback is separate and simplest: `cmd/server` is the legacy binary and is unchanged. The selector above only matters if one process serves a partial port.

## Blockers

None for the contract. Conditions for PROCEED, in order:

1. Owner decision on rs/cors: keep the `replace` (golden unchanged) or take v1.11.1 and update the one golden.
2. Accept the added surface: +26 MB binary, +17 MB RSS, 40 modules in the binary of which most are unused framework dependencies.
3. Carry the adapters as a tested package, with the probe tests running on every framework bump; keep the pin at v0.3.0 and requalify upgrades separately.
4. Keep legacy standard handlers for all families; do not convert to native handlers without a separate contract change.
5. Decide the production server loop: the candidate's plain server with 20 s graceful stop is an operational change versus legacy (B5 shutdown rehearsal).
6. Production build: `backend/Dockerfile` runs `go mod download` on the whole module graph (155 modules after, 48 before in `go list -m all`) at build time, so every build downloads grpc, OpenTelemetry, redis and the rest even when only `cmd/server` is built.
7. rs/cors pin: `go.sum` has no line for rs/cors v1.11.1 (the `replace` makes v1.10.1 the only version needed), so dropping the `replace` needs network access and `go mod tidy` to add the hashes, and the golden update for the lower-cased header echo.
8. Vulnerability scan: none was run (`govulncheck` is not installed here). One must be run against the candidate binary, and against the legacy binary built from the new `go.mod` (the x/crypto, x/net, x/text and gonum bumps are in it), before either ships.
9. Pin discipline: v0.3.0 is pre-1.0; pin the exact version in `go.mod`, review the framework's diff on every bump, rerun the default-stack probe and the full contract suite, and never accept an automated minor bump.
10. After `handlers.limitBody` lands, recheck the 4 MiB+ scenarios on the candidate with the raw-writer workaround kept or removed.

Not recommended: BLOCKED, since no cell failed. Not recommended: unconditional PROCEED, since adoption buys nothing for the contract today and costs size and a pin.

## Rollback build check

Choosing to build `./cmd/server` is not enough to roll back. The legacy binary built from this branch's `go.mod` is a different binary from the one built at the base: four modules it links changed version (x/crypto, x/net, x/text, gonum), one gonum package was added, and the bytes differ (see "Which of these reach the legacy binary"). `cmd/server` still builds with the release flags, is byte-identical across two builds (`TestProbeBootReproducibleBuild`), and the whole test suite and the contract suite in process pass from the same tree. A real rollback of the framework adoption therefore means reverting `backend/go.mod` and `backend/go.sum` as well as removing `cmd/candidate` and `internal/candidate`; after that revert `go list -m all` returns to 48 modules and the legacy dependency versions return to the base's.

## Reproduction

From `backend/`:

    go build -buildvcs=false -trimpath -o /tmp/x/candidate ./cmd/candidate
    CONTRACT_TARGET=candidate CONTRACT_TARGET_BIN=/tmp/x/candidate CONTRACT_FROZEN_DEFECTS=report go test -count=1 ./tests/contract/
    go test -race -count=1 ./internal/candidate/... ./cmd/candidate/...
