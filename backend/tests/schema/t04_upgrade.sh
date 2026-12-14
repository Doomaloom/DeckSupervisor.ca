#!/usr/bin/env bash
# Upgrade check for the content block (M5-4): a database that already holds rows of the foundation and
# schedule blocks (0001-0150) gets 0200-0250 applied; every earlier row is preserved, the new tables
# start empty, and the new RPCs work on the old rows.
#
#   t04_upgrade.sh --host <socket dir> --port <port>
#
# Creates and drops only the database swimtest_c4_upg on the server it is given.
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

db=swimtest_c4_upg
psql_db() { local d=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$d" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-c4u.XXXXXX)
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
snap() { psql_db "$db" -At -c "select (select count(*) from public.sessions) || ',' || (select count(*) from public.classes) || ',' || (select count(*) from public.session_instructors) || ',' || (select count(*) from public.staff_roles) || ',' || (select count(*) from public.audit_events) || ',' || (select count(*) from public.duties) || ',' || (select count(*) from public.meetings)"; }
before=$(snap)
check "the earlier blocks hold rows before the upgrade" "t" "$(psql_db "$db" -At -c "select (select count(*) from public.sessions) >= 3")"
check "none of the new tables exists yet" "t" "$(psql_db "$db" -At -c "select to_regclass('public.report_templates') is null and to_regclass('public.enrolments') is null")"
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname "$db" --to 0250 >"$tmp/b2.log" 2>&1 || { cat "$tmp/b2.log" >&2; exit 1; }
check "0200-0250 applied on top (eight files)" "8" "$(psql_db "$db" -At -c "select count(*) from app_private.schema_migrations where version >= '0200' and version < '0300'")"
check "every earlier row is preserved" "$before" "$(snap)"
check "the new tables start empty" "0" "$(psql_db "$db" -At -c "select (select count(*) from public.report_templates) + (select count(*) from public.report_submissions) + (select count(*) from public.report_card_counts) + (select count(*) from public.enrolments) + (select count(*) from public.custom_roster_groups) + (select count(*) from public.curriculum_versions)")"
out=$(psql_db "$db" -At <<'SQL'
begin;
select t_support.as_user(t_support.uid(7));
select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 7), jsonb_build_object('session_instructor_id', t_support.id('si_dana'), 'count', 5)));
select sum(card_count) from public.report_card_counts;
select t_support.as_service();
select count(*) from public.register_enrolments(t_support.uid(7), t_support.id('cA'), array[repeat('a', 64)]) where enrolment_id is not null;
rollback;
SQL
)
check "the new RPCs work on the old rows (set revision 1, totals 12, one enrolment)" "1 12 1" "$(printf '%s\n' "$out" | grep -v '^$' | tr '\n' ' ' | sed 's/ $//')"
printf 'upgrade: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
