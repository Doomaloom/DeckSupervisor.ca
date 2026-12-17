#!/usr/bin/env bash
# Real concurrency check for the coverage guards (M5-3): two sessions race to accept competing offers
# for the same work. The duty row lock serialises them, the unique index on held meetings decides, and
# exactly one acceptance may win. Also races two plain acceptances on a duty nobody covers yet.
#
#   t03_concurrency.sh --host <socket dir> --port <port>
#
# Creates and drops only the database swimtest_c3_race on the server it is given.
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

db=swimtest_c3_race
psql_db() { local d=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$d" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-c3.XXXXXX)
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

# Committed setup: the persona world; Dana covers Kim's duty (ra); Casey offers two replacements
# (rb to Sam, rc to Kim's colleague account 8); Jo offers Jo's duty to Sam and to Dana (rj1, rj2).
psql_db "$db" >/dev/null <<'SQL'
begin;
select t_sched.world();
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'ra', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(10));
select t_support.as_user(t_support.uid(10));
select public.accept_coverage(t_support.id('ra'), 1);
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rj1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
insert into t_support.ids select 'rj2', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(10));
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rb', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(9), null, t_support.id('ra'));
insert into t_support.ids select 'rc', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(8), null, t_support.id('ra'));
select t_support.as_owner();
select t_sched.at('2040-01-07 09:30');
commit;
SQL
q() { psql_db "$db" -At -c "$1"; }
rb=$(q "select t_support.id('rb')"); rc=$(q "select t_support.id('rc')"); ra=$(q "select t_support.id('ra')")
rj1=$(q "select t_support.id('rj1')"); rj2=$(q "select t_support.id('rj2')")

race() { # request A, account number A, request B, account number B ; A holds its transaction open for 3 s
  local reqa=$1 acta=$2 reqb=$3 actb=$4
  psql_db "$db" >"$tmp/a.out" 2>"$tmp/a.err" <<SQL &
begin;
select t_support.as_user(t_support.uid($acta));
select public.accept_coverage('$reqa', 1);
select pg_sleep(3);
commit;
SQL
  local pa=$!
  sleep 1
  local rcb=0
  psql_db "$db" >"$tmp/b.out" 2>"$tmp/b.err" <<SQL || rcb=$?
begin;
select t_support.as_user(t_support.uid($actb));
select public.accept_coverage('$reqb', 1);
commit;
SQL
  local rca=0; wait "$pa" || rca=$?
  echo "$rca $rcb"
}

# Race 1: competing replacements of the same accepted coverage.
res=$(race "$rb" 9 "$rc" 8)
check "replacements: the first acceptance succeeds, the second is refused" "0 3" "$res"
check "replacements: the loser is refused because the coverage it replaces is gone" "1" "$(grep -c 'no longer in force' "$tmp/b.err")"
check "replacements: exactly one meeting holder, the winner" "$rb" "$(q "select request_id from public.coverage_meetings where duty_id = t_support.id('d_kim') and holds")"
check "replacements: one holder in total" "1" "$(q "select count(*) from public.coverage_meetings where duty_id = t_support.id('d_kim') and holds")"
check "replacements: the winner is accepted, the loser still pending at version 1" "accepted pending 1" "$(q "select (select status from public.coverage_requests where id = '$rb') || ' ' || (select status from public.coverage_requests where id = '$rc') || ' ' || (select version from public.coverage_requests where id = '$rc')")"
check "replacements: the replaced request is ended exactly once" "replaced 1" "$(q "select (select status from public.coverage_requests where id = '$ra') || ' ' || (select count(*) from public.coverage_events where request_id = '$ra' and action = 'replaced')")"
check "replacements: the loser left no acceptance event" "0" "$(q "select count(*) from public.coverage_events where request_id = '$rc' and action = 'accepted'")"

# Race 2: two plain offers on a duty nobody covers yet; the later started one runs second.
res=$(race "$rj2" 10 "$rj1" 9)
check "plain offers: one wins, one is refused" "0 3" "$res"
check "plain offers: the refusal is the overlap error" "1" "$(grep -c 'overlapping coverage' "$tmp/b.err")"
check "plain offers: one holder per meeting (two meetings, one request)" "2 1" "$(q "select count(*) || ' ' || count(distinct request_id) from public.coverage_meetings where duty_id = t_support.id('d_jo') and holds")"
check "plain offers: the winner is the first started" "accepted pending" "$(q "select (select status from public.coverage_requests where id = '$rj2') || ' ' || (select status from public.coverage_requests where id = '$rj1')")"

# Race 3: S1 and S3 have different session locks but the same shift instants.
# Hold the first insert uncommitted until the second transaction is waiting.
psql_db "$db" -At >"$tmp/first" <<SQL &
begin;
select t_support.as_user(t_support.uid(7));
select public.materialise_shifts(t_support.id('S1'), array['2040-01-14'::date]);
\! touch "$tmp/inserted"
\! for i in \$(seq 1 100); do [ -f "$tmp/release" ] && break; sleep 0.1; done
commit;
SQL
first=$!
for i in {1..100}; do [ -f "$tmp/inserted" ] && break; sleep 0.1; done
psql_db "$db" -At >"$tmp/second" <<'SQL' &
begin;
set local application_name = 'second_materialisation';
select t_support.as_user(t_support.uid(7));
select public.materialise_shifts(t_support.id('S3'), array['2040-01-14'::date]);
commit;
SQL
second=$!
for i in {1..50}; do
  blocked=$(q "select count(*) from pg_stat_activity where datname = current_database() and application_name = 'second_materialisation' and wait_event_type = 'Lock'")
  [ "$blocked" = 1 ] && break
  sleep 0.1
done
touch "$tmp/release"
wait "$first"
wait "$second"
check "shared shift waits for the concurrent insert" 1 "$blocked"
check "shared shift created once" "1 0" "$(tail -1 "$tmp/first") $(tail -1 "$tmp/second")"
scope="centre_id = t_support.id('cedar') and starts_at = '2040-01-14 14:00Z'"
check "one shift with both sessions' meetings and instructor duties" "1|2|4|3" "$(q "
  select count(distinct sh.id), count(distinct c.session_id), count(distinct m.id), count(distinct d.id)
  from (select id from public.shifts where $scope) sh
  left join public.meetings m on m.shift_id = sh.id
  left join public.classes c on c.id = m.class_id
  left join public.duties d on d.shift_id = sh.id and d.session_instructor_id = c.session_instructor_id")"
q "begin; select t_support.as_user(t_support.uid(7));
   select public.cancel_shift((select id from public.shifts where $scope));
   select public.materialise_shifts(t_support.id('S3'), array['2040-01-14'::date]); commit" >/dev/null
check "cancelled shared shift stays cancelled without recreation" "1|1" "$(q "select count(*), count(cancelled_at) from public.shifts where $scope")"

printf 'concurrency: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
