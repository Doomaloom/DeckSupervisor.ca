# B4: port by family, evidence

Branch `sr/m4-b4-port`, base `344f278`. Scope: the compatibility port is proven through the candidate server (`backend/cmd/candidate`) at each of the seven cumulative increments of the plan's B4 table, then with the framework owning everything; both binaries were compared in one run; the browser, links, tablet round-trip and RLS gates were run against both stacks; body limits and shutdown were measured. Nothing here changes a handler, `internal/app`, `cmd/server`, `go.mod`/`go.sum` or the frontend source. Logs are kept outside the repository in the evidence folder `m4-b4-port/` (not committed).

Result in one line: **every increment passes the full contract suite in enforce mode with zero failures, the two-binary run passes, and the browser, links, tablet round-trip and RLS gates give identical results on the legacy and the candidate stack. No difference between the stacks was found.** What was not run is listed in "Not verified".

## Family table

Families are the plan's B4 orders. Increment k means families 1..k are owned by the framework and families k+1..7 stay with the legacy router. Pairs are (method, template) registrations: 1+8+27+21+15+13+15 = 100, equal to the 100 pairs of the legacy inventory. The assignment below was made from the plan's appendix rows and `backend/internal/http/router.go`; each template belongs to exactly one family (no template is split).

### Family 1: Health, full middleware and fallback

Appendix rows 97; 1 pairs on 1 templates.

| Methods | Template |
|---|---|
| GET | `/api/health` |

### Family 2: Auth, sign-out, recovery and cookie round trips

Appendix rows 1-4, 7-10; 8 pairs on 8 templates.

| Methods | Template |
|---|---|
| POST | `/api/auth/sign-in` |
| POST | `/api/auth/sign-up` |
| GET | `/api/auth/session` |
| POST | `/api/auth/sign-out` |
| POST | `/api/auth/recovery/request` |
| POST | `/api/auth/recovery/verify` |
| GET | `/api/auth/recovery/status` |
| POST | `/api/auth/recovery/reset` |

### Family 3: Account, profile, teams, requests, sessions, invites and sharing

Appendix rows 5-6, 11-35; 27 pairs on 24 templates.

| Methods | Template |
|---|---|
| GET | `/api/account` |
| PUT | `/api/profile` |
| GET | `/api/teams/current` |
| GET, POST | `/api/request-assignments` |
| PATCH, DELETE | `/api/request-assignments/{id}` |
| GET | `/api/teams/owned` |
| GET | `/api/teams/member` |
| POST | `/api/teams` |
| PATCH | `/api/teams/{id}` |
| GET | `/api/teams/{id}/details` |
| GET | `/api/teams/{id}/members` |
| DELETE | `/api/teams/{id}/members/{userId}` |
| GET | `/api/teams/{id}/invitable-profiles` |
| POST | `/api/teams/{id}/invites` |
| POST | `/api/team-invites/{id}/accept` |
| POST | `/api/team-invites/{id}/decline` |
| POST | `/api/team-invites/{id}/revoke` |
| POST | `/api/session-shares` |
| GET | `/api/session-shares/today` |
| GET | `/api/sessions/mine` |
| POST | `/api/sessions` |
| GET | `/api/sessions/current/{id}` |
| PATCH, DELETE | `/api/sessions/{id}` |
| GET | `/api/teams/{id}/sessions` |

### Family 4: Staff entries, report cards, schematics, roster edits and print updates

Appendix rows 36-56; 21 pairs on 15 templates.

| Methods | Template |
|---|---|
| GET, POST | `/api/session-notes` |
| PATCH, DELETE | `/api/session-notes/{id}` |
| GET, POST | `/api/session-reports` |
| PATCH, DELETE | `/api/session-reports/{id}` |
| GET | `/api/report-cards/totals` |
| POST | `/api/report-cards/sync` |
| GET, PUT | `/api/schematics/{sessionId}` |
| GET | `/api/schematics` |
| POST | `/api/sessions/{sessionId}/roster-hashes` |
| GET | `/api/sessions/{sessionId}/print-updates` |
| POST | `/api/sessions/{sessionId}/print-updates/resolve` |
| GET | `/api/roster-edits` |
| POST | `/api/roster-edits/level` |
| POST, DELETE | `/api/roster-edits/student` |
| POST | `/api/roster-edits/class` |

