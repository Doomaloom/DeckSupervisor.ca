#!/usr/bin/env bash
# Negative controls for the M5-4 content guards: for each important guard, build a scratch database from
# a template, apply a deliberately WEAKENING patch (the patch text lives in this file; nothing in the
# repository is changed), run the test file that covers the guard, and require that it FAILS with the
# named assertion. A control that does not make its test fail is itself a failure. The last controls
# run t04_concurrency.sh against a weakened build.
#
#   t04_negative_controls.sh --host <socket dir> --port <port>
#
# Called by scripts/test-schema.sh against its own disposable server; it creates and drops only
# databases named swimtest_nc4_*.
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
tmp=$(mktemp -d /tmp/cob-schema-nc4.XXXXXX)
current_db=""
cleanup() {
  [ -z "$current_db" ] || psql_db postgres -c "drop database if exists $current_db with (force)" >/dev/null 2>&1 || true
  psql_db postgres -c "drop database if exists swimtest_nc4_template with (force)" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

cat >"$tmp/weaken.sql" <<'SQL'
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
psql_db postgres -c "create database swimtest_nc4_template" >/dev/null
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname swimtest_nc4_template --with-auth-stub >"$tmp/build.log" 2>&1 \
  || { cat "$tmp/build.log" >&2; exit 1; }
psql_db swimtest_nc4_template -f "$here/t00_support.sql" >/dev/null
psql_db swimtest_nc4_template -f "$tmp/weaken.sql" >/dev/null

count=0
failed=0
control() { # name, test file, expected failing assertion fragment; patch SQL on stdin
  local name=$1 file=$2 expect=$3
  count=$((count + 1))
  current_db="swimtest_nc4_$count"
  cat >"$tmp/patch.sql"
  psql_db postgres -c "create database $current_db template swimtest_nc4_template" >/dev/null
  if ! psql_db "$current_db" -f "$tmp/patch.sql" >"$tmp/patch.log" 2>&1; then
    printf 'FAIL control %s: the weakening patch itself did not apply\n' "$name"; sed 's/^/    /' "$tmp/patch.log"; failed=$((failed + 1))
  elif psql_db "$current_db" -f "$here/$file" >"$tmp/test.log" 2>&1 && ! grep -q 'FAIL:' "$tmp/test.log"; then
    printf 'FAIL control %s: %s still passes with the guard weakened\n' "$name" "$file"; failed=$((failed + 1))
  elif grep -q -F "FAIL: $expect" "$tmp/test.log"; then
    printf 'PASS control %s: %s fails at "%s"\n' "$name" "$file" "$expect"
  else
    printf 'FAIL control %s: %s failed, but not at "%s"\n' "$name" "$file" "$expect"; grep -m3 'FAIL:\|ERROR' "$tmp/test.log" | sed 's/^/    /'; failed=$((failed + 1))
  fi
  psql_db postgres -c "drop database $current_db with (force)" >/dev/null
  current_db=""
}

race_control() { # name, expected failing label fragment; patch SQL on stdin (includes t_nc helper)
  local name=$1 expect=$2
  count=$((count + 1))
  cat "$tmp/weaken.sql" - >"$tmp/racepatch.sql"
  if T04_PATCH_SQL="$tmp/racepatch.sql" bash "$here/t04_concurrency.sh" --host "$host" --port "$port" >"$tmp/race.log" 2>&1; then
    printf 'FAIL control %s: the concurrency script still passes with the guard weakened\n' "$name"; failed=$((failed + 1))
  elif grep -q -F "FAIL concurrency: $expect" "$tmp/race.log"; then
    printf 'PASS control %s: t04_concurrency.sh fails at "%s"\n' "$name" "$expect"
  else
    printf 'FAIL control %s: concurrency failed, but not at "%s"\n' "$name" "$expect"; grep -m3 'FAIL' "$tmp/race.log" | sed 's/^/    /'; failed=$((failed + 1))
  fi
}

# ---- templates: scope on every change ------------------------------------------------------------------------
control "draft save no longer rechecks the scope" t04_20_templates.sql \
  "t04_scope the Maple programmer cannot edit the Cedar draft" <<'SQL'
select t_nc.weaken('public.save_report_template_draft(uuid,integer,jsonb)', 'not app_private.can_manage_template(v_uid, p_template, app_private.clock())', 'false');
SQL

control "publish alone no longer rechecks the scope" t04_20_templates.sql \
  "t04_scope nor publish" <<'SQL'
select t_nc.weaken('public.publish_report_template(uuid,integer)', 'not app_private.can_manage_template(v_uid, p_template, app_private.clock())', 'false');
SQL

control "a family template needs only a centre scope" t04_20_templates.sql \
  "t04_scope a single-centre programmer cannot create a family template" <<'SQL'
select t_nc.weaken('public.create_report_template(uuid,uuid,uuid,text)', 'else app_private.manages_family(v_uid, p_program, p_family, app_private.clock()) end', 'else app_private.has_scope_in_program(v_uid, p_program) end');
SQL

control "the family branch of can_manage_template accepts a centre scope" t04_20_templates.sql \
  "t04_scope the Lake programmer sees no Cedar draft" <<'SQL'
select t_nc.weaken('app_private.can_manage_template(uuid,uuid,timestamptz)', 'app_private.manages_family(p_account, t.program_id, t.family_id, p_at)', 'app_private.has_scope_in_program(p_account, t.program_id)');
SQL

control "drafts readable by every signed-in account" t04_20_templates.sql \
  "t04_scope a Camps programmer sees no Swimming draft" <<'SQL'
drop policy report_template_drafts_select on public.report_template_drafts;
create policy report_template_drafts_select on public.report_template_drafts for select to authenticated using (app_private.me_confirmed());
SQL

control "templates readable by every supervisor" t04_20_templates.sql \
  "t04_read Priya (Lake only) reads no Cedar or North template" <<'SQL'
select t_nc.weaken('app_private.can_read_template(uuid,uuid,timestamptz)', 'where app_private.template_matches_session(p_template, s.id, p_at)', 'where true');
SQL

control "a stale draft revision is accepted" t04_20_templates.sql \
  "t04_draft a stale revision is refused (a second tab)" <<'SQL'
select t_nc.weaken('public.save_report_template_draft(uuid,integer,jsonb)', 'if v_draft.revision is distinct from p_expected_revision then', 'if false then');
SQL

control "publish accepts a stale draft revision" t04_20_templates.sql \
  "t04_publish a stale draft revision is refused" <<'SQL'
select t_nc.weaken('public.publish_report_template(uuid,integer)', 'if v_draft.revision is distinct from p_expected_revision then', 'if false then');
SQL

control "field definitions accept unknown keys" t04_20_templates.sql \
  "t04_draft an unknown key is refused (allow-list)" <<'SQL'
select t_nc.weaken('app_private.report_field_ok(jsonb,boolean)', 'if exists (select 1 from pg_catalog.jsonb_object_keys(f) k where k <> all (v_keys)) then return false; end if;', '');
SQL

control "versions can be updated" t04_20_templates.sql \
  "t04_immutable a published version cannot be updated, even by the owner" <<'SQL'
drop trigger report_template_versions_immutable on public.report_template_versions;
SQL

control "a template's scope can change" t04_20_templates.sql \
  "t04_immutable a template is never deleted" <<'SQL'
drop trigger report_templates_guard on public.report_templates;
SQL

control "reports can be truncated" t04_20_templates.sql \
  "t04_immutable reports are never truncated" <<'SQL'
drop trigger report_submissions_no_truncate on public.report_submissions;
SQL

# ---- submissions ---------------------------------------------------------------------------------------------------
control "submit_report accepts any confirmed account" t04_30_submissions.sql \
  "t04_submit another designated supervisor (no duty here) is refused" <<'SQL'
select t_nc.weaken('public.submit_report(uuid,uuid,jsonb,uuid,integer)', 'not app_private.can_open_supervisor(v_uid, p_session, app_private.clock())', 'not app_private.account_confirmed(v_uid)');
SQL

control "submit_report no longer matches the template scope" t04_30_submissions.sql \
  "t04_mismatch a Lake template cannot be used for a Cedar session" <<'SQL'
select t_nc.weaken('public.submit_report(uuid,uuid,jsonb,uuid,integer)', 'if not found or not app_private.template_matches_session(p_template, p_session, app_private.clock()) then', 'if not found then');
SQL

control "the submission scope trigger is dropped" t04_30_submissions.sql \
  "t04_mismatch the table guard refuses it even for the owner" <<'SQL'
drop trigger report_submissions_scope on public.report_submissions;
SQL

control "template_matches_session ignores the program" t04_30_submissions.sql \
  "t04_mismatch a Camps template cannot be used for a Swimming session" <<'SQL'
select t_nc.weaken('app_private.template_matches_session(uuid,uuid,timestamptz)', 'where t.id = p_template and t.program_id = s.program_id', 'where t.id = p_template');
SQL

control "reports readable by every signed-in account" t04_30_submissions.sql \
  "t04_read account 3 sees 0 of the reports of S1" <<'SQL'
drop policy report_submissions_select on public.report_submissions;
create policy report_submissions_select on public.report_submissions for select to authenticated using (app_private.me_confirmed());
SQL

control "a covering substitute cannot read reports" t04_30_submissions.sql \
  "t04_substitute and reads the reports of the covered session" <<'SQL'
select t_nc.weaken('app_private.can_read_reports(uuid,uuid,timestamptz)', 'or app_private.can_open_supervisor(p_account, p_session, p_at)', '');
SQL

control "the author keeps reading after losing the tools" t04_30_submissions.sql \
  "t04_substitute after the window closes she reads nothing" <<'SQL'
select t_nc.weaken('app_private.can_read_reports(uuid,uuid,timestamptz)', 'or app_private.can_open_supervisor(p_account, p_session, p_at)', 'or app_private.can_open_supervisor(p_account, p_session, p_at) or exists (select 1 from public.report_submissions r where r.session_id = p_session and r.author_account_id = p_account)');
SQL

control "answers may contain phone-like text" t04_30_submissions.sql \
  "t04_answers phone-like text is refused" <<'SQL'
select t_nc.weaken('app_private.report_value_ok(jsonb,jsonb)', 'and not app_private.text_has_contact(v #>> ''{}'')', '');
SQL

control "answer text is unbounded" t04_30_submissions.sql \
  "t04_answers text beyond the field bound is refused" <<'SQL'
select t_nc.weaken('app_private.report_value_ok(jsonb,jsonb)', '<= coalesce((f ->> ''max_length'')::integer, case when v_type = ''text'' then 200 else 2000 end)', '<= 1000000');
SQL

control "answers may carry unknown keys" t04_30_submissions.sql \
  "t04_answers an unknown key is refused" <<'SQL'
select t_nc.weaken('app_private.report_answers_ok(jsonb,jsonb)', 'if exists (select 1 from pg_catalog.jsonb_object_keys(p_answers) k', 'if false and exists (select 1 from pg_catalog.jsonb_object_keys(p_answers) k');
SQL

control "submit_report allows a report on an archived session" t04_30_submissions.sql \
  "t04_archive an archived session refuses a new report" <<'SQL'
select t_nc.weaken('public.submit_report(uuid,uuid,jsonb,uuid,integer)', 'if v_s.archived_at is not null then', 'if false then');
SQL

control "reports can be deleted" t04_30_submissions.sql \
  "t04_bound a report is never deleted" <<'SQL'
drop trigger report_submissions_no_delete on public.report_submissions;
SQL

control "the per-session report bound is removed" t04_30_submissions.sql \
  "t04_bound the twenty-first report of a session is refused" <<'SQL'
select t_nc.weaken('public.submit_report(uuid,uuid,jsonb,uuid,integer)', '>= 20 then', '>= 2000 then');
SQL

# ---- totals --------------------------------------------------------------------------------------------------------
control "replacement deletes rows of every session" t04_40_counts.sql \
  "t04_twelve the two sessions total twelve" <<'SQL'
select t_nc.weaken('public.replace_report_card_counts(uuid,integer,jsonb)', 'where c.session_id = p_session and c.session_instructor_id <> all (v_entries)', 'where c.session_instructor_id <> all (v_entries)');
SQL

control "replacement ignores the revision" t04_40_counts.sql \
  "t04_stale after the first save revision 0 is stale" <<'SQL'
select t_nc.weaken('public.replace_report_card_counts(uuid,integer,jsonb)', 'if v_set.revision is distinct from p_expected_revision then', 'if false then');
SQL

control "replacement accepts an incomplete set" t04_40_counts.sql \
  "t04_complete an active entry without a count blocks the replacement" <<'SQL'
select t_nc.weaken('public.replace_report_card_counts(uuid,integer,jsonb)', 'if pg_catalog.jsonb_array_length(p_counts) > 0 and exists (', 'if false and exists (');
SQL

control "replacement accepts an entry of another session" t04_40_counts.sql \
  "t04_complete an entry of another session is refused" <<'SQL'
select t_nc.weaken('public.replace_report_card_counts(uuid,integer,jsonb)', 'if not exists (select 1 from public.session_instructors si where si.id = v_entry and si.session_id = p_session) then', 'if false then');
SQL

control "replacement writes into an archived session" t04_40_counts.sql \
  "t04_archive an archived session refuses new totals" <<'SQL'
select t_nc.weaken('public.replace_report_card_counts(uuid,integer,jsonb)', 'if v_s.archived_at is not null then', 'if false then');
SQL

control "replacement is open to every confirmed account" t04_40_counts.sql \
  "t04_twelve the former supervisor of the afternoon can no longer replace it" <<'SQL'
select t_nc.weaken('public.replace_report_card_counts(uuid,integer,jsonb)', 'not app_private.can_manage_session(v_uid, p_session, app_private.clock())', 'not app_private.account_confirmed(v_uid)');
SQL

control "an instructor-capacity substitute may set totals" t04_40_counts.sql \
  "t04_substitute an instructor-capacity substitute never writes totals" <<'SQL'
select t_nc.weaken('app_private.can_set_count(uuid,uuid,uuid,timestamptz)', '''supervisor'', p_at', 'null, p_at');
SQL

control "a total needs no coverage at all" t04_40_counts.sql \
  "t04_write nor set even her own count" <<'SQL'
select t_nc.weaken('app_private.can_set_count(uuid,uuid,uuid,timestamptz)', 'p_at))))', 'p_at) or true)))');
SQL

control "one covered class is enough for a whole entry" t04_40_counts.sql \
  "t04_substitute Jo's entry has class A that Priya does not cover: refused" <<'SQL'
select t_nc.weaken('app_private.can_set_count(uuid,uuid,uuid,timestamptz)', E'and not exists (\n          select 1 from public.classes c', E'and exists (\n          select 1 from public.classes c');
select t_nc.weaken('app_private.can_set_count(uuid,uuid,uuid,timestamptz)', 'and not exists (select 1 from public.meetings m', 'and exists (select 1 from public.meetings m');
SQL

control "totals readable by every signed-in account" t04_40_counts.sql \
  "t04_read a linked instructor reads her own row only" <<'SQL'
drop policy report_card_counts_select on public.report_card_counts;
create policy report_card_counts_select on public.report_card_counts for select to authenticated using (app_private.me_confirmed());
SQL

control "an instructor reads every row of the totals" t04_40_counts.sql \
  "t04_read a linked instructor reads her own row only" <<'SQL'
select t_nc.weaken('app_private.entry_linked_to(uuid,uuid,uuid)', 'where si.id = p_entry and si.session_id = p_session and si.active and si.account_id = p_account', 'where si.session_id = p_session and si.active and si.account_id = p_account');
SQL

control "count sets can skip revisions" t04_40_counts.sql \
  "t04_history a count set moves one revision at a time" <<'SQL'
drop trigger report_card_count_sets_guard on public.report_card_count_sets;
SQL

control "totals can be truncated" t04_40_counts.sql \
  "t04_history totals are never truncated" <<'SQL'
drop trigger report_card_counts_no_truncate on public.report_card_counts;
SQL

# ---- enrolments, groups and level edits ----------------------------------------------------------------------------------
control "a key resolves to an enrolment of another class" t04_60_review_fixes.sql \
  "t04_perclass the same key in two classes of one session gives two independent enrolments" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', 'where a.class_id = p_class and a.match_key = v_key', 'where a.match_key = v_key');
SQL

control "duplicate keys are merged" t04_50_enrolments.sql \
  "t04_register a key sent twice is returned for review (both null), never merged" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', 'where k = v_key) = 1 then', 'where k = v_key) >= 1 then');
SQL

control "enrolment registration is open to instructors" t04_50_enrolments.sql \
  "t04_register an instructor cannot register enrolments" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', 'not app_private.can_supervise_class(p_actor, p_class, app_private.clock())', 'not (app_private.can_supervise_class(p_actor, p_class, app_private.clock()) or app_private.can_open_class(p_actor, p_class, app_private.clock()))');
SQL

control "the match keys are readable" t04_50_enrolments.sql \
  "t04_read the match keys are not readable by authenticated" <<'SQL'
grant select on public.enrolment_aliases to authenticated;
create policy enrolment_aliases_select on public.enrolment_aliases for select to authenticated using (app_private.me_confirmed());
SQL

control "enrolments readable by every signed-in account" t04_50_enrolments.sql \
  "t04_read and of no class that is not hers" <<'SQL'
drop policy enrolments_select on public.enrolments;
create policy enrolments_select on public.enrolments for select to authenticated using (app_private.me_confirmed());
SQL

control "an enrolment can move to another class" t04_50_enrolments.sql \
  "t04_privacy an enrolment never moves to another class" <<'SQL'
drop trigger enrolments_guard on public.enrolments;
SQL

control "the enrolment-level edit skips the class check" t04_50_enrolments.sql \
  "t04_level an enrolment of class A cannot be edited through class B" <<'SQL'
select t_nc.weaken('public.set_enrolment_level(uuid,uuid,text)', 'or not exists (select 1 from public.enrolments e where e.id = p_enrolment and e.class_id = p_class) then', 'then');
SQL

control "an instructor-capacity substitute edits levels" t04_50_enrolments.sql \
  "t04_substitute but an instructor-capacity substitute edits no level" <<'SQL'
select t_nc.weaken('app_private.can_supervise_class(uuid,uuid,timestamptz)', '''supervisor'', p_at', 'null, p_at');
SQL

control "a level edit needs only the session's supervisor tools" t04_50_enrolments.sql \
  "t04_substitute but not the neighbouring class B of the same instructor" <<'SQL'
select t_nc.weaken('public.set_class_level(uuid,text)', 'not app_private.can_supervise_class(v_uid, p_class, app_private.clock())', 'not app_private.can_open_supervisor(v_uid, v_c.session_id, app_private.clock())');
SQL

control "a class level edit ignores the archive" t04_50_enrolments.sql \
  "t04_archive an archived session refuses a level edit" <<'SQL'
select t_nc.weaken('public.set_class_level(uuid,text)', 'if v_s.archived_at is not null or not v_c.active then', 'if false then');
SQL

control "a group accepts an enrolment outside its source classes" t04_50_enrolments.sql \
  "t04_group an enrolment of class C cannot join a group whose source is class A" <<'SQL'
select t_nc.weaken('public.save_custom_roster_group(uuid,uuid,text,smallint,uuid[],uuid[],integer,uuid)', 'where e.id = v_enr and e.session_id = p_session and e.class_id = any (p_class_ids)', 'where e.id = v_enr');
SQL

control "the group member guard is dropped" t04_50_enrolments.sql \
  "t04_group the table guard refuses a member outside the source classes even for the owner" <<'SQL'
drop trigger custom_roster_members_guard on public.custom_roster_members;
SQL

control "a group of another owner can be overwritten" t04_50_enrolments.sql \
  "t04_oracle a valid payload on another owner's group is the uniform denial" <<'SQL'
select t_nc.weaken('public.save_custom_roster_group(uuid,uuid,text,smallint,uuid[],uuid[],integer,uuid)', 'if v_existing and (v_g.session_id <> p_session or v_g.owner_account_id <> v_uid) then', 'if false then');
SQL

# ---- catalog and curriculum -------------------------------------------------------------------------------------------------------
control "authenticated may write the totals directly" t04_10_catalog.sql \
  "t04_catalog exact table privileges" <<'SQL'
grant insert on public.report_card_counts to authenticated;
SQL

control "a published form can change" t04_15_curriculum.sql \
  "t04_immutable a published form never changes" <<'SQL'
drop trigger report_card_forms_immutable on public.report_card_forms;
SQL

control "form maps accept unknown keys" t04_15_curriculum.sql \
  "t04_map an unknown key is refused (allow-list)" <<'SQL'
select t_nc.weaken('app_private.form_map_ok(jsonb)', 'e.key <> all (array[', 'false and e.key <> all (array[');
SQL

# ---- real concurrency ---------------------------------------------------------------------------------------------------------------
race_control "publish without the template row lock" "publishes: both succeed" <<'SQL'
select t_nc.weaken('public.publish_report_template(uuid,integer)', 'select * into v_t from public.report_templates t where t.id = p_template for update;', 'select * into v_t from public.report_templates t where t.id = p_template;');
SQL

race_control "replacement without the session row lock" "totals: the refusal is the stale revision" <<'SQL'
select t_nc.weaken('public.replace_report_card_counts(uuid,integer,jsonb)', 'select * into v_s from public.sessions s where s.id = p_session for update;', 'select * into v_s from public.sessions s where s.id = p_session;');
SQL

race_control "draft save without the revision check" "draft saves: the first wins, the second is refused" <<'SQL'
select t_nc.weaken('public.save_report_template_draft(uuid,integer,jsonb)', 'if v_draft.revision is distinct from p_expected_revision then', 'if false then');
SQL

# ---- review round: keyed enrolments, deletion, print baselines, notes, bounds under locks ------------------------------------
control "register_enrolments executable by authenticated" t04_60_review_fixes.sql \
  "t04_actor an authenticated account cannot execute register_enrolments (service role only)" <<'SQL'
grant execute on function public.register_enrolments(uuid, uuid, text[]) to authenticated;
SQL

control "register_enrolments trusts any actor" t04_60_review_fixes.sql \
  "t04_actor an instructor actor is refused (live authority checked inside)" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', 'not app_private.can_supervise_class(p_actor, p_class, app_private.clock())', 'not app_private.account_confirmed(p_actor)');
SQL

control "register_enrolments is not audited" t04_60_review_fixes.sql \
  "t04_actor the registration is audited with the actor as subject" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', '''enrolments_registered''', '''enrolments_regd''');
SQL

control "register_enrolments counts the class twice (the 300 bound)" t04_60_review_fixes.sql \
  "t04_bound 200 keys in one call into an empty class are all registered" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', 'if v_base + v_new >= 300 then', 'if (select pg_catalog.count(*) from public.enrolments e where e.class_id = p_class) + v_new >= 300 then');
SQL

control "register_enrolments without the 300 bound" t04_60_review_fixes.sql \
  "t04_bound the 301st enrolment of the class is refused" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', 'if v_base + v_new >= 300 then', 'if false then');
SQL

control "a key is unique per class no more" t04_60_review_fixes.sql \
  "t04_perclass a key is unique within a class" <<'SQL'
alter table public.enrolment_aliases drop constraint enrolment_aliases_class_id_match_key_key;
SQL

control "register_enrolments accepts an inactive class" t04_60_review_fixes.sql \
  "t04_inactive register_enrolments refuses a dropped class" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', 'if not v_c.active then', 'if false then');
SQL

control "set_class_level accepts an inactive class" t04_60_review_fixes.sql \
  "t04_inactive set_class_level refuses a dropped class" <<'SQL'
select t_nc.weaken('public.set_class_level(uuid,text)', 'if v_s.archived_at is not null or not v_c.active then', 'if v_s.archived_at is not null then');
SQL

control "set_enrolment_level accepts an inactive class" t04_60_review_fixes.sql \
  "t04_inactive set_enrolment_level refuses a dropped class" <<'SQL'
select t_nc.weaken('public.set_enrolment_level(uuid,uuid,text)', 'if v_s.archived_at is not null or not v_c.active then', 'if v_s.archived_at is not null then');
SQL

control "the 200 versions bound removed" t04_60_review_fixes.sql \
  "t04_limit the 201st version is refused" <<'SQL'
select t_nc.weaken('public.publish_report_template(uuid,integer)', '>= 200 then', '>= 200000 then');
SQL

control "the 100 templates bound removed" t04_60_review_fixes.sql \
  "t04_limit the 101st template of the scope is refused" <<'SQL'
select t_nc.weaken('public.create_report_template(uuid,uuid,uuid,text)', ') >= 100 then', ') >= 100000 then');
SQL

control "the 50 groups bound removed" t04_60_review_fixes.sql \
  "t04_limit the 51st group of an owner in a session is refused" <<'SQL'
select t_nc.weaken('public.save_custom_roster_group(uuid,uuid,text,smallint,uuid[],uuid[],integer,uuid)', ') >= 50 then', ') >= 50000 then');
SQL

control "supervisors see unpublished template titles" t04_60_review_fixes.sql \
  "t04_unpub a supervisor of a session at Cedar does not see its title" <<'SQL'
drop policy report_templates_select on public.report_templates;
create policy report_templates_select on public.report_templates for select to authenticated using (app_private.me_can_read_template(id));
SQL

control "submit on an unpublished template answers 55000" t04_60_review_fixes.sql \
  "t04_unpub submitting on it is the uniform denial, same as an unknown template" <<'SQL'
select t_nc.weaken('public.submit_report(uuid,uuid,jsonb,uuid,integer)', E'if v_t.latest_version_no < 1 then\n      raise exception ''not allowed'' using errcode = ''42501'';', E'if v_t.latest_version_no < 1 then\n      raise exception ''no published version'' using errcode = ''55000'';');
SQL

control "set_report_card_count skips the entry-in-session check" t04_60_review_fixes.sql \
  "t04_entry a manager naming an entry of another session gets the uniform denial, not a foreign key error" <<'SQL'
select t_nc.weaken('public.set_report_card_count(uuid,uuid,integer,integer)', 'where si.id = p_session_instructor and si.session_id = p_session and si.active) then', 'where si.id = p_session_instructor and si.session_id = p_session and si.active) and false then');
SQL

control "set_report_card_count skips the first-save revision rule" t04_60_review_fixes.sql \
  "t04_first the first save of a session must name revision 0 (1 is stale)" <<'SQL'
select t_nc.weaken('public.set_report_card_count(uuid,uuid,integer,integer)', 'if coalesce(p_expected_revision, -1) <> 0 then', 'if false then');
SQL

control "a group may list a class the caller does not supervise" t04_50_enrolments.sql \
  "t04_substitute a substitute who covers only class A cannot group class B with it" <<'SQL'
select t_nc.weaken('public.save_custom_roster_group(uuid,uuid,text,smallint,uuid[],uuid[],integer,uuid)', 'or not app_private.can_supervise_class(v_uid, v_cls, app_private.clock())', '');
SQL

control "a bad payload on a foreign group id answers 42501 (oracle)" t04_50_enrolments.sql \
  "t04_oracle a bad payload on another owner's group id answers 22023" <<'SQL'
select t_nc.weaken('public.save_custom_roster_group(uuid,uuid,text,smallint,uuid[],uuid[],integer,uuid)', '  if p_label is null or pg_catalog.btrim(p_label) = ''''', E'  if exists (select 1 from public.custom_roster_groups g where g.id = p_group and g.owner_account_id <> v_uid) then\n    raise exception ''not allowed'' using errcode = ''42501'';\n  end if;\n  if p_label is null or pg_catalog.btrim(p_label) = ''''');
SQL

control "a group label of any length" t04_60_review_fixes.sql \
  "t04_text a group label beyond 60 characters is refused" <<'SQL'
select t_nc.weaken('public.save_custom_roster_group(uuid,uuid,text,smallint,uuid[],uuid[],integer,uuid)', 'pg_catalog.char_length(p_label) > 60', 'pg_catalog.char_length(p_label) > 6000');
SQL

control "group deletion refused in an archived session" t04_60_review_fixes.sql \
  "t04_archive but the owner may delete a group of an archived session (removing roster-derived data is cleanup)" <<'SQL'
select t_nc.weaken('public.delete_custom_roster_group(uuid,integer)', '  delete from public.custom_roster_groups where id = p_group;', E'  if (select s.archived_at from public.sessions s where s.id = v_g.session_id) is not null then\n    raise exception ''the session is archived'' using errcode = ''55000'';\n  end if;\n  delete from public.custom_roster_groups where id = p_group;');
SQL

control "a report edit is not audited" t04_60_review_fixes.sql \
  "t04_audit an edit of a report writes an audit row" <<'SQL'
select t_nc.weaken('public.submit_report(uuid,uuid,jsonb,uuid,integer)', '''report_edited''', '''report_edit''');
SQL

control "template publication audited under the old name" t04_60_review_fixes.sql \
  "t04_audit template actions use the contract vocabulary (created, published)" <<'SQL'
select t_nc.weaken('public.publish_report_template(uuid,integer)', '''template_published''', '''report_template_published''');
SQL

control "number bounds of any number of digits" t04_60_review_fixes.sql \
  "t04_digits a number minimum with thousands of decimal digits is refused" <<'SQL'
select t_nc.weaken('app_private.report_field_ok(jsonb,boolean)', 'pg_catalog.char_length(f ->> ''min'') > 20 or ', '');
SQL

control "level text unrestricted" t04_60_review_fixes.sql \
  "t04_text a level with a name and a birth date is refused" <<'SQL'
select t_nc.weaken('app_private.level_text_ok(text)', 'select p_level is not null and', 'select true or p_level is not null and');
SQL

control "level length unrestricted" t04_60_review_fixes.sql \
  "t04_text more than 40 characters are refused" <<'SQL'
select t_nc.weaken('app_private.level_text_ok(text)', 'between 1 and 40', 'between 1 and 4000');
SQL

control "level characters unrestricted" t04_60_review_fixes.sql \
  "t04_text characters beyond letters digits space and + - / . are refused" <<'SQL'
select t_nc.weaken('app_private.level_text_ok(text)', 'p_level ~ ''^[A-Za-z0-9 +/.-]+$''', 'true');
SQL

control "report deletion open to anyone" t04_60_review_fixes.sql \
  "t04_delete an instructor cannot delete a report" <<'SQL'
select t_nc.weaken('public.delete_report_submission(uuid,integer)', 'if not (v_manager or v_author) then', 'if false then');
SQL

control "report deletion ignores the revision" t04_60_review_fixes.sql \
  "t04_delete a stale revision is refused" <<'SQL'
select t_nc.weaken('public.delete_report_submission(uuid,integer)', 'if v_sub.revision is distinct from p_revision then', 'if false then');
SQL

control "report deletion without the 24 hour limit" t04_60_review_fixes.sql \
  "t04_delete an author may not delete after 24 hours (not a manager)" <<'SQL'
select t_nc.weaken('public.delete_report_submission(uuid,integer)', E'    and app_private.clock() < v_sub.created_at + interval ''24 hours''\n', '');
SQL

control "report deletion without the tools check" t04_60_review_fixes.sql \
  "t04_delete an author who lost the tools cannot delete" <<'SQL'
select t_nc.weaken('public.delete_report_submission(uuid,integer)', 'and app_private.can_open_supervisor(v_uid, v_sub.session_id, app_private.clock());', 'and true;');
SQL

control "a manager cannot delete" t04_60_review_fixes.sql \
  "t04_delete the overseeing programmer in scope deletes a report" <<'SQL'
select t_nc.weaken('public.delete_report_submission(uuid,integer)', 'v_manager := app_private.can_manage_session(v_uid, v_sub.session_id, app_private.clock());', 'v_manager := false;');
SQL


control "the delete trigger allows any delete" t04_60_review_fixes.sql \
  "t04_delete a plain delete is still refused, even for the owner" <<'SQL'
select t_nc.weaken('app_private.report_submissions_no_delete()', 'if pg_catalog.current_setting(''app_private.deleting_report'', true) is distinct from old.id::text then', 'if false then');
SQL

control "sync_print_baselines open to any confirmed account" t04_65_print_notes.sql \
  "t04_who but an instructor cannot change baselines (supervisor tools only)" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'not app_private.can_open_supervisor(v_uid, p_session, app_private.clock())', 'not app_private.account_confirmed(v_uid)');
