# HTTP contract runner (B1)

Black-box contract tests for the Go backend. Scenarios talk to a server over
real HTTP on an ephemeral loopback port. The server is a **target** (see
Targets): the current stack in this process (default), the current server
built as a binary and run as a child process, or any other server binary (a
candidate implementation). Upstream Supabase
Auth and PostgREST are deterministic fakes that record every call and fail the
test on any call nobody expected. The frozen route inventory lives in
`../../internal/http/testdata/routes.txt` and is guarded by
`../../internal/http/route_inventory_test.go`.

Coverage: run `go test -run TestCoverageReport -v` (it prints the covered count per
family and in total; no number is kept by hand).

## Run

From `backend/`:

    go test -count=1 ./tests/contract/...                                  # in-process (default, fast)
    go test -count=2 ./tests/contract/...                                  # determinism
    go test -race -count=1 ./tests/contract/... ./internal/http/...
    CONTRACT_TARGET=external-current go test -count=1 ./tests/contract/    # the same suite against ./cmd/server as a child process
    CONTRACT_TARGET=both go test -count=1 ./tests/contract/                # in-process and external, every test once per target
    CONTRACT_TARGET=candidate CONTRACT_TARGET_BIN=/path/to/server \
      CONTRACT_FROZEN_DEFECTS=report go test -count=1 ./tests/contract/    # judge a candidate (see Judging a candidate)

No network, no ports other than ephemeral loopback ports, no real Supabase.

| Variable | Values | Meaning |
|---|---|---|
| `CONTRACT_TARGET` | `in-process` (default), `external-current`, `candidate`, `both`, or a comma list | Which targets every scenario and every family-local test runs against. `both` is `in-process` plus the external binary (the candidate when `CONTRACT_TARGET_BIN` is set, else the current server). Sub-tests are named `<test>/<target>/...`. |
| `CONTRACT_TARGET_BIN` | path | The server binary for `candidate`. `external-current` always builds `./cmd/server` of this module and ignores it. |
| `CONTRACT_FROZEN_DEFECTS` | `enforce` (default), `report` | What a mismatch in a registered frozen defect means (see Frozen defects). |
| `CONTRACT_FROZEN_REPORT` | path | In `report` mode also write the summary table to this file. |
| `CONTRACT_WRITE_GOLDENS` | `1` | Enables the golden writers; they always use the current in-process stack. |

## Layout

| File | Purpose |
|---|---|
| `testdata/manifest.json` | The frozen list of all 100 pairs: template, concrete path, caller, body mode, notes. No coverage status. Nobody edits it unless the route inventory itself changes. |
| `testdata/covered/<family>.json` | One file per family: `floor` (pairs it must cover at least; only goes up) and `pairs` (`"METHOD template"` to the scenario names that cover it). |
| `testdata/golden/<family>/<scenario>.json` | Expected status, every response header except the ignore set, every `Set-Cookie` in order, exact body, ordered upstream operations. |
| `testdata/frozen-defects.json` | Registry of goldens and tests that pin current defects (see Frozen defects). |
| `scenarios_<family>_test.go` | The family's scenarios; `init()` calls `registerFamily`. |
| `fake_<family>_test.go` | Upstream fake handlers specific to the family. |
| `registry_test.go` | `registerFamily` and `scenarios()` (all scenarios, sorted by name, names unique). Shared. |
| `runner_test.go` | `Scenario`, `Request`, the runner and `TestScenarios`. Shared. |
| `fixtures_test.go` | Synthetic fixtures every family may use (user JSON, synthetic JWT, session cookies, provider outage/refusal). Shared. |
| `manifest_test.go` | The manifest and coverage assertions (see Manifest assertions) and the coverage report. Shared. |
| `capture_test.go` | Body capture and derived run values (see Capture). Shared. |
| `frozen_defects_test.go` | `TestFrozenDefectRegistry`. Shared. |
| `mutation_controls_test.go` | End-to-end negative controls: mutated servers must fail the real comparison. Shared. |
| `target_test.go` | The target contract (`Target`, `TargetKind`, `TargetFactory`), `CONTRACT_TARGET` selection, `forEachTarget`, and the in-process target. Shared. |
| `target_external_test.go`, `target_external_controls_test.go` | The external-binary target (child process per instance) and its controls (clear failures, exact environment, redaction). Shared. |
| `frozen_report_test.go`, `frozen_report_controls_test.go` | `CONTRACT_FROZEN_DEFECTS=report`: the judge, the summary table and the negative controls. Shared. |
| `route_probe_test.go`, `route_probe_controls_test.go` | Black-box route listing against any target (see Route probe). Shared. |
| `scenarios_results_share_test.go` | Device share lifecycle goldens built from step lists (see Scenario features). |
| `fake_test.go` | Upstream fake core. Records method, path, query and credential class (anon / service / user bearer), never a value. Shared. |
| `compare_test.go` | The comparer and golden format. Shared. |
| `compare_controls_test.go`, `capture_controls_test.go` | Negative controls for the comparer and for capture: status, one body byte, missing cookie attribute, missing upstream operation, any unexpected or missing or reordered header, wrong-shaped captures, and more. Keep them. Shared. |
| `write_goldens_test.go`, `write_rosters_goldens_test.go` | The only golden writers (the second one is the documented second step for the binary schematic-maker goldens). Shared. |
| `main_test.go` | Gives the whole suite a private temporary directory (see Known limits). Shared. |

