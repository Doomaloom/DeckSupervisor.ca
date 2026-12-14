# HTTP contract runner (B1)

Black-box contract tests for the Go backend. Scenarios talk to a server over
real HTTP (`httptest.NewServer`, ephemeral loopback port). Upstream Supabase
Auth and PostgREST are deterministic fakes that record every call and fail the
test on any call nobody expected. The frozen route inventory lives in
`../../internal/http/testdata/routes.txt` and is guarded by
`../../internal/http/route_inventory_test.go`.

Coverage: run `go test -run TestCoverageReport -v` (it prints the covered count per
family and in total; no number is kept by hand).

## Run

From `backend/`:

    go test -count=1 ./tests/contract/...
    go test -count=2 ./tests/contract/...        # determinism
    go test -race -count=1 ./tests/contract/... ./internal/http/...

No network, no ports other than ephemeral loopback ports, no real Supabase.

## Layout

| File | Purpose |
|---|---|
| `testdata/manifest.json` | The frozen list of all 100 pairs: template, concrete path, caller, body mode, notes. No coverage status. Nobody edits it unless the route inventory itself changes. |
| `testdata/covered/<family>.json` | One file per family: `floor` (pairs it must cover at least; only goes up) and `pairs` (`"METHOD template"` to the scenario names that cover it). |
| `testdata/golden/<family>/<scenario>.json` | Expected status, named headers, every `Set-Cookie` in order, exact body, ordered upstream operations. |
| `scenarios_<family>_test.go` | The family's scenarios; `init()` calls `registerFamily`. |
| `fake_<family>_test.go` | Upstream fake handlers specific to the family. |
| `registry_test.go` | `registerFamily` and `scenarios()` (all scenarios, sorted by name, names unique). Shared. |
| `runner_test.go` | `Scenario`, `Request`, the runner and `TestScenarios`. Shared. |
| `fixtures_test.go` | Synthetic fixtures every family may use (user JSON, synthetic JWT, session cookies, provider outage/refusal). Shared. |
| `manifest_test.go` | Fails if the manifest differs from the frozen inventory or the live router, if a coverage file names a pair not in the inventory, if two families claim a pair, if a claimed scenario or golden does not exist or belongs to another family, if a family is below its floor, or if a golden has no scenario. Prints the coverage report. Shared. |
| `target_test.go` | `Target` interface and `TargetFactory`. Default target is the production-shaped handler in-process. Shared. |
| `fake_test.go` | Upstream fake core. Records method, path, query and credential class (anon / service / user bearer), never a value. Shared. |
| `compare_test.go` | The comparer and golden format. Shared. |
| `compare_controls_test.go` | Negative controls: status, one body byte, missing cookie attribute, missing upstream operation, and more. Keep them. Shared. |
| `write_goldens_test.go` | The only golden writer. Shared. |

Families today: `core` (`scenarios_core_test.go`) and `auth` (`scenarios_auth_test.go`).

## What is compared

Exact status; exact body bytes (a trailing newline counts); every `Set-Cookie`
value in order with attributes; and the named headers `Content-Type` (with
charset), `Cache-Control`, `Content-Disposition`, `Location`, `Vary`, `Allow`,
`X-Content-Type-Options` and the `Access-Control-*` family. A named header that
is absent in the golden must be absent in the response. `Date` and
`Content-Length` are not compared. The client never follows redirects.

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

    CONTRACT_WRITE_GOLDENS=1 go test -count=1 -run TestHelperWriteGoldens ./tests/contract/

There is deliberately no `-update` flag. Its output is a proposal: read the diff
of every changed golden before committing. **Never rewrite fixtures to make a
candidate pass.** A golden changes only when the current backend's contract is
deliberately changed, with the reason in the commit message.

## Scenario features

- `Before []Step`: requests sent first over the same fake and target (status
  asserted, not frozen). `Capture` keeps a `Set-Cookie` value as a run value for
  later `{{VAR:name}}`. The golden covers the final `Request`; upstream
  operations of all steps are recorded together.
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
   Raise `floor` to the number of pairs you cover; it only goes up.
6. Run the checks above and `go test -run TestCoverageReport -v`.

## Targets

`targetFactories()` lists the stacks. Today only `StartCurrentTarget`. A
candidate adds a factory that starts it against the same `Fake` (see
`Fake.Env` for the environment variable names it must honour) and the same
scenarios and goldens run unchanged.

## Known gap: the production entry point

`cmd/server/main.go` has no constructor, so `ProductionShapedHandler` copies its
composition (router, static `FileServer` fallback on `/`, `rs/cors` with the
same options). Differences: the static directory is a parameter (main hard-codes
`../frontend/dist/` relative to its working directory; the suite uses a missing
directory, like a production image without `frontend/dist`), and `PORT` /
`ListenAndServe` are replaced by httptest. A drift in `main.go` is not detected
until a constructor (for example `httpapi.NewServer(staticDir)`) is extracted
and both `main.go` and this package call it.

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
