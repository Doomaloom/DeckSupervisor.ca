#!/usr/bin/env bash
# Real concurrency checks for the short-lived data block (M5-6), two real sessions each:
#  1. two simultaneous claims of one reference at minute 14, repeated 50 times: exactly one wins;
#  2. a claim racing a revocation (an unlink of the sender), both orders;
#  3. a claim racing the end of coverage (a substitute sender), both orders;
#  4. the purge racing a claim at the expiry boundary.
#
#   t06_concurrency.sh --host <socket dir> --port <port>
#
# Creates and drops only the database swimtest_c6_race on the server it is given.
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

db=swimtest_c6_race
runs=${T06_RUNS:-50}
psql_db() { local d=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$d" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-c6.XXXXXX)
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
psql_db "$db" -f "$here/fixtures/shortlived_world.sql" >/dev/null
q() { psql_db "$db" -At -c "$1"; }
psql_db "$db" >/dev/null <<'SQL'
begin;
select t_sched.world();
commit;
select t_sched.at('2040-01-07 10:00');
SQL

# send(key sender recipient class): committed prepare + key + content
send() {
  psql_db "$db" >/dev/null <<SQL
begin;
select t_sl.send('$1', $2, $3, array['$4']);
commit;
SQL
}
# two sessions released together: $1 = A's sql, $2 = B's sql, $3 = delay before B starts (seconds)
# Each sql runs in one transaction as the given persona; output goes to $tmp/a.out|b.out (+ .err).
run_pair() {
  local sa=$1 sb=$2 delay=${3:-0}
  psql_db "$db" -At -v ON_ERROR_STOP=0 >"$tmp/a.out" 2>"$tmp/a.err" <<<"$sa" &
  local pa=$!
  sleep "$delay"
  psql_db "$db" -At -v ON_ERROR_STOP=0 >"$tmp/b.out" 2>"$tmp/b.err" <<<"$sb" &
  local pb=$!
  wait "$pa" || true; wait "$pb" || true
}
won() { grep -c '^1$' "$1" || true; }
denied() { grep -c 'not allowed' "$1" || true; }

# ---- 1. two simultaneous claims at minute 14, repeated -------------------------------------------------------------
wins=0; both=0; none=0; total=0; batch_runs=10
for ((b = 0; b < runs / batch_runs; b++)); do
  for i in 1 2 3 4 5; do send "a${b}_$i" 5 7 cA; send "d${b}_$i" 10 7 cC; done
  q "select t_sl.advance(14 * 60)" >/dev/null
  for k in "a${b}_1" "a${b}_2" "a${b}_3" "a${b}_4" "a${b}_5" "d${b}_1" "d${b}_2" "d${b}_3" "d${b}_4" "d${b}_5"; do
    ref=$(q "select t_sl.ref('$k')")
    until_ts=$(q "select extract(epoch from clock_timestamp()) + 0.6")
    sql="begin; select t_support.as_user(t_support.uid(7)); select pg_sleep_until(to_timestamp($until_ts)); select count(*) from public.claim_handoff('$ref'); commit;"
    psql_db "$db" -At -v ON_ERROR_STOP=0 >"$tmp/a.out" 2>"$tmp/a.err" <<<"$sql" &
    pa=$!
    psql_db "$db" -At -v ON_ERROR_STOP=0 >"$tmp/b.out" 2>"$tmp/b.err" <<<"$sql" &
    pb=$!
    wait "$pa" || true; wait "$pb" || true
    n=$(( $(won "$tmp/a.out") + $(won "$tmp/b.out") ))
    total=$((total + 1))
    if [ "$n" -eq 1 ]; then wins=$((wins + 1)); elif [ "$n" -eq 2 ]; then both=$((both + 1)); else none=$((none + 1)); fi
  done
  q "select t_sl.advance(-14 * 60)" >/dev/null
done
printf 'claim race: %d runs, exactly one winner in %d, both won in %d, none won in %d\n' "$total" "$wins" "$both" "$none"
check "two simultaneous claims at minute 14: exactly one succeeded in every one of $runs runs" "$runs" "$wins"
check "no run let both claim" "0" "$both"
check "every handoff was claimed exactly once (one claimed event each)" "$runs $runs" "$(q "select count(*) || ' ' || count(distinct handoff_id) from public.handoff_events where action = 'claimed'")"
check "no key remains for a claimed handoff" "0" "$(q "select count(*) from public.handoff_keys")"

# ---- 2. claim racing a revocation (unlink of the sender), both orders ---------------------------------------------------
relink="select t_support.as_user(t_support.uid(7)); select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));"
claim_sql() { echo "begin; select t_support.as_user(t_support.uid(7)); select count(*) from public.claim_handoff('$1'); select pg_sleep($2); commit;"; }
unlink_sql="begin; select t_support.as_user(t_support.uid(7)); select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo')); select pg_sleep(\$S); commit;"

send rv1 5 7 cA
ref=$(q "select t_sl.ref('rv1')")
# claim first (holds its transaction open 2 s), the unlink starts 0.7 s later and waits on the handoff row
run_pair "$(claim_sql "$ref" 2)" "${unlink_sql//\$S/0}" 0.7
check "claim first, unlink second: the claim succeeded" "1" "$(won "$tmp/a.out")"
check "claim first, unlink second: the unlink also completed" "0" "$(grep -c ERROR "$tmp/b.err" || true)"
check "claim first, unlink second: the handoff is claimed and not revoked" "claimed" "$(q "select case when claimed_at is not null and revoked_at is null then 'claimed' else 'other' end from public.handoffs where id = t_support.id('h_rv1')")"
psql_db "$db" >/dev/null <<<"begin; $relink commit;"

send rv2 5 7 cA
ref=$(q "select t_sl.ref('rv2')")
# unlink first (holds 2 s, its trigger has locked and revoked the handoff), the claim starts 0.7 s later and waits
run_pair "${unlink_sql//\$S/2}" "$(claim_sql "$ref" 0)" 0.7
# (A = unlink, B = claim in this order)
check "unlink first, claim second: the claim is refused" "1" "$(denied "$tmp/b.err")"
check "unlink first, claim second: the handoff is revoked, never claimed" "sender_authority_ended" "$(q "select case when claimed_at is null then revoke_reason end from public.handoffs where id = t_support.id('h_rv2')")"
check "unlink first, claim second: key and ciphertext are gone" "0 0" "$(q "select (select count(*) from public.handoff_keys) || ' ' || (select count(*) from public.handoff_content c join public.handoffs h on h.id = c.handoff_id where h.id = t_support.id('h_rv2'))")"
psql_db "$db" >/dev/null <<<"begin; $relink commit;"

# ---- 3. claim racing the end of coverage ---------------------------------------------------------------------------------
psql_db "$db" >/dev/null <<'SQL'
select t_sched.at('2040-01-06 20:00');
begin;
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'cq1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('cq1'), 1);
commit;
select t_sched.at('2040-01-07 10:00');
SQL
send cv1 9 7 cA
ref=$(q "select t_sl.ref('cv1')")
revoke_sql() { echo "begin; select t_support.as_user(t_support.uid(7)); select public.revoke_coverage(t_support.id('$1'), t_sched.ver('$1')); select pg_sleep($2); commit;"; }
run_pair "$(claim_sql "$ref" 2)" "$(revoke_sql cq1 0)" 0.7
check "claim first, coverage ended second: the claim succeeded" "1" "$(won "$tmp/a.out")"
check "claim first, coverage ended second: the revocation completed" "0" "$(grep -c ERROR "$tmp/b.err" || true)"
check "claim first, coverage ended second: claimed, not revoked" "claimed" "$(q "select case when claimed_at is not null and revoked_at is null then 'claimed' else 'other' end from public.handoffs where id = t_support.id('h_cv1')")"
psql_db "$db" >/dev/null <<'SQL'
begin;
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'cq2', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('cq2'), 1);
commit;
SQL
send cv2 9 7 cA
ref=$(q "select t_sl.ref('cv2')")
run_pair "$(revoke_sql cq2 2)" "$(claim_sql "$ref" 0)" 0.7
check "coverage ended first, claim second: the claim is refused" "1" "$(denied "$tmp/b.err")"
check "coverage ended first, claim second: revoked for coverage, never claimed" "coverage_cancelled" "$(q "select case when claimed_at is null then revoke_reason end from public.handoffs where id = t_support.id('h_cv2')")"

