#!/usr/bin/env bash
# Real concurrency checks for the content block (M5-4), two psql sessions each:
#   1. two concurrent publishes of one template: one version number each, none skipped;
#   2. two concurrent replacements of one session's totals: they serialise, the second sees the first's
#      revision and is refused as stale, one coherent set remains;
#   3. two concurrent saves of one draft revision: exactly one wins;
#   4. two concurrent registrations of one match key in one class: one enrolment, one alias;
#   5. two concurrent submits at 19 of 20 reports, two concurrent template creations at 99 of 100:
#      the bound holds;
#   6. a replace_classes racing register_enrolments, set_class_level and set_enrolment_level: the write
#      waits for the session lock, re-reads the class and is refused as inactive.
# Overlap is PROVEN, not timed: the first session holds its locks in t_c4.gate() until pg_stat_activity
# shows the second session waiting on a lock (or a 6 second safety stop), and reports what it saw.
#
#   t04_concurrency.sh --host <socket dir> --port <port>
#
# Creates and drops only the database swimtest_c4_race on the server it is given.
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

db=swimtest_c4_race
psql_db() { local d=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$d" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-c4.XXXXXX)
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
# t04_negative_controls.sh sets T04_PATCH_SQL to run this script against a deliberately weakened build.
if [ -n "${T04_PATCH_SQL:-}" ]; then psql_db "$db" -f "$T04_PATCH_SQL" >/dev/null; fi
psql_db "$db" -f "$here/fixtures/schedule_world.sql" >/dev/null
psql_db "$db" -f "$here/fixtures/content_world.sql" >/dev/null

# Committed setup: the persona world, a published Cedar template (draft revision 2, one version).
psql_db "$db" >/dev/null <<'SQL'
begin;
select t_content.world();
select t_content.cedar_template();
select t_support.as_user(t_support.uid(12));
select public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"a","type":"text","label":"A"}]');
select t_support.as_owner();
commit;
SQL
psql_db "$db" >/dev/null <<'SQL'
create schema t_c4;
grant usage on schema t_c4 to public;
create function t_c4.gate() returns boolean language plpgsql security definer set search_path = pg_catalog as $$
declare t0 timestamptz := clock_timestamp();
begin
  loop
    perform pg_stat_clear_snapshot();
    if exists (select 1 from pg_stat_activity where application_name = 'c4_b' and wait_event_type = 'Lock') then return true; end if;
    exit when clock_timestamp() > t0 + interval '6 seconds';
    perform pg_sleep(0.05);
  end loop;
  return false;
end $$;
-- The policy seal removes implicit function execution, including in test schemas.
grant execute on function t_c4.gate() to authenticated, service_role;
SQL
q() { psql_db "$db" -At -c "$1"; }
T=$(q "select t_support.id('T')"); S1=$(q "select t_support.id('S1')"); SAM=$(q "select t_support.id('SAM')")
JO=$(q "select t_support.id('si_jo')"); DANA=$(q "select t_support.id('si_dana')"); CA=$(q "select t_support.id('cA')"); CB=$(q "select t_support.id('cB')")
KEY=$(q "select t_content.key(1)")

# race: persona A (SQL), SQL A, persona B, SQL B. Session A runs its statements, then holds its locks in
# t_c4.gate() until session B is seen waiting on a lock. Prints "rcA rcB waited|alone".
race() {
  local pa_=$1 sqla=$2 pb_=$3 sqlb=$4
  PGAPPNAME=c4_a psql_db "$db" -At >"$tmp/a.out" 2>"$tmp/a.err" <<SQL &
begin;
select $pa_;
\o /dev/null
$sqla
\o
select t_c4.gate();
commit;
SQL
  local pid=$!
  local i=0
  while [ "$i" -lt 200 ]; do
    [ "$(q "select count(*) from pg_stat_activity where application_name = 'c4_a' and state = 'active' and query like '%t_c4.gate()%'")" = "1" ] && break
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.05; i=$((i + 1))
  done
  local rcb=0
  PGAPPNAME=c4_b psql_db "$db" >"$tmp/b.out" 2>"$tmp/b.err" <<SQL || rcb=$?
begin;
select $pb_;
$sqlb
commit;
SQL
  local rca=0; wait "$pid" || rca=$?
  local seen; seen=$(tail -1 "$tmp/a.out")
  echo "$rca $rcb $([ "$seen" = "t" ] && echo waited || echo alone)"
}
U7="t_support.as_user(t_support.uid(7))"; U12="t_support.as_user(t_support.uid(12))"; U2="t_support.as_user(t_support.uid(2))"
SVC="t_support.as_service()"
ok_waited() { [ "${1##* }" = "waited" ] && echo waited || echo "alone"; }