SQL

control "resolve_print_updates open to any confirmed account" t04_65_print_notes.sql \
  "t04_who nor confirm updates" <<'SQL'
select t_nc.weaken('public.resolve_print_updates(uuid,jsonb)', 'not app_private.can_open_supervisor(v_uid, p_session, app_private.clock())', 'not app_private.account_confirmed(v_uid)');
SQL

control "a confirmation clears a newer revision" t04_65_print_notes.sql \
  "t04_print confirming revision 2 leaves revision 3 queued (a stale confirm clears nothing newer)" <<'SQL'
select t_nc.weaken('public.resolve_print_updates(uuid,jsonb)', ' and u.revision = (v_el ->> ''revision'')::uuid;', ';');
SQL

control "an unchanged upload re-queues the class" t04_65_print_notes.sql \
  "t04_print an unchanged re-upload preserves the pending revision" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'or (v_prev.hash_version = v_version and v_prev.roster_hash is distinct from v_hash)', 'or true');
SQL

control "the first import queues updates" t04_65_print_notes.sql \
  "t04_print and the baseline has no updates" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'if v_initialized and (v_prev.class_id is null', 'if (v_prev.class_id is null');
SQL

control "absent classes are not queued" t04_65_print_notes.sql \
  "t04_print a changed hash_version re-baselines cA silently; only the absent cB is queued as empty" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'if v_abs.roster_hash is distinct from p_empty_hash then', 'if false then');