# ---- 4. purge racing a claim at the expiry boundary ------------------------------------------------------------------------
send pg1 5 7 cA
ref=$(q "select t_sl.ref('pg1')")
q "select t_sl.advance(899)" >/dev/null
# the claim starts about 0.2 s after the prepare (clock 899.2 s: before expiry), the purge 1.4 s later (clock about 900.6 s: after)
run_pair "$(claim_sql "$ref" 3)" "begin; select (select count(*) from public.purge_short_lived()); commit;" 1.4
q "select t_sl.advance(-899)" >/dev/null
check "purge racing a claim: the claim that began before expiry succeeded" "1" "$(won "$tmp/a.out")"
check "purge racing a claim: the purge ran without error (it waited for the row lock)" "0" "$(grep -c ERROR "$tmp/b.err" || true)"
check "purge racing a claim: exactly one claim event, key released once, ciphertext purged" "1 0 0" "$(q "select (select count(*) from public.handoff_events where handoff_id = t_support.id('h_pg1') and action = 'claimed') || ' ' || (select count(*) from public.handoff_keys where handoff_id = t_support.id('h_pg1')) || ' ' || (select count(*) from public.handoff_content where handoff_id = t_support.id('h_pg1'))")"
check "purge racing a claim: delivery after expiry is refused" "1" "$(psql_db "$db" -At -v ON_ERROR_STOP=0 2>&1 <<<"begin; select t_support.as_user(t_support.uid(7)); select t_sl.advance(900); select public.read_handoff_content(t_support.id('h_pg1')); rollback;" | grep -c 'not allowed' || true)"
q "select 1" >/dev/null

printf 'concurrency: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
