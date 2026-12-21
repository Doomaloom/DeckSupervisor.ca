#!/usr/bin/env bash
# Real concurrency checks for the short-lived data block (M5-6), two real sessions each:
#  1. two simultaneous claims of one reference at minute 14, repeated 50 times: exactly one wins;
#  2. a claim racing each of four revocations (unlink, supervisor replaced, coverage ended, ban), in both
#     orders: the claim that holds the row first wins and the revocation completes; the revocation that
#     holds it first refuses the claim (eight pairs);
#  3. the deadlock of assign_session_supervisor against cancel_duty (both orders), and an unrelated
#     centre's schedule write that must not wait on a handoff lock;
#  4. the purge racing a claim before and after the expiry;
#  5. expiry judged when the row lock is obtained, not when the transaction began (claim, store, issue,
#     read, key release).
# Races use the lock-queue method, never a start offset: session X holds the row lock, B starts and we
# poll pg_stat_activity until B waits, then C starts and we poll until C waits, then X commits. The
# order in which B and C get the lock is therefore known, not hoped for.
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
# T06_PATCH: a weakening patch applied after the build (negative controls); T06_SECTIONS: comma list of sections to run
if [ -n "${T06_PATCH:-}" ]; then psql_db "$db" -f "$T06_PATCH" >/dev/null; fi
want() { [ -z "${T06_SECTIONS:-}" ] || [[ ",$T06_SECTIONS," == *",$1,"* ]]; }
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
won() { grep -c '^1$' "$1" || true; }
denied() { grep -c 'not allowed' "$1" || true; }

if want 1; then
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

fi

# ---- lock-queue method ----------------------------------------------------------------------------------------------------------
psqlx() { local name=$1; shift; PGAPPNAME=$name psql -X -q -h "$host" -p "$port" -U postgres -d "$db" -At -v ON_ERROR_STOP=0 "$@"; }
waiting() { # application name: poll until exactly that session waits on a lock
  local i
  for i in $(seq 1 600); do
    [ "$(q "select count(*) from pg_stat_activity where application_name = '$1' and wait_event_type = 'Lock'")" = "1" ] && return 0
    # A finished client can never enter the queue. In particular, a planted
    # missing invalidation trigger lets a revocation commit immediately.
    if [ -n "${2:-}" ] && ! kill -0 "$2" 2>/dev/null; then
      break
    fi
    sleep 0.05
  done
  echo "FAIL concurrency: $1 was never observed waiting on a lock" >&2
  failed=$((failed + 1))
  return 1
}
xpid=""
hold() { # sql run by X in an open transaction; returns once X sits idle in that transaction
  rm -f "$tmp/x.fifo"; mkfifo "$tmp/x.fifo"
  psqlx X <"$tmp/x.fifo" >"$tmp/x.out" 2>&1 &
  xpid=$!
  exec 9>"$tmp/x.fifo"
  echo "begin; $1" >&9
  local i
  for i in $(seq 1 600); do
    [ "$(q "select count(*) from pg_stat_activity where application_name = 'X' and state = 'idle in transaction'")" = "1" ] && return 0
    sleep 0.05
  done
  echo "TIMEOUT: X does not hold its lock" >&2; return 1
}
release() { echo "commit;" >&9; exec 9>&-; wait "$xpid" || true; }
as() { echo "select t_support.as_user(t_support.uid($1));"; }
claim_sql() { echo "begin; $(as "$1") select count(*) from public.claim_handoff(t_sl.ref('$2')); commit;"; }
# race HANDOFFKEY "B sql" "C sql": X holds the handoff row; B queues first, C second; then X lets go.
race() {
  local hid; hid=$(q "select t_support.id('h_$1')")
  hold "select 1 from public.handoffs where id = '$hid' for update;"
  psqlx B -c "$2" >"$tmp/b.out" 2>"$tmp/b.err" & local pb=$!
  waiting B "$pb" || true
  psqlx C -c "$3" >"$tmp/c.out" 2>"$tmp/c.err" & local pc=$!
  waiting C "$pc" || true
  release
  wait "$pb" || true; wait "$pc" || true
}
hstate() { q "select coalesce(revoke_reason, case when claimed_at is not null then 'claimed' else 'open' end) || ' keys=' || (select count(*) from public.handoff_keys k where k.handoff_id = h.id) || ' blobs=' || (select count(*) from public.handoff_content c where c.handoff_id = h.id) from public.handoffs h where h.id = t_support.id('h_$1')"; }