SQL

control "a class twice in one upload accepted" t04_65_print_notes.sql \
  "t04_print a class twice in one upload is refused" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'if v_class = any (v_seen) then', 'if false then');
SQL

control "a class of another session accepted" t04_65_print_notes.sql \
  "t04_print a class of another session is the uniform denial" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'select * into v_cls from public.classes c where c.id = v_class and c.session_id = p_session and c.active;', 'select * into v_cls from public.classes c where c.id = v_class and c.active;');
SQL

control "an archived session accepts an upload" t04_65_print_notes.sql \
  "t04_archive an archived session refuses an upload" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'if v_s.archived_at is not null then', 'if false then');
SQL

control "an archived session accepts a confirmation" t04_65_print_notes.sql \
  "t04_archive and a confirmation" <<'SQL'
select t_nc.weaken('public.resolve_print_updates(uuid,jsonb)', 'if v_s.archived_at is not null then', 'if false then');
SQL

control "class_details accepts any key" t04_65_print_notes.sql \
  "t04_details any other key (a student list, a name) is refused" <<'SQL'
select t_nc.weaken('app_private.class_details_ok(jsonb)', E'    else\n      return false;\n    end if;\n  end loop;', E'    end if;\n  end loop;');
SQL

control "class_details accepts any code text" t04_65_print_notes.sql \
  "t04_details a code or level must be short plain text (no email, no digit run, no brackets)" <<'SQL'
