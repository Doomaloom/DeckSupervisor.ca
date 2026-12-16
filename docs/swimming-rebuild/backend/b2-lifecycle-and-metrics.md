# B2.5: request metrics and lifecycle facts

Scope: plan step B2.5, first half. Adds process-scoped, redacted request metrics and pins the lifecycle of the current server in tests. No route, header, status, body or connection behaviour changes: the contract suite (`backend/tests/contract`, 3,933 goldens) passes with zero golden changes, and the frozen-defect registry is untouched. The operational changes the plan says must not be mixed in (timeouts, panic responses, proxy and address handling, error sanitization) are listed in [b2-operational-changes.md](b2-operational-changes.md) and are not made here.

## Request metrics

### Ownership and shape

| Piece | Where | Role |
| --- | --- | --- |
| `requestmetrics.Registry` | `internal/http/requestmetrics` | The counters of one server. Created by `app.New`, held by `app.App`. No package globals: two Apps in one process share nothing (`TestMetricsAreOwnedByTheApp`, `TestRegistriesShareNothing`). |
| `routetemplate.Of(r)` | `internal/http/routetemplate` | The seam. Returns the registered template of the route serving `r`. Today it reads gorilla/mux (`mux.CurrentRoute(r).GetPathTemplate()`); a future router installs a `Source` with `WithSource`, as `routeparams` does for path parameters. |
| `Registry.Middleware` | outermost layer in `app.New` | Wraps everything (CORS, router, static fallback). Counts, times, tracks in-flight. |
| `Registry.RouteMiddleware` | `Router.Use` | Runs after the router matched; reads the template through the seam and tells the outer layer. |
| `App.Metrics()` | `internal/app` | Returns a `Snapshot` (sorted, deterministic). `Snapshot.Text()` renders the Prometheus text format for a future endpoint or log line. Nothing serves it today. |
| `Deps.Now` | `internal/app` | Clock injection for latency (tests use a stepping clock). |

### Series

| Series | Labels | Notes |
| --- | --- | --- |
| `decksupervisor_http_requests_total` | method, template, status | Status is the numeric code the client saw (first non-1xx `WriteHeader`, implicit 200 on first `Write`, `Flush` or `ReadFrom`), or `panic` when the handler did not return normally. |
| `decksupervisor_http_request_duration_seconds` | method, template | Histogram, fixed buckets 5 ms to 60 s (13 plus `+Inf`), sum and count. |
| `decksupervisor_http_requests_in_flight` | method, template | A request counts under `unmatched` until the router names its template, then moves. |
| `decksupervisor_http_requests_aborted_total` | method, template | The request context was already cancelled when the handler returned (client went away or server shut the connection). The status counter still records what the handler wrote. |

### Redaction rules (what is deliberately NOT recorded)

- The label is only ever a registered template such as `/api/sessions/{id}`. The raw path, query, headers, cookies, body, user id, share code, instructor code, address and `Origin` are never read into a label or stored (`TestLabelIsTheTemplateNeverThePath`, `TestMetricsLabelRegisteredTemplatesOnly` check that a share code, a query value and an attacker-chosen path do not appear anywhere in the rendered text).
- A request no route claimed gets the one label `unmatched`. Today that is only a CORS preflight answered before routing: every other path, including a method mismatch and an unknown `/api/...` path, falls to the static fallback route, whose registered template is `/` (so `POST /api/health` is counted as `POST /` 404). Read `/` as "static fallback" in any dashboard.
- Methods outside the standard set are folded into `OTHER`.
- The Registry accepts at most 1,024 distinct templates from a Source; further ones are labelled `unmatched`, so a faulty future Source cannot grow memory.
- No latency or count is kept per user, address or code. No log line is written.

### Wire invisibility

What was done so the layer changes nothing observable, and what was found on the way:

1. **The request is passed on as it is.** Not copied, no new context. Handlers replace `r.Body` on the request net/http gave them (12 `limitBody` sites); a copied request would change which body net/http looks at when it finishes the request. `TestTheRequestIsPassedOnUntouched`. The outer and route layers find each other by walking the `Unwrap` chain of the response writer on the same goroutine, not through the context.
2. **Panics are not recovered.** The layer uses a deferred outcome record without `recover`, so the panic continues with the same value and the original stack, net/http drops the connection exactly as before and logs as before. Recorded as status `panic`, in-flight returns to zero. `TestPanicIsRecordedAndNotRecovered`, `TestPanicOverRealServerDropsTheConnection`, and the five `panic-drops-connection` contract tests.
3. **Optional writer interfaces.** The wrapper forwards `Flush` (through `http.ResponseController`), `io.ReaderFrom` (keeps the `sendfile` path of the static fallback), `io.StringWriter` and `Unwrap` (so `ResponseController` reaches `Hijack`, deadlines and full duplex). No handler in the module uses `Flusher`, `Hijacker`, SSE or streaming today (searched; planner uses short polling). `TestFlushStreamsThroughTheWrapperOverRealServer`, `TestHijackThroughResponseController`, `TestStatusCapture` (implicit 200, empty write, write after `WriteHeader`, second `WriteHeader` ignored, 1xx interim ignored, flush as first call).
4. **Body limits needed a change in the handlers.** `http.MaxBytesReader` asserts an unexported interface on the writer it is given to close the connection cleanly after a limit hit. A wrapped writer does not carry it, and the first version of this layer made several 4 MiB scenarios fail in the contract suite (client saw `connection reset by peer` instead of the handler's 4xx; 4 of 4 full runs, timing dependent when run alone). The 12 call sites now use `handlers.limitBody`, which walks `Unwrap` to the writer net/http made, then calls `http.MaxBytesReader`. `TestBodyLimitsGoThroughLimitBody` fails any new direct use. Consequence for B3: any framework that wraps the response writer meets this; qualify the 413 and refused-body scenarios (`imports_instructor_plan_put_body_4mib`, `pu_resolve_body_4mib_refused`, `imports_planner_body_33mib`) first.
5. **Proof.** The contract suite builds its server through `app.New`, so it runs through the layer: passes in 4 consecutive full runs after the final design, zero golden changes (`git diff --stat 2e629df HEAD -- backend/tests` is empty).

Overhead (`backend/internal/app/bench_test.go`, recorded in the evidence folder): about 2 microseconds and 5 allocations (about 460 B) per request on a loaded machine; upstream calls take milliseconds.

### Receipt-rejection and auth-outage categories

Not added as separate counters. What can be read from the existing series without reading bodies: auth provider outage is status 503 on `/api/auth/*` and `POST /api/device-shares`; results registry outage is 502 on the `/api/sessions/{sessionId}/result*` templates; throttling is 429; refused sync is 4xx on `POST /api/sessions/{sessionId}/results` and `POST /api/device-results/upload`. What a later step (B5 step 4, "receipt rejection reasons by category") needs: the reason (stale conflict, unknown identity, malformed receipt, oversize) is only known inside the handler after decoding. It needs a seam such as `requestmetrics.Reason(w, category)` called by the results handlers with a fixed enum, counted as `(template, category)`. That is a handler change and belongs with the results work, not here.

### Exposure: open owner decision

Nothing is exposed. A public route would change the 100-pair contract. Options:

| Option | Pros | Cons |
| --- | --- | --- |
| Separate loopback-only listener (for example an operator port in `cmd/server`) | No contract change, not reachable from the internet; Fly can scrape it privately | New port, new listener to manage; needs the shutdown and bind-failure work first, otherwise it inherits the silent-failure behaviour |
| Authenticated endpoint on the main port (operator token) | One port | Adds a route and a secret; changes the contract inventory; token handling |
| Log line (snapshot text at shutdown or every N minutes) | Smallest | Shutdown is SIGKILL-like today (no hook runs); periodic logging adds a goroutine; Fly log retention applies; a log line is also a redaction surface |
| Do nothing until the port | Zero risk now | No baseline of route-template status counts before B5 step 4 asks for it |

Recommendation (not applied): the loopback listener, after graceful shutdown is decided. Owner decision.

## Lifecycle facts pinned

Tests: `backend/internal/app/lifecycle_test.go`, `backend/cmd/server/main_test.go` (builds the real binary into a temporary directory; ephemeral port; fake upstream; minimal environment). Binary tests named `TestCurrentBehaviour...` carry the marker `current behaviour, operational change pending owner decision`; they are fast (about 3 s in total) and skip-free; only the 2-second idle-header check returns early under `-short`.

| Fact | Observed today |
| --- | --- |
| Construction | `app.New` never fails: not for an empty environment, nil config, missing static directory, empty origin list, malformed `PORT` or `SUPABASE_URL`. There is no half-built App. |
| `Close` | Idempotent (second call returns nil). Stops device-share timers, drops planner and device rooms, closes idle upstream connections. A nil `*App` panics on `Close`; only an App from `New` is supported. |
| After `Close` | The handler still serves. Rooms are gone. The recovery limiter and the device-share rate tables are NOT cleared (an address throttled before `Close` stays throttled on that App). A new App starts empty. |
| Stores per App | Planner rooms, device shares, recovery limiter, redeem budget are per App; two Apps side by side share nothing; closing one leaves the other intact. |
| Goroutines | After construct, serve, populate every store and `Close`, no goroutine with a frame in a non-test package of this module remains (`TestConstructServeCloseLeavesNoModuleGoroutines`; exact, no tolerance; rooms use `time.AfterFunc`, whose goroutine exists only when a timer fires). |
| In-flight request at `Close` | Not waited for, not cancelled; it completes with its normal 200 and the in-flight gauge returns to zero. |
| Config failure timing | Nothing is validated at construction. First use: `SUPABASE_URL` or `SUPABASE_ANON_KEY` missing: auth routes 500 "Server configuration error"; data routes 401. `SUPABASE_SERVICE_ROLE_KEY` (or legacy `SUPABASE_SERVICE_KEY`; a non-service key does not count) or `CUSTOM_ROSTER_PEPPER` missing: custom rosters 500 before anything else. `AUTH_RECOVERY_KEY`, `SUPABASE_RECOVERY_REDIRECT_URL`, `SUPABASE_URL` missing: recovery request 503. `VITE_SUPABASE_ANON_KEY` is an alias. Variables are re-read on every request (a variable that appears later is seen). `PORT` is read once by `main` only. |
| Binary: announce | Prints `Server running on port N` before it listens. |
| Binary: bind failure | Port already in use, or an invalid `PORT`: the line above is printed, nothing on stderr, exit status 0, process ends within milliseconds. |
| Binary: SIGTERM | Dies at once by the signal (no handler). Deferred `Close` does not run. A request in flight at that moment is cut: the client gets a connection error, not a response. |
| Binary: listen address | `:PORT`, every interface (a connection to 127.0.0.2 succeeds on Linux). |
| Binary: no timeouts | A connection with half a request header stays open (checked for 2 s). |
| Static fallback | No `frontend/dist`: plain 404. A directory under the static root is listed (`/assets/` returns an index); files carry `Last-Modified`, no `Cache-Control`. No contract golden covers a served file; `TestCurrentBehaviourStaticDirectoryIsListed` pins it. |

## Negative controls (temporary, restored)

Recorded in the evidence folder. Each mutation made the named test fail and was reverted: label with the raw path (`TestLabelIsTheTemplateNeverThePath`, `TestMetricsLabelRegisteredTemplatesOnly`); one counter set shared by two Apps (`TestMetricsAreOwnedByTheApp`); panic converted to a 500 in the middleware (the five `panic-drops-connection` contract tests); `Flush` swallowed (`TestFlushStreamsThroughTheWrapperOverRealServer`); first write changed to a 202 (`TestStatusCapture`); a store leaking a goroutine in `Release` (`TestConstructServeCloseLeavesNoModuleGoroutines`); `limitBody` no longer unwrapping (contract scenarios with 4 MiB bodies, timing dependent: 4 of 15 iterations).