### Family 5: Imports, XLSX/ZIP, custom rosters, instructor reads and writes

Appendix rows 57-62, 89-96; 15 pairs on 14 templates.

| Methods | Template |
|---|---|
| POST | `/api/analyzeCSV` |
| POST | `/api/session-planner/analyze` |
| POST | `/api/schematic-maker` |
| POST | `/api/custom-rosters` |
| POST | `/api/custom-rosters/resolve` |
| DELETE | `/api/custom-rosters/{id}` |
| GET | `/api/instructor/sessions` |
| GET | `/api/instructor/sessions/{sessionId}/classes` |
| GET | `/api/sessions/{sessionId}/instructors` |
| GET | `/api/sessions/{sessionId}/linkable-profiles` |
| GET | `/api/sessions/{sessionId}/device-lesson-plans` |
| GET | `/api/sessions/{sessionId}/instructor-assignments` |
| PATCH | `/api/sessions/{sessionId}/instructor-assignments/{assignmentId}` |
| GET, PUT | `/api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}` |

### Family 6: Planner lifecycle and two concurrent participants

Appendix rows 76-88; 13 pairs on 13 templates.

| Methods | Template |
|---|---|
| POST | `/api/planner-shares` |
| GET | `/api/planner-shares/{code}` |
| POST | `/api/planner-shares/{code}/join` |
| POST | `/api/planner-shares/{code}/heartbeat` |
| POST | `/api/planner-shares/{code}/leave` |
| POST | `/api/planner-shares/{code}/close` |
| POST | `/api/planner-shares/{code}/class-status` |
| POST | `/api/planner-shares/{code}/class-lanes` |
| POST | `/api/planner-shares/{code}/class-move` |
| POST | `/api/planner-shares/{code}/class-metadata` |
| POST | `/api/planner-shares/{code}/call-record` |
| POST | `/api/planner-shares/{code}/details` |
| POST | `/api/planner-shares/{code}/save-state` |

### Family 7: Device shares, then results

Appendix rows 63-66, 67-75; 15 pairs on 13 templates.

| Methods | Template |
|---|---|
| POST | `/api/device-shares` |
| POST | `/api/device-shares/redeem` |
| POST | `/api/device-shares/{id}/heartbeat` |
| POST | `/api/device-shares/{id}/close` |
| POST | `/api/device-results/upload` |
| GET | `/api/device-results` |
| GET, PUT | `/api/sessions/{sessionId}/result-identities` |
| POST | `/api/sessions/{sessionId}/result-identities/reconcile` |
| GET | `/api/sessions/{sessionId}/result-classes` |
| GET, POST | `/api/sessions/{sessionId}/results` |
| POST | `/api/sessions/{sessionId}/results/conflicts/{conflictId}/resolve` |
| GET | `/api/sessions/{sessionId}/result-grants` |
| DELETE | `/api/sessions/{sessionId}/result-grants/{grantId}` |

## CANDIDATE_LEGACY per increment