select t_nc.weaken('app_private.class_details_ok(jsonb)', '''^[A-Za-z0-9 ._/+-]{1,30}$''', '''^.*$''');
SQL

control "authenticated may write the print queue" t04_10_catalog.sql \
  "t04_catalog exact table privileges" <<'SQL'
grant update on public.print_updates to authenticated;
SQL

control "session notes readable by every account" t04_65_print_notes.sql \
  "t04_note and reads only their own" <<'SQL'
drop policy session_notes_select on public.session_notes;
create policy session_notes_select on public.session_notes for select to authenticated using (app_private.me_confirmed());
SQL

control "any account writes a note" t04_65_print_notes.sql \
  "t04_note a supervisor cannot write in another supervisor's session" <<'SQL'
select t_nc.weaken('public.add_session_note(uuid,text,text,uuid)', 'not app_private.can_write_note(v_uid, p_session, app_private.clock())', 'not app_private.account_confirmed(v_uid)');
SQL

control "a note about any staff id" t04_65_print_notes.sql \
  "t04_note a staff member that does not belong to the session is the uniform denial" <<'SQL'
select t_nc.weaken('public.add_session_note(uuid,text,text,uuid)', 'if p_subject_staff is not null and not (', 'if false and not (');
SQL

control "the 200 notes bound removed" t04_65_print_notes.sql \
  "t04_note the 201st note of a session is refused" <<'SQL'
