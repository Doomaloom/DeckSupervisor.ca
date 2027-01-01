-- t01_10 catalog (M5-1): shape of the foundation block and the generic lints that every later
-- block is also subject to (final_10_catalog_audit.sql repeats them on the finished schema).
\set ON_ERROR_STOP on
\o /dev/null
begin;

-- Objects named by the contract for block M5-1.
select t_support.eq((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname in (
    'app_meta','roles','programs','program_roles','centres','centre_pools','families','family_centres',
    'profiles','account_roles','identity_import_runs','staff','staff_identity_links',
    'staff_identity_link_holds','staff_regular_lists','staff_roles','management_scopes',
    'supervisor_designations','admin_setup','audit_events','teams','team_centres','team_members',
    'team_invites','password_recovery_grants')), 25::bigint, 't01_catalog 25 public tables of block M5-1 exist');
select t_support.eq((select count(*) from pg_class c where c.relnamespace = 'app_private'::regnamespace
  and c.relkind = 'r' and c.relname in ('schema_migrations', 'clock_offset')), 2::bigint,
  't01_catalog 2 app_private tables of block M5-1 exist (27 tables in total)');
select t_support.eq((select count(*) from pg_type t join pg_namespace n on n.oid = t.typnamespace
  where n.nspname = 'public' and t.typtype = 'd' and t.typname in ('label_text','note_text','sha256_hex')),
  3::bigint, 't01_catalog three domains exist');
select t_support.check(exists (select 1 from pg_trigger where tgname = 'on_auth_user_created' and tgrelid = 'auth.users'::regclass)
  and exists (select 1 from pg_trigger where tgname = 'on_auth_user_email_changed' and tgrelid = 'auth.users'::regclass),
  't01_catalog both auth.users triggers exist');

-- Reference seeds (contract section 5).
select t_support.eq((select string_agg(code || ':' || grant_path, ',' order by code) from public.roles),
  'central_admin:setup,instructor:automatic,programmer:appointment,supervisor:appointment', 't01_catalog role seeds');
select t_support.eq((select string_agg(code, ',') from public.programs), 'swimming', 't01_catalog only Swimming is seeded');
select t_support.eq((select id::text from public.programs where code = 'swimming'),
  '00000000-0000-0000-0000-000000005001', 't01_catalog swimming program id is 5001');
select t_support.eq((select string_agg(role_code, ',' order by role_code) from public.program_roles),
  'instructor,programmer,supervisor', 't01_catalog program_roles seed excludes central_admin');
select t_support.eq((select count(*) from public.admin_setup where consumed_at is null), 1::bigint, 't01_catalog admin_setup row 1 seeded unconsumed');
select t_support.eq((select offset_seconds from app_private.clock_offset), 0::bigint, 't01_catalog clock offset is zero');
select t_support.eq((select count(*) from public.centres), 0::bigint, 't01_catalog no centre data is seeded');

-- Domains reject out-of-range values.
select t_support.denies($$select repeat('x', 201)::public.label_text$$, '23514', 't01_catalog label_text rejects 201 characters');
select t_support.denies($$select repeat('x', 2001)::public.note_text$$, '23514', 't01_catalog note_text rejects 2001 characters');
select t_support.denies($$select 'ABC'::public.sha256_hex$$, '23514', 't01_catalog sha256_hex rejects non-hex');
select t_support.succeeds($$select repeat('a', 64)::public.sha256_hex$$, 't01_catalog sha256_hex accepts 64 lowercase hex');

-- Centre time zone is validated against pg_timezone_names.
select t_support.denies($$insert into public.centres (name, time_zone) values ('Bad', 'Mars/Olympus')$$, '22023', 't01_catalog invalid centre time zone refused');
select t_support.succeeds($$insert into public.centres (name) values ('Cedar')$$, 't01_catalog default Toronto zone accepted');
select t_support.denies($$insert into public.centres (name) values ('CEDAR')$$, '23505', 't01_catalog centre names unique case-insensitively');

