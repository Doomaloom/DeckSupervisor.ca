#!/usr/bin/env bash
# B5 local release rehearsal. Everything is local and synthetic: no deployment, no
# push, no hosted service, no registry upload, no secrets.
#
#   bash scripts/release-rehearsal.sh [--no-gates] [--no-images] [--keep-logs DIR]
#
# Prints PASS / FAIL / NOT-RUN / INFO lines and exits non-zero on any FAIL.
# Needs: go, python3, initdb/pg_ctl/psql (scripts/instructor-qa.sh), and for the
# gates frontend/node_modules, chromium and the sibling rec-tablet checkout.
# Uses loopback ports 18080-18082 (QA harness) and ephemeral ports; PostgreSQL
# socket port 55440. Run one rehearsal or QA script at a time.
set -uo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
here=$repo/backend/rehearsal/release
with_gates=1 with_images=1 keep=""
inner=0
while (( $# )); do
 case $1 in
  --with-gates) with_gates=1;; --no-gates) with_gates=0;; --no-images) with_images=0;;
  --keep-logs) keep=$2; shift;;
  --inner) inner=1;;
  *) echo "unknown option $1" >&2; exit 2;;
 esac; shift
done

# ----------------------------------------------------------------- inner mode
# Runs inside scripts/instructor-qa.sh (disposable PostgreSQL + fake provider up).
if (( inner )); then
 rc=0
 python3 -I "$here/drive.py" || rc=1
 echo "INFO    metrics Metrics() route-template counts, legacy stack in process (no HTTP route exists for them), synthetic batch, before/after a second batch:"
 (cd "$repo/backend" && SUPABASE_URL=http://127.0.0.1:18081 SUPABASE_ANON_KEY=instructor-qa-anon SUPABASE_SERVICE_ROLE_KEY=sb_secret_disposable_results_qa go run ./rehearsal/release/metrics) | sed 's/^/INFO    metrics| /' || rc=1
 exit $rc
fi

fails=0
say() { printf '%s\n' "$*"; }
pass() { say "PASS    $*"; }
fail() { say "FAIL    $*"; fails=$((fails+1)); }
notrun() { say "NOT-RUN $*"; }
info() { say "INFO    $*"; }
chk() { local ok=$1; shift; if [[ $ok == 0 ]]; then pass "$*"; else fail "$*"; fi; }

T=$(mktemp -d /tmp/b5-rehearsal.XXXXXX)
tmp_existed=0; [[ -e $repo/tmp ]] && tmp_existed=1
built_images=() pulled_images=() containers=()
cleanup() {
 for c in "${containers[@]:-}"; do [[ -n $c ]] && podman rm -f "$c" >/dev/null 2>&1; done
 for i in "${built_images[@]:-}"; do [[ -n $i ]] && podman rmi -f "$i" >/dev/null 2>&1; done
 for i in "${pulled_images[@]:-}"; do [[ -n $i ]] && podman rmi -f "$i" >/dev/null 2>&1; done
 podman image prune -f >/dev/null 2>&1 || true
 if [[ -n $keep ]]; then mkdir -p "$keep" && cp -r "$T"/. "$keep"/ 2>/dev/null; fi
 rm -rf -- "$T"
 # gate output folders created under the (git-ignored) repo tmp/ by this run only
 if (( ! tmp_existed )); then rm -rf -- "$repo/tmp"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

info "rehearsal start $(date -u +%FT%TZ); tree $(git -C "$repo" rev-parse --short HEAD); go $(go version | awk '{print $3}')"

# ------------------------------------------------- 1. build both binaries twice
rel_flags=(-buildvcs=false -trimpath -ldflags="-s -w")
build() { # out cmd
 (cd "$repo/backend" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build "${rel_flags[@]}" -o "$1" "$2")
}
mkdir -p "$T/b1" "$T/b2"
for cmd in server candidate; do
 build "$T/b1/$cmd" "./cmd/$cmd"; r1=$?
 build "$T/b2/$cmd" "./cmd/$cmd"; r2=$?
 chk $((r1|r2)) "1.$cmd release-flag build (CGO_ENABLED=0 GOOS=linux GOARCH=amd64 -buildvcs=false -trimpath -ldflags=\"-s -w\") succeeds twice"
 if [[ -x $T/b1/$cmd && -x $T/b2/$cmd ]]; then
  s1=$(sha256sum "$T/b1/$cmd" | cut -d' ' -f1); s2=$(sha256sum "$T/b2/$cmd" | cut -d' ' -f1)
  [[ $s1 == "$s2" ]]; chk $? "1.$cmd reproducible: both builds have the same SHA-256"
  info "$cmd size $(stat -c %s "$T/b1/$cmd") bytes sha256 $s1"
 fi
done
if [[ ! -x $T/b1/server || ! -x $T/b1/candidate ]]; then
 say "FAIL    cannot continue without both binaries"; exit 1
fi

# --------------------------------- 2-5. release, rollback, shutdown, drills (local)
export B5_LEGACY_BIN=$T/b1/server B5_CANDIDATE_BIN=$T/b1/candidate B5_OUT=$T/run B5_REPO=$repo
mkdir -p "$T/run"
bash "$repo/scripts/instructor-qa.sh" bash "$repo/scripts/release-rehearsal.sh" --inner > "$T/drive.out" 2>&1
drc=$?
grep -E '^(PASS|FAIL|NOT-RUN|INFO) ' "$T/drive.out"
grep -q '^FAIL ' "$T/drive.out" && fails=$((fails+$(grep -c '^FAIL ' "$T/drive.out")))
if [[ $drc != 0 ]] && ! grep -q '^FAIL ' "$T/drive.out"; then fail "2-5 driver exited $drc without a FAIL line (see output below)"; tail -30 "$T/drive.out"; fi
cp "$T/run/rehearsal-result.json" "$T/rehearsal-result.json" 2>/dev/null
if grep -rn 'Metrics' "$repo"/backend/internal/candidate/*.go 2>/dev/null | grep -v _test.go | grep -q .; then
 info "metrics candidate: Metrics reference found in internal/candidate"
else
 notrun "metrics on the candidate: internal/candidate has no Metrics() accessor and no request-metrics layer (app.New wires it for the legacy stack only), so no route-template counts exist for the candidate binary"
fi
grep -qiE 'panic|data race' "$T/run"/*.log 2>/dev/null && info "note: 'panic' appears in a server log (see evidence); not a failure by itself"

# ------------------------------------------------------ 6. end-to-end gates
gate() { # name, env stack, command...
 local name=$1 stack=$2; shift 2
 local t0=$SECONDS out="$T/gate-$name-$stack.log"
 (cd "$repo" && env QA_STACK="$stack" "$@") > "$out" 2>&1
 local rc=$?
 chk $rc "6 gate $name on $stack stack (exit $rc, $((SECONDS-t0)) s)"
 (( rc )) && tail -15 "$out"
 return 0
}
if (( with_gates )); then
 if [[ ! -d $repo/frontend/node_modules ]]; then
  notrun "6 gates: frontend/node_modules missing (run: cd frontend && npm ci)"
 elif [[ ! -d $repo/../rec-tablet ]]; then
  notrun "6 tablet gate: sibling ../rec-tablet checkout missing"
 else
  mkdir -p "$repo/tmp"
  for stack in candidate legacy; do
   gate browser "$stack" bash scripts/instructor-qa.sh node frontend/scripts/test-instructor-browser.mjs "tmp/backend-qa/instructor"
   gate links "$stack" env QA_OUTPUT_DIR="$repo/tmp/backend-qa/links" bash scripts/instructor-qa.sh node frontend/scripts/test-instructor-links.mjs
   gate tablet-roundtrip "$stack" bash scripts/instructor-qa.sh bash scripts/test-results-roundtrip.sh
  done
 fi
else
 notrun "6 gates: --no-gates given"
fi

# ----------------------------------------------------------- 7. image step
engine=""
if (( with_images )); then
 if command -v docker >/dev/null && docker info >/dev/null 2>&1; then engine=docker
 elif command -v podman >/dev/null && podman info >/dev/null 2>&1; then engine=podman
 else
  dreason=$(docker info 2>&1 | grep -m1 -i 'permission denied' || echo 'no docker')
  notrun "7 images: no usable daemon (docker: ${dreason:-unavailable}; podman: not usable); no sudo, nothing installed"
 fi
else
 notrun "7 images: --no-images given"
fi
if [[ $engine == docker ]]; then
 notrun "7 images: docker path not implemented in this rehearsal; only podman was exercised"
elif [[ $engine == podman ]]; then
 export CONTAINERS_REGISTRIES_CONF=$T/registries.conf
 printf 'unqualified-search-registries=["docker.io"]\n' > "$CONTAINERS_REGISTRIES_CONF"
 had_base=$(podman images --format '{{.Repository}}:{{.Tag}}' | grep -E 'golang:1.27.4-bookworm|debian:bookworm-slim' || true)
 [[ -n $had_base ]] && info "7 base images already present, they are kept: $had_base"
 declare -A idig isize
 for pair in legacy:backend/Dockerfile candidate:backend/Dockerfile.candidate; do
  n=${pair%%:*}; df=${pair#*:}; tag=localhost/b5rehearsal-$n:run
  built_images+=("$tag")
  t0=$SECONDS
  (cd "$repo" && podman build -q -f "$df" -t "$tag" . ) > "$T/image-$n.build.log" 2>&1
  rc=$?
  chk $rc "7 podman build $df unchanged Dockerfile -> $tag ($((SECONDS-t0)) s)"
  (( rc )) && { tail -8 "$T/image-$n.build.log"; continue; }
  idig[$n]=$(podman image inspect -f '{{.Digest}} id={{.Id}}' "$tag"); isize[$n]=$(podman image inspect -f '{{.Size}}' "$tag")
  info "7 image $n: size ${isize[$n]} bytes, digest ${idig[$n]}"
  cname=b5rehearsal-$n-$$; containers+=("$cname")
  podman run -d --name "$cname" -p 127.0.0.1::8080 -e SUPABASE_URL=http://127.0.0.1:1 -e SUPABASE_ANON_KEY=synthetic -e SUPABASE_SERVICE_ROLE_KEY=sb_secret_synthetic >/dev/null "$tag" 2>"$T/image-$n.run.log" || { fail "7 podman run $n: $(cat "$T/image-$n.run.log")"; continue; }
  hp=$(podman port "$cname" 8080/tcp | head -1 | sed 's/.*://')
  body=""
  for _ in $(seq 50); do body=$(curl -s -m 2 "http://127.0.0.1:$hp/api/health") && [[ -n $body ]] && break; sleep 0.1; done
  [[ $body == '{"status":"ok"}' ]]; chk $? "7 image $n: container answers /api/health on its published loopback port ($body)"
  t0=$(date +%s.%N)
  podman kill --signal TERM "$cname" >/dev/null 2>&1
  for _ in $(seq 200); do [[ $(podman inspect -f '{{.State.Status}}' "$cname") == running ]] || break; sleep 0.05; done
  t1=$(date +%s.%N)
  st=$(podman inspect -f '{{.State.Status}} exit={{.State.ExitCode}}' "$cname")
  el=$(python3 -c "print(round($t1-$t0,2))")
  [[ $st == exited* ]]; chk $? "7 image $n: SIGTERM stops the container (as PID 1): $st after $el s"
  podman rm -f "$cname" >/dev/null 2>&1
 done
 for b in docker.io/library/golang:1.27.4-bookworm docker.io/library/debian:bookworm-slim; do
  short=${b#docker.io/library/}
  if ! grep -q "$short" <<<"$had_base"; then pulled_images+=("$b"); fi
 done
fi

# ------------------------------------------------------------------- summary
if (( fails )); then say "FAIL    release rehearsal: $fails failure(s)"; else say "PASS    release rehearsal: no failure ($(date -u +%FT%TZ))"; fi
exit $(( fails ? 1 : 0 ))
