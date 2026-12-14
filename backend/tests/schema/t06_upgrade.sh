#!/usr/bin/env bash
# Upgrade check for the short-lived data block (M5-6): a database built up to 0150 that already holds
# rows (the schedule persona world, built through the real RPCs) takes 0400-0490 without losing,
# changing or being blocked by any of them, and the new block then works on the old rows.
#
#   t06_upgrade.sh --host <socket dir> --port <port>
#
# Creates and drops only the database swimtest_c6_up on the server it is given.
set -euo pipefail

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd -- "$here/../../.." && pwd)
host=""; port=""
while [ $# -gt 0 ]; do
  case "$1" in
    --host) host="${2-}"; shift 2 ;;
    --port) port="${2-}"; shift 2 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
[ -n "$host" ] && [ -n "$port" ] || { echo "usage: $0 --host DIR --port N" >&2; exit 2; }
[ "$port" != "5432" ] || { echo "refusing port 5432" >&2; exit 2; }

db=swimtest_c6_up
psql_db() { local d=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$d" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-c6u.XXXXXX)
cleanup() { psql_db postgres -c "drop database if exists $db with (force)" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
failed=0
check() { if [ "$2" = "$3" ]; then printf 'PASS upgrade: %s\n' "$1"; else printf 'FAIL upgrade: %s (got "%s", want "%s")\n' "$1" "$3" "$2"; failed=$((failed + 1)); fi; }

psql_db postgres -c "create database $db" >/dev/null
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname "$db" --with-auth-stub --to 0150 >"$tmp/b1.log" 2>&1 \
  || { cat "$tmp/b1.log" >&2; exit 1; }
psql_db "$db" -f "$here/t00_support.sql" >/dev/null
psql_db "$db" -f "$here/fixtures/schedule_world.sql" >/dev/null
psql_db "$db" >/dev/null <<'SQL'
begin;
select t_sched.world();
commit;
SQL
snap() { psql_db "$db" -At -c "select md5(string_agg(x, ',' order by x)) from (
  select 's' || id || revision as x from public.sessions union all select 'c' || id || active from public.classes
  union all select 'i' || id || coalesce(account_id::text, '') from public.session_instructors union all select 'h' || id || coalesce(cancelled_at::text, '') from public.shifts
  union all select 'd' || id from public.duties union all select 'a' || id from public.audit_events union all select 'p' || id from public.profiles
  union all select 'r' || id || role_code || coalesce(revoked_at::text, '') from public.staff_roles) s"; }
before=$(snap)
check "(setup) the old schema holds rows" "t" "$(psql_db "$db" -At -c "select (select count(*) from public.sessions) = 3 and (select count(*) from public.audit_events) > 10")"
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname "$db" --to 0490 >"$tmp/b2.log" 2>&1 || { cat "$tmp/b2.log" >&2; exit 1; }
check "the new files applied" "0400,0410,0420,0430,0440,0490" "$(psql_db "$db" -At -c "select string_agg(version, ',' order by version) from app_private.schema_migrations where version >= '0400'")"
check "every earlier row is unchanged" "$before" "$(snap)"
check "the six new tables start empty" "0" "$(psql_db "$db" -At -c "select (select count(*) from public.handoffs) + (select count(*) from public.workspace_keys) + (select count(*) from public.handoff_keys) + (select count(*) from public.handoff_content) + (select count(*) from public.handoff_events) + (select count(*) from public.handoff_classes)")"
psql_db "$db" -f "$here/fixtures/shortlived_world.sql" >/dev/null
psql_db "$db" >/dev/null <<'SQL'
select t_sched.at('2040-01-07 10:00');
begin;
select t_sl.send('up', 5, 7, array['cA']);
commit;
SQL
check "a handoff between two old rows can be prepared and claimed" "1" "$(psql_db "$db" -At <<'SQL' | tail -n 1
begin;
select t_support.as_user(t_support.uid(7));
select count(*) from public.claim_handoff(t_sl.ref('up'));
commit;
SQL
)"
check "an earlier-block guard still holds: a shift is never deleted" "1" "$(psql_db "$db" -At -v ON_ERROR_STOP=0 2>&1 <<'SQL' | grep -c 'never deleted'
delete from public.shifts;
SQL
)"
printf 'upgrade: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
