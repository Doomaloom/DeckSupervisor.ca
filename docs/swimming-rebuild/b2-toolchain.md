# B2.1 Go toolchain upgrade

Branch `sr/m4-b2-toolchain`, based on 0f7ba37. Scope: `backend/go.mod` (`go 1.21` to `go 1.27`) and `backend/Dockerfile` (`GO_VERSION` 1.21 to 1.27.4). No Go source, dependency or `go.sum` change. The framework is not added.

## Why 1.27

`github.com/laravel/go-framework` v0.3.0 declares `module go.laravel.com`, `go 1.27`, no `toolchain` line. Download metadata reports the repository `github.com/laravel/go-framework` at tag v0.3.0, so the import path will differ from the repository path. It requires `github.com/rs/cors v1.11.1` (ours: v1.10.1), `golang.org/x/crypto v0.59.0` (ours v0.19.0), `golang.org/x/net v0.62.0` (ours v0.21.0) and `golang.org/x/text v0.44.0` (ours v0.17.0). It does not require gorilla/mux, gota or excelize. Adding the framework will therefore raise those four modules through minimum version selection (B3 concern, not done here). No `toolchain` line was added: the `go` line already names the floor, and `GOTOOLCHAIN=auto` fetches a newer toolchain if needed.

## Commands and results (toolchain go1.27.4 linux/amd64)

| Check | go 1.21 (before) | go 1.27 (after) |
|---|---|---|
| `go build ./...` | ok | ok |
| `go vet ./...` | clean | clean (no new findings) |
| `go test -count=1 ./...` | ok, contract 30.4 s | ok, contract 28.1 s |
| `go test -count=3 ./tests/contract/...` | not run | ok (93 s); goldens unchanged |
| `go test -race -count=1 ./...` | not run on whole tree | one failure, then full pass on rerun (see below) |
| Linux binary (Dockerfile flags) | 10,887,328 bytes | 10,887,328 bytes |
| `/api/health` | 200 `{"status":"ok"}` | 200 `{"status":"ok"}`, identical headers apart from Date |

Binary hashes differ (build metadata and loop semantics), sizes equal. Linux binary built with `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -buildvcs=false -trimpath -ldflags="-s -w" ./cmd/server`; each binary was started with `env -i`, a free loopback port and a fake `SUPABASE_URL=http://127.0.0.1:1`.

Race run: the first full `-race` run failed `TestResultsLive/res_live_session_bytes_boundary` with a 28 s client timeout on `POST /api/device-shares`. The same test with `-race` and the old `go 1.21` go.mod (via `-modfile`) also fails identically (timeout under race-detector load), so it is a pre-existing timing flake, not caused by the upgrade. A full `-race ./tests/contract/` rerun after the upgrade passed (177 s). The many `http: panic serving ... assignment to entry in nil map` stack traces in race output are logged by net/http and are expected: contract scenarios send a JSON `null` body to handlers that write into a nil map; the client sees a closed connection as pinned by goldens. Nothing was changed.

Evidence is under `.swimming-worktrees/evidence/m4-b2-toolchain/`.

## DefaultGODEBUG

`go list -f '{{.DefaultGODEBUG}}' ./cmd/server`: with `go 1.21` it lists 26 settings (below); with `go 1.27` (equal to the toolchain) it is empty, so every setting takes the current toolchain default.

| Setting (old default) | Introduced | Can it affect this server |
|---|---|---|
| httplaxcontentlength=1 | 1.22 | No. Lenient HTTP/1 Content-Length parsing is now strict; only malformed requests differ. |
| httpmuxgo121=1 | 1.22 | No. Router is gorilla/mux; no `http.NewServeMux`. |
| httpservecontentkeepheaders=1 | 1.23 | Marginal. Error replies from `http.FileServer` (static frontend) now drop Content-Encoding/ETag etc. Not covered by API goldens. |
| x509negativeserial=1 | 1.23 | No. Outbound TLS to Supabase only. |
| gotestjsonbuildtext=1, cryptocustomrand=1, randseednop=0, rsa1024min=0, tlsmlkem=0, multipathtcp=0, x509usepolicies=0, x509sha256skid=0 | 1.24 | randseednop: no `math/rand` or `rand.Seed` in the server. multipathtcp: listener may use MPTCP when the kernel supports it; transparent. tlsmlkem: outbound TLS ClientHello carries a post-quantum key share; transparent unless a middlebox breaks it. Others n/a. |
| containermaxprocs=0, updatemaxprocs=0, decoratemappings=0, tlssha1=1, x509rsacrt=0, x509sslcertoverrideplatform=0 | 1.25 | containermaxprocs/updatemaxprocs: GOMAXPROCS follows the container CPU limit (Fly) and updates; performance only. Others n/a. |
| httpcookiemaxnum=0, httpservecontentmaxranges=1, tlssecpmlkem=0, urlmaxqueryparams=0, urlstrictcolons=0 | 1.26 | httpcookiemaxnum: caps cookies parsed per request (session cookies are used; only abusive clients differ). urlmaxqueryparams: caps query parameters; only abusive requests. urlstrictcolons: stricter host:port parsing, affects only a malformed `SUPABASE_URL`. Others n/a. |
| tracebacklabels, winreadlinkvolume, winsymlink | 1.2x | Windows or debug only; n/a. |

Language semantics: Go 1.22 per-iteration loop variables now apply. `go vet` found no loop-capture issues in non-test code.

## CSV table test

`go test -count=1 -run TestNormalizeExtractedSessionDayAssignsMiniSessionsFromJulyWindows -v ./tasks/`: 8 subtests pass. In a scratch copy outside the repo with `tt := tt` deleted: under `go 1.27` each subtest runs its own case (logged names and dates all different); under `go 1.21` all 8 subtests ran only the last case ("out of window remains unchanged") and still passed, a vacuous pass. So `tt := tt` was required under 1.21 and is now redundant but harmless; it was not removed.

## Separate CLI module

`backend/schematic maker/` (`module main`, `go 1.25.4`) is untouched; `go build ./...`, `go vet ./...` and `go test ./...` pass (no test files). Note its own `go 1.25.4` is unaffected by this change. Running `go build ./...` there writes a `main` binary into the directory; it was deleted.

## Docker (UNVERIFIED)

Docker is not available here, so the image build was not run. Only reading and a Docker Hub tag lookup were done: `golang:1.27.4-bookworm` exists (amd64 among others; 1.27.5-bookworm also exists). All stages, flags, the debian:bookworm-slim runtime and CA-certificate install are unchanged. The pin is the exact version tested; the previous tag floated over 1.21 patch releases.

Runtime image: the server calls `time.LoadLocation("America/Toronto")` (`handlers/app_data.go`, `customrosters/service.go`) and does not embed `time/tzdata`. The runtime stage is `debian:bookworm-slim`, which is expected to carry `/usr/share/zoneinfo` from the tzdata package, but this was not verified (and the Go zoneinfo.zip in GOROOT is not in the runtime image). CA certificates come from the apt install. None of this changed.

Verify where Docker exists: build the image, run it, `curl /api/health`, and check `TZ` lookup of America/Toronto inside the container.

## Rollback

Revert the two commits (Dockerfile tag, then go.mod). No data or file format changes.
