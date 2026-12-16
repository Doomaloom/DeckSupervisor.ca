# B5: local rehearsal of release, rollback and shutdown

Branch `sr/m4-b5-rehearsal`, base `6f37731`. This is the local part of plan step B5 only. Nothing was deployed, pushed, uploaded or contacted: the fake provider and PostgreSQL of `scripts/instructor-qa.sh` serve synthetic data on loopback, and every process gets a synthetic environment built by the driver (no `.env`, no host secret is read). No handler, `internal/**`, `cmd/*`, `go.mod`/`go.sum`, `backend/Dockerfile`, `fly.toml`, `scripts/deploy-fly.sh`, `frontend/vercel.json`, existing script or test was changed. Logs of the final runs are in the evidence folder `m4-b5-rehearsal/` (outside the repository, not committed).

Result in one line: **three consecutive full runs of `bash scripts/release-rehearsal.sh` pass with 0 FAIL (the first with the three end-to-end gates on both stacks, the other two with `--no-gates`).** The candidate and the legacy binary differ in the ways listed under Findings; none is a defect of the swap or the rollback. What is not covered is listed under NOT-RUN and "Not covered".

## What is in the rehearsal

| File | Role |
|---|---|
| `scripts/release-rehearsal.sh` | The one command. Builds, runs the local rehearsal inside `scripts/instructor-qa.sh` (reused: disposable PostgreSQL, fake provider on 127.0.0.1:18081), runs the gates, runs the image step, prints PASS / FAIL / NOT-RUN / INFO, exits 1 on any FAIL. Options: `--no-gates`, `--no-images`, `--keep-logs DIR`. Gates are on by default. |
| `backend/rehearsal/release/drive.py` | Python 3 standard library only. Starts and stops the binaries, the synthetic flows, the measurements, the drills. Contains two clearly marked test-only helpers: a transparent forwarding proxy between the binaries and the fake provider (used to hold one write open for a chosen time) and the same proxy class used as a fault injector in front of a binary for the drills. No new fake provider was written. |
| `backend/rehearsal/release/metrics/main.go` | Test-only sampler that builds the legacy stack in process and prints `Metrics()` before and after a batch (the metrics have no HTTP route). |
| `backend/Dockerfile.candidate` | `backend/Dockerfile` with exactly one line changed (`./cmd/server` to `./cmd/candidate`; the output name `/out/server`, `CMD` and everything else are identical). |

How the swap is arranged: both binaries run with the same working directory, the same port and the same seven synthetic variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_RECOVERY_KEY`, `SUPABASE_RECOVERY_REDIRECT_URL`, `CUSTOM_ROSTER_PEPPER`, `PORT`); `SUPABASE_URL` points at the transparent test proxy. The candidate gets no `CANDIDATE_LEGACY`, so the framework owns all 100 pairs. "Previous configuration" is the saved copy of that environment; the rollback asserts the copy is identical before it starts the old binary.

## What the existing deployment files configure (read only, not run)

| File | What it says |
|---|---|
| `backend/Dockerfile` | Builder `golang:1.27.4-bookworm`; `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -buildvcs=false -trimpath -ldflags="-s -w" -o /out/server ./cmd/server`; runtime `debian:bookworm-slim` plus `ca-certificates`; `EXPOSE 8080`; `CMD ["/app/server"]` (exec form, so the server is PID 1 of the container). The image contains no `frontend/dist`. |
| `fly.toml` | App `decksupervisor`, region `yyz`, build from `backend/Dockerfile`, `internal_port = 8080`, `force_https`, `auto_stop_machines = 'suspend'`, `min_machines_running = 0`, request concurrency soft 8 / hard 12, one HTTP check `GET /api/health` every 30 s (timeout 5 s, grace 10 s), VM shared-cpu-1x 1 GB. **No `kill_signal` and no `kill_timeout`** (asserted by the script: lines 4.4). |
| `scripts/deploy-fly.sh` | Needs `fly`; `fly config validate` then `fly deploy --app decksupervisor --config fly.toml --ha=false` then `fly scale count 1`. `APP_NAME` defaults to `decksupervisor`, i.e. the production app, and can be overridden. It builds whatever `fly.toml` names, which is `backend/Dockerfile`, i.e. `./cmd/server`: **deploying the candidate needs a different Dockerfile reference (for example `Dockerfile.candidate`) and a conscious decision, it is not what the script does today.** |
| `frontend/vercel.json` | `/api/(.*)` with host `test.decksupervisor.ca` goes to `https://decksupervisor-develop.fly.dev/api/$1`; every other `/api/(.*)` goes to `https://decksupervisor.fly.dev/api/$1`; everything else is the SPA `index.html`. |

