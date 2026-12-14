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
control "a key resolves to an enrolment of another class" t04_50_enrolments.sql \
  "t04_register a key that belongs to another class of the session is not resolved there" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,text[])', 'where e.id = v_alias.enrolment_id and e.class_id = p_class', 'where e.id = v_alias.enrolment_id');
SQL

control "duplicate keys are merged" t04_50_enrolments.sql \
  "t04_register a key sent twice is returned for review (both null), never merged" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,text[])', 'if (select pg_catalog.count(*) from pg_catalog.unnest(p_match_keys) k where k = v_key) > 1 then', 'if false then');
SQL

control "enrolment registration is open to instructors" t04_50_enrolments.sql \
  "t04_register an instructor cannot register enrolments" <<'SQL'
select t_nc.weaken('public.register_enrolments(uuid,text[])', 'not app_private.can_supervise_class(v_uid, p_class, app_private.clock())', 'not (app_private.can_supervise_class(v_uid, p_class, app_private.clock()) or app_private.can_open_class(v_uid, p_class, app_private.clock()))');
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
  "t04_group but cannot overwrite another owner's group" <<'SQL'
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

printf 'negative controls: %d run, %d failed\n' "$count" "$failed"
[ "$failed" -eq 0 ]
