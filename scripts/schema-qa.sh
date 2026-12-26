#!/usr/bin/env bash
# Disposable local QA for the guarded API. All provider settings are synthetic.
# PG uses a private socket. SCHEMA_QA_PORT_BASE chooses four adjacent
# loopback ports (gateway, API, Vite and fake-auth, default 18083–18086).
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGSYSCONFDIR PGOPTIONS PGTARGETSESSIONATTRS PGLOADBALANCEHOSTS
unset CANDIDATE_LEGACY
# Only the synthetic provider settings below may reach the QA processes.
unset SUPABASE_URL SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY
unset SUPABASE_ANON_KEY VITE_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY SUPABASE_SERVICE_KEY
# QA_STACK names the dispatcher only. Each serves the same session guard,
# route inventory and freshly built database.
export QA_STACK=${QA_STACK:-candidate}
case "$QA_STACK" in
  candidate) qa_command=candidate ;;
  legacy) qa_command=server ;;
  *) printf 'QA_STACK must be candidate or legacy (Gorilla mux)\n' >&2; exit 2 ;;
esac
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost

qa_repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
qa_root=$(mktemp -d "${TMPDIR:-/tmp}/cob-schema-qa.XXXXXX")
sock="$qa_root"
qa_children=()
qa_created_nm_symlink=0
qa_failed=0

dump_logs() {
  # Runtime logs may contain SQL values or request details.
  for log_file in "$qa_root"/{init,db-build,build,vite}.log; do
    [[ -f "$log_file" ]] || continue
    printf '=== %s ===\n' "$(basename -- "$log_file")" >&2
    tail -n 80 "$log_file" >&2 || true
  done
}

cleanup() {
  local rc=$?
  set +e
  if [[ "$rc" -ne 0 || "$qa_failed" -ne 0 ]]; then
    dump_logs
  fi
  for qa_pid in "${qa_children[@]+"${qa_children[@]}"}"; do
    kill "$qa_pid" 2>/dev/null || true
  done
  for qa_pid in "${qa_children[@]+"${qa_children[@]}"}"; do
    wait "$qa_pid" 2>/dev/null || true
  done
  if [[ "$qa_created_nm_symlink" -eq 1 && -L "$qa_repo/frontend/node_modules" ]]; then
    rm -f -- "$qa_repo/frontend/node_modules"
  fi
  pg_ctl -D "$qa_root/data" -m fast -w stop >/dev/null 2>&1 || true
  rm -rf -- "$qa_root"
  printf 'Disposable QA database, accounts, and processes removed.\n'
  exit "$rc"
}
trap cleanup EXIT

# Do not mistake an existing process for a healthy QA service.
gateway_port=${SCHEMA_QA_PORT_BASE:-18083}
if ! [[ "$gateway_port" =~ ^[1-9][0-9]{3,4}$ ]] || (( gateway_port < 1024 || gateway_port > 65532 )); then
  echo "SCHEMA_QA_PORT_BASE must be between 1024 and 65532" >&2
  exit 2
fi
api_port=$((gateway_port + 1))
vite_port=$((gateway_port + 2))
auth_port=$((gateway_port + 3))
export QA_GATEWAY_URL="http://127.0.0.1:$gateway_port"
export QA_API_URL="http://127.0.0.1:$api_port"
export QA_VITE_URL="http://127.0.0.1:$vite_port"
export QA_AUTH_URL="http://127.0.0.1:$auth_port"
python3 - "$gateway_port" "$api_port" "$vite_port" "$auth_port" <<'PYTHON'
import socket, sys
for port in map(int, sys.argv[1:]):
    with socket.socket() as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", port))
        listener.listen()
PYTHON

initdb -D "$qa_root/data" -U postgres --auth=trust --no-locale --encoding=UTF8 >"$qa_root/init.log" 2>&1
pg_ctl -D "$qa_root/data" -l "$qa_root/postgres.log" -o "-k $sock -p 55444 -c listen_addresses=''" -w start >/dev/null
psql -X -h "$sock" -p 55444 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE swimtest_qa;" >"$qa_root/db-build.log" 2>&1
bash "$qa_repo/scripts/db-build.sh" --host "$sock" --port 55444 --user postgres --dbname swimtest_qa --with-auth-stub >>"$qa_root/db-build.log" 2>&1

