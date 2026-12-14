-- t04_10 catalog (M5-4, migrations 0200-0250): exact table list, RLS enabled and forced, exact
-- privileges and policies, exact EXECUTE grants of the block's functions, triggers, and the foreign key
-- actions into earlier blocks (nothing here can be deleted or widened by ending an earlier row).
\set ON_ERROR_STOP on
\o /dev/null
begin;

select t_support.eq((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes')), 20::bigint, 't04_catalog 20 public tables of block M5-4 exist');
select t_support.eq((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes') and c.relrowsecurity and c.relforcerowsecurity), 20::bigint, 't04_catalog RLS is enabled and forced on every one');

-- Exact table privileges: authenticated SELECT only; nothing for anon, service_role or PUBLIC; no
-- grant at all on the match keys.
select t_support.eq((
  select coalesce(string_agg(x, E'\n' order by x collate "C"), '') from (
    select c.relname || ' ' || r.rolname || ' ' || a.privilege_type as x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
    where n.nspname = 'public' and c.relkind = 'r' and a.grantee <> c.relowner and c.relname in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes')) s),
  (select string_agg(t || ' authenticated SELECT', E'\n' order by (t || ' authenticated SELECT') collate "C") from unnest(array[
    'curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts',
    'report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','custom_roster_groups',
    'custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes']) t),
  't04_catalog exact table privileges: SELECT for authenticated on nineteen tables, none on enrolment_aliases, nothing for anon or service_role');
select t_support.eq((select count(*) from pg_attribute att join pg_class c on c.oid = att.attrelid
  where c.relnamespace = 'public'::regnamespace and c.relname in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes') and att.attacl is not null), 0::bigint, 't04_catalog no column-level privilege on any table of the block');
select t_support.eq((select count(*) from pg_policies where schemaname = 'public' and tablename in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes') and cmd <> 'SELECT'), 0::bigint, 't04_catalog every policy is a SELECT policy (all writes go through RPCs)');
select t_support.eq((select count(*) from pg_policies where schemaname = 'public' and tablename in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes') and roles <> array['authenticated']::name[]), 0::bigint, 't04_catalog every policy is for authenticated only');
select t_support.eq((select count(*) from pg_policies where schemaname = 'public' and tablename in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes')), 19::bigint, 't04_catalog 19 policies (one per readable table)');
select t_support.eq((select count(*) from pg_policies where schemaname = 'public' and tablename = 'enrolment_aliases'), 0::bigint, 't04_catalog the match keys have no policy');
select t_support.eq((select count(*) from t_support.audit_rls()) + (select count(*) from t_support.audit_policies()) + (select count(*) from t_support.audit_definers())
  + (select count(*) from t_support.audit_function_exposure()) + (select count(*) from t_support.audit_table_grants()) + (select count(*) from t_support.audit_grant_policy_pairs()), 0::bigint, 't04_catalog the generic audits are clean with this block');

-- Exact EXECUTE grants and function count of the block (a=authenticated, s=service_role).
select t_support.eq((
  select string_agg(x, E'\n' order by x collate "C") from (
    select n.nspname || '.' || p.proname || ' ' ||
      (case when has_function_privilege('authenticated', p.oid, 'execute') then 'a' else '' end) ||
      (case when has_function_privilege('service_role', p.oid, 'execute') then 's' else '' end) as x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.prokind = 'f' and (p.proname in (
        'create_report_template','save_report_template_draft','publish_report_template','submit_report','replace_report_card_counts',
        'set_report_card_count','register_enrolments','save_custom_roster_group','delete_custom_roster_group','set_class_level',
        'set_enrolment_level','delete_report_submission','sync_print_baselines','resolve_print_updates','add_session_note','update_session_note','delete_session_note') or p.proname ~ '^(can_manage_template|can_read_reports|can_read_template|can_set_count|can_supervise_class|centre_in_family|content_no_truncate|content_rows_immutable|count_sets_guard|counts_guard|criteria_ok|curriculum_versions_guard|enrolments_guard|entry_linked_to|form_map_ok|group_members_guard|groups_guard|me_can_manage_template|me_can_open_supervisor|me_can_read_reports|me_can_read_template|me_can_supervise_class|me_entry_linked|report_answers_ok|report_choices_ok|report_drafts_guard|report_field_ok|report_fields_ok|report_submissions_no_delete|report_submissions_scope|report_templates_guard|report_template_versions_immutable|report_value_ok|template_matches_session|level_text_ok|class_details_ok|print_baselines_guard|print_updates_guard|session_notes_guard|can_write_note)$')
  ) s),
  (select string_agg(x, E'\n' order by x collate "C") from unnest(array[
    'app_private.can_manage_template s',
    'app_private.can_read_reports s',
    'app_private.can_read_template s',
    'app_private.can_set_count s',
    'app_private.can_write_note s',
    'app_private.class_details_ok as',
    'app_private.can_supervise_class s',
    'app_private.centre_in_family s',
    'app_private.content_no_truncate ',
    'app_private.content_rows_immutable ',
    'app_private.count_sets_guard ',
    'app_private.counts_guard ',
    'app_private.criteria_ok ',
    'app_private.curriculum_versions_guard ',
    'app_private.enrolments_guard ',
    'app_private.entry_linked_to s',
    'app_private.form_map_ok ',
    'app_private.group_members_guard ',
    'app_private.groups_guard ',
    'app_private.level_text_ok ',
    'app_private.me_can_manage_template as',
    'app_private.me_can_open_supervisor as',
    'app_private.me_can_read_reports as',
    'app_private.me_can_read_template as',
    'app_private.me_can_supervise_class as',
    'app_private.me_entry_linked as',
    'app_private.print_baselines_guard ',
    'app_private.print_updates_guard ',
    'app_private.report_answers_ok ',
    'app_private.report_choices_ok ',
    'app_private.report_drafts_guard ',
    'app_private.report_field_ok ',
    'app_private.report_fields_ok ',
    'app_private.report_submissions_no_delete ',
    'app_private.report_submissions_scope ',
    'app_private.report_templates_guard ',
    'app_private.report_template_versions_immutable ',
    'app_private.report_value_ok ',
    'app_private.session_notes_guard ',
    'app_private.template_matches_session s',
    'public.add_session_note a',
    'public.create_report_template a',
    'public.delete_custom_roster_group a',
    'public.delete_report_submission a',
    'public.delete_session_note a',
    'public.publish_report_template a',
    'public.register_enrolments s',
    'public.replace_report_card_counts a',
    'public.resolve_print_updates a',
    'public.save_custom_roster_group a',
    'public.save_report_template_draft a',
    'public.set_class_level a',
    'public.set_enrolment_level a',
    'public.set_report_card_count a',
    'public.submit_report a',
    'public.sync_print_baselines a',
    'public.update_session_note a'

  ]) x), 't04_catalog exact EXECUTE grants of the 57 functions of the block');

-- Triggers of the block.
select t_support.eq((select count(*) from pg_trigger t where not tgisinternal and tgrelid in (
  select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes', 'report_submissions'))), 38::bigint, 't04_catalog 38 triggers on the 20 tables');
select t_support.eq((select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where not tgisinternal and c.relnamespace = 'public'::regnamespace and c.relname in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes') and (tgtype & 32) = 32), 20::bigint, 't04_catalog every table has its own truncate guard');

-- Foreign keys from the block into earlier blocks: never CASCADE, never SET NULL except authorship.
select t_support.eq((select count(*) from pg_constraint k join pg_class c on c.oid = k.conrelid
  join pg_class f on f.oid = k.confrelid
  where k.contype = 'f' and c.relnamespace = 'public'::regnamespace and c.relname in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes')
    and c.relname not in ('print_baselines','session_notes')
    and f.relname in ('programs','centres','families','profiles','sessions','session_instructors','classes','staff','teams')
    and k.confdeltype not in ('r', 'a')
    and not (c.relname in ('report_templates','report_template_drafts','report_template_versions') and f.relname = 'profiles' and k.confdeltype = 'n')), 0::bigint,
  't04_catalog every foreign key into earlier blocks is ON DELETE RESTRICT (authorship of templates, drafts and versions: SET NULL)');
select t_support.eq((select count(*) from pg_constraint k join pg_class c on c.oid = k.conrelid
  where k.contype = 'f' and c.relnamespace = 'public'::regnamespace and c.relname in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes') and k.confdeltype = 'c'), 6::bigint,
  't04_catalog cascades only where the contract says: group classes and members (2), print baselines (2: class and session/class), print updates (1), notes with their session (1)');

-- Free text and keys are bounded by domains or checks.
select t_support.eq((select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps','report_templates','report_template_drafts','report_template_versions','report_submissions','report_card_count_sets','report_card_counts','enrolments','enrolment_aliases','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes')
  and data_type = 'text' and domain_name is null and column_name not in ('pdf_ref','note_type','level')), 0::bigint, 't04_catalog every text column of the block is a bounded domain (pdf_ref, note_type and level have a check)');
select t_support.eq((select string_agg(c.relname || '>' || f.relname || ':' || k.confdeltype::text, ' ' order by c.relname collate "C", f.relname collate "C", k.confdeltype::text) from pg_constraint k
  join pg_class c on c.oid = k.conrelid join pg_class f on f.oid = k.confrelid
  where k.contype = 'f' and c.relnamespace = 'public'::regnamespace and c.relname in ('print_baselines','print_updates','session_notes')),
  'print_baselines>classes:c print_baselines>classes:c print_updates>print_baselines:c session_notes>profiles:r session_notes>sessions:c session_notes>staff:n',
  't04_catalog the foreign key actions of the print and note tables are exactly the contract''s');
select t_support.eq((select count(*) from public.curriculum_versions where id not in ('00000000-0000-4000-8000-000000005101','00000000-0000-4000-8000-000000005102')) + (select count(*) from public.report_templates) + (select count(*) from public.enrolments) + (select count(*) from public.print_baselines) + (select count(*) from public.session_notes), 0::bigint, 't04_catalog the block seeds no data');

rollback;
