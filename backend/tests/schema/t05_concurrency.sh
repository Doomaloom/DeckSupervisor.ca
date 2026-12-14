#!/usr/bin/env bash
# Real concurrency checks for the results block (M5-5), two real sessions each:
#   1. two devices applying the same operation id: applied once, the other gets already_accepted;
#   2. apply racing a grant revocation, in both orders: the revocation and the apply serialise;
#   3. apply racing the end of coverage, in both orders: either the apply commits first (and the end
#      follows) or the apply sees the ended coverage and is refused, with nothing written;
#   4. apply racing an unlink of the holder.
# The first session holds its transaction open for 3 s (pg_sleep after its statement) so that the
# second, started 1 s later, really runs against the open locks.
#
#   t05_concurrency.sh --host <socket dir> --port <port>
#
# Creates and drops only the database swimtest_c5_race on the server it is given.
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

db=swimtest_c5_race
psql_db() { local d=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$d" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-c5.XXXXXX)
cleanup() {
  psql_db postgres -c "drop database if exists $db with (force)" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

failed=0
check() { # label, expected, actual
  if [ "$2" = "$3" ]; then printf 'PASS concurrency: %s\n' "$1"
  else printf 'FAIL concurrency: %s (got "%s", want "%s")\n' "$1" "$3" "$2"; failed=$((failed + 1)); fi
}

psql_db postgres -c "create database $db" >/dev/null
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname "$db" --with-auth-stub >"$tmp/build.log" 2>&1 \
  || { cat "$tmp/build.log" >&2; exit 1; }
psql_db "$db" -f "$here/t00_support.sql" >/dev/null
psql_db "$db" -f "$here/fixtures/schedule_world.sql" >/dev/null
psql_db "$db" -f "$here/fixtures/results_world.sql" >/dev/null

# Committed setup: the persona world; Sam covers Jo's duty (cov1); a registry; grants A1 and A2 for Jo
# (two devices), C1 for Sam on the coverage; Jo's first attendance is accepted. The clock sits inside
# the coverage window (Saturday 2040-01-07 09:30 Toronto).
psql_db "$db" >/dev/null <<'SQL'
begin;
select t_sched.world();
select t_sched.at('2040-01-06 20:00');
select t_res.act('7');
insert into t_support.ids select 'cov1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_res.act('9');
select public.accept_coverage(t_support.id('cov1'), 1);
select t_res.act('postgres');
select t_sched.at('2040-01-07 09:30');
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_res.act('service');
select t_res.mint(1,'A1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_res.mint(1,'A2',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_res.mint(1,'C1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),jsonb_build_object('holderId',t_support.uid(9)));
select t_res.st(t_res.op(1),'audit-upload-A1');
select t_res.act('postgres');
commit;
SQL
q() { psql_db "$db" -At -c "$1"; }
sid=$(q "select t_res.sid()")
opjson() { # n base class-number enrollment-number
  q "select t_res.op($1,$2,$3,$4)::text"
}

# session A holds its transaction open for 3 s after running the statement; session B starts 1 s later.
race() { # SQL-A (runs as given), SQL-B ; echo "rcA rcB"
  local sa=$1 sb=$2
  psql_db "$db" -At >"$tmp/a.out" 2>"$tmp/a.err" <<SQL &
begin;
$sa
select pg_sleep(3);
commit;
SQL
  local pa=$!
  sleep 1
  local rcb=0
  psql_db "$db" -At >"$tmp/b.out" 2>"$tmp/b.err" <<SQL || rcb=$?
begin;
$sb
commit;
SQL
  local rca=0; wait "$pa" || rca=$?
  echo "$rca $rcb"
}
svc="select t_res.act('service');"
sup="select t_res.act('2');"

# ---- 1. two devices, one operation id ------------------------------------------------------------
op10=$(opjson 10 1 1 1)
res=$(race "$svc select public.result_apply('$sid', '$op10'::jsonb, 'audit-upload-A1')->>'status';" \
           "$svc select public.result_apply('$sid', '$op10'::jsonb, 'audit-upload-A2')->>'status';")
check "same operation id from two devices: both calls succeed" "0 0" "$res"
check "same operation id: the first applies, the second reads already_accepted" "accepted already_accepted" "$(grep -h -E '^(accepted|already_accepted)$' "$tmp/a.out" "$tmp/b.out" | tr '\n' ' ' | sed 's/ $//')"
check "same operation id: one receipt, one new history row" "1 1" "$(q "select (select count(*) from public.result_operations where operation_id = '7a000000-0000-0000-0000-000000000010') || ' ' || (select count(*) from public.result_history where record_id = t_res.arec(1) and revision = 2)")"

# ---- 2. apply racing a revocation ----------------------------------------------------------------
# 2a. the revocation commits first: the apply is refused and writes nothing
op11=$(opjson 11 2 1 1)
before=$(q "select count(*) from public.result_operations")
res=$(race "$sup select public.result_admin('$sid','revoke',jsonb_build_object('id', t_res.grant_of('A2')));" \
           "$svc select public.result_apply('$sid', '$op11'::jsonb, 'audit-upload-A2');")
check "revocation first: the apply that waited is refused (42501)" "0 3" "$res"
check "revocation first: the refusal is the uniform 'not allowed'" "1" "$(grep -c 'not allowed' "$tmp/b.err")"
check "revocation first: the refused apply left no receipt and no record" "$before 2" "$(q "select (select count(*) from public.result_operations) || ' ' || (select revision from public.result_records where record_id = t_res.arec(1))")"
# 2b. the apply commits first: it is accepted, the revocation then waits and succeeds
res=$(race "$svc select public.result_apply('$sid', '$op11'::jsonb, 'audit-upload-A1')->>'status';" \
           "$sup select public.result_admin('$sid','revoke',jsonb_build_object('id', t_res.grant_of('A1')));")
check "apply first: both calls succeed" "0 0" "$res"
check "apply first: the apply was accepted before the revocation took effect" "accepted" "$(grep -h -E '^accepted$' "$tmp/a.out")"
check "apply first: afterwards the grant is revoked and refuses the next apply" "t 3" "$(q "select t_res.is_revoked('A1')") $(psql_db "$db" >/dev/null 2>&1 <<SQL && echo 0 || echo 3
$svc select public.result_apply('$sid', '$op11'::jsonb, 'audit-upload-A1');
SQL
)"

