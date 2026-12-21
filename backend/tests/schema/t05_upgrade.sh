#!/usr/bin/env bash
# Upgrade check for the results block (M5-5): a database that already holds the rows of the earlier
# blocks (identity, schedule and coverage) receives 0300 onwards. Every earlier row must survive, the
# result tables must start empty (zero old grants and receipts), the new triggers on the schedule
# tables must not disturb them, and a failing file of this block must roll back with its ledger row.
#
#   t05_upgrade.sh --host <socket dir> --port <port>
#
# Creates and drops only the databases swimtest_u5_a and swimtest_u5_b.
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

psql_db() { local d=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$d" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-u5.XXXXXX)
cleanup() {
  psql_db postgres -c "drop database if exists swimtest_u5_a with (force)" >/dev/null 2>&1 || true
  psql_db postgres -c "drop database if exists swimtest_u5_b with (force)" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
failed=0
check() { if [ "$2" = "$3" ]; then printf 'PASS upgrade: %s\n' "$1"; else printf 'FAIL upgrade: %s (got "%s", want "%s")\n' "$1" "$3" "$2"; failed=$((failed + 1)); fi; }
build() { local d=$1; shift; bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname "$d" "$@"; }

psql_db postgres -c "create database swimtest_u5_a" >/dev/null
build swimtest_u5_a --with-auth-stub --to 0150 >"$tmp/a1.log" 2>&1 || { cat "$tmp/a1.log" >&2; exit 1; }
psql_db swimtest_u5_a -f "$here/t00_support.sql" >/dev/null
psql_db swimtest_u5_a -f "$here/fixtures/schedule_world.sql" >/dev/null
psql_db swimtest_u5_a >/dev/null <<'SQL'
begin;
select t_sched.world();
select t_sched.reset_clock();
commit;
SQL
# Compare every pre-upgrade field by name. Migration 0932 adds the CSV
# owner column, which must stay null on sessions created before the upgrade.
snap() { psql_db swimtest_u5_a -At -c "select (select count(*) from public.sessions) || ',' || (select count(*) from public.classes) || ',' || (select count(*) from public.session_instructors) || ',' || (select count(*) from public.duties) || ',' || (select count(*) from public.shifts) || ',' || (select count(*) from public.meetings) || ',' || (select count(*) from public.audit_events) || ',' || (select count(*) from public.staff_roles)  || ',' || (select md5(string_agg((to_jsonb(s) - 'csv_owner_account_id')::text, '' order by s.id)) from public.sessions s)"; }
before=$(snap)
check "the earlier blocks hold rows before the upgrade" "yes" "$([ "$(psql_db swimtest_u5_a -At -c 'select count(*) from public.sessions')" -gt 0 ] && echo yes || echo no)"
build swimtest_u5_a >"$tmp/a2.log" 2>&1 || { cat "$tmp/a2.log" >&2; exit 1; }
check "0300 onwards applied on top" "yes" "$(grep -q 'applied 0350' "$tmp/a2.log" && echo yes || echo no)"
check "every row of the earlier blocks is preserved (counts and a digest of the sessions)" "$before" "$(snap)"
check "pre-existing sessions have no CSV owner" "0" "$(psql_db swimtest_u5_a -At -c 'select count(*) from public.sessions where csv_owner_account_id is not null')"
check "the result tables start empty: no old grant, receipt, record, conflict or registry" "0" "$(psql_db swimtest_u5_a -At -c "select (select count(*) from public.result_grants)+(select count(*) from public.result_operations)+(select count(*) from public.result_records)+(select count(*) from public.result_history)+(select count(*) from public.result_conflicts)+(select count(*) from public.result_datasets)+(select count(*) from public.result_courses)+(select count(*) from public.result_enrollments)+(select count(*) from public.result_aliases)")"
# Verify the exact authorization failure rather than treating any SQL failure as denial.
psql_db swimtest_u5_a >/dev/null <<'SQL'
begin;
set local role service_role;
select t_support.denies($q$select public.result_snapshot(null, null, repeat('a', 64))$q$,
  '42501', 'a pre-cutover device token cannot read the new system', 'not allowed');
select t_support.denies($q$select public.result_apply('20000000-0000-0000-0000-000000000001', '{}'::jsonb, repeat('a', 64))$q$,
  '42501', 'a pre-cutover device token cannot upload to the new system', 'not allowed');
rollback;
SQL
check "the curriculum is seeded" "716" "$(psql_db swimtest_u5_a -At -c 'select count(*) from public.result_curriculum')"
# the schedule keeps working with the new triggers on it (relink, class change, archive of a seeded session)
check "the schedule RPCs still work on the upgraded rows (unlink and relink an instructor)" "ok" "$(psql_db swimtest_u5_a -At 2>&1 <<'SQL' | tail -1
begin;
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select 'ok';
rollback;
SQL
)"
check "a results flow runs on the upgraded database (registry, grant, device upload)" "accepted" "$(psql_db swimtest_u5_a -f "$here/fixtures/results_world.sql" >/dev/null 2>&1; psql_db swimtest_u5_a -At 2>&1 <<'SQL' | tail -1
begin;
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))));
select t_res.act('service');
select t_res.mint(1,'U1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))));
select t_res.st(t_res.op(1),'audit-upload-U1');
rollback;
SQL
)"

# a failing file of the block rolls back with its ledger row, earlier files stay
psql_db postgres -c "create database swimtest_u5_b" >/dev/null
mkdir -p "$tmp/mig"
cp "$repo_root"/backend/migrations/0*.sql "$tmp/mig/"
printf 'create table public.result_extra (id int);\nselect 1/0;\n' >"$tmp/mig/0360_result_failing.sql"
if build swimtest_u5_b --with-auth-stub --migrations-dir "$tmp/mig" >"$tmp/b.log" 2>&1; then
  check "a failing 03xx file must stop the build" "stopped" "ran"
else
  check "a failing 03xx file stops the build" "stopped" "stopped"
  check "its table and ledger row are gone, the earlier files stay" "true 0350" "$(psql_db swimtest_u5_b -At -c "select (to_regclass('public.result_extra') is null) || ' ' || max(version) from app_private.schema_migrations")"
fi
printf 'upgrade: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