select t_nc.weaken('public.add_session_note(uuid,text,text,uuid)', '>= 200 then', '>= 200000 then');
SQL

control "a contact in a note accepted" t04_65_print_notes.sql \
  "t04_note an email-like body is refused" <<'SQL'
select t_nc.weaken('public.add_session_note(uuid,text,text,uuid)', '     or app_private.text_has_contact(p_body) then', '     then');
SQL

control "an archived session accepts a note" t04_65_print_notes.sql \
  "t04_note an archived session refuses a note" <<'SQL'
select t_nc.weaken('public.add_session_note(uuid,text,text,uuid)', 'if v_s.archived_at is not null then', 'if false then');
SQL

control "anyone edits another author's note" t04_65_print_notes.sql \
  "t04_note nor edits another author's note" <<'SQL'
select t_nc.weaken('public.update_session_note(uuid,text,boolean)', E'v_n.author_account_id <> v_uid\n     or not', E'false\n     or not');
SQL


control "an author without access edits" t04_65_print_notes.sql \
  "t04_note and cannot edit them while he holds no access" <<'SQL'
select t_nc.weaken('public.update_session_note(uuid,text,boolean)', '     or not app_private.can_write_note(v_uid, v_n.session_id, app_private.clock()) then', '     then');
SQL


control "a manager cannot remove a report from an archived session" t04_60_review_fixes.sql \
  "t04_delete but the manager may remove it (privacy removal)" <<'SQL'