# ---- 3. apply racing the end of coverage -----------------------------------------------------------
# 3a. the apply (holding the coverage rows) commits first; the revocation of the coverage waits
opc1=$(opjson 20 3 1 1)
res=$(race "$svc select public.result_apply('$sid', '$opc1'::jsonb, 'audit-upload-C1')->>'status';" \
           "$sup select public.revoke_coverage(t_support.id('cov1'), 2);")
check "coverage ends after the apply: both calls succeed" "0 0" "$res"
check "coverage ends after the apply: the apply was accepted" "accepted" "$(grep -h -E '^accepted$' "$tmp/a.out")"
check "coverage ends after the apply: the coverage is revoked and the grant with it" "revoked true coverage_ended" "$(q "select (select status from public.coverage_requests where id = t_support.id('cov1')) || ' ' || t_res.is_revoked('C1') || ' ' || (select revoke_reason from public.result_grants where id = t_res.grant_of('C1'))")"
# 3b. a fresh coverage; the revocation commits first, the apply waits and is refused
psql_db "$db" >/dev/null <<'SQL'
begin;
select t_res.act('2');
insert into t_support.ids select 'cov2', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_res.act('9');
select public.accept_coverage(t_support.id('cov2'), 1);
select t_res.act('service');
select t_res.mint(1,'C2',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),jsonb_build_object('holderId',t_support.uid(9)));
select t_res.act('postgres');
commit;
SQL
opc2=$(opjson 21 4 1 1)
before=$(q "select count(*) from public.result_operations")
res=$(race "$sup select public.revoke_coverage(t_support.id('cov2'), 2);" \
           "$svc select public.result_apply('$sid', '$opc2'::jsonb, 'audit-upload-C2');")
check "coverage ends first: the apply that waited is refused" "0 3" "$res"
check "coverage ends first: the refusal is the uniform 'not allowed' (no deadlock, no other error)" "1 0" "$(grep -c 'not allowed' "$tmp/b.err") $(grep -c 'deadlock' "$tmp/b.err")"
check "coverage ends first: nothing was written" "$before" "$(q "select count(*) from public.result_operations")"

# ---- 4. apply racing the unlink of the holder ------------------------------------------------------
opu=$(opjson 30 4 1 1)
before=$(q "select count(*) from public.result_operations")
res=$(race "$sup select public.unlink_session_instructor('$sid', t_res.ins(1));" \
           "$svc select public.result_apply('$sid', '$opu'::jsonb, 'audit-upload-C2');")
check "unlink first: the apply that waited is refused" "0 3" "$res"
check "unlink first: nothing was written, no deadlock" "$before 0" "$(q "select count(*) from public.result_operations") $(grep -c 'deadlock' "$tmp/b.err")"

printf 'concurrency: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