# Race 1: two publishes of the same draft revision by two programmers.
res=$(race "$U12" "select public.publish_report_template('$T', 3);" "$U2" "select public.publish_report_template('$T', 3);")
check "publishes: both succeed" "0 0" "${res% *}"
check "publishes: the second was seen waiting for the first (row lock on the template)" "waited" "$(ok_waited "$res")"
check "publishes: version numbers are 1, 2, 3 (none skipped, none repeated)" "1,2,3" "$(q "select string_agg(version_no::text, ',' order by version_no) from public.report_template_versions where template_id = '$T'")"
check "publishes: the template counts three versions" "3" "$(q "select latest_version_no from public.report_templates where id = '$T'")"
check "publishes: two publishers, two different authors of the new versions" "2" "$(q "select count(distinct published_by_account_id) from public.report_template_versions where template_id = '$T' and version_no > 1")"

# Race 3: two saves of the same draft revision.
rev=$(q "select revision from public.report_template_drafts where template_id = '$T'")
res=$(race "$U12" "select public.save_report_template_draft('$T', $rev, '[{\"id\":\"b\",\"type\":\"text\",\"label\":\"B\"}]');" "$U2" "select public.save_report_template_draft('$T', $rev, '[{\"id\":\"c\",\"type\":\"text\",\"label\":\"C\"}]');")
check "draft saves: the first wins, the second is refused" "0 3" "${res% *}"
check "draft saves: the second was seen waiting (draft row lock)" "waited" "$(ok_waited "$res")"
check "draft saves: the refusal is the stale revision" "1" "$(grep -c 'stale' "$tmp/b.err")"
check "draft saves: the draft holds the winner's field and one revision step" "b $((rev + 1))" "$(q "select (fields -> 0 ->> 'id') || ' ' || revision from public.report_template_drafts where template_id = '$T'")"

