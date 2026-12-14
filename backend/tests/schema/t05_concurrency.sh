#!/usr/bin/env bash
# Real concurrency checks for the results block (M5-5), two real sessions each, every race on a fresh
# clone of one committed world (create database ... template):
#   1. two devices applying the same operation id: applied once, the other gets already_accepted;
#   2. apply racing a grant revocation, in both orders: the revocation and the apply serialise;
#   3. apply racing the end of coverage, in both orders: either the apply commits first (and the end
#      follows) or the apply sees the ended coverage and is refused, with nothing written;
#   4. apply racing an unlink of the holder;
#   5. mint racing the creator's loss of authority (session supervisor replaced, holder unlinked,
#      the creator's coverage revoked), in both orders.
# The first session holds its transaction open (pg_sleep after its statement). The second is started
# only once pg_stat_activity shows the first sleeping, and the check requires pg_stat_activity to show
# the second WAITING on a lock: the overlap is proven, not assumed.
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
  for d in $(psql_db postgres -At -c "select datname from pg_database where datname like '${db}\\_r%'" 2>/dev/null); do psql_db postgres -c "drop database if exists $d with (force)" >/dev/null 2>&1 || true; done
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

# Committed setup (the template): the persona world; Sam covers Jo's duty (cov1); Alex covers Casey's
# supervisor duty (cov_a); a registry; grants A1, A2 (Jo), C1 (Sam on the coverage), K1 (minted by Alex under
# his coverage). Jo's first attendance is accepted. The clock sits inside both coverage windows.
psql_db "$db" >/dev/null <<'SQL'
begin;
select t_sched.world();
select t_sched.at('2040-01-06 20:00');
select t_res.act('7');
insert into t_support.ids select 'cov1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_res.act('9');
select public.accept_coverage(t_support.id('cov1'), 1);
select t_res.act('2');
insert into t_support.ids select 'cov_a', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4));
select t_res.act('4');
select public.accept_coverage(t_support.id('cov_a'), 1);
select t_res.act('postgres');
select t_sched.at('2040-01-07 09:30');
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_res.act('service');
select t_res.mint(1,'A1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_res.mint(1,'A2',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_res.mint(1,'C1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),jsonb_build_object('holderId',t_support.uid(9)));
select t_res.mint(1,'K1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{}','4');
select t_res.st(t_res.op(1),'audit-upload-A1');
select t_res.act('postgres');
commit;
SQL
# the clock offset is a committed row, so every clone keeps it

echo 0 >"$tmp/n"; echo "" >"$tmp/cur"
q() { psql_db "$(cat "$tmp/cur")" -At -c "$1"; }
opjson() { q "select t_res.op($1,$2,$3,$4)::text"; }

# race SQL-A SQL-B: a fresh clone; A holds its transaction open 3 s; B starts once A sleeps and must be
# seen waiting on a lock. Echoes "rcA rcB blocked" and leaves the clone in $cur for the checks.
race() {
  local sa=$1 sb=$2 i s blocked=no
  local n cur; n=$(( $(cat "$tmp/n") + 1 )); echo "$n" >"$tmp/n"; cur="${db}_r$n"; echo "$cur" >"$tmp/cur"
  psql_db postgres -c "create database $cur template $db" >/dev/null
  psql_db "$cur" -At >"$tmp/a.out" 2>"$tmp/a.err" <<SQL &
begin;
$sa
select pg_sleep(3);
commit;
SQL
  local pa=$!
  for i in $(seq 1 100); do
    s=$(psql_db postgres -At -c "select count(*) from pg_stat_activity where datname='$cur' and wait_event='PgSleep'")
    [ "$s" = 1 ] && break; sleep 0.05
  done
  local rcb=0
  psql_db "$cur" -At >"$tmp/b.out" 2>"$tmp/b.err" <<SQL &
begin;
$sb
commit;
SQL
  local pb=$!
  for i in $(seq 1 100); do
    s=$(psql_db postgres -At -c "select count(*) from pg_stat_activity where datname='$cur' and wait_event_type='Lock'")
    if [ "$s" -ge 1 ]; then blocked=yes; break; fi; sleep 0.05
  done
  local rca=0; wait "$pa" || rca=$?
  wait "$pb" || rcb=$?
  echo "$rca $rcb $blocked"
}
done_race() { psql_db postgres -c "drop database if exists $(cat "$tmp/cur") with (force)" >/dev/null 2>&1 || true; }
svc="select t_res.act('service');"
sup="select t_res.act('2');"
prog="select t_res.act('12');"
mintsql() { echo "$svc select t_res.mint(1,'$1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{}','$2');"; }