Nine families, 3,964 goldens, 100 of 100 method/path pairs: `core` (1 pair), `auth` (8), `imports` (9), `planner` (13), `results` (16), `rosters` (12), `sessions` (11), `staff` (14), `teams` (16).

## What is compared

Exact status; exact body bytes (a trailing newline counts); every `Set-Cookie`
value in order with attributes; and **every other response header**, with
multi-valued headers compared value by value in order. A header the golden does
not hold must be absent from the response, so a candidate cannot add `HSTS`,
`X-Frame-Options`, `Content-Encoding`, `ETag`, `Server`, `X-Request-Id` and so
on unseen. The client never follows redirects and does not decompress.

The ignore set is explicit and lives in code (`ignoredHeaders` in
`compare_test.go`):

| Header | Why it is ignored |
|---|---|
| `Date` | Wall clock. |
| `Content-Length` | Framing only. The body is compared byte for byte, so its length is compared exactly. |
| `Connection`, `Keep-Alive` | Hop-by-hop connection management owned by the transport (the Go client already drops `Connection: close`). |

`Transfer-Encoding` never reaches the header map (the Go client consumes it). A
golden may not record an ignored header. Header names are compared in canonical
form (`ETag` is `Etag`). A header whose value is inherently variable (an
`ETag`, a `Last-Modified`) is not ignored: give it a `{{GEN:name}}` placeholder
with a rule in the scenario's allowlist, so its presence and shape are still
checked. Measured on the current server across all scenarios, it emits nothing
beyond the previously named headers, `Date` and `Content-Length`; no static
file is served by any scenario (the suite has no `frontend/dist`), so
`Last-Modified`, `ETag` and `Accept-Ranges` do not occur today.

Generated values are allowlisted per scenario. A golden holds
`{{GEN:name}}` where a value is generated; the scenario's `Rules` map says what
shape that value must have (a regexp, enforced in place so type and length
count) plus an optional check such as an expiry window. Run values such as
tokens are `{{VAR:name}}` and are substituted at compare time, so no token is
ever stored. Everything else is byte-exact.

## Goldens

Goldens are written only by `TestHelperWriteGoldens`, which is skipped unless
`CONTRACT_WRITE_GOLDENS=1`, and which always runs against the current
in-process stack, never a candidate:

    CONTRACT_WRITE_GOLDENS=1 go test -count=1 -run 'TestHelperWriteGoldens$' ./tests/contract/
    CONTRACT_WRITE_GOLDENS=1 go test -count=1 -run TestHelperWriteRostersContent ./tests/contract/   # second step: binary schematic-maker goldens

There is deliberately no `-update` flag. Its output is a proposal: read the diff
of every changed golden before committing. **Never rewrite fixtures to make a
candidate pass.** A golden changes only when the current backend's contract is
deliberately changed, with the reason in the commit message.

## Scenario features

- `Before []Step`: requests sent first over the same fake and target (status
  asserted, not frozen). `Capture` keeps a `Set-Cookie` value as a run value for
  later `{{VAR:name}}`. The golden covers the final `Request`; upstream
  operations of all steps are recorded together.