-- Generic lints (also run on the finished schema).
select t_support.eq((select count(*) from t_support.audit_rls()), 0::bigint, 't01_catalog every table has RLS enabled and forced');
select t_support.eq((select count(*) from t_support.audit_policies()), 0::bigint, 't01_catalog no always-true write policy and none open to public/anon');
select t_support.eq((select count(*) from t_support.audit_definers()), 0::bigint, 't01_catalog no security definer function without a pinned search_path');
select t_support.eq((select count(*) from t_support.audit_function_exposure()), 0::bigint, 't01_catalog no function executable by PUBLIC or anon');
select t_support.eq((select count(*) from t_support.audit_table_grants()), 0::bigint, 't01_catalog no PUBLIC/anon table privilege, no TRUNCATE/REFERENCES/TRIGGER, no grant option');
select t_support.eq((select count(*) from t_support.audit_grant_policy_pairs()), 0::bigint, 't01_catalog every authenticated grant has a matching policy');
select t_support.eq((select count(*) from t_support.audit_clock()), 0::bigint, 't01_catalog clock offset audit clean');

-- Exact table privileges of the block (least privilege): table-level and column-level.
select t_support.eq((
  select string_agg(x, E'\n' order by x) from (
    select c.relname || ' ' || r.rolname || ' ' || a.privilege_type as x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
    where n.nspname = 'public' and c.relkind = 'r' and a.grantee <> c.relowner
      and c.relname in ('app_meta','roles','programs','program_roles','centres','centre_pools','families','family_centres',
        'profiles','account_roles','identity_import_runs','staff','staff_identity_links','staff_identity_link_holds',
        'staff_regular_lists','staff_roles','management_scopes','supervisor_designations','admin_setup','audit_events',
        'teams','team_centres','team_members','team_invites','password_recovery_grants')
    union all
    select c.relname || '.' || att.attname || ' ' || r.rolname || ' ' || a.privilege_type
    from pg_attribute att join pg_class c on c.oid = att.attrelid join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(att.attacl) a join pg_roles r on r.oid = a.grantee
    where n.nspname = 'public' and att.attacl is not null and c.relkind = 'r'
  ) s),
  (select string_agg(x, E'\n' order by x) from unnest(array[
    -- M5-6: column-level SELECT of authenticated on handoffs (no reference hash, bases, shift or claimant)
    'handoffs.claimed_at authenticated SELECT','handoffs.content_delivered_at authenticated SELECT','handoffs.content_stored_at authenticated SELECT','handoffs.created_at authenticated SELECT','handoffs.expires_at authenticated SELECT','handoffs.field_scope authenticated SELECT','handoffs.id authenticated SELECT','handoffs.key_issued_at authenticated SELECT','handoffs.kind authenticated SELECT','handoffs.recipient_account_id authenticated SELECT','handoffs.revoke_reason authenticated SELECT','handoffs.revoked_at authenticated SELECT','handoffs.sender_account_id authenticated SELECT','handoffs.session_id authenticated SELECT',
    'account_roles authenticated SELECT','account_roles service_role SELECT',
    'app_meta authenticated SELECT','app_meta service_role SELECT',
    'audit_events authenticated SELECT','audit_events service_role SELECT',
    'centre_pools authenticated SELECT','centre_pools service_role SELECT',
    'centres authenticated SELECT','centres service_role SELECT',
    'families authenticated SELECT','families service_role SELECT',
    'family_centres authenticated SELECT','family_centres service_role SELECT',
    'management_scopes authenticated SELECT',
    'password_recovery_grants authenticated SELECT',
    'profiles authenticated SELECT','profiles service_role SELECT',
    'profiles.first_name authenticated UPDATE','profiles.last_name authenticated UPDATE',
    'profiles.preferred_location authenticated UPDATE',
    'program_roles authenticated SELECT','program_roles service_role SELECT',
    'programs authenticated SELECT','programs service_role SELECT',
    'roles authenticated SELECT','roles service_role SELECT',
    'staff service_role SELECT','staff.active authenticated SELECT','staff.created_at authenticated SELECT',
    'staff.display_name authenticated SELECT','staff.employment_status authenticated SELECT',
    'staff.id authenticated SELECT','staff.updated_at authenticated SELECT',
    'staff_identity_link_holds authenticated SELECT',
    'staff_identity_links authenticated SELECT',
    'staff_regular_lists authenticated SELECT',
    'staff_roles authenticated SELECT','staff_roles service_role SELECT',
    'supervisor_designations authenticated SELECT','supervisor_designations service_role SELECT',
    'team_centres authenticated DELETE','team_centres authenticated INSERT','team_centres authenticated SELECT',
    'team_invites authenticated SELECT',
    'team_members authenticated DELETE','team_members authenticated SELECT',
    'teams authenticated SELECT','teams.name authenticated UPDATE',
    'teams.owner_account_id authenticated INSERT','teams.name authenticated INSERT','teams.program_id authenticated INSERT'
  ]) x), 't01_catalog exact least-privilege grants of the 25 public tables (none on admin_setup, import runs)');