# ---- 1. two devices, one operation id ------------------------------------------------------------
op10=$(psql_db "$db" -At -c "select t_res.op(10,1,1,1)::text")
res=$(race "$svc select public.result_apply(t_res.sid(), '$op10'::jsonb, 'audit-upload-A1')->>'status';" \
           "$svc select public.result_apply(t_res.sid(), '$op10'::jsonb, 'audit-upload-A2')->>'status';")
check "same operation id from two devices: both calls succeed, the second was seen waiting" "0 0 yes" "$res"
check "same operation id: the first applies, the second reads already_accepted" "accepted already_accepted" "$(cat "$tmp/a.out" "$tmp/b.out" | grep -E '^(accepted|already_accepted)$' | tr '\n' ' ' | sed 's/ $//')"
check "same operation id: one receipt, one new history row" "1 1" "$(q "select (select count(*) from public.result_operations where operation_id = '7a000000-0000-0000-0000-000000000010') || ' ' || (select count(*) from public.result_history where record_id = t_res.arec(1) and revision = 2)")"
done_race

# ---- 2. apply racing a revocation ----------------------------------------------------------------
op11=$(psql_db "$db" -At -c "select t_res.op(11,1,1,1)::text")
res=$(race "$sup select public.result_admin(t_res.sid(),'revoke',jsonb_build_object('id', t_res.grant_of('A2')));" \
           "$svc select public.result_apply(t_res.sid(), '$op11'::jsonb, 'audit-upload-A2');")
check "revocation first: the apply that waited is refused (42501), seen waiting" "0 3 yes" "$res"
check "revocation first: the refusal is the uniform 'not allowed'" "1" "$(grep -c 'not allowed' "$tmp/b.err")"
check "revocation first: the refused apply left no receipt and no history" "0 0" "$(q "select (select count(*) from public.result_operations where operation_id = '7a000000-0000-0000-0000-000000000011') || ' ' || (select count(*) from public.result_history where record_id = t_res.arec(1) and revision = 2)")"
done_race
res=$(race "$svc select public.result_apply(t_res.sid(), '$op11'::jsonb, 'audit-upload-A1')->>'status';" \
           "$sup select public.result_admin(t_res.sid(),'revoke',jsonb_build_object('id', t_res.grant_of('A1')));")
check "apply first: both calls succeed, the revocation was seen waiting" "0 0 yes" "$res"
check "apply first: the apply was accepted before the revocation took effect" "accepted" "$(grep -E '^accepted$' "$tmp/a.out")"
check "apply first: afterwards the grant is revoked" "t" "$(q "select t_res.is_revoked('A1')")"
done_race

# ---- 3. apply racing the end of coverage ---------------------------------------------------------
opc1=$(psql_db "$db" -At -c "select t_res.op(20,1,1,1)::text")
res=$(race "$svc select public.result_apply(t_res.sid(), '$opc1'::jsonb, 'audit-upload-C1')->>'status';" \
           "$sup select public.revoke_coverage(t_support.id('cov1'), 2);")
check "coverage ends after the apply: both calls succeed, the end was seen waiting" "0 0 yes" "$res"
check "coverage ends after the apply: the apply was accepted" "accepted" "$(grep -E '^accepted$' "$tmp/a.out")"
check "coverage ends after the apply: the coverage is revoked and the grant with it" "revoked true coverage_ended" "$(q "select (select status from public.coverage_requests where id = t_support.id('cov1')) || ' ' || t_res.is_revoked('C1') || ' ' || (select revoke_reason from public.result_grants where id = t_res.grant_of('C1'))")"
done_race
before=$(psql_db "$db" -At -c "select count(*) from public.result_operations")
res=$(race "$sup select public.revoke_coverage(t_support.id('cov1'), 2);" \
           "$svc select public.result_apply(t_res.sid(), '$opc1'::jsonb, 'audit-upload-C1');")