## Results of the final runs

Runs: 2026-12-14, tree `7d14527` (tip at the time of the runs), Go 1.27.4, podman 6.2.1 rootless, Linux x86-64. Run 1 was the default (gates on); runs 2 and 3 used `--no-gates`. All three exited 0 with no FAIL line (53 PASS lines without gates, 59 with).

| Step | Result | Detail |
|---|---|---|
| 1 Build both binaries, twice, release flags | PASS | `cmd/server` 10,961,056 B, sha256 `db0c0fad...55c4`; `cmd/candidate` 36,970,656 B, sha256 `f71591b9...87f6c` (same hashes in all three runs); both builds of each were byte-identical. |
| 2 Release (legacy to candidate) | PASS (2.1 to 2.12) | Health 200 on both; durable lesson plan and schematic written by legacy are read back through the candidate; legacy cookies accepted (session, account, instructor session; nothing cleared); planner room and device-share code lost as documented (below); new room and share created and used. |
| 3 Rollback (candidate to legacy, previous config) | PASS (3.1 to 3.12) | Durable work done on the candidate is present and the earlier work unchanged; cookies from both binaries valid on the restored legacy binary; volatile state lost again; new room created. Four uncertain-write cases reconciled by reading. |
| 4 Shutdown | PASS (4.1 to 4.4), NOT-RUN 4.5 | See measurements. |
| 5 Stop-condition drills | PASS (5.1 to 5.4, each with its rollback line) | See below. |
| 6 Gates (run 1 only) | PASS, 6 of 6 | candidate: browser 13 s, links 13 s, tablet round trip 8 s; legacy: browser 12 s, links 13 s, tablet round trip 8 s; run serially through `QA_STACK`. |
| 7 Images (podman) | PASS | Both images built from the unchanged Dockerfile and the candidate Dockerfile, run on a loopback ephemeral port, `/api/health` `{"status":"ok"}`, SIGTERM timed; all removed afterwards. |
| 8 Metrics sample | PASS (legacy), NOT-RUN (candidate) | See "Monitoring signals". |

### Measurements (from `rehearsal-result.json` of the runs; the timing varies by milliseconds between runs)

| Measurement | Value |
|---|---|
| Swap legacy to candidate: SIGTERM to legacy exit | 3 ms (killed by the signal, status -15) |
| Candidate start to first healthy answer | 16 to 32 ms |
| Window in which connections were refused (probe every 2 ms) | 15 to 33 ms, 7 to 13 refused probes |
| Rollback candidate to legacy: candidate exit | 3 to 15 ms (exit 0) |
| Rollback: SIGTERM to first healthy answer of the restored legacy | 9 to 29 ms, refused window 8 to 29 ms |
| Legacy, SIGTERM with a 4 s sign-in in flight (3 runs) | no response, connection closed at once; exit status -15 at about 0.3 s (the probe delay); new connections refused |
| Candidate, same case (3 runs) | the request completes with its own response (HTTP 200) 3.0 s after the signal; exit code 0 after 3.2 s; new connections refused |
| Image, SIGTERM to PID 1 of the container | legacy: exit 143 after 0.11 s; candidate: exit 0 after 0.10 s (idle containers) |
| Image sizes | legacy 98,486,121 to 98,486,123 B, candidate 124,495,722 B (the image digests differ in every build, see findings) |

The values for requests in flight are the same method as `b4-port-by-family.md` (a fake upstream held open, SIGTERM 1 s into the request, a probe 0.3 s later), with the provider call held by the test proxy for 4 s.

### Uncertain writes (section 3.9 to 3.12)

The only write this API makes idempotent and that the fixture can serve is the lesson-plan write `PUT /api/instructor/sessions/{session}/classes/{class}/plans/{week}`: it is an upsert keyed on (session, class, week). The write is held by the test proxy for 3 s, 0.7 s after the request is sent the process is stopped, then the previous binary is started and the write is reconciled by reading first.