| k | Framework owns families | `CANDIDATE_LEGACY` (families k+1..7) | Owner pairs framework / legacy |
|---|---|---|---|
| 1 | 1..1 | `/api/auth/,/api/account,/api/profile,/api/teams,/api/request-assignments,/api/team-invites,/api/session-shares,/api/sessions,/api/session-notes,/api/session-reports,/api/report-cards,/api/schematics,/api/roster-edits,/api/analyzeCSV,/api/session-planner/analyze,/api/schematic-maker,/api/custom-rosters,/api/instructor/,/api/planner-shares,/api/device-shares,/api/device-results` | 1 / 99 |
| 2 | 1..2 | `/api/account,/api/profile,/api/teams,/api/request-assignments,/api/team-invites,/api/session-shares,/api/sessions,/api/session-notes,/api/session-reports,/api/report-cards,/api/schematics,/api/roster-edits,/api/analyzeCSV,/api/session-planner/analyze,/api/schematic-maker,/api/custom-rosters,/api/instructor/,/api/planner-shares,/api/device-shares,/api/device-results` | 9 / 91 |
| 3 | 1..3 | `/api/session-notes,/api/session-reports,/api/report-cards,/api/schematics,/api/roster-edits,/api/sessions/{sessionId}/roster-hashes,/api/sessions/{sessionId}/print-updates,/api/analyzeCSV,/api/session-planner/analyze,/api/schematic-maker,/api/custom-rosters,/api/instructor/,/api/sessions/{sessionId}/instructor,/api/sessions/{sessionId}/linkable-profiles,/api/sessions/{sessionId}/device-lesson-plans,/api/planner-shares,/api/device-shares,/api/device-results,/api/sessions/{sessionId}/result` | 36 / 64 |
| 4 | 1..4 | `/api/analyzeCSV,/api/session-planner/analyze,/api/schematic-maker,/api/custom-rosters,/api/instructor/,/api/sessions/{sessionId}/instructor,/api/sessions/{sessionId}/linkable-profiles,/api/sessions/{sessionId}/device-lesson-plans,/api/planner-shares,/api/device-shares,/api/device-results,/api/sessions/{sessionId}/result` | 57 / 43 |
| 5 | 1..5 | `/api/planner-shares,/api/device-shares,/api/device-results,/api/sessions/{sessionId}/result` | 72 / 28 |
| 6 | 1..6 | `/api/device-shares,/api/device-results,/api/sessions/{sessionId}/result` | 85 / 15 |
| 7 | 1..7 | `(empty)` | 100 / 0 |

Owner counts are the line `candidate: routes owned by framework=N legacy=M` that the binary logged when started directly with that value on an ephemeral port (PORT=0) and stopped again.

### Can every family be selected by plain prefixes?

Yes, for the cumulative increments, and no selector change was made. Checked by script against the router's templates (for each k the set of templates captured by the prefix list equals exactly the set of templates of families k+1..7, 100 templates counted by pair). Three things make this work and are worth knowing:

1. Because legacy always holds a suffix of the order (families k+1..7), a prefix that is too wide for one family is harmless as long as everything it captures is also legacy. `/api/sessions` (family 3: `POST /api/sessions`, `/api/sessions/mine`, `/api/sessions/current/{id}`, `/api/sessions/{id}`) also captures every `/api/sessions/{sessionId}/...` template of families 4, 5 and 7. That is right for k=1 and k=2 and would be wrong for any other grouping.
2. From k=3 on, family 3 is owned, so the session-scoped templates of families 4, 5 and 7 are listed by their suffix (`/api/sessions/{sessionId}/roster-hashes`, `.../print-updates`, `.../instructor` (captures `instructors`, `instructor-assignments` and its `{assignmentId}` form), `.../linkable-profiles`, `.../device-lesson-plans`, `.../result` (captures `result-identities`, `result-classes`, `results`, `result-grants`)). The prefix contains the brace text of the template, which the parser accepts.
3. Plain string prefixes: `/api/teams` would capture a future `/api/teams-x`, and `/api/instructor/` needs its trailing slash so that it does not capture `/api/sessions/{sessionId}/instructors` (it would not, but the slash documents the intent). A non-cumulative order (for example family 5 owned while 3 is legacy) cannot be expressed by prefixes without capturing other families' routes, because `/api/sessions` cannot then be used. If the order is ever changed, the smallest change is an exact-template list in `Options` alongside `LegacyPrefixes`, validated the same way (every entry must be a template of the inventory); it is not needed now and was not made.

## Per-increment contract runs