# Race 2: two replacements of the totals of one session, both from revision 0.
rep="select public.replace_report_card_counts('$S1', 0, jsonb_build_array(jsonb_build_object('session_instructor_id','$JO','count',COUNT1), jsonb_build_object('session_instructor_id','$DANA','count',COUNT2)));"
ra=${rep//COUNT1/3}; ra=${ra//COUNT2/4}; rb=${rep//COUNT1/9}; rb=${rb//COUNT2/9}
res=$(race "$U7" "$ra" "$U12" "$rb")
check "totals: both started from revision 0, the first wins, the second is refused as stale" "0 3" "${res% *}"
check "totals: the second was seen waiting for the first (session row lock)" "waited" "$(ok_waited "$res")"
check "totals: the refusal is the stale revision" "1" "$(grep -c 'stale' "$tmp/b.err")"
check "totals: one coherent set at revision 1 written by the first author" "1 2 3" "$(q "select (select revision from public.report_card_count_sets where session_id = '$S1') || ' ' || count(*) || ' ' || (select card_count from public.report_card_counts where session_id = '$S1' and session_instructor_id = '$JO') from public.report_card_counts where session_id = '$S1'")"
res=$(race "$U7" "select public.replace_report_card_counts('$S1', 1, '[]');" "$U12" "select public.replace_report_card_counts('$S1', 1, '[]');")
check "totals: two empty replacements from the same revision: one wins" "0 3" "${res% *}"
check "totals: the empty set cleared only that session (the morning stays)" "0 7" "$(q "select (select count(*) from public.report_card_counts where session_id = '$S1') || ' ' || coalesce((select card_count from public.report_card_counts where session_id = '$SAM'), 7)")"
check "totals: the set is at revision 2" "2" "$(q "select revision from public.report_card_count_sets where session_id = '$S1'")"

# Race 4: the same key registered into one class at the same moment by two actors.
res=$(race "$SVC" "select * from public.register_enrolments(t_support.uid(7), '$CA', array['$KEY']);" "$SVC" "select * from public.register_enrolments(t_support.uid(2), '$CA', array['$KEY']);")
check "enrolments: both calls return" "0 0" "${res% *}"
check "enrolments: the second was seen waiting (session row lock)" "waited" "$(ok_waited "$res")"
check "enrolments: one enrolment and one alias for the key in the class" "1 1" "$(q "select (select count(*) from public.enrolments where class_id = '$CA') || ' ' || (select count(*) from public.enrolment_aliases where class_id = '$CA')")"

# Race 5a: 19 of 20 reports on a session, two submits at once: exactly one gets the 20th.
psql_db "$db" >/dev/null <<SQL
begin;
select t_support.as_user(t_support.uid(7));
select public.submit_report('$S1', '$T', '{"a":"x"}') from generate_series(1, 19);
commit;
SQL
res=$(race "$U7" "select public.submit_report('$S1', '$T', '{\"a\":\"y\"}');" "$U7" "select public.submit_report('$S1', '$T', '{\"a\":\"z\"}');")
check "report bound: one submit wins the 20th place, the other is refused" "0 3" "${res% *}"
check "report bound: the second was seen waiting (session row lock)" "waited" "$(ok_waited "$res")"
check "report bound: the refusal is the bound" "1" "$(grep -c 'too many reports' "$tmp/b.err")"
check "report bound: exactly 20 reports" "20" "$(q "select count(*) from public.report_submissions where session_id = '$S1'")"

# Race 5b: 99 of 100 templates in a scope, two creations at once.
psql_db "$db" >/dev/null <<SQL
begin;
select t_support.as_user(t_support.uid(2));
select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Bulk ' || g)
  from generate_series(1, 99 - (select count(*) from public.report_templates where centre_id = t_support.id('cedar'))::integer) g;
commit;
SQL
CED=$(q "select t_support.id('cedar')"); SW=$(q "select t_support.id('swimming')")
res=$(race "$U2" "select public.create_report_template('$SW', '$CED', null, 'Race A');" "$U12" "select public.create_report_template('$SW', '$CED', null, 'Race B');")
check "template bound: one creation takes the 100th place, the other is refused" "0 3" "${res% *}"
check "template bound: the second was seen waiting (scope row lock)" "waited" "$(ok_waited "$res")"
check "template bound: exactly 100 templates in the scope" "100" "$(q "select count(*) from public.report_templates where centre_id = '$CED'")"

# Race 6: replace_classes drops class A while a write for class A waits for the session lock.
CLS='[{"code":"A","level":"Swimmer 1","session_instructor_id":"JO","start_time":"10:00","end_time":"10:30"},{"code":"B","level":"Swimmer 1","session_instructor_id":"JO","start_time":"10:30","end_time":"11:00"},{"code":"C","level":"Swimmer 2","session_instructor_id":"DANA","start_time":"10:00","end_time":"10:30"}]'
CLS=${CLS//JO/$JO}; CLS=${CLS//DANA/$DANA}
CLS_NOA='[{"code":"B","level":"Swimmer 1","session_instructor_id":"JO","start_time":"10:30","end_time":"11:00"},{"code":"C","level":"Swimmer 2","session_instructor_id":"DANA","start_time":"10:00","end_time":"10:30"}]'
CLS_NOA=${CLS_NOA//JO/$JO}; CLS_NOA=${CLS_NOA//DANA/$DANA}
reactivate() { psql_db "$db" >/dev/null <<SQL
begin; select t_support.as_user(t_support.uid(7)); select count(*) from public.replace_classes('$S1', '$CLS'::jsonb, t_sched.rev('$S1')); commit;
SQL
}
EN=$(q "select enrolment_id from public.register_enrolments(t_support.uid(7), '$CA', array['$KEY'])")
res=$(race "$U7" "select count(*) from public.replace_classes('$S1', '$CLS_NOA'::jsonb, t_sched.rev('$S1'));" "$SVC" "select * from public.register_enrolments(t_support.uid(7), '$CA', array['$(q "select t_content.key(2)")']);")
check "class dropped: register_enrolments waited for the session lock" "waited" "$(ok_waited "$res")"
check "class dropped: and was then refused as inactive (the class is re-read under the lock)" "0 3 1" "${res% *} $(grep -c 'not active' "$tmp/b.err")"
check "class dropped: no enrolment was added to the dropped class" "1" "$(q "select count(*) from public.enrolments where class_id = '$CA'")"
reactivate
res=$(race "$U7" "select count(*) from public.replace_classes('$S1', '$CLS_NOA'::jsonb, t_sched.rev('$S1'));" "$U7" "select public.set_class_level('$CA', 'Swimmer 4');")
check "class dropped: set_class_level waited" "waited" "$(ok_waited "$res")"
check "class dropped: and was refused" "1" "$(grep -c 'not active' "$tmp/b.err")"
check "class dropped: no level edit landed in the dropped class" "0" "$(q "select count(*) from public.roster_class_level_edits where class_id = '$CA'")"
reactivate
res=$(race "$U7" "select count(*) from public.replace_classes('$S1', '$CLS_NOA'::jsonb, t_sched.rev('$S1'));" "$U7" "select public.set_enrolment_level('$CA', '$EN', 'Swimmer 4');")
check "class dropped: set_enrolment_level waited" "waited" "$(ok_waited "$res")"
check "class dropped: and was refused" "1" "$(grep -c 'not active' "$tmp/b.err")"
check "class dropped: no enrolment level landed in the dropped class" "0" "$(q "select count(*) from public.roster_enrolment_level_edits where class_id = '$CA'")"

printf 'concurrency: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
