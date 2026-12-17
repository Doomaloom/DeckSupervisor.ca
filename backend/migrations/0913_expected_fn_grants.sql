-- Reviewed EXECUTE declarations through 0912. Maintain these alongside GRANT
-- and REVOKE in future migrations. Use schema-qualified regprocedure text
-- with an empty search_path, for example public.device_lesson_plans(uuid).
create table app_private.expected_fn_grants (
  object text not null,
  grantee text not null,
  privilege text not null,
  primary key (object, grantee, privilege)
);
alter table app_private.expected_fn_grants enable row level security;
alter table app_private.expected_fn_grants force row level security;
revoke all on app_private.expected_fn_grants from public, anon, authenticated, service_role;

insert into app_private.expected_fn_grants (object, grantee, privilege) values
  ('app_private.account_confirmed(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.account_usable(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.audit_scope_ok(jsonb)', 'authenticated', 'EXECUTE'),
  ('app_private.audit_scope_ok(jsonb)', 'service_role', 'EXECUTE'),
  ('app_private.can_manage_duty(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_manage_session(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_manage_shift(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_manage_template(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_open(uuid,text,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_open_class(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_open_meeting(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_open_supervisor(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_oversee_session(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_read_audit(uuid,jsonb)', 'authenticated', 'EXECUTE'),
  ('app_private.can_read_audit(uuid,jsonb)', 'service_role', 'EXECUTE'),
  ('app_private.can_read_reports(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_read_template(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_review_duty(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_review_shift(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_revoke_designation(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_see_class(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_see_duty(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_see_meeting(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_see_request(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_see_session(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_see_session_public(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_see_shift(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_see_staff_role(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.can_set_count(uuid,uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_supervise_class(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.can_write_note(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.centre_in_family(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.class_assigned(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.class_details_ok(jsonb)', 'authenticated', 'EXECUTE'),
  ('app_private.class_details_ok(jsonb)', 'service_role', 'EXECUTE'),
  ('app_private.clock()', 'authenticated', 'EXECUTE'),
  ('app_private.clock()', 'service_role', 'EXECUTE'),
  ('app_private.coverage_in_force(uuid,uuid,text,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.coverage_window(timestamp with time zone,timestamp with time zone,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.covers_staff(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.duty_holder(uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.duty_sessions(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.entry_linked_to(uuid,uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.handoff_standing(uuid,uuid,uuid[],timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.has_scope_in_program(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.has_staff_role(uuid,text,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.is_central_admin(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.is_designated_supervisor(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.is_team_member(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.is_team_member(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.is_team_owner(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.is_team_owner(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.linked_in_session(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.manages(uuid,uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.manages_family(uuid,uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.manages_place(uuid,uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_manage_session(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_manage_session(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_manage_template(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_manage_template(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_open(text,uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_open(text,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_open_class(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_open_class(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_open_supervisor(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_open_supervisor(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_read_reports(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_read_reports(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_read_template(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_read_template(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_see_class(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_see_class(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_see_duty(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_see_duty(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_see_meeting(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_see_meeting(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_see_request(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_see_request(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_see_session(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_see_session(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_see_session_public(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_see_session_public(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_see_shift(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_see_shift(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_see_staff_role(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_see_staff_role(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_can_supervise_class(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_can_supervise_class(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_confirmed()', 'authenticated', 'EXECUTE'),
  ('app_private.me_confirmed()', 'service_role', 'EXECUTE'),
  ('app_private.me_covers_staff(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_covers_staff(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_entry_linked(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_entry_linked(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_has_scope_in_program(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_has_scope_in_program(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_is_admin()', 'authenticated', 'EXECUTE'),
  ('app_private.me_is_admin()', 'service_role', 'EXECUTE'),
  ('app_private.me_linked_in_session(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_linked_in_session(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_manages(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_manages(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_manages_place(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_manages_place(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_manages_team_centre(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_manages_team_centre(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_owns_scope(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_owns_scope(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_programmer_role(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_programmer_role(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_responsible_at(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_responsible_at(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_session_responsible(uuid)', 'authenticated', 'EXECUTE'),
  ('app_private.me_session_responsible(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.me_staff()', 'authenticated', 'EXECUTE'),
  ('app_private.me_staff()', 'service_role', 'EXECUTE'),
  ('app_private.me_usable()', 'authenticated', 'EXECUTE'),
  ('app_private.me_usable()', 'service_role', 'EXECUTE'),
  ('app_private.meeting_covered(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.owns_scope(uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.program_managing_place(uuid,uuid,uuid)', 'service_role', 'EXECUTE'),
  ('app_private.responsible_at(uuid,uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.session_responsible(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('app_private.staff_for_account(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.staff_has_active_appointment(uuid)', 'service_role', 'EXECUTE'),
  ('app_private.template_matches_session(uuid,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('public.abandon_identity_import(uuid)', 'service_role', 'EXECUTE'),
  ('public.accept_coverage(uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.accept_team_invite(uuid)', 'authenticated', 'EXECUTE'),
  ('public.add_management_scope(uuid,uuid,uuid,timestamp with time zone)', 'authenticated', 'EXECUTE'),
  ('public.add_regular_list_member(uuid,uuid,uuid,timestamp with time zone)', 'authenticated', 'EXECUTE'),
  ('public.add_session_note(uuid,text,text,uuid)', 'authenticated', 'EXECUTE'),
  ('public.admin_link_staff_account(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('public.admin_list_staff_links(uuid)', 'authenticated', 'EXECUTE'),
  ('public.admin_retire_staff_link(uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.admin_upsert_staff(text,text,text)', 'authenticated', 'EXECUTE'),
  ('public.appoint_programmer(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('public.approve_tablet_handoff(text,jsonb,uuid,uuid)', 'service_role', 'EXECUTE'),
  ('public.archive_session(uuid)', 'authenticated', 'EXECUTE'),
  ('public.assign_session_supervisor(uuid,uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.begin_identity_import(text)', 'service_role', 'EXECUTE'),
  ('public.cancel_coverage(uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.cancel_duty(uuid)', 'authenticated', 'EXECUTE'),
  ('public.cancel_handoff(uuid)', 'authenticated', 'EXECUTE'),
  ('public.cancel_shift(uuid)', 'authenticated', 'EXECUTE'),
  ('public.claim_handoff(text)', 'authenticated', 'EXECUTE'),
  ('public.claim_recovery_grant(text)', 'authenticated', 'EXECUTE'),
  ('public.coverage_duty_actions(uuid[])', 'authenticated', 'EXECUTE'),
  ('public.coverage_work(uuid[])', 'authenticated', 'EXECUTE'),
  ('public.create_report_template(uuid,uuid,uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.create_session(jsonb)', 'authenticated', 'EXECUTE'),
  ('public.create_team(text,uuid,uuid[])', 'authenticated', 'EXECUTE'),
  ('public.create_team_invite(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('public.decline_coverage(uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.decline_team_invite(uuid)', 'authenticated', 'EXECUTE'),
  ('public.delete_custom_roster_group(uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.delete_report_submission(uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.delete_session_note(uuid)', 'authenticated', 'EXECUTE'),
  ('public.designate_supervisor(uuid,uuid,uuid,boolean)', 'authenticated', 'EXECUTE'),
  ('public.device_lesson_plans(uuid)', 'authenticated', 'EXECUTE'),
  ('public.end_management_scope(uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.end_staff_role(uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.expire_coverage_offers()', 'service_role', 'EXECUTE'),
  ('public.finish_identity_import(uuid,text,jsonb)', 'service_role', 'EXECUTE'),
  ('public.finish_recovery_grant(text,boolean)', 'authenticated', 'EXECUTE'),
  ('public.import_account_baselines(uuid,integer)', 'service_role', 'EXECUTE'),
  ('public.import_staff_link(uuid,text,text,text,text,text,uuid,timestamp with time zone)', 'service_role', 'EXECUTE'),
  ('public.issue_handoff_key(uuid)', 'authenticated', 'EXECUTE'),
  ('public.issue_workspace_key(text,uuid,uuid,timestamp with time zone)', 'authenticated', 'EXECUTE'),
  ('public.link_session_instructor(uuid,uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('public.list_appointments()', 'authenticated', 'EXECUTE'),
  ('public.list_vacancies(uuid,timestamp with time zone,timestamp with time zone)', 'authenticated', 'EXECUTE'),
  ('public.lookup_account(text,text,uuid)', 'authenticated', 'EXECUTE'),
  ('public.materialise_shifts(uuid,date[])', 'authenticated', 'EXECUTE'),
  ('public.my_capabilities()', 'authenticated', 'EXECUTE'),
  ('public.my_pending_team_names()', 'authenticated', 'EXECUTE'),
  ('public.my_session_coverage_windows()', 'authenticated', 'EXECUTE'),
  ('public.my_staff_record()', 'authenticated', 'EXECUTE'),
  ('public.offer_coverage(uuid,uuid,uuid[],uuid)', 'authenticated', 'EXECUTE'),
  ('public.prepare_device_handoff(uuid,uuid[],uuid)', 'authenticated', 'EXECUTE'),
  ('public.prepare_handoff(uuid,uuid[],uuid)', 'authenticated', 'EXECUTE'),
  ('public.prepare_result_registry(uuid)', 'authenticated', 'EXECUTE'),
  ('public.preview_tablet_handoff(text,uuid,uuid)', 'service_role', 'EXECUTE'),
  ('public.publish_report_template(uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.purge_short_lived()', 'service_role', 'EXECUTE'),
  ('public.read_handoff_content(uuid)', 'authenticated', 'EXECUTE'),
  ('public.read_lesson_plan(uuid,uuid,date)', 'authenticated', 'EXECUTE'),
  ('public.read_report_card_counts(uuid)', 'authenticated', 'EXECUTE'),
  ('public.read_report_card_forms(uuid)', 'authenticated', 'EXECUTE'),
  ('public.read_result_roster(uuid)', 'authenticated', 'EXECUTE'),
  ('public.register_enrolments(uuid,uuid,text[])', 'service_role', 'EXECUTE'),
  ('public.register_recovery_grant(text,timestamp with time zone)', 'authenticated', 'EXECUTE'),
  ('public.release_workspace_key(text,text)', 'authenticated', 'EXECUTE'),
  ('public.remove_regular_list_member(uuid)', 'authenticated', 'EXECUTE'),
  ('public.remove_team_member(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('public.replace_classes(uuid,jsonb)', 'authenticated', 'EXECUTE'),
  ('public.replace_report_card_counts(uuid,integer,jsonb)', 'authenticated', 'EXECUTE'),
  ('public.replace_result_roster(uuid,integer,uuid[])', 'authenticated', 'EXECUTE'),
  ('public.replace_session_instructors(uuid,jsonb,integer)', 'authenticated', 'EXECUTE'),
  ('public.report_card_totals(uuid,uuid,uuid,text,integer)', 'authenticated', 'EXECUTE'),
  ('public.resolve_identity_hold(uuid)', 'authenticated', 'EXECUTE'),
  ('public.resolve_print_updates(uuid,jsonb)', 'authenticated', 'EXECUTE'),
  ('public.result_admin(uuid,text,jsonb)', 'authenticated', 'EXECUTE'),
  ('public.result_apply(uuid,jsonb,text)', 'authenticated', 'EXECUTE'),
  ('public.result_apply(uuid,jsonb,text)', 'service_role', 'EXECUTE'),
  ('public.result_mint(uuid,uuid,jsonb)', 'service_role', 'EXECUTE'),
  ('public.result_registry(uuid,jsonb,boolean)', 'authenticated', 'EXECUTE'),
  ('public.result_snapshot(uuid,uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.result_snapshot(uuid,uuid,text)', 'service_role', 'EXECUTE'),
  ('public.revoke_coverage(uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.revoke_designation(uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.revoke_invalid_handoffs()', 'service_role', 'EXECUTE'),
  ('public.revoke_team_invite(uuid)', 'authenticated', 'EXECUTE'),
  ('public.revoke_workspace_keys(text,text,text)', 'authenticated', 'EXECUTE'),
  ('public.save_custom_roster_group(uuid,uuid,text,smallint,uuid[],uuid[],integer,uuid)', 'authenticated', 'EXECUTE'),
  ('public.save_lesson_plan(uuid,date,jsonb,integer)', 'authenticated', 'EXECUTE'),
  ('public.save_report_template_draft(uuid,integer,jsonb)', 'authenticated', 'EXECUTE'),
  ('public.save_schematic(uuid,jsonb,integer)', 'authenticated', 'EXECUTE'),
  ('public.search_part_time_staff(uuid,text,integer)', 'authenticated', 'EXECUTE'),
  ('public.set_class_level(uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.set_enrolment_level(uuid,uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.set_report_card_count(uuid,uuid,integer,integer)', 'authenticated', 'EXECUTE'),
  ('public.staff_lists(uuid,jsonb)', 'authenticated', 'EXECUTE'),
  ('public.store_handoff_content(uuid,bytea)', 'authenticated', 'EXECUTE'),
  ('public.submit_report(uuid,uuid,jsonb,uuid,integer)', 'authenticated', 'EXECUTE'),
  ('public.sync_print_baselines(uuid,jsonb,text)', 'authenticated', 'EXECUTE'),
  ('public.team_member_names(uuid)', 'authenticated', 'EXECUTE'),
  ('public.unlink_session_instructor(uuid,uuid)', 'authenticated', 'EXECUTE'),
  ('public.update_my_profile(text,text,text)', 'authenticated', 'EXECUTE'),
  ('public.update_session(uuid,jsonb,integer)', 'authenticated', 'EXECUTE'),
  ('public.update_session_note(uuid,text,boolean)', 'authenticated', 'EXECUTE'),
  ('public.update_team(uuid,text)', 'authenticated', 'EXECUTE'),
  ('public.use_recovery_grant(text)', 'authenticated', 'EXECUTE'),
  ('public.write_lesson_plan(uuid,uuid,date,jsonb,text,integer)', 'authenticated', 'EXECUTE');

create or replace function app_private.grants_audit()
  returns table (object text, grantee text, privilege text)
  language sql stable security invoker set search_path = ''
as $$
  with
  expected_rel_grants(object, grantee, privilege) as (
    values
      -- 0020
      ('public.app_meta', 'authenticated', 'SELECT'), ('public.app_meta', 'service_role', 'SELECT'),
      ('public.roles', 'authenticated', 'SELECT'), ('public.roles', 'service_role', 'SELECT'),
      ('public.programs', 'authenticated', 'SELECT'), ('public.programs', 'service_role', 'SELECT'),
      ('public.program_roles', 'authenticated', 'SELECT'), ('public.program_roles', 'service_role', 'SELECT'),
      ('public.centres', 'authenticated', 'SELECT'), ('public.centres', 'service_role', 'SELECT'),
      ('public.centre_pools', 'authenticated', 'SELECT'), ('public.centre_pools', 'service_role', 'SELECT'),
      ('public.families', 'authenticated', 'SELECT'), ('public.families', 'service_role', 'SELECT'),
      ('public.family_centres', 'authenticated', 'SELECT'), ('public.family_centres', 'service_role', 'SELECT'),
      ('public.profiles', 'authenticated', 'SELECT'), ('public.profiles', 'service_role', 'SELECT'),
      ('public.account_roles', 'authenticated', 'SELECT'), ('public.account_roles', 'service_role', 'SELECT'),
      ('public.staff', 'service_role', 'SELECT'),
      ('public.staff_identity_links', 'authenticated', 'SELECT'),
      ('public.staff_identity_link_holds', 'authenticated', 'SELECT'),
      ('public.staff_regular_lists', 'authenticated', 'SELECT'),
      ('public.staff_roles', 'authenticated', 'SELECT'), ('public.staff_roles', 'service_role', 'SELECT'),
      ('public.supervisor_designations', 'authenticated', 'SELECT'), ('public.supervisor_designations', 'service_role', 'SELECT'),
      ('public.management_scopes', 'authenticated', 'SELECT'),
      ('public.audit_events', 'authenticated', 'SELECT'), ('public.audit_events', 'service_role', 'SELECT'),
      ('public.teams', 'authenticated', 'SELECT'),
      ('public.team_centres', 'authenticated', 'SELECT'),
      ('public.team_centres', 'authenticated', 'INSERT'),
      ('public.team_centres', 'authenticated', 'DELETE'),
      ('public.team_members', 'authenticated', 'SELECT'),
      ('public.team_members', 'authenticated', 'DELETE'),
      ('public.team_invites', 'authenticated', 'SELECT'),
      ('public.password_recovery_grants', 'authenticated', 'SELECT'),
      -- 0150
      ('public.sessions', 'authenticated', 'SELECT'),
      ('public.session_instructors', 'authenticated', 'SELECT'),
      ('public.classes', 'authenticated', 'SELECT'),
      ('public.shifts', 'authenticated', 'SELECT'),
      ('public.meetings', 'authenticated', 'SELECT'),
      ('public.duties', 'authenticated', 'SELECT'),
      ('public.coverage_requests', 'authenticated', 'SELECT'),
      ('public.coverage_meetings', 'authenticated', 'SELECT'),
      ('public.coverage_events', 'authenticated', 'SELECT'),
      ('public.schematics', 'authenticated', 'SELECT'),
      ('public.lesson_plans', 'authenticated', 'SELECT'),
      ('public.request_assignments', 'authenticated', 'SELECT'),
      ('public.request_assignments', 'authenticated', 'INSERT'),
      ('public.request_assignments', 'authenticated', 'UPDATE'),
      ('public.request_assignments', 'authenticated', 'DELETE'),
      ('public.session_public_fields', 'authenticated', 'SELECT'),
      ('public.coverage_history', 'authenticated', 'SELECT'),
      -- 0250
      ('public.curriculum_versions', 'authenticated', 'SELECT'),
      ('public.curriculum_skills', 'authenticated', 'SELECT'),
      ('public.report_card_forms', 'authenticated', 'SELECT'),
      ('public.report_card_form_maps', 'authenticated', 'SELECT'),
      ('public.report_templates', 'authenticated', 'SELECT'),
      ('public.report_template_drafts', 'authenticated', 'SELECT'),
      ('public.report_template_versions', 'authenticated', 'SELECT'),
      ('public.report_submissions', 'authenticated', 'SELECT'),
      ('public.report_card_count_sets', 'authenticated', 'SELECT'),
      ('public.report_card_counts', 'authenticated', 'SELECT'),
      ('public.enrolments', 'authenticated', 'SELECT'),
      ('public.custom_roster_groups', 'authenticated', 'SELECT'),
      ('public.custom_roster_group_classes', 'authenticated', 'SELECT'),
      ('public.custom_roster_members', 'authenticated', 'SELECT'),
      ('public.roster_class_level_edits', 'authenticated', 'SELECT'),
      ('public.roster_enrolment_level_edits', 'authenticated', 'SELECT'),
      ('public.print_baselines', 'authenticated', 'SELECT'),
      ('public.print_updates', 'authenticated', 'SELECT'),
      ('public.session_notes', 'authenticated', 'SELECT'),
      -- 0490
      ('public.handoff_classes', 'authenticated', 'SELECT'),
      ('public.handoff_events', 'authenticated', 'SELECT')
  ),
  expected_col_grants(object, grantee, privilege) as (
    values
      ('public.profiles.first_name', 'authenticated', 'UPDATE'),
      ('public.profiles.last_name', 'authenticated', 'UPDATE'),
      ('public.profiles.preferred_location', 'authenticated', 'UPDATE'),
      ('public.staff.id', 'authenticated', 'SELECT'),
      ('public.staff.display_name', 'authenticated', 'SELECT'),
      ('public.staff.employment_status', 'authenticated', 'SELECT'),
      ('public.staff.active', 'authenticated', 'SELECT'),
      ('public.staff.created_at', 'authenticated', 'SELECT'),
      ('public.staff.updated_at', 'authenticated', 'SELECT'),
      ('public.teams.owner_account_id', 'authenticated', 'INSERT'),
      ('public.teams.program_id', 'authenticated', 'INSERT'),
      ('public.teams.name', 'authenticated', 'INSERT'),
      ('public.teams.name', 'authenticated', 'UPDATE'),
      ('public.handoffs.id', 'authenticated', 'SELECT'),
      ('public.handoffs.kind', 'authenticated', 'SELECT'),
      ('public.handoffs.sender_account_id', 'authenticated', 'SELECT'),
      ('public.handoffs.recipient_account_id', 'authenticated', 'SELECT'),
      ('public.handoffs.session_id', 'authenticated', 'SELECT'),
      ('public.handoffs.field_scope', 'authenticated', 'SELECT'),
      ('public.handoffs.created_at', 'authenticated', 'SELECT'),
      ('public.handoffs.expires_at', 'authenticated', 'SELECT'),
      ('public.handoffs.key_issued_at', 'authenticated', 'SELECT'),
      ('public.handoffs.content_stored_at', 'authenticated', 'SELECT'),
      ('public.handoffs.claimed_at', 'authenticated', 'SELECT'),
      ('public.handoffs.content_delivered_at', 'authenticated', 'SELECT'),
      ('public.handoffs.revoked_at', 'authenticated', 'SELECT'),
      ('public.handoffs.revoke_reason', 'authenticated', 'SELECT')
  ),
  audited_roles(roloid, rolname) as (
    select 0::oid, 'PUBLIC'
    union all
    select r.oid, r.rolname
    from pg_catalog.pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role', 'app_key_custodian', 'app_blob_custodian')
  ),
  actual_rel_grants as (
    select n.nspname || '.' || c.relname as object,
           ar.rolname as grantee,
           a.privilege_type as privilege
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    cross join lateral pg_catalog.aclexplode(c.relacl) a
    join audited_roles ar on ar.roloid = a.grantee
    where n.nspname in ('public', 'app_private')
      and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and a.grantee <> c.relowner
  ),
  actual_col_grants as (
    select n.nspname || '.' || c.relname || '.' || att.attname as object,
           ar.rolname as grantee,
           a.privilege_type || case when a.is_grantable then ' WITH GRANT OPTION' else '' end as privilege
    from pg_catalog.pg_attribute att
    join pg_catalog.pg_class c on c.oid = att.attrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    cross join lateral pg_catalog.aclexplode(att.attacl) a
    join audited_roles ar on ar.roloid = a.grantee
    where n.nspname in ('public', 'app_private')
      and att.attacl is not null
  ),
  actual_fn_grants as (
    select p.oid::pg_catalog.regprocedure::text as object,
           n.nspname || '.' || p.proname as routine_name,
           ar.rolname as grantee,
           case when a.is_grantable then 'EXECUTE WITH GRANT OPTION' else 'EXECUTE' end as privilege
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
    join audited_roles ar on ar.roloid = a.grantee
    where n.nspname in ('public', 'app_private')
      and a.privilege_type = 'EXECUTE'
      and a.grantee <> p.proowner
  )
  -- Unexpected table/view grants (includes any anon/PUBLIC/extra authenticated/service_role/custodian grants)
  select object, grantee, 'unexpected: ' || privilege
  from (select object, grantee, privilege from actual_rel_grants except select object, grantee, privilege from expected_rel_grants) extra_rel
  union all
  -- Missing expected table/view grants
  select object, grantee, 'missing: ' || privilege
  from (select object, grantee, privilege from expected_rel_grants except select object, grantee, privilege from actual_rel_grants) miss_rel
  union all
  -- Unexpected column grants
  select object, grantee, 'unexpected column: ' || privilege
  from (select object, grantee, privilege from actual_col_grants except select object, grantee, privilege from expected_col_grants) extra_col
  union all
  -- Missing expected column grants
  select object, grantee, 'missing column: ' || privilege
  from (select object, grantee, privilege from expected_col_grants except select object, grantee, privilege from actual_col_grants) miss_col
  union all
  -- Continue rejecting overloads even with signature-specific grants.
  select g.object, g.grantee, 'overloaded granted function'
  from (select distinct routine_name as object, grantee from actual_fn_grants) g
  where (select count(*) from pg_catalog.pg_proc p
         join pg_catalog.pg_namespace n on n.oid = p.pronamespace
         where n.nspname || '.' || p.proname = g.object) > 1
  union all
  -- Unexpected function execute grants
  select object, grantee, 'unexpected: ' || privilege
  from (select object, grantee, privilege from actual_fn_grants except select object, grantee, privilege from app_private.expected_fn_grants) extra_fn
  union all
  -- Missing expected function execute grants
  select object, grantee, 'missing: ' || privilege
  from (select object, grantee, privilege from app_private.expected_fn_grants except select object, grantee, privilege from actual_fn_grants) miss_fn
  union all
  -- Grantable (WITH GRANT OPTION) check
  select n.nspname || '.' || c.relname, ar.rolname, 'with grant option: ' || a.privilege_type
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join lateral pg_catalog.aclexplode(c.relacl) a
  join audited_roles ar on ar.roloid = a.grantee
  where n.nspname in ('public', 'app_private') and a.is_grantable
  union all
  -- Explicit custodian separation checks (table names read dynamically so no function source couples secret tables)
  select 'public.' || m.table_name, 'app_key_custodian', 'custodian separation violation'
  from app_private.matrix_manifest m
  where m.note like '%app_blob_custodian%'
    and (pg_catalog.has_table_privilege('app_key_custodian', 'public.' || m.table_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         or pg_catalog.has_any_column_privilege('app_key_custodian', 'public.' || m.table_name, 'SELECT,INSERT,UPDATE,REFERENCES'))
  union all
  select 'public.' || m.table_name, 'app_blob_custodian', 'custodian separation violation'
  from app_private.matrix_manifest m
  where m.note like '%app_key_custodian%'
    and (pg_catalog.has_table_privilege('app_blob_custodian', 'public.' || m.table_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         or pg_catalog.has_any_column_privilege('app_blob_custodian', 'public.' || m.table_name, 'SELECT,INSERT,UPDATE,REFERENCES'))
  union all
  -- Schema-level restrictions
  select 'schema:' || s, r, 'unexpected schema privilege: ' || p
  from (values
    ('anon', 'app_private', 'USAGE'), ('anon', 'app_private', 'CREATE'),
    ('anon', 'public', 'CREATE'), ('authenticated', 'public', 'CREATE'),
    ('authenticated', 'app_private', 'CREATE'), ('service_role', 'public', 'CREATE'),
    ('service_role', 'app_private', 'CREATE'), ('app_key_custodian', 'public', 'CREATE'),
    ('app_key_custodian', 'app_private', 'CREATE'), ('app_blob_custodian', 'public', 'CREATE'),
    ('app_blob_custodian', 'app_private', 'CREATE')
  ) v(r, s, p)
  where pg_catalog.has_schema_privilege(r, s, p)
  union all
  select 'schema:public', 'PUBLIC', 'CREATE'
  where exists (
    select 1 from pg_catalog.pg_namespace n
    cross join lateral pg_catalog.aclexplode(n.nspacl) a
    where n.nspname = 'public' and a.grantee = 0 and a.privilege_type = 'CREATE'
  )
$$;
revoke all on function app_private.grants_audit() from public, anon, authenticated, service_role;