anon_key=$(python3 -c "import secrets; print('sb_publishable_schemaqa_' + secrets.token_hex(12))")
service_key=$(python3 -c "import secrets; print('sb_secret_schemaqa_' + secrets.token_hex(12))")
control_token=$(python3 -c "import secrets; print(secrets.token_hex(24))")
session_envelope_key=$(python3 -c "import secrets, base64; print(base64.b64encode(secrets.token_bytes(32)).decode())")

wait_for_qa() {
  python3 - "$1" "$2" "${3:-}" <<'PY'
import sys, time, urllib.request
for _ in range(int(sys.argv[2])):
    try:
        with urllib.request.urlopen(sys.argv[1], timeout=1) as resp:
            if resp.status == 200:
                if sys.argv[3] and resp.headers.get("X-Data-Version") != sys.argv[3]:
                    raise SystemExit("QA API did not advertise the current data contract")
                break
    except OSError:
        pass
    time.sleep(0.1)
else:
    raise SystemExit(f"{sys.argv[1]} did not become ready")
PY
  kill -0 "${qa_children[@]}"
}

FAKE_AUTH_ANON_KEY="$anon_key" \
FAKE_AUTH_SERVICE_KEY="$service_key" \
FAKE_AUTH_CONTROL_TOKEN="$control_token" \
  python3 "$qa_repo/backend/tests/fake-auth/provider.py" \
    --port "$auth_port" \
    --mirror-host "$sock" \
    --mirror-port 55444 \
    --mirror-user postgres \
    --mirror-db swimtest_qa >"$qa_root/fake-auth.log" 2>&1 &
qa_children+=("$!")

wait_for_qa "$QA_AUTH_URL/auth/v1/health" 100

SUPABASE_ANON_KEY="$anon_key" \
SUPABASE_SERVICE_ROLE_KEY="$service_key" \
  python3 "$qa_repo/backend/tests/schema-qa/gateway.py" \
    --port "$gateway_port" \
    --auth-url "$QA_AUTH_URL" \
    --pg-host "$sock" \
    --pg-port 55444 \
    --pg-user postgres \
    --pg-db swimtest_qa >"$qa_root/gateway.log" 2>&1 &
qa_children+=("$!")

wait_for_qa "$QA_GATEWAY_URL/auth/v1/health" 100

# Both entry points normally listen on every interface. Keep this build
# loopback-only and refuse to run if the selected listen expression changes.
python3 - "$qa_repo/backend/cmd/$qa_command/main.go" "$qa_root" <<'PYTHON'
import json, pathlib, sys
source, root = map(pathlib.Path, sys.argv[1:])
code = source.read_text()
address = {
    "candidate": 'addr := ":" + cfg.Load().Port',
    "server": 'http.ListenAndServe(":"+port, server.Handler())',
}[source.parent.name]
if code.count(address) != 1:
    raise SystemExit("schema-qa: review API listen address before running")
local = root / "main.go"
local.write_text(code.replace(address, address.replace('":"', '"127.0.0.1:"')))
(root / "overlay.json").write_text(json.dumps({"Replace": {str(source): str(local)}}))
PYTHON
(cd "$qa_repo/backend" && go build -overlay "$qa_root/overlay.json" -o "$qa_root/api" "./cmd/$qa_command") >"$qa_root/build.log" 2>&1

PORT="$api_port" \
DATA_VERSION=2 \
ALLOWED_ORIGINS="$QA_VITE_URL,http://localhost:$vite_port" \
SESSION_ENVELOPE_KEY="$session_envelope_key" \
SUPABASE_URL="$QA_GATEWAY_URL" \
SUPABASE_ANON_KEY="$anon_key" \
SUPABASE_SERVICE_ROLE_KEY="$service_key" \
  "$qa_root/api" >"$qa_root/api.log" 2>&1 &