- **Capture** (`capture_test.go`): a scenario never predicts a value the server
  generates; it captures it. `Step.CaptureBody` and `Scenario.CaptureFinal` take a
  value from a JSON response body by JSON pointer (or a one-group regexp),
  validate it against a shape rule defined in code (`share-code`:
  `[A-HJ-NP-Z2-9]{6}`; `participant-id`: sixteen characters of the same
  alphabet), and expose it as `{{VAR:name}}` in later request paths, queries,
  headers and bodies and in golden expectations. `CaptureFinal` captures from the
  compared response itself (a create call's own code and ids), so the golden names
  it; a missing value is not captured and the golden then fails on the
  unsubstituted placeholder, a malformed value is reported. `Derive` computes a
  value from a captured one (`CODE_LC` from `CODE`). Planner scenarios use it for
  `CODE`, `HOST`, `P2`, `P3`; real randomness keeps rooms apart across scenarios
  and `-count=N`. A new shape goes into `captureShapes` and is reviewed.
- Lifecycles with generated values (`scenarios_results_share_test.go`): a
  `resCase` is a list of steps; `resCaseScenarios` turns step i into one
  scenario whose `Before` steps replay steps 0..i-1. Used for the device share
  create/redeem/heartbeat/close success paths, bound and unbound.
- `Env`: environment overrides for one scenario (for example
  `AUTH_RECOVERY_KEY`, or an empty `SUPABASE_URL` to model missing config).
- `UpstreamFields`: also record the JSON field names (never values) of upstream
  request bodies. Off by default so older goldens keep matching.
- `{{RUN}}` in a request is a six-digit number unique to the run in this
  process; `Request.WantBodyLen` proves exact size-limit padding.
- `IsolateClientIP`: send from a loopback address unique to the run
  (127.x.y.z, works on Linux; other systems may only route 127.0.0.1). The
  recovery rate limiter is process-global and keyed by IP and email, so these
  scenarios use it together with `{{RUN}}` in emails and never share counters
  (`-count=N` runs in one process stay independent).
- Fake handlers may call `Fake.SetVar` to expose a generated value (such as a
  grant id) as `{{VAR:name}}` in upstream queries and bodies.

## Add a family

Rule: **a family worker edits only files with its family name** (`<family>` below).
Never edit a shared file (`registry_test.go`, `runner_test.go`, `fixtures_test.go`,
`manifest_test.go`, `target_test.go`, `fake_test.go`, `compare_*`,
`write_goldens_test.go`, `testdata/manifest.json`, another family's files, or this
README). If a shared file really needs to change, ask the coordinator; put
family-only helpers in your own files.

1. Read the handlers; record the real caller kinds and error ordering.
2. Create `scenarios_<family>_test.go` with `func init() { registerFamily("<family>", <family>Scenarios) }`
   and a builder returning `[]Scenario`. Each scenario has a name unique across
   all families, `Vars` for tokens, an `Upstream` setup and `Gen`/`Rules` for any
   generated field. Register only the upstream calls the scenario expects.
3. Put upstream fake handlers specific to the family in `fake_<family>_test.go`.
4. Write goldens (they land in `testdata/golden/<family>/`) and review them:

       CONTRACT_WRITE_GOLDENS=1 go test -count=1 -run 'TestHelperWriteGoldens/<scenario-prefix>' ./tests/contract/

5. Create `testdata/covered/<family>.json`:
   `{"family": "<family>", "floor": N, "pairs": {"METHOD /template": ["scenario", ...]}}`.
   Set `floor` to the number of pairs you cover (it only goes up) and ask the
   coordinator to add the family to `reviewedFloors` in `manifest_test.go`.
6. Run the checks above and `go test -run TestCoverageReport -v`.

## Targets

A **target** is a way to obtain a running server (`target_test.go`). Scenarios
and family-local tests only see a `Target`: `BaseURL()` and `TempDir()` (the
directory the server uses for temporary files). `TargetKind.Start(t, env)` has
one contract:

- It returns a **new instance with fresh process-scoped state** (planner rooms,
  device shares, redeem/create/recovery rate limiters). Nothing is shared with
  an earlier instance, so a test never needs a "close the rooms" or "use a new
  client address" trick for correctness; those tricks (`IsolateClientIP`,
  `{{RUN}}`, closing rooms) remain harmless and keep a long-lived server
  usable.