select t_nc.weaken('public.delete_report_submission(uuid,integer)', '  if v_sub.revision is distinct from p_revision then', E'  if v_s.archived_at is not null then\n    raise exception ''the session is archived'' using errcode = ''55000'';\n  end if;\n  if v_sub.revision is distinct from p_revision then');
SQL
control "any account deletes a note" t04_65_print_notes.sql \
  "t04_note nor deletes it" <<'SQL'
select t_nc.weaken('public.delete_session_note(uuid)', 'if not (v_manager or v_author) then', 'if false then');
SQL
control "a manager cannot delete a note" t04_65_print_notes.sql \
  "t04_note the responsible supervisor deletes a note of another author (manager removal)" <<'SQL'
select t_nc.weaken('public.delete_session_note(uuid)', 'v_manager := app_private.can_manage_session(v_uid, v_n.session_id, app_private.clock());', 'v_manager := false;');
SQL
control "an author without access deletes a note" t04_65_print_notes.sql \
  "t04_note nor delete them" <<'SQL'
select t_nc.weaken('public.delete_session_note(uuid)', '    and app_private.can_write_note(v_uid, v_n.session_id, app_private.clock());', ';');
SQL
control "a note is refused to the manager in an archived session" t04_65_print_notes.sql \
  "t04_note a manager removes a note from an archived session (privacy removal)" <<'SQL'