if want 2; then
# ---- 2. a claim against each revocation, both orders (eight pairs) -------------------------------------------------------------
# revoke_check LABEL KEY REVOKE_SQL UNDO_SQL REASON CLAIMER
pair() {
  local label=$1 key=$2 recipient=$3 revoke=$4 undo=$5 reason=$6
  send "${key}1" "${SENDER[$key]}" "$recipient" "${CLASS[$key]}"
  race "${key}1" "$(claim_sql "$recipient" "${key}1")" "$revoke"
  check "$label: claim first: the claim succeeded" "1" "$(won "$tmp/b.out")"
  check "$label: claim first: the revocation completed without error" "0" "$(grep -c -E 'ERROR|FATAL' "$tmp/c.err" || true)"
  check "$label: claim first: the handoff is claimed, not revoked, its key released" "claimed keys=0 blobs=1" "$(hstate "${key}1")"
  psql_db "$db" >/dev/null <<<"$undo"
  send "${key}2" "${SENDER[$key]}" "$recipient" "${CLASS[$key]}"
  race "${key}2" "$revoke" "$(claim_sql "$recipient" "${key}2")"
  check "$label: revocation first: the revocation completed without error" "0" "$(grep -c -E 'ERROR|FATAL' "$tmp/b.err" || true)"
  check "$label: revocation first: the claim is refused" "1" "$(denied "$tmp/c.err")"
  check "$label: revocation first: revoked, never claimed, key and ciphertext gone" "$reason keys=0 blobs=0" "$(hstate "${key}2")"
  psql_db "$db" >/dev/null <<<"$undo"
}
declare -A SENDER CLASS
SENDER[ul]=5; CLASS[ul]=cA
pair "unlink of the sender" ul 7 "begin; $(as 7) select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo')); commit;" \
  "begin; $(as 7) select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5)); commit;" sender_authority_ended
SENDER[as]=15; CLASS[as]=cX
pair "supervisor replaced (recipient)" as 7 "begin; $(as 12) select count(*) from public.assign_session_supervisor(t_support.id('S3'), t_support.id('des4'), t_sched.rev(t_support.id('S3'))); commit;" \
  "begin; $(as 12) select count(*) from public.assign_session_supervisor(t_support.id('S3'), t_support.id('des7'), t_sched.rev(t_support.id('S3'))); commit;" recipient_authority_ended
SENDER[bn]=5; CLASS[bn]=cA
pair "ban of the sender" bn 7 "begin; update auth.users set banned_until = '2041-01-01' where id = t_support.uid(5); commit;" \
  "begin; update auth.users set banned_until = null where id = t_support.uid(5); commit;" account_disabled
# coverage: Sam (9) covers Jo's duty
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
SENDER[cv]=9; CLASS[cv]=cA
revoke_cov="begin; $(as 7) select public.revoke_coverage(t_support.id('cq1'), t_sched.ver('cq1')); commit;"
pair "coverage ended (substitute sender)" cv 7 "$revoke_cov" "$(echo "begin; delete from t_support.ids where k = 'cq1b'; select t_support.as_user(t_support.uid(7)); insert into t_support.ids select 'cq1b', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9)); select t_support.as_user(t_support.uid(9)); select public.accept_coverage(t_support.id('cq1b'), 1); select t_support.as_owner(); update t_support.ids set v = (select v from t_support.ids where k = 'cq1b') where k = 'cq1'; commit;")" coverage_cancelled