| Case | What the client saw | Committed? | Reconciliation |
|---|---|---|---|
| C: candidate, SIGTERM, response held (graceful drain) | HTTP 200 after 3.0 s; process exit 0 after 2.7 s | yes | read shows it; nothing sent again |
| A: candidate, SIGKILL after the provider committed | connection closed with no response after 0.7 s | yes | read shows it; nothing sent again |
| B: candidate, SIGKILL before the write reached the provider (the proxy drops a request whose caller is gone) | connection closed with no response after 0.7 s | no | read shows it absent; the keyed PUT is applied once; a read confirms; a second identical PUT leaves the stored plan identical apart from its `updated_at` stamp |
| D: legacy, SIGTERM after the provider committed (the legacy side of a release swap) | connection closed with no response after 0.7 s | yes | read shows it; nothing sent again |

The client sees the same thing in A, B and D: a closed connection. Only a read tells them apart. That is the reconcile-by-reading rule of B5; blind replay is exactly what this API could only tolerate for the keyed PUT. Other writes (creating sessions, notes, reports, teams, invites, planner or device shares) were not exercised and no operation id was verified for them here; the B2 register says results writes use stable operation ids. For those the reconcile step must be done by reading the listing and comparing, and a replay must not be assumed safe.

### Volatile state (sections 2.10 and 3.6)

After a process replacement in either direction, for a planner room created before it: `GET /api/planner-shares/{code}`, `POST .../heartbeat` and `POST .../join` all answer 404 with the body `shared planner session not found`. For a device-share code: `POST /api/device-shares/redeem` and the host heartbeat answer 404 with the body `shared device session not found`. Both are the same on both binaries. New rooms and shares can be created and used immediately. The plan's statement that rollback cannot restore rooms is therefore the observed behaviour; the quiet-window announcement is needed for users because the response is a plain 404 that the SPA must turn into "room lost, rejoin or work locally" (not checked here).

### Stop-condition drills (section 5)

`stop_checks` is one function used four ways: before the swap, after the swap (positive control: clean on the real candidate), after the rollback, and in the drills. It checks `/api/health`, anonymous 401s (`GET /api/account`, `POST /api/device-shares`), a wrong password is 401, valid sessions are accepted, no response to a valid session read clears a cookie, instructor A writing instructor B's class is 403, and sign-in works. A drill passes when the fault is detected, the release stops, the previous binary and the saved previous configuration are restarted, and the same checks plus a write and read are clean again.

| Drill | Fault | Detected as | Detect to restored |
|---|---|---|---|
| 5.1 | candidate started with an invalid required setting (`CANDIDATE_LEGACY=not-a-path`) | health never answers; the process exited 1 with `legacy prefix "not-a-path": must start with "/"` | 0.16 s |
| 5.2 | candidate started with an unreachable `SUPABASE_URL` | `/api/health` still 200; sign-in does not return 200 (it returns 401, "Sign-in service is unavailable right now") | 0.17 s |
| 5.3 | test-only fault injector in front of a healthy candidate turns an anonymous 401 into 200 | "unexpected authorization result: anonymous GET /api/account -> 200" | 0.76 s |
| 5.4 | test-only fault injector adds a clearing `Set-Cookie` to a valid session read | "cookie clearing on a request that must not clear it" | 0.76 s |

Drills 5.3 and 5.4 are injected faults, not behaviour of the candidate: the real candidate is clean in the same checks (2.11).

Stop conditions of B5 not simulated: missing receipt (no receipt flow was driven), tablet incompatibility (covered only by the tablet round-trip gate, which passes on both stacks), and a breached agreed limit (no limits have been agreed).

## Monitoring signals

B5 names: route-template status counts, successful tablet flows, receipt rejection reasons by category, auth outages, cold start, memory and latency.

| Signal | Exists locally? |
|---|---|
| Route-template status counts | Yes for the legacy stack only: `app.App.Metrics()`, in memory, no HTTP route (see `b2-lifecycle-and-metrics.md`). **Not for the candidate:** `internal/candidate` has no `Metrics()` and no request-metrics layer (`app.New` wires it, `candidate.NewStandalone` does not), so after the swap the same counts do not exist. |
| Successful tablet flows | The tablet round-trip gate (a test, not a production signal). |
| Receipt rejection by category, cold start, memory, latency | Latency histograms and the in-flight gauge exist inside `Metrics()` (legacy). Nothing for receipts, cold start or memory. Not measured here. |
| Auth outage | Visible as the sign-in response (drill 5.2); no counter. |