select t_nc.weaken('public.delete_session_note(uuid)', '  delete from public.session_notes where id = p_note;', E'  if v_s.archived_at is not null then\n    raise exception ''the session is archived'' using errcode = ''55000'';\n  end if;\n  delete from public.session_notes where id = p_note;');
SQL
control "an author deletes in an archived session" t04_65_print_notes.sql \
  "t04_note nor delete them" <<'SQL'
select t_nc.weaken('public.delete_session_note(uuid)', 'and app_private.can_write_note(v_uid, v_n.session_id, app_private.clock());', 'and true;');
SQL
control "class_details code is trusted from the caller" t04_65_print_notes.sql \
  "t04_details a class code that differs from the class row is refused (a name is not a code)" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', '(v_det ? ''code'' and v_det ->> ''code'' is distinct from v_cls.code)', 'false');
SQL
control "class_details level is trusted from the caller" t04_65_print_notes.sql \
  "t04_details a level that differs from the class row is refused" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'or (v_det ? ''level'' and v_det ->> ''level'' is distinct from v_cls.level)', '');
SQL
control "class_details pool is trusted from the caller" t04_65_print_notes.sql \
  "t04_details a pool that differs from the class row is refused" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'or (v_det ? ''pool'' and v_det ->> ''pool'' is distinct from (select p.name from public.centre_pools p where p.id = v_cls.pool_id))', '');
