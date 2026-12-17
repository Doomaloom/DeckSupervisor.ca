#!/usr/bin/env bash
# Run from the repository root. Only a new private socket and empty cluster are used.
set -euo pipefail
work=$(mktemp -d /tmp/swim-docs.XXXXXXXX)
trap 'pg_ctl -D "$work/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$work"' EXIT
initdb -D "$work/db" -U postgres -A trust -E UTF8 --locale=C >/dev/null
pg_ctl -D "$work/db" -l "$work/log" -o "-k $work -h '' -p 55448" -w start >/dev/null
createdb -h "$work" -p 55448 -U postgres swimtest_docs
args=(--host "$work" --port 55448 --user postgres --dbname swimtest_docs)
bash scripts/db-build.sh "${args[@]}" --with-auth-stub >&2
psql -XAtq -v ON_ERROR_STOP=1 "${args[@]}" -f docs/design/catalog.sql >"$work/data"
python3 -m json.tool "$work/data" >docs/design/schema.json
