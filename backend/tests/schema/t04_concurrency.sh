#!/usr/bin/env bash
# Real concurrency checks for the content block (M5-4), two psql sessions each:
#   1. two concurrent publishes of one template: one version number each, none skipped;
#   2. two concurrent replacements of one session's totals: they serialise, the second sees the first's
#      revision and is refused as stale, one coherent set remains;
#   3. two concurrent saves of one draft revision: exactly one wins;
#   4. two concurrent registrations of one match key in two classes: one enrolment, one alias.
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
q() { psql_db "$db" -At -c "$1"; }
T=$(q "select t_support.id('T')"); S1=$(q "select t_support.id('S1')"); SAM=$(q "select t_support.id('SAM')")
JO=$(q "select t_support.id('si_jo')"); DANA=$(q "select t_support.id('si_dana')"); CA=$(q "select t_support.id('cA')"); CB=$(q "select t_support.id('cB')")
KEY=$(q "select t_content.key(1)")

# race: account A, SQL A (held open for 3 s after it ran), account B, SQL B. Prints "rcA rcB seconds-B-took".
race() {
  local acta=$1 sqla=$2 actb=$3 sqlb=$4
  psql_db "$db" >"$tmp/a.out" 2>"$tmp/a.err" <<SQL &
begin;
select t_support.as_user(t_support.uid($acta));
$sqla
select pg_sleep(3);
commit;
SQL
  local pa=$!
  sleep 1
  local rcb=0 t0 t1
  t0=$(date +%s)
  psql_db "$db" >"$tmp/b.out" 2>"$tmp/b.err" <<SQL || rcb=$?
begin;
select t_support.as_user(t_support.uid($actb));
$sqlb
commit;
SQL
  t1=$(date +%s)
  local rca=0; wait "$pa" || rca=$?
  echo "$rca $rcb $((t1 - t0))"
}
waited() { [ "${1##* }" -ge 2 ] && echo waited || echo "no-wait(${1##* })"; }

# Race 1: two publishes of the same draft revision by two programmers.
res=$(race 12 "select public.publish_report_template('$T', 3);" 2 "select public.publish_report_template('$T', 3);")
check "publishes: both succeed" "0 0" "${res% *}"
check "publishes: the second waited for the first (row lock on the template)" "waited" "$(waited "$res")"
check "publishes: version numbers are 1, 2, 3 (none skipped, none repeated)" "1,2,3" "$(q "select string_agg(version_no::text, ',' order by version_no) from public.report_template_versions where template_id = '$T'")"
check "publishes: the template counts three versions" "3" "$(q "select latest_version_no from public.report_templates where id = '$T'")"
check "publishes: two publishers, two different authors of the new versions" "2" "$(q "select count(distinct published_by_account_id) from public.report_template_versions where template_id = '$T' and version_no > 1")"

# Race 3: two saves of the same draft revision.
rev=$(q "select revision from public.report_template_drafts where template_id = '$T'")
res=$(race 12 "select public.save_report_template_draft('$T', $rev, '[{\"id\":\"b\",\"type\":\"text\",\"label\":\"B\"}]');" 2 "select public.save_report_template_draft('$T', $rev, '[{\"id\":\"c\",\"type\":\"text\",\"label\":\"C\"}]');")
check "draft saves: the first wins, the second is refused" "0 3" "${res% *}"
check "draft saves: the refusal is the stale revision" "1" "$(grep -c 'stale' "$tmp/b.err")"
check "draft saves: the draft holds the winner's field and one revision step" "b $((rev + 1))" "$(q "select (fields -> 0 ->> 'id') || ' ' || revision from public.report_template_drafts where template_id = '$T'")"

# Race 2: two replacements of the totals of one session, both from revision 0.
rep="select public.replace_report_card_counts('$S1', 0, jsonb_build_array(jsonb_build_object('session_instructor_id','$JO','count',COUNT1), jsonb_build_object('session_instructor_id','$DANA','count',COUNT2)));"
ra=${rep//COUNT1/3}; ra=${ra//COUNT2/4}; rb=${rep//COUNT1/9}; rb=${rb//COUNT2/9}
res=$(race 7 "$ra" 12 "$rb")
check "totals: both started from revision 0, the first wins, the second is refused as stale" "0 3" "${res% *}"
check "totals: the second waited for the first (session row lock)" "waited" "$(waited "$res")"
check "totals: the refusal is the stale revision" "1" "$(grep -c 'stale' "$tmp/b.err")"
check "totals: one coherent set at revision 1 written by the first author" "1 2 3" "$(q "select (select revision from public.report_card_count_sets where session_id = '$S1') || ' ' || count(*) || ' ' || (select card_count from public.report_card_counts where session_id = '$S1' and session_instructor_id = '$JO') from public.report_card_counts where session_id = '$S1'")"
# two replacements from the current revision: the later one wins, the set moves one step each
res=$(race 7 "select public.replace_report_card_counts('$S1', 1, '[]');" 12 "select public.replace_report_card_counts('$S1', 1, '[]');")
check "totals: two empty replacements from the same revision: one wins" "0 3" "${res% *}"
check "totals: the empty set cleared only that session (the morning stays)" "0 7" "$(q "select (select count(*) from public.report_card_counts where session_id = '$S1') || ' ' || coalesce((select card_count from public.report_card_counts where session_id = '$SAM'), 7)")"
check "totals: the set is at revision 2" "2" "$(q "select revision from public.report_card_count_sets where session_id = '$S1'")"

# Race 4: the same match key sent for two classes of one session at the same moment.
res=$(race 7 "select * from public.register_enrolments('$CA', array['$KEY']);" 12 "select * from public.register_enrolments('$CB', array['$KEY']);")
check "enrolments: both calls return" "0 0" "${res% *}"
check "enrolments: one enrolment and one alias for the key (the second is told to review)" "1 1" "$(q "select (select count(*) from public.enrolments where session_id = '$S1') || ' ' || (select count(*) from public.enrolment_aliases where session_id = '$S1')")"

printf 'concurrency: %d failed\n' "$failed"
[ "$failed" -eq 0 ]