check "coverage ends first: the apply that waited is refused, seen waiting" "0 3 yes" "$res"
check "coverage ends first: the refusal is the uniform 'not allowed' (no deadlock, no other error)" "1 0" "$(grep -c 'not allowed' "$tmp/b.err") $(grep -c 'deadlock' "$tmp/b.err")"
check "coverage ends first: nothing was written" "$before" "$(q "select count(*) from public.result_operations")"
done_race

# ---- 4. apply racing the unlink of the holder ------------------------------------------------------
opu=$(psql_db "$db" -At -c "select t_res.op(30,1,1,1)::text")
res=$(race "$sup select public.unlink_session_instructor(t_res.sid(), t_res.ins(1));" \
           "$svc select public.result_apply(t_res.sid(), '$opu'::jsonb, 'audit-upload-A1');")
check "unlink first: the apply that waited is refused, seen waiting" "0 3 yes" "$res"
check "unlink first: nothing was written, no deadlock" "$before 0" "$(q "select count(*) from public.result_operations") $(grep -c 'deadlock' "$tmp/b.err")"
done_race

# ---- 5. mint racing the creator's loss of authority ------------------------------------------------
# 5a. the session's supervisor is replaced
res=$(race "$prog select public.assign_session_supervisor(t_res.sid(), t_support.id('des4'), t_sched.rev(t_res.sid()));" "$(mintsql M1 2)")
check "supervisor replaced first: the mint that waited is refused, seen waiting" "0 3 yes" "$res"
check "supervisor replaced first: no grant was created, the refusal is uniform" "0 1" "$(q "select count(*) from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-M1','UTF8')),'hex')") $(grep -c 'not allowed' "$tmp/b.err")"
done_race
res=$(race "$(mintsql M2 2)" "$prog select public.assign_session_supervisor(t_res.sid(), t_support.id('des4'), t_sched.rev(t_res.sid()));")
check "mint first: both calls succeed, the replacement was seen waiting" "0 0 yes" "$res"
check "mint first: the grant exists and the replacement revoked it (supervisor_changed)" "true supervisor_changed" "$(q "select revoked || ' ' || revoke_reason from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-M2','UTF8')),'hex')")"
done_race
# 5b. the holder is unlinked
res=$(race "$sup select public.unlink_session_instructor(t_res.sid(), t_res.ins(1));" "$(mintsql M3 2)")
check "holder unlinked first: the mint that waited is refused, seen waiting" "0 3 yes" "$res"
check "holder unlinked first: no grant was created" "0" "$(q "select count(*) from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-M3','UTF8')),'hex')")"
done_race
res=$(race "$(mintsql M4 2)" "$sup select public.unlink_session_instructor(t_res.sid(), t_res.ins(1));")
check "mint first: both calls succeed, the unlink was seen waiting" "0 0 yes" "$res"
check "mint first: the grant exists and the unlink revoked it (instructor_changed)" "true instructor_changed" "$(q "select revoked || ' ' || revoke_reason from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-M4','UTF8')),'hex')")"
done_race
# 5c. the creator's own coverage (Alex) is revoked
res=$(race "$sup select public.revoke_coverage(t_support.id('cov_a'), 2);" "$(mintsql M5 4)")
check "creator's coverage revoked first: the mint that waited is refused, seen waiting" "0 3 yes" "$res"
check "creator's coverage revoked first: no grant was created" "0" "$(q "select count(*) from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-M5','UTF8')),'hex')")"
done_race
res=$(race "$(mintsql M6 4)" "$sup select public.revoke_coverage(t_support.id('cov_a'), 2);")
check "mint first: both calls succeed, the revocation was seen waiting" "0 0 yes" "$res"
check "mint first: the grant exists, rests on the creator's coverage and the end revoked it (coverage_ended)" "true coverage_ended true" "$(q "select revoked || ' ' || revoke_reason || ' ' || (creator_coverage_request_id = t_support.id('cov_a')) from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-M6','UTF8')),'hex')")"
done_race

printf 'concurrency: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