qa_children+=("$!")

wait_for_qa "$QA_API_URL/api/health?include=data-version" 150 2
printf 'QA_STACK=%s serving the guarded API from cmd/%s\n' "$QA_STACK" "$qa_command"

if [[ ! -e "$qa_repo/frontend/node_modules" ]]; then
  common_git_dir=$(git -C "$qa_repo" rev-parse --git-common-dir 2>/dev/null || true)
  if [[ -n "$common_git_dir" ]]; then
    main_repo=$(cd -- "$common_git_dir/.." 2>/dev/null && pwd || true)
    if [[ -n "$main_repo" && -d "$main_repo/frontend/node_modules" ]]; then
      ln -s "$main_repo/frontend/node_modules" "$qa_repo/frontend/node_modules"
      qa_created_nm_symlink=1
    fi
  fi
fi

if [[ ! -e "$qa_repo/frontend/node_modules/vite/bin/vite.js" ]]; then
  printf 'schema-qa: frontend/node_modules/vite not found\n' >&2
  exit 1
fi

cat >"$qa_root/vite.schema-qa.config.mjs" <<'EOF'
import { createRequire } from "node:module";
const require = createRequire(process.env.QA_FRONTEND_PKG);
const { defineConfig } = require("vite");
const react = require("@vitejs/plugin-react");

const server = {
    host: "127.0.0.1",
    port: Number(new URL(process.env.QA_VITE_URL).port),
    strictPort: true,
    proxy: {
        "/api": { target: process.env.QA_API_URL, changeOrigin: true },
    },
};
const delay = Number(process.env.SCHEMA_QA_API_DELAY_MS || 0);
if (!Number.isFinite(delay) || delay < 0 || delay > 5000) throw new Error("Invalid API delay");
export default defineConfig({
    envDir: false,
    build: { outDir: process.env.SCHEMA_QA_DIST || "dist" },
    define: { "import.meta.env.VITE_SYNTHETIC_AUTH": JSON.stringify("true") },
    plugins: [react(), {
        name: "disposable-api-delay",
        configurePreviewServer({ middlewares }) {
            if (delay) middlewares.use((req, _res, next) => {
                // Delay each browser call independently. Parallel requests still overlap.
                if (req.url?.startsWith("/api/") && req.headers["sec-fetch-site"]) setTimeout(next, delay);
                else next();
            });
        },
    }],
    server,
    preview: server,
});
EOF

vite_args=()
if [[ ${SCHEMA_QA_PREVIEW:-0} == 1 ]]; then
  [[ -f "${SCHEMA_QA_DIST:-$qa_repo/frontend/dist}/index.html" ]] || { echo 'Run npm run build in frontend first.' >&2; exit 1; }
  vite_args=(preview)
fi
(cd "$qa_repo/frontend" && QA_FRONTEND_PKG="$qa_repo/frontend/package.json" exec node node_modules/vite/bin/vite.js "${vite_args[@]}" --config "$qa_root/vite.schema-qa.config.mjs") >"$qa_root/vite.log" 2>&1 &
qa_children+=("$!")

wait_for_qa "$QA_VITE_URL/sign-in" 300

printf 'QA URL %s (API %s, gateway %s, fake-auth %s, PG 55444)\n' "$QA_VITE_URL" "$api_port" "$gateway_port" "$auth_port"

export QA_ROOT="$qa_root"
export QA_PG_HOST="$sock"
export QA_PG_PORT=55444
export QA_PG_USER=postgres
export QA_PG_DB=swimtest_qa
export QA_ANON_KEY="$anon_key"
export QA_SERVICE_KEY="$service_key"
export QA_CONTROL_TOKEN="$control_token"

if (( $# )); then
  set +e
  "$@"
  child_rc=$?
  set -e
  if [[ "$child_rc" -ne 0 ]]; then
    qa_failed=1
  fi
  exit "$child_rc"
else
  read -r -p 'Press Enter to stop and remove all disposable fixtures. ' _qa_end
fi