fi
if want 3; then
# ---- 3. deadlock and coupling ------------------------------------------------------------------------------------------------------
# X holds the (unrelated to the writers' own rows) open handoff of session S1; assign_session_supervisor and
# cancel_duty both reach the trigger phase behind it. Before the fix the two locked handoffs and the duty in
# opposite orders (40P01).
send base 5 7 cA
assign_s1="begin; $(as 12) select count(*) from public.assign_session_supervisor(t_support.id('S1'), t_support.id('des4'), t_sched.rev(t_support.id('S1'))); commit;"
cancel_duty_sql="begin; $(as 12) select public.cancel_duty(t_support.id('d_casey')); commit;"
race base "$assign_s1" "$cancel_duty_sql"
check "deadlock: assign_session_supervisor then cancel_duty: no deadlock, both completed" "0" "$(cat "$tmp/b.err" "$tmp/c.err" | grep -c -E 'deadlock|40P01|ERROR' || true)"
# the supervisor is put back (which opens a new supervisor duty of des7: a cancelled duty stays cancelled);
# the second order cancels that one
psql_db "$db" >/dev/null <<'SQL'
begin; select t_support.as_user(t_support.uid(12));
select count(*) from public.assign_session_supervisor(t_support.id('S1'), t_support.id('des7'), t_sched.rev(t_support.id('S1')));
commit;
delete from t_support.ids where k = 'd_casey2';
insert into t_support.ids select 'd_casey2', d.id from public.duties d where d.role_code = 'supervisor' and d.designation_id = t_support.id('des7') and d.cancelled_at is null;
SQL
send base2 5 7 cA
cancel_duty2_sql="begin; $(as 12) select public.cancel_duty(t_support.id('d_casey2')); commit;"
race base2 "$cancel_duty2_sql" "$assign_s1"
check "deadlock: cancel_duty then assign_session_supervisor: no deadlock, both completed" "0" "$(cat "$tmp/b.err" "$tmp/c.err" | grep -c -E 'deadlock|40P01|ERROR' || true)"
check "deadlock: both Cedar handoffs were revoked by the schedule changes" "1 1" "$(q "select (select count(*) from public.handoffs where id = t_support.id('h_base') and revoked_at is not null) || ' ' || (select count(*) from public.handoffs where id = t_support.id('h_base2') and revoked_at is not null)")"
psql_db "$db" >/dev/null <<'SQL'
begin; select t_support.as_user(t_support.uid(12));
select count(*) from public.assign_session_supervisor(t_support.id('S1'), t_support.id('des7'), t_sched.rev(t_support.id('S1')));
commit;
SQL

# an unrelated centre's schedule write does not wait on a handoff lock: X holds a Cedar handoff; the Lake duty is cancelled
send base3 5 7 cA
hid=$(q "select t_support.id('h_base3')")
hold "select 1 from public.handoffs where id = '$hid' for update;"
rc=0; PGAPPNAME=U timeout 15 psql -X -q -h "$host" -p "$port" -U postgres -d "$db" -At -v ON_ERROR_STOP=0 -c "begin; $(as 14) select public.cancel_duty(t_support.id('d_priya')); commit;" >"$tmp/u.out" 2>"$tmp/u.err" || rc=$?
holding=$(q "select count(*) from pg_stat_activity where application_name = 'X' and state = 'idle in transaction'")
release
check "coupling: a Lake duty cancelled while a Cedar handoff row was locked finished at once (no wait, no error)" "0 0 1" "$rc $(grep -c ERROR "$tmp/u.err" || true) $holding"
check "coupling: the Lake duty is cancelled" "t" "$(q "select cancelled_at is not null from public.duties where id = t_support.id('d_priya')")"
check "coupling: and the Cedar handoff was left alone" "open keys=1 blobs=1" "$(hstate base3)"

fi
if want 4; then
# ---- 4. purge racing a claim ----------------------------------------------------------------------------------------------------------
send pg1 5 7 cA
q "select t_sl.advance(895)" >/dev/null
purge_sql="begin; select t_support.as_service(); select (select count(*) from public.purge_short_lived()); commit;"
race pg1 "$(claim_sql 7 pg1)" "$purge_sql"
check "purge racing a claim before the expiry: the claim first in the queue succeeded" "1" "$(won "$tmp/b.out")"
check "purge racing a claim before the expiry: the purge ran without error" "0" "$(grep -c ERROR "$tmp/c.err" || true)"
check "purge racing a claim before the expiry: one claimed event, no key left" "1 0" "$(q "select (select count(*) from public.handoff_events where handoff_id = t_support.id('h_pg1') and action = 'claimed') || ' ' || (select count(*) from public.handoff_keys where handoff_id = t_support.id('h_pg1'))")"
q "select t_sl.advance(-895)" >/dev/null
send pg2 5 7 cA
q "select t_sl.advance(898)" >/dev/null
# X holds the row past the expiry (3 s of real time while the claim waits): the claim is judged when it gets the lock
hid=$(q "select t_support.id('h_pg2')")
hold "select 1 from public.handoffs where id = '$hid' for update;"
psqlx B -c "$(claim_sql 7 pg2)" >"$tmp/b.out" 2>"$tmp/b.err" & pb=$!
waiting B || true
psqlx C -c "$purge_sql" >"$tmp/c.out" 2>"$tmp/c.err" & pc=$!
waiting C || true
sleep 3
release
wait "$pb" || true; wait "$pc" || true
q "select t_sl.advance(-898)" >/dev/null
check "purge racing a claim after the expiry: the claim that waited past the expiry is refused" "1" "$(denied "$tmp/b.err")"
check "purge racing a claim after the expiry: the purge expired it and removed key and ciphertext" "expired keys=0 blobs=0" "$(hstate pg2)"