SQL
control "class_details start time is trusted from the caller" t04_65_print_notes.sql \
  "t04_details a start time that differs from the class row is refused" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'or (v_det ? ''start_time'' and v_det ->> ''start_time'' is distinct from pg_catalog.to_char(v_cls.start_time, ''HH24:MI''))', '');
SQL
control "class_details weekday is trusted from the caller" t04_65_print_notes.sql \
  "t04_details a weekday that differs from the session is refused" <<'SQL'
select t_nc.weaken('public.sync_print_baselines(uuid,jsonb,text)', 'or (v_det ? ''weekday'' and (v_det ->> ''weekday'')::integer is distinct from v_s.weekday)', '');
SQL

race_control "submit_report counts reports under a shared lock" "report bound: one submit wins the 20th place, the other is refused" <<'SQL'
select t_nc.weaken('public.submit_report(uuid,uuid,jsonb,uuid,integer)', E'select * into v_s from public.sessions s where s.id = p_session for update;\n  if v_uid is null or not found or not app_private.can_open_supervisor', E'select * into v_s from public.sessions s where s.id = p_session for share;\n  if v_uid is null or not found or not app_private.can_open_supervisor');
SQL

race_control "create_report_template without the scope lock" "template bound: one creation takes the 100th place, the other is refused" <<'SQL'
select t_nc.weaken('public.create_report_template(uuid,uuid,uuid,text)', 'perform 1 from public.centres c where c.id = p_centre for no key update;', 'perform 1;');
SQL

race_control "register_enrolments reads the class before the lock" "class dropped: and was then refused as inactive" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,uuid,text[])', E'select * into v_s from public.sessions s where s.id = v_session for update;\n    select * into v_c from public.classes c where c.id = p_class;', E'select * into v_c from public.classes c where c.id = p_class;\n    select * into v_s from public.sessions s where s.id = v_session for update;');
SQL

race_control "set_class_level reads the class before the lock" "class dropped: and was refused" <<'SQL'
select t_nc.weaken('public.set_class_level(uuid,text)', E'select * into v_s from public.sessions s where s.id = v_session for share;\n    select * into v_c from public.classes c where c.id = p_class;', E'select * into v_c from public.classes c where c.id = p_class;\n    select * into v_s from public.sessions s where s.id = v_session for share;');
SQL

race_control "set_enrolment_level reads the class before the lock" "class dropped: and was refused" <<'SQL'
select t_nc.weaken('public.set_enrolment_level(uuid,uuid,text)', E'select * into v_s from public.sessions s where s.id = v_session for share;\n    select * into v_c from public.classes c where c.id = p_class;', E'select * into v_c from public.classes c where c.id = p_class;\n    select * into v_s from public.sessions s where s.id = v_session for share;');
SQL

printf 'negative controls: %d run, %d failed\n' "$count" "$failed"
[ "$failed" -eq 0 ]
