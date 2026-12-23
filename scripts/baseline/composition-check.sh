#!/usr/bin/env bash
# Usage: composition-check.sh <server-binary> <built-dist-dir> <outfile>
# Starts the built server inside a private user+network namespace (the server binds all
# interfaces, so loopback-only isolation needs the namespace), with FAKE Supabase settings,
# and records curl observations. Nothing listens on the host afterwards.
set -euo pipefail
bin=$(realpath "$1"); dist=$(realpath "$2"); out=$(realpath -m -- "$3")
exec unshare -rn env -i PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" bash -s "$bin" "$dist" "$out" <<'INNER'
set -euo pipefail
bin=$1; dist=$2; out=$3
ip link set lo up
work=$(mktemp -d)
cleanup() {
  if [[ -n ${pid:-} ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
mkdir -p "$work/backend" "$work/frontend"
cp -r "$dist" "$work/frontend/dist"
cd "$work/backend"
origin=http://localhost:3000
session_key=$(python3 -c 'import base64, secrets; print(base64.b64encode(secrets.token_bytes(32)).decode())')
PORT=38475 SUPABASE_URL=http://127.0.0.1:9 SUPABASE_ANON_KEY=fake-anon-key \
  ALLOWED_ORIGINS="$origin" SESSION_ENVELOPE_KEY="$session_key" "$bin" >"$work/server.log" 2>&1 &
pid=$!
b=http://127.0.0.1:38475
for i in $(seq 50); do
  kill -0 "$pid" 2>/dev/null || break
  curl -sf -D "$work/health.headers" -o /dev/null "$b/api/health?include=data-version" && break
  sleep 0.1
done
if ! grep -qi '^X-Data-Version:[[:space:]]*2[[:space:]]*$' "$work/health.headers"; then
  printf 'The guarded API did not become ready.\n' >&2
  exit 1
fi
# Vite can leave several index chunks. Only the entry files referenced by
# the document describe this build's initial page.
asset=$(sed -nE 's#.*<script [^>]*src="/assets/(index-[^"/]+\.js)".*#\1#p' "$dist/index.html")
css=$(sed -nE 's#.*<link [^>]*rel="stylesheet"[^>]*href="/assets/(index-[^"/]+\.css)".*#\1#p' "$dist/index.html")
if [[ ! -f "$dist/assets/$asset" || ! -f "$dist/assets/$css" ]]; then
  printf 'Cannot identify the built JavaScript and CSS entry points.\n' >&2
  exit 1
fi
sec() { printf '\n### %s\n' "$*"; }
{
sec "server log"; cat "$work/server.log"
sec "GET /api/health"; curl -si $b/api/health
sec "GET /api/health?include=data-version"; curl -si "$b/api/health?include=data-version"
sec "GET / (index)"; curl -si $b/ | sed -n '1,14p'
sec "GET /sign-in (deep SPA path)"; curl -si $b/sign-in | sed -n '1,10p'
sec "GET /instructor/my-classes (deep SPA path)"; curl -si -o /dev/null -w '%{http_code}\n' $b/instructor/my-classes
sec "GET /index.html"; curl -si $b/index.html | sed -n '1,6p'
sec "GET /assets/missing.js"; curl -si $b/assets/missing.js
sec "GET /assets/ (directory listing?)"; curl -si $b/assets/ | sed -n '1,12p'
sec "GET /api/does-not-exist"; curl -si $b/api/does-not-exist
sec "POST /api/health (method mismatch)"; curl -si -X POST $b/api/health | sed -n '1,8p'
sec "GET /api/auth/session no cookie"; curl -si $b/api/auth/session
sec "GET /api/account no cookie"; curl -si $b/api/account
sec "GET /assets/$asset (hashed asset)"; curl -sI $b/assets/$asset
sec "GET /assets/$css"; curl -sI $b/assets/$css
sec "Compression: gzip requested, hashed JS"; curl -sI -H 'Accept-Encoding: gzip, br' $b/assets/$asset | grep -iE '^(HTTP|content-(length|encoding)|vary)'
sec "Compression: gzip requested, index"; curl -sI -H 'Accept-Encoding: gzip, br' $b/ | grep -iE '^(HTTP|content-(length|encoding)|vary)'
sec "Range request on asset"; curl -s -o /dev/null -D - -H 'Range: bytes=0-9' $b/assets/$asset | sed -n '1,6p'
sec "Conditional request (If-Modified-Since far future)"; curl -s -o /dev/null -w '%{http_code}\n' -H 'If-Modified-Since: Fri, 01 Jan 2100 00:00:00 GMT' $b/assets/$asset
sec "Traversal attempt /../server.log (path-as-is)"; curl -s --path-as-is -o /dev/null -w '%{http_code}\n' $b/../server.log
sec "Dotfile/other: /.env"; curl -s -o /dev/null -w '%{http_code}\n' $b/.env
for o in "http://localhost:3000" "https://evil.example" "http://127.0.0.1:3000" "http://localhost:3000.evil.example" "null"; do
 sec "PREFLIGHT OPTIONS /api/auth/sign-in Origin: $o"
 curl -si -X OPTIONS -H "Origin: $o" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type,x-anything' $b/api/auth/sign-in
 sec "SIMPLE GET /api/health Origin: $o"
 curl -si -H "Origin: $o" $b/api/health
done
sec "PREFLIGHT /api/health no Origin"; curl -si -X OPTIONS -H 'Access-Control-Request-Method: GET' $b/api/health
sec "SIMPLE GET /api/health no Origin"; curl -si $b/api/health
sec "PREFLIGHT static path allowed origin"; curl -si -X OPTIONS -H 'Origin: http://localhost:3000' -H 'Access-Control-Request-Method: GET' $b/assets/$asset
sec "Sign-in without an origin"; curl -si -X POST -H 'Content-Type: application/json' -d '{}' "$b/api/auth/sign-in"
sec "Cookie attrs on sign-in (fake upstream down)"; curl -si -X POST -H "Origin: $origin" -H 'Content-Type: application/json' -d '{"email":"a@example.invalid","password":"x"}' "$b/api/auth/sign-in" | sed -n '1,12p'
} >"$out" 2>&1
INNER
