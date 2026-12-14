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
| `target_test.go` | `Target` interface and `TargetFactory`. Default target is the production-shaped handler in-process. Shared. |
| `fake_test.go` | Upstream fake core. Records method, path, query and credential class (anon / service / user bearer), never a value. Shared. |
| `compare_test.go` | The comparer and golden format. Shared. |
| `compare_controls_test.go`, `capture_controls_test.go` | Negative controls for the comparer and for capture: status, one body byte, missing cookie attribute, missing upstream operation, any unexpected or missing or reordered header, wrong-shaped captures, and more. Keep them. Shared. |
| `write_goldens_test.go`, `write_rosters_goldens_test.go` | The only golden writers (the second one is the documented second step for the binary schematic-maker goldens). Shared. |
| `main_test.go` | Gives the whole suite a private temporary directory (see Known limits). Shared. |

Nine families, 3,933 goldens, 100 of 100 method/path pairs: `core` (1 pair), `auth` (8), `imports` (9), `planner` (13), `results` (16), `rosters` (12), `sessions` (11), `staff` (14), `teams` (16).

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

`targetFactories()` lists the stacks. Today only `StartCurrentTarget`. A
candidate adds a factory that starts it against the same `Fake` (see
`Fake.Env` for the environment variable names it must honour) and the same
scenarios and goldens run unchanged.

`scenarioDiffs(t, factory, scenario)` returns every difference between a
scenario's golden and any target without failing the test; `mutation_controls_test.go`
uses it to prove that a server wrapped to differ in one way is detected, by the
right scenarios and only by them (status on one route, a cookie without
`HttpOnly`, an added header, a dropped header, one changed body byte, an extra
upstream call, a missing upstream call, a different upstream credential class, a
share code of the wrong shape; an identity wrapper must pass).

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
  The exceptions are the four device-share pairs (create, redeem, heartbeat,
  close), whose success path needs a real room and is covered by the stateful
  `TestResultsLive`; an exception that stops being needed must be removed;
- a family's file `floor`, its number of claimed pairs and the reviewed table
  `reviewedFloors` in `manifest_test.go` do not all agree, so pairs cannot be
  dropped silently. Raising coverage means editing the claim, the floor and the
  table in one commit. A new family adds its line to `reviewedFloors` (a shared
  file: ask the coordinator).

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

## Known limits

- **Clock-dependent behaviour is not covered.** Nothing waits for or fakes the
  passage of time: the expiry of a planner room (24 hours), of a device share or
  of a recovery cookie is checked only as a window around the response time, never
  by letting it elapse.
- **Redeem budget.** The device-share redeem limiter allows 200 redeems per
  minute per process and the live cases use about 54 of them per run, so at most
  three repeats (`-count=3`) fit in one process per minute. A fourth in the same
  minute can hit the limiter.
- **Suite-wide temporary directory.** `main_test.go` points `TMPDIR` at a private
  directory removed after the run, because the current server leaves one spilled
  multipart file behind for every upload over 32 MiB (a frozen defect).
- **Stateful family-local tests still call the in-process target directly**
  (`StartCurrentTarget`), not the target list, so they never run against a
  candidate: `TestResultsLive` (through `runResultsCase`);
  `TestPlannerConcurrentWritersOnSameClass`, `TestPlannerConcurrentJoinLeaveAndClose`,
  `TestPlannerPaddedParticipantIDDropsConnection`, `TestPlannerNoRateLimitsOrCreationLimits`,
  `TestPlannerLargeSnapshotIsAcceptedAndEchoed`; `TestRostersDecodedContentControls`,
  `TestRostersSchematicMakerSpillsToDisk`, `TestRostersJSONNullBodyAbortsConnection`;
  `TestImportsLargeGeneratedUploads`, `TestImportsResolveStudentIdsOrderInsensitive`,
  `TestImportsClassesNullRowAbortsConnection`, `TestImportsPlanPutLargestValidBody`,
  `TestImportsCustomRosterSaveWithManyNames`; `TestSessionsNullBodyAbortsConnection`;
  `TestTeamsCurrentOrderInsensitive`, `TestTeamsCreateJSONNullBodyAbortsConnection`.
  A follow-up routes them through the target list and adds an external-binary
  target after a pending refactor merges.
- **Process-global state.** The planner and device-share services keep rooms in
  process memory and the recovery rate limiter is process-global; scenarios stay
  independent through real randomness, `{{RUN}}` and `IsolateClientIP`. An
  external-binary target will need the same isolation or a fresh process.
- **Environment reached by the in-process stack.** `TestRostersSchematicMakerSpillsToDisk`
  sets `TMPDIR` for the handler (read on every request); an external binary would
  need the variable at start.
- **Library text and addresses** in about a hundred goldens are frozen defects, not
  contract (see Frozen defects).