-- Exact EXECUTE grants of the block's functions. 'a'=authenticated, 's'=service_role.
select t_support.eq((
  select string_agg(x, E'\n' order by x) from (
    select n.nspname || '.' || p.proname || ' ' ||
      (case when has_function_privilege('authenticated', p.oid, 'execute') then 'a' else '' end) ||
      (case when has_function_privilege('service_role', p.oid, 'execute') then 's' else '' end) as x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.prokind = 'f'
  ) s),
  (select string_agg(x, E'\n' order by x) from unnest(array[
    'app_private.account_confirmed s','app_private.account_roles_guard ','app_private.account_usable s',
    'app_private.admin_setup_closed ','app_private.audit_events_append_only ','app_private.audit_scope_ok as',
    'app_private.can_read_audit as','app_private.can_revoke_designation s',
    'app_private.can_see_staff_role s','app_private.centres_time_zone_valid ','app_private.clock as',
    'app_private.covers_staff s','app_private.ensure_account_baseline ','app_private.guard_profile_update ',
    'app_private.handle_new_auth_user ','app_private.has_staff_role s','app_private.is_central_admin s',
    'app_private.is_designated_supervisor s','app_private.is_team_member as','app_private.is_team_owner as',
    'app_private.management_scopes_guard ','app_private.manages s','app_private.manages_family s',
    'app_private.has_scope_in_program s','app_private.staff_has_active_appointment s','app_private.me_has_scope_in_program as','app_private.manages_place s','app_private.me_manages_team_centre as','app_private.staff_roles_immutable_guard ','app_private.appointments_no_truncate ','app_private.management_scopes_immutable_guard ','app_private.program_managing_place s','app_private.owns_scope s','app_private.staff_for_account s',
    'app_private.me_can_see_staff_role as','app_private.me_confirmed as','app_private.me_covers_staff as',
    'app_private.me_is_admin as','app_private.me_manages_place as','app_private.me_owns_scope as',
    'app_private.me_programmer_role as','app_private.me_staff as','app_private.me_usable as',
    'app_private.staff_guard ','app_private.staff_roles_guard ','app_private.sync_profile_email ',
    'app_private.touch_updated_at ','app_private.write_audit ',
    'public.accept_team_invite a','public.add_management_scope a','public.admin_link_staff_account a',
    'public.admin_retire_staff_link a','public.admin_upsert_staff a','public.appoint_programmer a',
    'public.begin_identity_import s','public.abandon_identity_import s','public.import_account_baselines s','public.claim_recovery_grant a','public.create_team a',
    'public.create_team_invite a','public.decline_team_invite a','public.designate_supervisor a',
    'public.end_management_scope a','public.end_staff_role a','public.finish_identity_import s',
    'public.finish_recovery_grant a','public.import_staff_link s','public.lookup_account a',
    'public.my_capabilities a','public.resolve_identity_hold a','public.admin_list_staff_links a','public.my_staff_record a','public.add_regular_list_member a','public.remove_regular_list_member a','public.provision_central_admin ','public.register_recovery_grant a',
    'public.remove_team_member a','public.revoke_designation a','public.revoke_team_invite a',
    'app_private.instructor_email_hint ','app_private.instructor_name_matches ','public.match_instructor_accounts a',
    'public.search_instructor_accounts a','public.update_my_profile_preferences a',
    'public.search_part_time_staff a','public.update_my_profile a','public.update_team a',
    'public.staff_lists a','public.list_appointments a',
    'public.team_member_names a','public.my_pending_team_names a',
    'public.use_recovery_grant a'
  ,
    -- M5-3 schedule and coverage block (0100-0199)
    'app_private.can_manage_duty s',
    'app_private.can_manage_session s',
    'app_private.can_manage_shift s',
    'app_private.can_open s',
    'app_private.can_open_class s',
    'app_private.can_open_meeting s',
    'app_private.can_open_supervisor s',
    'app_private.can_oversee_session s',
    'app_private.can_review_duty s',
    'app_private.can_review_shift s',
    'app_private.can_see_class s',
    'app_private.can_see_duty s',
    'app_private.can_see_meeting s',
    'app_private.can_see_request s',
    'app_private.can_see_session s',
    'app_private.can_see_session_public s',
    'app_private.can_see_shift s',
    'app_private.class_assigned s',
    'app_private.coverage_events_append_only ',
    'app_private.coverage_in_force s',
    'app_private.coverage_meetings_guard ',
    'app_private.coverage_requests_guard ',
    'app_private.coverage_window s',
    'app_private.designation_ended_coverage ',
    'app_private.duties_guard ',
    'app_private.duty_holder s',
    'app_private.duty_sessions s',
    'app_private.end_coverage_request ',
    'app_private.end_duty_coverage ',
    'app_private.jsonb_members ',
    'app_private.lesson_plans_valid ',
    'app_private.linked_in_session s',
    'app_private.me_can_manage_session as',
    'app_private.me_can_open as',
    'app_private.me_can_open_class as',
    'app_private.me_can_see_class as',
    'app_private.me_can_see_duty as',
    'app_private.me_can_see_meeting as',
    'app_private.me_can_see_request as',
    'app_private.me_can_see_session as',
    'app_private.me_can_see_session_public as',
    'app_private.me_can_see_shift as',
    'app_private.me_linked_in_session as',
    'app_private.me_manages as',
    'app_private.me_responsible_at as',
    'app_private.me_session_responsible as',
    'app_private.meeting_covered s',
    'app_private.meetings_inside_shift ',
    'app_private.request_assignments_guard ',
    'app_private.request_key ', 'app_private.session_requests ', 'app_private.check_request_window ',
    'app_private.request_window_guard ', 'app_private.request_identity_matches ',
    'app_private.request_class_guard ', 'app_private.request_slot_guard ', 'app_private.request_term_guard ', 'app_private.request_schematic_guard ',
    'app_private.my_session_request_labels a',
    'app_private.responsible_at s',
    'app_private.schedule_no_delete ',
    'app_private.schedule_no_truncate ',
    'app_private.schedule_rows_immutable ',
    'app_private.schematic_num_ok ',
    'app_private.schematic_uuid_ok ',
    'app_private.schematics_no_names ',
    'app_private.session_instructors_immutable ',
    'app_private.session_instructors_link_guard ',
    'app_private.session_responsible s',
    'app_private.sessions_guard ',
    'app_private.insert_session ',
    'app_private.sessions_touch ',
    'app_private.shifts_guard ',
    'app_private.text_has_contact ',
    'app_private.valid_lesson_workout ',
    'app_private.uuid_or_null ',
    'app_private.result_denied ',
    'app_private.result_is_service ',
    'app_private.result_lock_chain ',
    'app_private.result_supervisor ',
    'app_private.result_class_access ',
    'app_private.result_grant_live ',
    'app_private.result_use_grant ',
    'app_private.result_validate ',
    'app_private.result_no_delete ',
    'app_private.result_no_truncate ',
    'app_private.result_append_only ',
    'app_private.result_grants_guard ',
    'app_private.result_revoke_grants ',
    'app_private.result_entry_changed ',
    'app_private.result_class_changed ',
    'app_private.result_coverage_changed ',
    'app_private.result_session_changed ',
    'app_private.result_source_id_ok ',
    'public.result_registry a',
    'public.prepare_result_registry a',
    'public.read_report_card_counts a',
    'public.result_admin a',
    'public.result_apply as',
    'public.result_snapshot as',
    'public.result_mint s',
    'public.accept_coverage a',
    'public.archive_session a',
    'public.assign_session_supervisor a',
    'public.cancel_coverage a',
    'public.cancel_duty a',
    'public.cancel_shift a',
    'public.create_session a',
    'public.decline_coverage a',
    'public.expire_coverage_offers s',
    'public.link_session_instructor a',
    'public.list_vacancies a',
    'public.materialise_shifts a',
    'public.offer_coverage a',
    'public.replace_classes a',
    'public.replace_session_instructors a',
    'public.revoke_coverage a',
    'public.save_lesson_plan a',
    'public.save_schematic a',
    'public.unlink_session_instructor a',
    -- M5-4 content, reports, totals, print baselines and notes (0200-0299): 57 functions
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
    'app_private.covers_supervisor_class ','app_private.me_covers_supervisor_class a',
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
    'public.resolve_roster_batch s','public.save_roster_batch a','public.save_roster_with_setup a',
    'public.my_session_snapshot a','public.my_setup_snapshot a','public.my_roster_page a','public.my_report_card_page a','public.my_results_page a',
    'public.my_swimming_reviews a','public.my_swimming_review_groups a',
    'public.my_swimming_home a','public.my_account_snapshot a',
    'public.change_private_lesson_member a',
    'public.my_swimming_teams a','public.create_request_assignments a',
    'public.save_csv_schedule a','public.save_setup_instructors a',
    'public.create_scheduled_session a','public.my_request_assignment_centres a',
    'public.my_targeted_import a',
    'public.my_instructor_schedule a','public.read_lesson_plans a',
    'public.match_enrolments s','public.session_setup a','public.save_schematic_schedule a','public.create_csv_session a','public.csv_lessons a',
    'public.replace_report_card_counts a',
    'public.resolve_print_updates a',
    'public.save_custom_roster_group a',
    'public.save_report_template_draft a',
    'public.set_class_level a',
    'public.set_enrolment_level a',
    'public.set_report_card_count a',
    'public.submit_report a',
    'public.sync_print_baselines a',
    'public.update_session_note a',
    'app_private.blob_delete ','app_private.blob_purge ','app_private.blob_store ','app_private.blob_take ',
    'app_private.clock_now ','app_private.deny ','app_private.handoff_events_append_only ','app_private.handoff_standing s','app_private.handoffs_no_revival ',
    'app_private.invalidate_handoffs ','app_private.invalidate_handoffs_auth ','app_private.key_hk_delete ','app_private.key_hk_issue ','app_private.key_hk_take ',
    'app_private.key_ws_candidates ','app_private.key_ws_issue ','app_private.key_ws_meta ','app_private.key_ws_purge ','app_private.key_ws_release ',
    'app_private.key_ws_revoke ','app_private.key_ws_revoke_ids ','app_private.revalidate_handoffs ','app_private.revalidate_roster_keys ','app_private.short_lived_no_truncate ',
    'app_private.work_classes ','app_private.write_handoff_event ',
    -- M5-6 short-lived data block
    'public.cancel_handoff a','public.claim_handoff a','public.issue_handoff_key a','public.issue_workspace_key a',
    'public.prepare_handoff a','public.purge_short_lived s','public.read_handoff_content a','public.release_workspace_key a',
    'public.read_current_results a','public.roster_workspace_keys a','public.revoke_invalid_handoffs s','public.revoke_workspace_keys a','public.store_handoff_content a',
    'public.update_session a',
    -- M5-7 policy seal (0900)
    'app_private.definer_exposure_audit ','app_private.grants_audit ',
    'app_private.migration_order_check ','app_private.policy_audit ',
    'public.coverage_shift_actions a','public.coverage_duty_actions a','public.coverage_work a','public.my_session_coverage_windows a',
    'public.read_lesson_plan a','public.write_lesson_plan a','public.device_lesson_plans a',
    'public.read_result_roster a','public.replace_result_roster a','public.report_card_totals a','public.read_report_card_forms a',
    'app_private.tablet_mint_bound ','public.approve_tablet_handoff s',
    'app_private.claim_device_handoff ','public.prepare_device_handoff a',
    'app_private.tablet_key_preview ','app_private.tablet_blob_preview ','public.preview_tablet_handoff s'
  ]) x), 't01_catalog exact EXECUTE grants of every function (provisioning, baseline and writers: none)');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace)),
  360::bigint, 't01_catalog function count including team, assignment and CSV import operations');

