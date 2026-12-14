# HTTP contract runner (B1)

Black-box contract tests for the Go backend. Scenarios talk to a server over
real HTTP (`httptest.NewServer`, ephemeral loopback port). Upstream Supabase
Auth and PostgREST are deterministic fakes that record every call and fail the
test on any call nobody expected. The frozen route inventory lives in
`../../internal/http/testdata/routes.txt` and is guarded by
`../../internal/http/route_inventory_test.go`.

Coverage: **3 of 100** method/path pairs covered
(`GET /api/health`, `GET /api/auth/session`, `POST /api/auth/sign-out`).
Keep this number equal to `TestManifestCoverageCount`.

## Run

From `backend/`:

    go test -count=1 ./tests/contract/...
    go test -count=2 ./tests/contract/...        # determinism
    go test -race -count=1 ./tests/contract/... ./internal/http/...

No network, no ports other than ephemeral loopback ports, no real Supabase.

## Layout

| File | Purpose |
|---|---|
| `testdata/manifest.json` | One row per pair: template, concrete path, caller, body mode, `covered`/`pending`, scenario. Caller `unknown` means not verified from handler code. |
| `manifest_test.go` | Fails if the manifest's pair set differs from the frozen inventory or the live router, or if `covered` rows and scenarios disagree. |
| `target_test.go` | `Target` interface and `TargetFactory`. Default target is the production-shaped handler in-process. |
| `fake_test.go` | Upstream fake. Records method, path, query and credential class (anon / service / user bearer), never a value. |
| `compare_test.go` | The comparer and golden format. |
| `compare_controls_test.go` | Negative controls: status, one body byte, missing cookie attribute, missing upstream operation, and more. Keep them. |
| `scenarios_test.go` | The scenario list and runner. |
| `write_goldens_test.go` | The only golden writer. |
| `testdata/golden/<scenario>.json` | Expected status, named headers, every `Set-Cookie` in order, exact body, ordered upstream operations. |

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

## Add a family

1. Read the handlers; record the real caller kinds and error ordering.
2. Add scenarios (success, denial, malformed, unavailable, stale where they
   apply) to `scenarios_test.go`, each with a unique `Name`, the `Pairs` it fully
   covers, `Vars` for tokens, an `Upstream` setup, and `Gen`/`Rules` for any
   generated field. Register only the upstream calls the scenario expects.
3. Write goldens with the helper above; review them.
4. In `manifest.json` set `status` to `covered` and `scenario` to the name for
   each covered pair. Update the count in `TestManifestCoverageCount` and here.
5. Run the checks above.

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
