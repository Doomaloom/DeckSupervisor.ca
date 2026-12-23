# HTTP contract tests

The suite drives the same session and origin checks as the application. It
starts a local HTTP server and synthetic providers. No deployed database,
provider account or live credentials are needed.

## Run the checks

Run these commands from `backend/`. The default server runs in the test process.

```bash
go test -count=1 ./tests/contract
go test -count=1 -run '^Test(RouteProbe|UntrustedOrigin|ResultsCredential|Planner)' ./tests/contract
```

To check the two standalone HTTP dispatchers, build the candidate and select
the targets. Both use the same handlers and access rules.

```bash
go build -o ./candidate-check ./cmd/candidate
CONTRACT_TARGET=external-current,candidate CONTRACT_TARGET_BIN="$PWD/candidate-check" \
  go test -count=1 -run '^Test(RouteProbe|UntrustedOrigin)' ./tests/contract
```

`CONTRACT_TARGET` accepts `in-process`, `external-current` (builds `cmd/server`),
`candidate` (requires `CONTRACT_TARGET_BIN`) or a comma-separated list.
`both` runs in-process plus the supplied binary, defaulting to `cmd/server`
when no binary is supplied. The external tests launch fresh processes on
loopback, so replaying the entire suite against them takes longer.

## Which check to read

- [Route probes](route_probe_test.go) exercise the 180 method and path pairs in
  the [active inventory](../../internal/http/testdata/routes.txt). They check
  [recorded responses](testdata/guarded-routes.json), unknown paths and verbs,
  and rejection of writes from an untrusted origin. Some retired routes
  deliberately return 404 or 501.
- [Scenario replay](runner_test.go) runs 3,964 recorded client scenarios from
  the original 100-route [inventory](testdata/historical-routes.txt). This
  smaller inventory keeps the historical coverage claims reproducible.
- [Signed-in fixtures](guarded_client_test.go) give each account its own
  cookies. Use them to exercise real handler behavior after authentication.
  Examples include [planner concurrency](scenarios_planner_concurrency_test.go),
  [roster edits and uploads](fixtures_rosters_test.go), [large imports](scenarios_imports_local_test.go)
  and [result access](results_access_test.go).
- [Mutation controls](mutation_controls_test.go) deliberately change a response
  to verify that the comparison catches the difference.

## How expectations work

Before consolidation, commit `32533a028f79d5f679fe668892e408e9e8539855`
served the guarded API with `DATA_VERSION=2`. Its responses are the reference
for the active server. The [expectation lookup](guarded_responses_test.go)
uses an original snapshot whenever the response stayed the same. It groups
identical changed responses in [guarded-responses.json](testdata/guarded-responses.json)
so a common rejection has one definition.

For example, an old client may request a share and then read it using the
returned ID. If the server denies the creation, the test checks that first
response and all provider calls. There is no ID for the read. Signed-in
tests separately cover the successful workflows.

[Comparison](compare_test.go) checks status, body bytes, ordered cookies,
response headers and recorded provider operations. The transport owns
`Date`, `Content-Length`, `Connection` and `Keep-Alive`. Generated values are
matched against explicit rules. A missing snapshot or unexpected difference
fails the test. Review the request and expected behavior together when
changing an endpoint.

## Replaying the historical contract

From the repository root, use a checkout that has the pinned commit in its
local Git history.

```bash
bash scripts/test-frozen-contract.sh
CONTRACT_FROZEN_DEFECTS=report bash scripts/test-frozen-contract.sh
```

The [script](../../../scripts/test-frozen-contract.sh) extracts that revision's
server, tests and fixtures into a temporary directory and removes it on exit.
The [defect registry](testdata/frozen-defects.json) documents behavior of that
revision. The current tests keep those snapshots read-only and check the
corresponding fixes independently.