fi
if want 5; then
# ---- 5. expiry is judged when the row lock is obtained (S3) ---------------------------------------------------------------------------
# five calls begin before their deadline, wait on a row lock for 3 s of real time, and must be judged after it.
send st_claim 5 7 cA
send st_read 7 5 cA
psql_db "$db" >/dev/null <<<"begin; $(as 5) select count(*) from public.claim_handoff(t_sl.ref('st_read')); commit;"
psql_db "$db" >/dev/null <<SQL
begin;
$(as 5)
select h.handoff_id, h.ref from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cB')], t_support.uid(7)) h \\gset st_store_
select public.issue_handoff_key(:'st_store_handoff_id');
insert into t_support.ids values ('h_st_store', :'st_store_handoff_id');
select h.handoff_id from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cB')], t_support.uid(7)) h \\gset st_issue_
insert into t_support.ids values ('h_st_issue', :'st_issue_handoff_id');
commit;
SQL
q "select t_sl.advance(898)" >/dev/null
lock_all="select 1 from public.handoffs where id in (t_support.id('h_st_claim'), t_support.id('h_st_read'), t_support.id('h_st_store'), t_support.id('h_st_issue')) for update;"
hold "$lock_all"
psqlx B1 -c "begin; $(as 7) select count(*) from public.claim_handoff(t_sl.ref('st_claim')); commit;" >"$tmp/s1.out" 2>"$tmp/s1.err" & p1=$!
psqlx B2 -c "begin; $(as 5) select length(public.read_handoff_content(t_support.id('h_st_read'))); commit;" >"$tmp/s2.out" 2>"$tmp/s2.err" & p2=$!
psqlx B3 -c "begin; $(as 5) select public.store_handoff_content(t_support.id('h_st_store'), '\\x0102'); commit;" >"$tmp/s3.out" 2>"$tmp/s3.err" & p3=$!
psqlx B4 -c "begin; $(as 5) select length(public.issue_handoff_key(t_support.id('h_st_issue'))); commit;" >"$tmp/s4.out" 2>"$tmp/s4.err" & p4=$!
for n in B1 B2 B3 B4; do waiting "$n" || true; done
sleep 3
release
wait "$p1" "$p2" "$p3" "$p4" || true
q "select t_sl.advance(-898)" >/dev/null
check "stale clock: a claim that began before the expiry and got the lock after it is refused" "1" "$(denied "$tmp/s1.err")"
check "stale clock: and released no key (it is still there for the purge)" "open keys=1 blobs=1" "$(hstate st_claim)"
check "stale clock: a content read that waited past the expiry is refused" "1" "$(denied "$tmp/s2.err")"
check "stale clock: a content store that waited past the expiry is refused" "1" "$(denied "$tmp/s3.err")"
check "stale clock: a key issue that waited past the expiry is refused" "1" "$(denied "$tmp/s4.err")"
check "stale clock: neither the store nor the issue left a trace" "0 0" "$(q "select (select count(*) from public.handoffs where id = t_support.id('h_st_store') and content_stored_at is not null) || ' ' || (select count(*) from public.handoffs where id = t_support.id('h_st_issue') and key_issued_at is not null)")"
# the key release: a roster key issued now ends in 8 hours; the call waits on the key row past that moment
psql_db "$db" >/dev/null <<<"begin; $(as 5) select count(*) from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cB')); commit;"
q "select t_sl.advance(8 * 3600 - 2)" >/dev/null
hold "select 1 from public.workspace_keys where account_id = t_support.uid(5) and kind = 'roster' and work_id = t_support.id('cB')::text and revoked_at is null for update;"
psqlx B -c "begin; $(as 5) select length(material) from public.release_workspace_key('roster', t_support.id('cB')::text); commit;" >"$tmp/b.out" 2>"$tmp/b.err" & pb=$!
waiting B || true
sleep 3
release
wait "$pb" || true
q "select t_sl.advance(-(8 * 3600 - 2))" >/dev/null
check "stale clock: a key release that began before the 8 hours and got the row after them is refused" "1" "$(denied "$tmp/b.err")"