Sample from the legacy stack in process (`Metrics()` before and after a second batch of synthetic requests; labels are templates, never paths, ids or codes; the last line is the program's own check that no raw path, id or share code appears in a label):

    method route template                                     status before  after
    GET    /                                                  404      0      2
    GET    /api/account                                       401      1      2
    GET    /api/health                                        200      5      8
    POST   /api/auth/sign-in                                  200      1      1
    POST   /api/auth/sign-in                                  401      0      1
    POST   /api/planner-shares/{code}/join                    404      0      1
    raw paths, ids or share codes in any label: false

(`GET /` 404 counts the unknown paths: the static fallback labels them `/`.) The sample is from an in-process app driven by the same shape of traffic, not from the running binaries.

## Findings

Each is a difference between the binaries, or from the plan, or an operational fact the rehearsal exposed. None is fixed here.

1. **The candidate has no request metrics.** Plan B5 asks to observe route-template status counts; for the candidate binary they do not exist. Either the candidate must gain the layer before it is released, or the observation must come from somewhere else (proxy or Fly metrics, not verified here).
2. **`/api/health` is liveness only.** With an unreachable provider setting, health stays 200 and the failure shows only in sign-in (drill 5.2). A release gate must include the synthetic flow, not only health. The Fly check, which only calls `/api/health`, would not catch it either.
3. **A provider outage on sign-in answers 401** ("Sign-in service is unavailable right now. Try again"), not 503. It is the contract, but it looks like the "unexpected authorization result" stop condition; the operator must read the body before deciding.
4. **Shutdown differs by design (known from B3/B4, measured again):** legacy dies at once and cuts requests in flight; the candidate drains up to 20 s and exits 0. Whether the drain is useful depends on Fly's kill timeout, which is not verified (NOT-RUN 4.5; the B2 register says the Fly default is 5 s). A write in flight at a legacy stop is the uncertain-write case D.
5. **Both binaries listen on every interface** (`:PORT`), and the legacy binary reports a bind failure with silence and exit status 0 (B2 items 3 and 5). The rehearsal had to check that the port was free before starting a binary, because a legacy process that failed to bind would have looked like a healthy start while another process answered. The release procedure should confirm that the new process (not the old one) answers.
6. **Sessions are not signed by the server.** The two session cookies hold the provider's access and refresh tokens, so swapping binaries cannot invalidate them if `SUPABASE_URL` and the keys are the same; this is why both directions work. The only server-side secret that binds a cookie to a configuration is `AUTH_RECOVERY_KEY` (seals the recovery cookie); the fake provider has no recovery endpoints, so the recovery cookie across a swap was **not** exercised (NOT-RUN below). If the key differs between old and new configuration, a recovery in progress breaks.
7. **Image digests are not reproducible although the binaries are.** The binaries have identical hashes build to build; the image digests differ in every build (final runs, legacy image: `sha256:f3db2287...`, `sha256:08b31571...`, `sha256:7f4797be...`), so the digest to record before a real deploy is the one in the registry or on the deployed machine, not one recomputed from source.
8. **Image sizes and process size:** legacy image 98.5 MB, candidate 124.5 MB (+26 MB, the binary difference); B3 measured +17 MB RSS.
9. **PID 1 handling is the same in the container as outside:** with exec-form `CMD`, SIGTERM stops both images in about 0.1 s when idle (legacy exit 143, candidate exit 0), because Go installs signal handlers. This is `podman`, not Fly's init; Fly's behaviour is not verified.
10. **A replayed keyed PUT changes only `updated_at`.** Lesson plans are idempotent in content, not in the timestamp.
11. **`scripts/deploy-fly.sh` defaults to the production app name** and builds `backend/Dockerfile`; there is no path in the existing script to deploy the candidate to a different app, or to the develop app, except by `APP_NAME` and a different `fly.toml`/Dockerfile reference. That is a release-plan decision, not a script defect.
12. **Environment hygiene of the frontend gates:** `frontend/node_modules` is absent in a fresh worktree; the gates need `npm ci` first (the script prints NOT-RUN rather than failing if it is missing). `npm ci --offline` worked from the local cache.

## NOT-RUN items and what is not covered

| Item | Reason |
|---|---|
| 4.5 Fly kill signal and timeout | `fly.toml` sets neither; the Fly default is **not verified here** and must be read from the deployed app. Nothing in this rehearsal contacts Fly. |
| Metrics for the candidate | No accessor exists (finding 1). |
| Docker (daemon) | `docker info`: permission denied on `/var/run/docker.sock` for this user; no sudo used, nothing installed. The image step used rootless `podman` instead (images built from the unchanged `backend/Dockerfile` and `backend/Dockerfile.candidate`; the public base images `golang:1.27.4-bookworm` and `debian:bookworm-slim` and Debian packages were downloaded; the base images the script pulled and everything it built are removed at the end, and `unqualified-search-registries` was supplied through a temporary `CONTAINERS_REGISTRIES_CONF` because the Dockerfile uses short names). |
| Recovery cookie across a swap | The fake provider has no recovery endpoints. |
| Not covered at all | Real Fly machine lifecycle (suspend/resume, cold start, kill timeout, health check timing); the Vercel rewrite and the test-host rewrite; real Supabase (token expiry across the swap, provider outages, RLS on the hosted project); CORS from the real origin (only the allow-listed `http://localhost:3000` default exists in the code); real tablets (only the sibling repository's test against the local server); production or develop data; the vulnerability scan (`govulncheck` is not installed; B3 condition 8 stays open); owner approvals; load, `-race`, memory over time; the mixed-ownership candidate (`CANDIDATE_LEGACY` non-empty) was not rehearsed; the framework's own server loop is not used. |

## Operator checklist for the real release (document only)

Capture before any deploy, in the release record:

1. Previous image: the digest of the image currently running (from the Fly release list or `fly image show`), the Fly release/version number, and the machine id. Do not recompute it from source (finding 7).
2. Previous configuration: the complete list of secrets by name and their last-modified times, the `fly.toml` revision (commit), and the Vercel project settings revision, without the values. Confirm the new configuration differs only in what the release record names (for example that `AUTH_RECOVERY_KEY`, `SUPABASE_*` and `CUSTOM_ROSTER_PEPPER` are unchanged).
3. Environment separation and data ownership, verified without exposing values: which Supabase project the target app points at; whether develop and production share data (plan B5 item 1).
4. The approval: who approved the deploy, the separate merge approval, the time window, the announced quiet window for the in-memory share loss.
5. The operator and a second person who can run the rollback; the on-call contact.
6. The exact rollback command, written before deploying and tested on isolated data (this rehearsal is the local test): redeploy the recorded previous image digest with the recorded previous configuration, then repeat the checks of `stop_checks`. For example `fly deploy --image <previous digest> --config <previous fly.toml>` plus restoring any changed secrets; the command and flags must be checked against the installed `fly` version by the operator, they were not run here.
7. The agreed observation interval and the permitted latency and error change from the B2 baseline, and the stop conditions with numbers.
8. The monitoring source for status counts, since the candidate has none (finding 1).
9. The release gate: `/api/health` is not enough (finding 2); run the synthetic flow of this rehearsal (sign-in, read, a keyed write and read, a planner room and a device share, anonymous 401s, no cookie clearing) against the deployed app with a reserved test account.
10. For each uncertain write after a stop: read first, compare, then act; replay only keyed operations (finding in "Uncertain writes"). Never replay blindly. Remember that a rollback cannot undo committed data or restore rooms.
11. After the window: record the result, keep the previous image for the agreed period, and retire the fallback only after the review.

## Reproduce

    cd <worktree>
    (cd frontend && npm ci)        # once, needed only for the gates
    bash scripts/release-rehearsal.sh               # everything, gates on
    bash scripts/release-rehearsal.sh --no-gates    # about 100 s
    bash scripts/release-rehearsal.sh --no-images   # skip the podman step

One rehearsal or QA script at a time: it uses loopback ports 18080 to 18082 and PostgreSQL socket port 55440, plus ephemeral ports it picks itself. It never touches 8080 or 5432, removes its temporary directory, its containers and its images, and removes the folders the gates create under the git-ignored `tmp/` when it created them.