- `env` is exactly the environment the server must see (`Fake.EnvMap()`: the
  fake's `SUPABASE_URL`, placeholder keys, then `Scenario.Env`). A key with an
  empty value is set and empty. `env["TMPDIR"]`, when present, is the server's
  temporary directory (the spill test uses it); otherwise the target picks one.
- The instance is stopped when `t` ends.

`TargetFactory` is `func(t, *Fake) Target` (it calls `Start` with the fake's
environment); `forEachTarget(t, body)` runs `body` once per selected target in
a sub-test named after it. `scenarioDiffs(t, factory, scenario)` returns every
difference between a scenario's golden and a target without failing the test;
`mutation_controls_test.go` uses it to prove that a server wrapped to differ in
one way is detected, by the right scenarios and only by them (status on one
route, a cookie without `HttpOnly`, an added header, a dropped header, one
changed body byte, an extra upstream call, a missing upstream call, a different
upstream credential class, a share code of the wrong shape; an identity wrapper
must pass). Mutants wrap an in-process handler, so they always use the
in-process target, whatever `CONTRACT_TARGET` says; so do the golden writers.

### in-process

`app.New(config.FromLookup(<env>), app.Deps{StaticDir: <missing dir>})` behind
an `httptest` server. The configuration is injected through the lookup, so the
test process environment is not mutated and an unrelated variable of the
developer's shell cannot leak in. The one process-environment read left is
`TMPDIR` (net/http's multipart spill calls `os.TempDir` per request): when a test
passes `TMPDIR`, the target uses `t.Setenv("TMPDIR", ...)` for it. `main.go`'s
own code (`PORT`, `ListenAndServe`, the `../frontend/dist/` working-directory
default) is not exercised in this mode; `external-current` covers it.

### external-current and candidate

`target_external_test.go` starts the binary as a **child process per instance**:

- environment is exactly `PATH`, `TMPDIR`, `PORT` plus the passed variables:
  nothing else is inherited (a control proves it with a leaked variable);
- `PORT` is a random bindable port below the kernel's ephemeral range
  (`/proc/sys/net/ipv4/ip_local_port_range`, from 10000; reserved ports
  skipped), so no fake upstream of any test process on the machine can hold it.
  The server ignores a failed bind and exits normally, so a process that exits
  before answering is retried with another port (up to 12 attempts, short
  back-off) and the target then fails showing every attempt's output;
- no request is sent to the port until the child is alive and proven (Linux:
  `/proc/net/tcp*` inode matched against `/proc/<pid>/fd`) to hold the
  LISTENing socket; a 200 counts only if the child is still alive and still the
  owner. Elsewhere only the alive check is possible. Two test processes can
  thus no longer probe each other's ports (they used to produce
  `unexpected upstream call: GET /api/health` in the other process);
- the working directory is `<tmp>/app/work`, so `../frontend/dist/` does not
  exist: the same "production image without a built frontend" situation as the
  in-process target (a provided dist is not supported);
- readiness is `GET /api/health` answering 200 (the only readiness signal the
  server has), then a short check that the process is still alive;
- stdout/stderr are captured (1 MiB cap) and printed to the test log only when
  the test failed, with every passed environment value (4 characters or more)
  replaced by `<redacted>`;
- cleanup kills the process and waits for it. A missing or non-executable
  binary, a `PORT` set by a scenario and an early exit fail with a clear message.

`external-current` builds `./cmd/server` once per test process into the suite's
private temporary directory; `candidate` uses `CONTRACT_TARGET_BIN`.

**Restart rule: every `Start` is a new process.** There is no reuse. It was
measured first: starting and killing a process costs about 30 ms, so the 3,900
scenarios add about two minutes, which is acceptable for an opt-in mode, and
reuse would be hard to make correct: every scenario has its own fake upstream on
its own port, so `SUPABASE_URL` differs for every scenario and no two scenarios
have an identical environment; sharing a process would need a stable upstream
front door and would give up the per-scenario fresh state (rate limiters,
share stores, the 200/minute redeem budget) that makes scenarios independent.
Within one test, requests share the instance: a scenario's `Before` steps, a
live case's steps and the many requests of a concurrency test all hit the same
process, as they should.

### Judging a candidate

    CONTRACT_TARGET=candidate CONTRACT_TARGET_BIN=/path/to/server \
      CONTRACT_FROZEN_DEFECTS=report go test -count=1 ./tests/contract/

A candidate binary must: read its configuration only from the environment
(`PORT`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
`AUTH_RECOVERY_KEY`, `SUPABASE_RECOVERY_REDIRECT_URL`, `CUSTOM_ROSTER_PEPPER`, ...;
a variable set to the empty string is "set and empty"); listen on `PORT` on the
loopback interface; answer `GET /api/health` with 200 as soon as it serves;
look for static files at `../frontend/dist/` relative to its working directory;
allow the CORS origin `http://localhost:3000`; use `TMPDIR` for temporary files
(the spill test); and keep process-scoped state (rooms, limiters) in memory of
one process. To be run against the same tests it needs nothing else.

## Frozen defects in report mode

`CONTRACT_FROZEN_DEFECTS=enforce` (default) fails on every mismatch; the
current server passes in it. With `report`, a mismatch in a **registered**
golden scenario, or at the defect assertion of a registered family-local test
(`panic-drops-connection`: the dropped connection; `temp-file-leak`: the spill
and the leftover file), is collected instead of failing, and a deterministic
table is printed after the run (and written to `CONTRACT_FROZEN_REPORT`):

    === frozen defects: mode=report, not reproduced: N ===
    CATEGORY  KIND  NAME  TARGET

sorted, with no ports or timings, so two runs diff cleanly. A registered test
that is not reproduced is skipped at that point (what follows describes the
defective flow); the planner padded-id test records the route and continues. A
mismatch in anything unregistered fails in both modes. Controls
(`frozen_report_controls_test.go`): a mutant that rewrites the leaked upstream
address (registered golden), one that turns a dropped connection into a 500
(registered test), and one that breaks an unregistered scenario; enforce fails
all three, report passes the first two and lists them and still fails the third.

## Route probe

The manifest check walks the legacy mux in-process, which an external binary
cannot offer. `TestRouteProbe` (`route_probe_test.go`) works against any target:
for each of the 100 inventory pairs it sends one unauthenticated request with
`{param}` filled by `probe-<param>`; the pair is routed unless the answer is the
static fallback's, status 404 with exactly `404 page not found\n`. 15 non-routes
(unknown paths, a verb the path lacks, extra segments, the root, a static file)
must be exactly that fallback. Some handlers legitimately answer 404 with their
own words (`shared planner session not found` for the planner `{code}` routes,
`shared device session not found` for redeem, heartbeat and close); the exact
body bytes tell them from the fallback, so none of the 100 pairs is ambiguous on
the current server. A candidate whose fallback differs in body would fail the
non-route samples, which is a contract difference too (goldens hold the exact
text).

## Manifest assertions

`manifest_test.go` fails when:

- the manifest differs from the frozen route inventory or the live router, or a
  row is malformed;
- a coverage file names a pair not in the inventory, two families claim a pair, a
  named scenario or golden does not exist or belongs to another family, or a
  golden has no scenario;
- the union of claimed pairs is not exactly the 100 pairs of the inventory;
- for a claimed pair, none of its scenarios has that method and a path matching
  its template (`{param}` matches one non-empty segment) as its compared request;
- a pair has no scenario with a 2xx/3xx golden and is not in `successExceptions`.
  The map is empty: the four device-share pairs (create, redeem, heartbeat,
  close) used to be listed because their success path needs a real room; their
  lifecycle is now golden scenarios (`res_share_*`) that capture the room id,
  host token and codes. An exception that stops being needed must be removed;
- a family's file `floor`, its number of claimed pairs and the reviewed table
  `reviewedFloors` in `manifest_test.go` do not all agree, so pairs cannot be
  dropped silently. Raising coverage means editing the claim, the floor and the
  table in one commit. A new family adds its line to `reviewedFloors` (a shared
  file: ask the coordinator).

## The production entry point

`cmd/server/main.go` composes the server through `internal/app.New` with
`app.DefaultStaticDir` and calls `ListenAndServe` on `PORT`. The in-process
target uses the same constructor with a missing static directory and httptest in
place of `PORT`/`ListenAndServe`, so a drift in `main.go` itself (port handling,
static directory, ignoring a failed bind) is invisible in that mode; the
`external-current` target runs the real binary and covers it.

## Frozen defects

`testdata/frozen-defects.json` lists the goldens and family-local tests that pin
a **current defect** of the server, not a contract anyone chose: Go library
error text sent to clients (`stdlib-text`, for example `invalid character '<'
looking for beginning of value`, `json: cannot unmarshal ...`, `unexpected EOF`),
internal upstream addresses sent to clients (`internal-address-leak`,
`Post "http://127.0.0.1:{{GEN:port}}/...": EOF`), handlers that panic and drop
the connection (`panic-drops-connection`: JSON `null` bodies, padded participant
ids, a null class row), the multipart temp-file leak (`temp-file-leak`) and the Go
client's silent retry of a dropped idempotent upstream call (`transport-retry`).

They are frozen so a port is told when it differs. A port is **not obliged** to
reproduce them: milestone 4 replaces each one deliberately, with an
owner-visible decision. A toolchain upgrade may also change the library text.
Rules: a listed golden may change only in a commit that also updates its registry
entry; a new golden that matches the known patterns must be listed or the suite
fails (`TestFrozenDefectRegistry`, which also prints the count per category). The
file is generated by a script kept in the project evidence folder and then
reviewed; edit it by hand only to keep it in step with a deliberate change.

## Known limits

- **Clock-dependent behaviour is not covered.** Nothing waits for or fakes the
  passage of time: the expiry of a planner room (24 hours), of a device share or
  of a recovery cookie is checked only as a window around the response time, never
  by letting it elapse.
- **Redeem budget and other process-scoped state.** Every instance is a new
  server, so the 200/minute device-share redeem budget, the create limiter, the
  planner rooms and the 64 room / 64 MiB device-share limits are per instance.
  The live cases that approach a limit (64 rooms, 64 MiB, 54 redeems) each get
  their own instance, so `-count=N` has no per-minute ceiling any more.
- **Suite-wide temporary directory.** `main_test.go` points `TMPDIR` at a private
  directory removed after the run, because the current server leaves one spilled
  multipart file behind for every upload over 32 MiB (a frozen defect). An external
  instance gets its own `TMPDIR` inside the test's temporary directory, so nothing
  of it outlives the test either.
- **What stays in-process whatever `CONTRACT_TARGET` says:** the golden writers
  (they must describe the current stack) and the mutant controls (they wrap an
  in-process handler; `TestExternalTarget*`, `TestFrozenDefectReportModeControls`
  and `TestRouteProbeDistinguishesRoutedFromUnrouted` are controls of the harness
  itself, not of a target).
- **Stateful family-local tests** (`TestResultsLive`, the five `TestPlanner*`,
  `TestRosters*`, `TestImports*`, `TestSessionsNullBodyAbortsConnection`,
  `TestTeams*`) run once per selected target. What `TestResultsLive` keeps are
  the cases that need many requests or a cross-request comparison: the 10-create
  rate limit, the 64-room limit, the 10 MiB package and 64 MiB session limits, the
  65 MiB request cap, and that two redemptions issue independent tokens.
- **External instances listen on all interfaces.** The server binds `:PORT`
  (it has no listen-address setting), so an external instance is reachable from
  other hosts for the few seconds it lives, on an ephemeral port. The suite only
  ever connects over loopback.
- **Fresh-process cost.** About 30 ms per instance. Measured on a shared
  12-core machine (load 5 to 11): in-process 44 s, `external-current` 159 s, `both`
  191 s, `-count=3` in-process 124 s, `-race` in-process 244 s.
- **Timing under `-race`.** The two 64 MiB create steps of
  `res_live_session_bytes_boundary` take about 15 s each under the race detector;
  the client's whole-exchange limit is 20 s, so on a loaded machine the request
  failed with `Client.Timeout exceeded while awaiting headers` while the server
  was working correctly. Those two steps (`resStep.Timeout`) have a 3 minute
  limit; nothing they assert changed.
- **A candidate that cannot run the static fallback directory** (it must serve
  404 for unknown paths when `../frontend/dist/` is missing) cannot match the
  goldens; a provided dist is not supported.
- **Library text and addresses** in about a hundred goldens are frozen defects, not
  contract (see Frozen defects).
