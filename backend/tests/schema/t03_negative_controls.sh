#!/usr/bin/env bash
# Negative controls for the M5-3 schedule and coverage guards: for each important guard, build a scratch database from
# a template, apply a deliberately WEAKENING patch (the patch text lives in this file; nothing in
# the repository is changed), run the test file that covers the guard, and require that it FAILS
# with the named assertion. A control that does not make its test fail is itself a failure.
#
#   t03_negative_controls.sh --host <socket dir> --port <port>
#
# Called by scripts/test-schema.sh against its own disposable server; it creates and drops only
# databases named swimtest_nc3_*.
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

psql_db() { local db=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-nc3.XXXXXX)
current_db=""
cleanup() {
  [ -z "$current_db" ] || psql_db postgres -c "drop database if exists $current_db with (force)" >/dev/null 2>&1 || true
  psql_db postgres -c "drop database if exists swimtest_nc3_template with (force)" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

psql_db postgres -c "create database swimtest_nc3_template" >/dev/null
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname swimtest_nc3_template --with-auth-stub >"$tmp/build.log" 2>&1 \
  || { cat "$tmp/build.log" >&2; exit 1; }
psql_db swimtest_nc3_template -f "$here/t00_support.sql" >/dev/null
# t_nc.weaken(signature, from, to): rewrites a function body; fails if the pattern is not found.
psql_db swimtest_nc3_template >/dev/null <<'SQL'
create schema t_nc;
create function t_nc.weaken(p_sig text, p_from text, p_to text) returns void language plpgsql as $$
declare d text; d2 text;
begin
  d := pg_get_functiondef(p_sig::regprocedure);
  d2 := replace(d, p_from, p_to);
  if d2 = d then raise exception 'weaken: pattern not found in %: %', p_sig, p_from; end if;
  execute d2;
end $$;
SQL

count=0
failed=0
control() { # name, test file, expected failing assertion fragment; patch SQL on stdin
  local name=$1 file=$2 expect=$3
  count=$((count + 1))
  current_db="swimtest_nc3_$count"
  cat >"$tmp/patch.sql"
  psql_db postgres -c "create database $current_db template swimtest_nc3_template" >/dev/null
  if ! psql_db "$current_db" -f "$tmp/patch.sql" >"$tmp/patch.log" 2>&1; then
    printf 'FAIL control %s: the weakening patch itself did not apply\n' "$name"; sed 's/^/    /' "$tmp/patch.log"; failed=$((failed + 1))
  elif psql_db "$current_db" -f "$here/$file" >"$tmp/test.log" 2>&1 && ! grep -q 'FAIL:' "$tmp/test.log"; then
    printf 'FAIL control %s: %s still passes with the guard weakened\n' "$name" "$file"; failed=$((failed + 1))
  elif grep -q -F "$expect" "$tmp/test.log"; then
    printf 'PASS control %s: %s fails at "%s"\n' "$name" "$file" "$expect"
  else
    printf 'FAIL control %s: %s failed, but not at "%s"\n' "$name" "$file" "$expect"; tail -n 5 "$tmp/test.log" | sed 's/^/    /'; failed=$((failed + 1))
  fi
  psql_db postgres -c "drop database $current_db with (force)" >/dev/null
  current_db=""
}

control "accept without the version check" t03_45_coverage_actions.sql \
  "t03_stale a stale version cannot accept" <<'SQL'
select t_nc.weaken('public.accept_coverage(uuid,integer)', 'if v_req.version <> p_expected_version then', 'if false then');
SQL

control "exclusion index dropped (one holder per meeting)" t03_45_coverage_actions.sql \
  "t03_overlap the database itself refuses two holders" <<'SQL'
drop index public.coverage_meetings_one_holder;
SQL

control "access end made inclusive of one more second" t03_40_coverage_windows.sql \
  "t03_window the end is exclusive" <<'SQL'
-- Widen both the candidate filters and the final live check.
select t_nc.weaken('app_private.can_open_class(uuid,uuid,timestamptz)', '< r.access_end', '< r.access_end + interval ''1 second''');
select t_nc.weaken('app_private.can_open_supervisor(uuid,uuid,timestamptz)', '< r.access_end', '< r.access_end + interval ''1 second''');
select t_nc.weaken('app_private.coverage_in_force(uuid,uuid,text,timestamptz)', '< r.access_end', '< r.access_end + interval ''1 second''');
SQL

control "late acceptance starts at the shift start instead of the acceptance" t03_40_coverage_windows.sql \
  "t03_late_acceptance access starts at the moment of acceptance" <<'SQL'
select t_nc.weaken('public.accept_coverage(uuid,integer)', 'app_private.coverage_window(v_req.shift_starts_at, v_req.shift_ends_at, v_now)', 'app_private.coverage_window(v_req.shift_starts_at, v_req.shift_ends_at, v_req.shift_starts_at - interval ''1 hour'')');
SQL

control "expiry check removed from accept" t03_45_coverage_actions.sql \
  "t03_expiry an expired offer cannot be accepted" <<'SQL'
select t_nc.weaken('public.accept_coverage(uuid,integer)', 'if v_now >= v_req.expires_at or v_now >= v_req.shift_ends_at + interval ''30 minutes'' then', 'if false then');
SQL

control "cancel allowed after the shift has started" t03_40_coverage_windows.sql \
  "t03_cancel_before_start at 09:00:00 the shift has started" <<'SQL'
select t_nc.weaken('public.cancel_coverage(uuid,integer)', 'if app_private.clock() >= v_req.shift_starts_at then', 'if false then');
SQL

control "unlink leaves the account linked" t03_20_links_access.sql \
  "t03_unlink_ends_access after the unlink Jo sees no class" <<'SQL'
select t_nc.weaken('public.unlink_session_instructor(uuid,uuid)', 'set account_id = null where id = v_si.id', 'set display_name = display_name where id = v_si.id');
SQL

control "session_responsible ignores a revoked designation" t03_20_links_access.sql \
  "t03_session_link a revoked designation is no longer responsible" <<'SQL'
select t_nc.weaken('app_private.session_responsible(uuid,uuid,timestamptz)', 'and s.supervisor_designation_id = app_private.is_designated_supervisor(p_account, s.program_id, p_at))', 'and app_private.account_confirmed(p_account) and exists (select 1 from public.staff_roles r join public.staff_identity_links l on l.staff_id = r.staff_id where r.id = s.supervisor_designation_id and l.account_id = p_account))');
SQL

control "linking accepts an unconfirmed account (RPC and table guard both weakened)" t03_20_links_access.sql \
  "t03_link_authority an unconfirmed account cannot be linked" <<'SQL'
select t_nc.weaken('app_private.session_instructors_link_guard()', 'if not app_private.account_confirmed(new.account_id) then', 'if false then');
select t_nc.weaken('public.link_session_instructor(uuid,uuid,uuid)', 'or p_account is null or not app_private.account_confirmed(p_account) then', 'or p_account is null then');
SQL

control "link guard no longer checks who is linking" t03_20_links_access.sql \
  "t03_link_guard even the owner cannot link" <<'SQL'
select t_nc.weaken('app_private.session_instructors_link_guard()', 'if auth.uid() is null or not app_private.can_manage_session(auth.uid(), new.session_id, app_private.clock()) then', 'if false then');
SQL

control "coverage of one class opens the neighbouring class" t03_40_coverage_windows.sql \
  "t03_window at 08:30:00 Sam opens exactly" <<'SQL'
-- Include every meeting on the shift in both the candidate list and the live check.
select t_nc.weaken('app_private.can_open_class(uuid,uuid,timestamptz)', 'join public.meetings m on m.id = cm.meeting_id', 'join public.duties d on d.id = cm.duty_id join public.meetings m on m.shift_id = d.shift_id');
select t_nc.weaken('app_private.coverage_in_force(uuid,uuid,text,timestamptz)', 'where cm.meeting_id = p_meeting and cm.holds', 'where cm.holds and cm.duty_id in (select d2.id from public.duties d2 join public.meetings m2 on m2.shift_id = d2.shift_id where m2.id = p_meeting)');
SQL

control "instructor coverage opens the supervisor tools" t03_40_coverage_windows.sql \
  "t03_saturday_instructor the supervisor tools" <<'SQL'
select t_nc.weaken('app_private.can_open_supervisor(uuid,uuid,timestamptz)', 'coverage_in_force(p_account, m.id, ''supervisor'', p_at)', 'coverage_in_force(p_account, m.id, null, p_at)');
SQL

control "coverage history trigger dropped (events can be rewritten)" t03_15_schedule_tables.sql \
  "t03_coverage_events history rows never change" <<'SQL'
drop trigger coverage_events_append_only on public.coverage_events;
SQL

control "coverage_requests policy widened to every row" t03_45_coverage_actions.sql \
  "t03_history the North Camps programmer sees nothing" <<'SQL'
alter policy coverage_requests_select on public.coverage_requests using (true);
SQL

control "revoke lets the central admin through" t03_45_coverage_actions.sql \
  "t03_intervene the central admin cannot" <<'SQL'
select t_nc.weaken('public.revoke_coverage(uuid,integer)', 'if v_uid is null or not found or not app_private.can_manage_duty(v_uid, v_req.duty_id, app_private.clock()) then', 'if v_uid is null or not found or not (app_private.can_manage_duty(v_uid, v_req.duty_id, app_private.clock()) or app_private.is_central_admin(v_uid)) then');
SQL

control "cancelling a shift leaves its coverage in force" t03_45_coverage_actions.sql \
  "t03_shift_cancel the accepted coverage of the cancelled shift is ended" <<'SQL'
select t_nc.weaken('public.cancel_shift(uuid)', 'r.status in (''pending'', ''accepted'')', 'r.status in (''none'')');
SQL

control "supervisor duty accepts a substitute without a designation" t03_40_coverage_windows.sql \
  "t03_saturday_supervisor a supervisor duty needs a substitute" <<'SQL'
select t_nc.weaken('public.offer_coverage(uuid,uuid,uuid[],uuid)', 'app_private.is_designated_supervisor(p_substitute, v_shift.program_id, v_now) is null', 'false');
SQL

control "shift instants computed in UTC instead of the centre zone" t03_25_session_rpcs.sql \
  "FAIL: t03_materialise" <<'SQL'
select t_nc.weaken('public.materialise_shifts(uuid,date[])', 'at time zone v_zone', 'at time zone ''UTC''');
SQL

control "sessions guard lets a non-supervisor without scope create a session" t03_10_sessions_classes.sql \
  "t03_sessions_guard a plain instructor cannot create a session" <<'SQL'
select t_nc.weaken('app_private.sessions_guard()', 'if v_designation is null then', 'if false then');
SQL

control "schematic saved without the revision check" t03_25_session_rpcs.sql \
  "t03_schematics a stale tab cannot overwrite" <<'SQL'
select t_nc.weaken('public.save_schematic(uuid,jsonb,integer)', 'if v_row.revision is distinct from p_expected_revision then', 'if false then');
SQL

control "offer by someone who neither holds nor manages the duty" t03_40_coverage_windows.sql \
  "t03_offer_rules Jo cannot arrange coverage of Dana" <<'SQL'
select t_nc.weaken('public.offer_coverage(uuid,uuid,uuid[],uuid)', 'if v_holder is distinct from v_uid and not v_manager then', 'if false then');
SQL

control "anyone can accept an offer addressed to someone else" t03_40_coverage_windows.sql \
  "t03_saturday_instructor only the named substitute accepts" <<'SQL'
select t_nc.weaken('public.accept_coverage(uuid,integer)', 'v_req.substitute_account_id <> v_uid', 'false');
SQL

control "request_assignments policy widened to every row" t03_25_session_rpcs.sql \
  "t03_request_assignments Priya" <<'SQL'
alter policy request_assignments_select on public.request_assignments using (true);
SQL

control "history view no longer applies the caller's policies" t03_45_coverage_actions.sql \
  "FAIL: t03_history" <<'SQL'
alter view public.coverage_history set (security_invoker = false);
SQL

control "A: supervisor duty opens every session of the shared shift (designation match removed)" t03_55_review_fixes.sql \
  "t03_shared_shift but not of Priya" <<'SQL'
select t_nc.weaken('app_private.can_open_supervisor(uuid,uuid,timestamptz)', 'and s.supervisor_designation_id = d.designation_id', 'and true');
SQL

control "B: a supervisor-duty offer covers every meeting of the shared shift" t03_55_review_fixes.sql \
  "t03_coverage_shared_shift an offer of Casey" <<'SQL'
select t_nc.weaken('public.offer_coverage(uuid,uuid,uuid[],uuid)', 'then c.session_id in (select app_private.duty_sessions(p_duty))', 'then true');
select t_nc.weaken('app_private.coverage_meetings_guard()', 'then c.session_id in (select app_private.duty_sessions(new.duty_id))', 'then true');
SQL

control "B: coverage_meetings guard accepts a meeting of another supervisor's session" t03_55_review_fixes.sql \
  "t03_coverage_shared_shift the table guard" <<'SQL'
select t_nc.weaken('app_private.coverage_meetings_guard()', 'then c.session_id in (select app_private.duty_sessions(new.duty_id))', 'then true');
SQL

control "C: replacing the supervisor leaves the old supervisor's duty and coverage" t03_55_review_fixes.sql \
  "t03_replace_supervisor coverage of the old supervisor" <<'SQL'
select t_nc.weaken('public.assign_session_supervisor(uuid,uuid,integer)', 'if v_old is not null and v_old is distinct from p_designation then', 'if false then');
SQL

control "D: session_public_fields without security_barrier" t03_55_review_fixes.sql \
  "t03_view_barrier a division-by-zero" <<'SQL'
alter view public.session_public_fields set (security_barrier = false);
SQL

control "SF1: coverage keeps working for a dropped class or archived session" t03_55_review_fixes.sql \
  "t03_coverage_inactive a class dropped" <<'SQL'
select t_nc.weaken('app_private.coverage_in_force(uuid,uuid,text,timestamptz)', 'cl.active and se.archived_at is null', 'true');
SQL

control "SF2: a replacement is accepted although the replaced coverage is gone" t03_55_review_fixes.sql \
  "t03_replacement_stale a replacement cannot be accepted" <<'SQL'
select t_nc.weaken('public.accept_coverage(uuid,integer)', 'o.status = ''accepted'' and o.ended_at is null', 'true');
SQL

control "SF3: no cap on pending offers per duty" t03_55_review_fixes.sql \
  "t03_offer_cap the eleventh pending offer" <<'SQL'
select t_nc.weaken('public.offer_coverage(uuid,uuid,uuid[],uuid)', '>= 10 then', '>= 100000 then');
SQL

control "SF3: unique pending index dropped" t03_55_review_fixes.sql \
  "t03_offer_cap the database itself allows one pending request" <<'SQL'
drop index public.coverage_requests_one_pending;
SQL

control "SF4: unlinking the holder leaves the coverage of the duty in force" t03_55_review_fixes.sql \
  "t03_holder_ends unlinking the holder ends" <<'SQL'
select t_nc.weaken('app_private.end_duty_coverage(uuid,uuid,text)', 'r.status in (''pending'', ''accepted'')', 'r.status in (''none'')');
SQL

control "SF4: a revoked designation leaves its duty's coverage in force" t03_55_review_fixes.sql \
  "t03_holder_ends revoking the supervisor" <<'SQL'
drop trigger designation_ended_coverage on public.staff_roles;
SQL

control "SF5: schematic allow-list falls back to a deny-list (extra assignment keys allowed)" t03_15_schedule_tables.sql \
  "t03_schematics a name key is refused" <<'SQL'
select t_nc.weaken('app_private.schematics_no_names()', '(a - array[''instructorId'', ''classIds'', ''lane'', ''order'']) <> ''{}''::jsonb', 'false');
SQL

control "SF6: sessions can be deleted" t03_10_sessions_classes.sql \
  "t03_sessions_no_delete a session is archived, never deleted" <<'SQL'
drop trigger sessions_no_delete on public.sessions;
SQL

control "SF6: layouts can be truncated" t03_15_schedule_tables.sql \
  "t03_schematics a layout table is never wiped" <<'SQL'
drop trigger schematics_no_truncate on public.schematics;
SQL

control "SF7: link audit row without the linked account" t03_56_accept_guards.sql \
  "t03_link_audit the link audit row records the linked account id" <<'SQL'
select t_nc.weaken('public.link_session_instructor(uuid,uuid,uuid)', 'write_audit(v_uid, ''instructor_linked'', ''account'', p_account,', 'write_audit(v_uid, ''instructor_linked'', ''session_instructor'', p_session_instructor,');
SQL

control "9: accept ignores that the arranger no longer holds the duty" t03_56_accept_guards.sql \
  "t03_arranger_holds an offer cannot be accepted" <<'SQL'
select t_nc.weaken('public.accept_coverage(uuid,integer)', 'is distinct from v_req.arranger_account_id then', 'is distinct from v_req.arranger_account_id and false then');
SQL

control "9: cancel_duty leaves the coverage of the duty in force" t03_56_accept_guards.sql \
  "t03_cancel_duty cancelling a duty ends" <<'SQL'
select t_nc.weaken('public.cancel_duty(uuid)', 'r.status in (''pending'', ''accepted'')', 'r.status in (''none'')');
SQL

control "9: update_session moves the centre of a session with classes" t03_56_accept_guards.sql \
  "t03_update_centre a session with classes and no shift yet" <<'SQL'
select t_nc.weaken('public.update_session(uuid,jsonb,integer)', 'if exists (select 1 from public.classes c where c.session_id = p_session)', 'if false and exists (select 1 from public.classes c where c.session_id = p_session)');
SQL

control "plan text may carry a dotted or dashed phone number" t03_56_accept_guards.sql \
  "t03_plan_contact a phone number" <<'SQL'
select t_nc.weaken('app_private.text_has_contact(text)', 'or p ~ ''[0-9]{3}[-.][0-9]{3}[-.][0-9]{4}''', 'or false');
SQL

control "plan text flags ordinary drill numbers as a phone" t03_57_live_holder.sql \
  "t03_plan_text drill numbers" <<'SQL'
select t_nc.weaken('app_private.text_has_contact(text)', 'or p ~ ''[0-9]{10}''', 'or p ~ ''[0-9]{3}[[:space:].-]?[0-9]{3}[[:space:].-]?[0-9]{4}''');
SQL

control "coverage survives the loss of the live holder" t03_57_live_holder.sql \
  "t03_live_holder at the expiry instant" <<'SQL'
select t_nc.weaken('app_private.coverage_in_force(uuid,uuid,text,timestamptz)', 'app_private.duty_holder(d.id, p_at) is not null', 'true');
SQL

control "manager-offered coverage of a vacant duty needs a holder" t03_57_live_holder.sql \
  "t03_live_holder a manager-offered coverage" <<'SQL'
select t_nc.weaken('app_private.coverage_in_force(uuid,uuid,text,timestamptz)', 'ev.actor_capacity = ''manager''', 'ev.actor_capacity = ''none''');
SQL

control "relinking an entry leaves the first account's coverage in force" t03_57_live_holder.sql \
  "t03_relink_ends_coverage relinking" <<'SQL'
select t_nc.weaken('public.link_session_instructor(uuid,uuid,uuid)', 'perform app_private.end_duty_coverage(d.id, v_uid, ''manager'')', 'perform 1');
SQL

control "a schematic space id may be any token" t03_57_live_holder.sql \
  "t03_space_ids a name-like token is refused" <<'SQL'
select t_nc.weaken('app_private.schematics_no_names()', '(sp ? ''id'' and not app_private.schematic_uuid_ok(sp -> ''id''))', 'false');
SQL

control "layouts can be deleted" t03_57_live_holder.sql \
  "t03_no_delete a layout is never deleted" <<'SQL'
drop trigger schematics_no_delete on public.schematics;
SQL

control "plans can be deleted" t03_57_live_holder.sql \
  "t03_no_delete a plan is never deleted" <<'SQL'
drop trigger lesson_plans_no_delete on public.lesson_plans;
SQL

control "duties created for a new supervisor are not audited" t03_57_live_holder.sql \
  "t03_duty_audit the duty created" <<'SQL'
select t_nc.weaken('public.assign_session_supervisor(uuid,uuid,integer)', '''duty_created''', '''duty_made''');
SQL

printf '%d controls, %d failed\n' "$count" "$failed"
[ "$failed" -eq 0 ]