Command shape (each increment is a separate process, run one after another, never in parallel). `CONTRACT_TARGET_BIN` is a wrapper in a temporary directory that sets `CANDIDATE_LEGACY` and execs the candidate binary (the harness gives the child only `PATH`, `TMPDIR`, `PORT` and the scenario's variables, so the wrapper is the place to set it):

    cd backend
    go build -o "$T/candidate" ./cmd/candidate
    printf '#!/bin/sh\nCANDIDATE_LEGACY=%s exec %s "$@"\n' "'<value from the table>'" "$T/candidate" > "$T/wrap.sh"; chmod +x "$T/wrap.sh"
    CONTRACT_TARGET=candidate CONTRACT_TARGET_BIN="$T/wrap.sh" CONTRACT_FROZEN_DEFECTS=enforce go test -count=1 -v ./tests/contract/

| k | Owner counts | PASS lines | FAIL lines | SKIP | Wall time (go test) |
|---|---|---:|---:|---:|---:|
| 1 | framework=1 legacy=99 | 4141 | 0 | 2 | 231.9 s |
| 2 | framework=9 legacy=91 | 4141 | 0 | 2 | 223.1 s |
| 3 | framework=36 legacy=64 | 4141 | 0 | 2 | 213.3 s |
| 4 | framework=57 legacy=43 | 4141 | 0 | 2 | 233.9 s |
| 5 | framework=72 legacy=28 | 4141 | 0 | 2 | 200.7 s |
| 6 | framework=85 legacy=15 | 4141 | 0 | 2 | 206.0 s |
| 7 | framework=100 legacy=0 | 4141 | 0 | 2 | 211.3 s |

Each run: 3,964 scenarios plus the family-local tests and controls (64 top-level tests); the two skips are the golden writers (`TestHelperWriteGoldens`, `TestHelperWriteRostersContent`), which skip without `CONTRACT_WRITE_GOLDENS=1`. No failure of any kind and no `connection refused`, `address already in use` or `unexpected upstream call` occurred, so no rerun was needed. The word "panic" appears in the logs only for the frozen panic-drops-connection scenarios, which are expected and asserted. Run on a 12-thread Linux x86-64 host, Go 1.27.4, with nothing else of mine running.

## Two-binary comparison

    CONTRACT_TARGET=both CONTRACT_TARGET_BIN="$T/wrap_all.sh" CONTRACT_FROZEN_DEFECTS=enforce go test -count=1 -timeout 30m -v ./tests/contract/

(`wrap_all.sh` execs the candidate with no `CANDIDATE_LEGACY`, so the framework owns all 100 pairs.) Result: pass, 0 failures, 8,150 PASS lines (every scenario once on `in-process` and once on `candidate`: 7,930 scenario runs), 251.4 s. The `-timeout 30m` is only the Go test binary's overall limit: the default 10 minutes would not be exceeded at this duration, it was set for headroom and nothing inside the suite (assertions, per-step timeouts) was changed.

## End-to-end gates, legacy and candidate

The QA server (`backend/cmd/instructor-qa`) served `httpapi.NewRouter()` only, that is the legacy router with no CORS wrapper and no static fallback. It now reads `QA_STACK`: unset, empty or `legacy` keeps that; `candidate` serves the same fixture, address, provider and environment through `candidate.NewStandalone` with the framework owning every route. The server logs `instructor-qa: stack=legacy` or `instructor-qa: stack=candidate routes owned by framework=100 legacy=0` first, and `scripts/instructor-qa.sh` refuses to run the child command if that line does not match `QA_STACK` (so a run cannot silently use the other stack). Tests: `backend/cmd/instructor-qa/main_test.go` (the line per stack, equal `/api/health` bodies, unknown value rejected). Each stack line appeared exactly 3 times in the logs, once per gate.

Two things differ between the two QA servers by mounting alone and are not behaviour of the gates: the candidate adds the legacy CORS handler and mux path cleaning in front (both are identical to `internal/app`), and falls back to the static handler for unknown paths. The gates go through the Vite proxy on the same origin.

| Gate (command) | Legacy | Candidate |
|---|---|---|
| `QA_STACK=<s> bash scripts/instructor-qa.sh node frontend/scripts/browser-tests/test-instructor-browser.mjs tmp/backend-qa/instructor` | exit 0, 32 s | exit 0, 25 s |
| `QA_STACK=<s> QA_OUTPUT_DIR="$PWD/tmp/backend-qa/links" bash scripts/instructor-qa.sh node frontend/scripts/browser-tests/test-instructor-links.mjs` | exit 0, 14 s | exit 0, 15 s |
| `QA_STACK=<s> bash scripts/instructor-qa.sh bash scripts/test-results-roundtrip.sh` (tablet `TestLiveResultsRoundTrip` from the sibling checkout, read-only, backend and PostgreSQL restart, then results browser check) | exit 0, 15 s (`TestLiveResultsRoundTrip` 2.53 s) | exit 0, 8 s (`TestLiveResultsRoundTrip` 1.30 s) |
| `bash scripts/test-rls.sh` (no stack; once) | exit 0, 2 s, "RLS regression suite passed, including migration rollback." | same run |

The printed output of each gate was compared between the stacks after removing durations, the QA database path and the stack line: no difference for the browser, links and round-trip gates. The shorter durations on the candidate side of the first and third gate are warm-cache effects (the legacy run came first and built the Go and tablet test caches); they are not claimed as a speed difference. The disposable database of `test-rls.sh` that this run created in `/tmp` was removed.

## Limits: condition 10 of the B3 report

`handlers.limitBody` is merged and unwraps the writer through `Unwrap`. Question: is the candidate's raw-writer workaround (handlers get the server's original `ResponseWriter` instead of the framework's) still needed?

Answer: no, not for the handlers of this code base. Evidence (`backend/internal/candidate/limits_test.go`, new):

- `TestBodyLimitClosesTheConnectionThroughTheCandidate` posts a 70 KiB body to `/api/device-shares/redeem` (limit 64 KiB, far below the 256 KiB net/http discards to keep a connection alive) and asserts the server announces `Connection: close` (`Response.Close`), which only happens if the limit reached the real writer. This is deterministic, not a race on a reset. It passes against the legacy server (control, so the premise is checked), the candidate with the workaround (production), and the candidate with the framework writer handed to the handlers (workaround removed, via an unexported option that no build sets). A mutation check (limitBody temporarily not unwrapping, reverted) made the test fail, so it is sensitive.
- `TestLargeBodyRefusedWithoutResetThroughTheCandidate` posts a 33 MiB body to `/api/analyzeCSV` ten times against legacy and candidate in both modes: same status every time, no reset.
- The full contract runs above were made with the workaround in place (production configuration). The contract suite was not rerun with the workaround removed, because that would need a different binary; the two tests above are the evidence. The workaround is therefore redundant but harmless, and it is still the safer default for a native handler or a handler written without `limitBody` (the package test `TestBodyLimitsGoThroughLimitBody` enforces that all handlers use it). Removing it is a separate decision; this step only adds the test.

## Graceful shutdown (measurement for B5, no change made)

Method: each binary started with a fake upstream (loopback, synthetic) that answers after 4 s; one `POST /api/auth/sign-in` is in flight, `SIGTERM` is sent 1 s later, a new connection is attempted 0.3 s after, and the process exit is awaited. Three runs each (`shutdown.txt`), plus two longer cases for the candidate.

| Case | Legacy `cmd/server` | Candidate |
|---|---|---|
| In-flight request at SIGTERM (upstream 4 s) | connection closed with no response after 1.0 s, every run (3/3) | completes with its own response (HTTP 401, 10 bytes) after 4.0 s, 3/3 |
| Process exit | at once (killed by the signal, exit status -15; measured 0.3 s only because of the 0.3 s probe delay) | code 0, 3.17 to 3.27 s after the signal (waits for the request) |
| New connection after SIGTERM | refused | refused |
| In-flight request that outlives the 20 s grace (a request body that is never completed) | not applicable | connection closed with no bytes at 21.0 s; process exit code 1 at 20.04 s after the signal, logs `context deadline exceeded` |
| Upstream 25 s (handler's own 15 s upstream timeout) | not run | response completes after 15 s, exit code 0 after 14.3 s |

For B5: the candidate drains for up to 20 s. `fly.toml` in this tree sets no `kill_timeout`; if Fly's default (5 s) applies, a drain longer than that is cut by Fly, so the 20 s grace does not take effect beyond it. That default is not verified here (no Fly run), so B5 must read the deployed value. The candidate's exit code is 1 when the grace expires and 0 otherwise; the legacy server cannot report either.

## Differences found

None between the legacy and candidate stacks in the contract suite (seven increments plus the two-binary run), the browser, links and tablet round-trip gates. Observed operational differences, all known from B3 and now measured: graceful shutdown (above), a larger binary and process (B3 report), and `instructor-qa` previously had no CORS and static fallback (now added only on the candidate side of the QA switch).

## Not verified

- Docker image build and run (no Docker used). A `go build` with the Dockerfile's flags (`CGO_ENABLED=0 GOOS=linux GOARCH=amd64 -buildvcs=false -trimpath -ldflags="-s -w" ./cmd/server`) succeeds (10,961,056 bytes); the image itself, the `go mod download` cost and the runtime stage were not built.
- Fly (settings, kill timeout, health checks, machine kill deadline) and Vercel rewrites.
- Real Supabase or any hosted provider; every gate used the disposable PostgreSQL and the local fake provider with synthetic data.
- A physical tablet. The tablet check is the sibling repository's Go test against the local server.
- The plan asks to rerun the tablet, browser and RLS gates after each increment of the last family. They were run for the legacy stack and for the all-framework candidate (k=7) only, not for the six partial increments, and the browser gates were not run against a mixed-ownership candidate.
- The contract suite was not run with `-race`, and the candidate was not run under load.
- A vulnerability scan (B3 condition 8) and the other B3 conditions not about limits.

## Legacy still buildable

`go build ./cmd/server` with the release flags: ok. `go build ./...`, `go vet ./...`: ok. `gofmt -l .`: empty. `go test -count=1 ./...`: all packages ok (41 s, contract package in process 38.7 s, `internal/candidate` 22.0 s). `go.mod` and `go.sum` unchanged.

## Reproduce

All commands from the repository root of the worktree unless stated; temporary files under a private `T=$(mktemp -d)`.

| Row | Commands |
|---|---|
| Owner counts | `cd backend && go build -o "$T/candidate" ./cmd/candidate && PORT=0 CANDIDATE_LEGACY='<value>' timeout -s TERM 2 "$T/candidate"` and read the `routes owned by` line |
| Increment k | wrapper and `CONTRACT_TARGET=candidate ...` as under "Per-increment contract runs" |
| Two binaries | `CONTRACT_TARGET=both CONTRACT_TARGET_BIN=<wrapper without CANDIDATE_LEGACY> CONTRACT_FROZEN_DEFECTS=enforce go test -count=1 -timeout 30m -v ./tests/contract/` |
| Gates | `(cd frontend && npm ci)`, then the commands in the gate table with `QA_STACK=legacy` and `QA_STACK=candidate`, one at a time (they use loopback ports 18080 to 18082 and PostgreSQL socket port 55440); `bash scripts/test-rls.sh` and remove the `/tmp/cob-rls-test.*` directory it reports |
| Limits | `cd backend && go test -count=1 -run 'TestBodyLimit|TestLargeBody' -v ./internal/candidate/` |
| Shutdown | start `$T/candidate` and the `cmd/server` binary with `PORT=<free>` and `SUPABASE_URL` pointing at a local fake that answers after 4 s; send one `POST /api/auth/sign-in`, then `SIGTERM` after 1 s; for the grace case send request headers with a `Content-Length` larger than the bytes written, to `/api/analyzeCSV` |
| Legacy build | `cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -buildvcs=false -trimpath -ldflags="-s -w" -o "$T/server" ./cmd/server && go build ./... && go vet ./... && gofmt -l . && go test -count=1 ./...` |