-- Every trigger the contract lists exists with the contract's timing.
select t_support.eq((select count(*) from pg_trigger t where not tgisinternal and tgname in (
  'centres_time_zone_valid','profiles_guard','profiles_touch','account_roles_guard','staff_guard',
  'staff_roles_guard','management_scopes_guard','admin_setup_closed','audit_events_append_only',
  'staff_roles_immutable_guard','management_scopes_immutable_guard','staff_roles_no_truncate',
  'management_scopes_no_truncate','supervisor_designations_no_truncate')), 14::bigint,
  't01_catalog the contract''s table triggers exist');
select t_support.check(not exists (select 1 from pg_proc p where p.pronamespace = 'app_private'::regnamespace
  and p.proname = 'clock' and not p.prosecdef), 't01_catalog clock() is definer so the offset table needs no grant');

-- No object belongs to a framework auth/session store: only the contract's tables exist.
select t_support.eq((select count(*) from pg_class c where c.relnamespace in ('public'::regnamespace, 'app_private'::regnamespace)
  and c.relkind = 'r' and c.relname ~ '(session|token|refresh|identit)' and c.relname not in
  ('staff_identity_links', 'staff_identity_link_holds', 'identity_import_runs', 'sessions', 'session_instructors', 'session_notes')), 0::bigint,
  't01_catalog no framework auth/session tables in the application schema');

rollback;