fi

if want 6; then
# ---- 6. first issue of a roster key from two sessions; stamps taken after the lock -------------------------------------------------
# Exercise the insert fallback separately from the public per-account lock.
# X stages Jo's first key directly through the internal insert function.
# C must wait on the unique index, then get the same key when X commits.
hold "select o_ref from app_private.clock_now() as stamp,
  app_private.key_ws_issue(t_support.uid(5), 'roster', t_support.id('S1'), t_support.id('cA'),
                           stamp, stamp + interval '8 hours', null, stamp);"
psqlx C -c "begin; $(as 5) select key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA')); commit;" >"$tmp/c.out" 2>"$tmp/c.err" & pc=$!
waiting C || true
release
wait "$pc" || true
xref=$(grep -E '^[0-9a-f-]{36}$' "$tmp/x.out" | head -1 || true); cref=$(grep -E '^[0-9a-f-]{36}$' "$tmp/c.out" | head -1 || true)
check "first issue from two sessions: the second one did not fail" "0" "$(grep -c -E 'ERROR|duplicate' "$tmp/c.err" || true)"
check "first issue from two sessions: both got the same key and only one row exists" "1 true" "$(q "select count(*) || ' ' || bool_and(id::text = '$xref' and id::text = '$cref') from public.workspace_keys where account_id = t_support.uid(5) and kind = 'roster' and work_id = t_support.id('cA')::text and revoked_at is null")"
# A batch and a single issue share the account lock before either counts
# live keys. Waiting on the same work row alone cannot enforce the account cap.
hold "$(as 5) select key_ref from public.roster_workspace_keys(auth.uid(), array[t_support.id('cA')], t_support.id('S1'));"
psqlx C -c "begin; $(as 5) select key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA')); commit;" >"$tmp/c.out" 2>"$tmp/c.err" & pc=$!
waiting C "$pc" || true
check "single issue waits on the batch account lock" "1" "$(q "select count(*) from pg_stat_activity where datname = current_database() and application_name = 'C' and wait_event_type = 'Lock' and wait_event = 'advisory'")"
release
wait "$pc" || true
check "single issue returns the original key after the batch" "$xref" "$(grep -E '^[0-9a-f-]{36}$' "$tmp/c.out" | head -1 || true)"
# a cancel that waited stamps its revocation when it got the lock, not when it began
send cl1 5 7 cA
hid=$(q "select t_support.id('h_cl1')")
hold "select 1 from public.handoffs where id = '$hid' for update;"
psqlx B -c "begin; $(as 7) select public.cancel_handoff(t_support.id('h_cl1')); commit;" >"$tmp/b.out" 2>"$tmp/b.err" & pb=$!
waiting B || true
t0=$(q "select app_private.clock_now()")
sleep 1
release
wait "$pb" || true
check "stamps after the lock: a cancel that waited stamps its revocation after the wait began" "t" "$(q "select revoked_at >= '$t0'::timestamptz from public.handoffs where id = '$hid'")"
# the same for the revalidation a trigger runs at commit
send rl1 5 7 cA
hid=$(q "select t_support.id('h_rl1')")
hold "select 1 from public.handoffs where id = '$hid' for update;"
psqlx B -c "begin; $(as 7) select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo')); commit;" >"$tmp/b.out" 2>"$tmp/b.err" & pb=$!
waiting B || true
t0=$(q "select app_private.clock_now()")
sleep 1
release
wait "$pb" || true
check "stamps after the lock: a revalidation that waited stamps its revocation after the wait began" "sender_authority_ended true" "$(q "select revoke_reason || ' ' || (revoked_at >= '$t0'::timestamptz) from public.handoffs where id = '$hid'")"
psql_db "$db" >/dev/null <<<"begin; $(as 7) select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5)); commit;"
fi

printf 'concurrency: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
