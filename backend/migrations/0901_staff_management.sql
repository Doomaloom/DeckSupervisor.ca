-- Membership reveals names inside one Team, never email or a searchable directory.
create function public.team_member_names(p_team uuid)
returns table(account_id uuid, first_name text, last_name text)
language sql stable security definer set search_path = ''
as $$
  select m.account_id, p.first_name::text, p.last_name::text
  from public.team_members m join public.profiles p on p.id = m.account_id
  where m.team_id = p_team
    and (app_private.is_team_owner(p_team) or app_private.is_team_member(p_team))
  order by m.account_id
$$;
revoke all on function public.team_member_names(uuid) from public, anon, service_role;
grant execute on function public.team_member_names(uuid) to authenticated;

-- Allow a decision on a pending invitation without granting access to the Team.
create function public.my_pending_team_names()
returns table(team_id uuid, name text)
language sql stable security definer set search_path = ''
as $$
  select t.id, t.name::text
  from public.team_invites i join public.teams t on t.id = i.team_id
  where i.invitee_account_id = auth.uid() and app_private.me_usable()
    and i.status = 'pending'
  order by t.id
$$;
revoke all on function public.my_pending_team_names() from public, anon, service_role;
grant execute on function public.my_pending_team_names() to authenticated;


-- A1. Read the current lists, or atomically replace only the caller's managed
-- subset. Existing writers check each place and emit the standard audit events.
create function public.staff_lists(p_staff uuid, p_lists jsonb default null) returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  own boolean := coalesce(app_private.staff_for_account(actor) = p_staff, false);
  item record;
begin
  if actor is null or ((p_lists is not null or not own) and not exists (
    select from public.programs p where app_private.has_scope_in_program(actor, p.id)
  )) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_lists is not null then
    perform 1 from public.staff where id = p_staff and active and employment_status = 'part_time' for update;
    if not found then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if jsonb_typeof(p_lists) <> 'array' then
      raise exception 'expected lists' using errcode = '22023';
    end if;
    if exists (select from jsonb_to_recordset(p_lists) x("centreId" uuid, "familyId" uuid)
               group by x."centreId", x."familyId" having count(*) > 1) then
      raise exception 'duplicate place' using errcode = '22023';
    end if;
    for item in
      select l.id from public.staff_regular_lists l where l.staff_id = p_staff
        and (l.effective_to is null or l.effective_to > app_private.clock())
        and app_private.manages_place(actor, l.centre_id, l.family_id)
        and not exists (select from jsonb_to_recordset(p_lists)
          x("centreId" uuid, "familyId" uuid, "effectiveTo" timestamptz)
          where (x."centreId", x."familyId", x."effectiveTo")
            is not distinct from (l.centre_id, l.family_id, l.effective_to))
    loop
      perform public.remove_regular_list_member(item.id);
    end loop;
    for item in select * from jsonb_to_recordset(p_lists)
      x("centreId" uuid, "familyId" uuid, "effectiveTo" timestamptz)
    loop
      perform public.add_regular_list_member(p_staff, item."centreId", item."familyId", item."effectiveTo");
    end loop;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'centreId', l.centre_id, 'familyId', l.family_id, 'from', l.effective_from, 'to', l.effective_to
  ) order by l.centre_id, l.family_id)
    from public.staff_regular_lists l where l.staff_id = p_staff
      and l.effective_from <= app_private.clock()
      and (l.effective_to is null or l.effective_to > app_private.clock())
      and (own or app_private.manages_place(actor, l.centre_id, l.family_id))), '[]');
end
$$;
revoke all on function public.staff_lists(uuid,jsonb) from public, anon, service_role;
grant execute on function public.staff_lists(uuid,jsonb) to authenticated;

-- Only the appointing programmer or ADMIN can revoke. Another programmer
-- managing that place in the same program gets a read-only designation.
create function public.list_appointments() returns jsonb
  language plpgsql stable security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  admin boolean := coalesce(app_private.is_central_admin(actor), false);
  at_time timestamptz := app_private.clock();
begin
  if actor is null or (not admin and not exists (
    select from public.programs p where app_private.has_staff_role(actor,'programmer',p.id) is not null
  )) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return (
    with roles as (
      select r.*, jsonb_build_object('id', r.id, 'staffId', r.staff_id, 'programId', r.program_id,
        'displayName', s.display_name, 'from', r.effective_from, 'to', r.effective_to) as summary
      from public.staff_roles r join public.staff s on s.id = r.staff_id
      where r.revoked_at is null and r.effective_from <= at_time
        and (r.effective_to is null or r.effective_to > at_time)
    )
    select jsonb_build_object(
      'programmers', coalesce((select jsonb_agg(r.summary || jsonb_build_object(
        'own', coalesce(r.id = app_private.has_staff_role(actor,'programmer',r.program_id),false),
        'scopes', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'centreId', m.centre_id,
          'familyId', m.family_id, 'from', m.effective_from, 'to', m.effective_to) order by m.id)
          from public.management_scopes m where m.staff_role_id = r.id
            and m.revoked_at is null and m.effective_from <= at_time
            and (m.effective_to is null or m.effective_to > at_time)), '[]')
        ) order by r.id) from roles r where r.role_code = 'programmer'
          and (admin or r.id = app_private.has_staff_role(actor,'programmer',r.program_id))), '[]'),
      'supervisors', coalesce((select jsonb_agg(r.summary || jsonb_build_object(
        'scopeId', m.id, 'canRevoke', app_private.can_revoke_designation(actor,r.id)
        ) order by r.id) from roles r
        join public.supervisor_designations d on d.staff_role_id = r.id
        join public.management_scopes m on m.id = d.appointing_scope_id
        where admin or m.staff_role_id = app_private.has_staff_role(actor,'programmer',r.program_id)
          or app_private.manages(actor,r.program_id,m.centre_id)
          or app_private.manages_family(actor,r.program_id,m.family_id)), '[]'),
      'programs', coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name,p.id)
        from public.programs p join public.program_roles pr on pr.program_id=p.id where pr.role_code='programmer'), '[]'),
      'centres', coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,
          'familyIds', coalesce((select jsonb_agg(fc.family_id order by fc.family_id) from public.family_centres fc
            where fc.centre_id=c.id and fc.effective_from <= at_time
              and (fc.effective_to is null or fc.effective_to > at_time)), '[]')) order by c.name,c.id)
        from public.centres c where c.active), '[]'),
      'families', coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name) order by f.name,f.id)
        from public.families f), '[]')
    )
  );
end
$$;
revoke all on function public.list_appointments() from public, anon, service_role;
grant execute on function public.list_appointments() to authenticated;

-- Extend the sealed audit's expected grants without modifying migration 0900.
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
  expected_fn_grants(object, grantee, privilege) as (
    values
      -- M5-1
      ('app_private.audit_scope_ok', 'authenticated', 'EXECUTE'), ('app_private.audit_scope_ok', 'service_role', 'EXECUTE'),
      ('app_private.can_read_audit', 'authenticated', 'EXECUTE'), ('app_private.can_read_audit', 'service_role', 'EXECUTE'),
      ('app_private.clock', 'authenticated', 'EXECUTE'), ('app_private.clock', 'service_role', 'EXECUTE'),
      ('app_private.is_team_member', 'authenticated', 'EXECUTE'), ('app_private.is_team_member', 'service_role', 'EXECUTE'),
      ('app_private.is_team_owner', 'authenticated', 'EXECUTE'), ('app_private.is_team_owner', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_staff_role', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_staff_role', 'service_role', 'EXECUTE'),
      ('app_private.me_confirmed', 'authenticated', 'EXECUTE'), ('app_private.me_confirmed', 'service_role', 'EXECUTE'),
      ('app_private.me_covers_staff', 'authenticated', 'EXECUTE'), ('app_private.me_covers_staff', 'service_role', 'EXECUTE'),
      ('app_private.me_has_scope_in_program', 'authenticated', 'EXECUTE'), ('app_private.me_has_scope_in_program', 'service_role', 'EXECUTE'),
      ('app_private.me_is_admin', 'authenticated', 'EXECUTE'), ('app_private.me_is_admin', 'service_role', 'EXECUTE'),
      ('app_private.me_manages_place', 'authenticated', 'EXECUTE'), ('app_private.me_manages_place', 'service_role', 'EXECUTE'),
      ('app_private.me_manages_team_centre', 'authenticated', 'EXECUTE'), ('app_private.me_manages_team_centre', 'service_role', 'EXECUTE'),
      ('app_private.me_owns_scope', 'authenticated', 'EXECUTE'), ('app_private.me_owns_scope', 'service_role', 'EXECUTE'),
      ('app_private.me_programmer_role', 'authenticated', 'EXECUTE'), ('app_private.me_programmer_role', 'service_role', 'EXECUTE'),
      ('app_private.me_staff', 'authenticated', 'EXECUTE'), ('app_private.me_staff', 'service_role', 'EXECUTE'),
      ('app_private.me_usable', 'authenticated', 'EXECUTE'), ('app_private.me_usable', 'service_role', 'EXECUTE'),
      ('app_private.account_confirmed', 'service_role', 'EXECUTE'),
      ('app_private.account_usable', 'service_role', 'EXECUTE'),
      ('app_private.can_revoke_designation', 'service_role', 'EXECUTE'),
      ('app_private.can_see_staff_role', 'service_role', 'EXECUTE'),
      ('app_private.covers_staff', 'service_role', 'EXECUTE'),
      ('app_private.has_scope_in_program', 'service_role', 'EXECUTE'),
      ('app_private.has_staff_role', 'service_role', 'EXECUTE'),
      ('app_private.is_central_admin', 'service_role', 'EXECUTE'),
      ('app_private.is_designated_supervisor', 'service_role', 'EXECUTE'),
      ('app_private.manages', 'service_role', 'EXECUTE'),
      ('app_private.manages_family', 'service_role', 'EXECUTE'),
      ('app_private.manages_place', 'service_role', 'EXECUTE'),
      ('app_private.owns_scope', 'service_role', 'EXECUTE'),
      ('app_private.program_managing_place', 'service_role', 'EXECUTE'),
      ('app_private.staff_for_account', 'service_role', 'EXECUTE'),
      ('app_private.staff_has_active_appointment', 'service_role', 'EXECUTE'),
      ('public.accept_team_invite', 'authenticated', 'EXECUTE'),
      ('public.add_management_scope', 'authenticated', 'EXECUTE'),
      ('public.add_regular_list_member', 'authenticated', 'EXECUTE'),
      ('public.team_member_names', 'authenticated', 'EXECUTE'),
      ('public.my_pending_team_names', 'authenticated', 'EXECUTE'),
      ('public.staff_lists', 'authenticated', 'EXECUTE'),
      ('public.list_appointments', 'authenticated', 'EXECUTE'),
      ('public.admin_link_staff_account', 'authenticated', 'EXECUTE'),
      ('public.admin_list_staff_links', 'authenticated', 'EXECUTE'),
      ('public.admin_retire_staff_link', 'authenticated', 'EXECUTE'),
      ('public.admin_upsert_staff', 'authenticated', 'EXECUTE'),
      ('public.appoint_programmer', 'authenticated', 'EXECUTE'),
      ('public.claim_recovery_grant', 'authenticated', 'EXECUTE'),
      ('public.create_team', 'authenticated', 'EXECUTE'),
      ('public.create_team_invite', 'authenticated', 'EXECUTE'),
      ('public.decline_team_invite', 'authenticated', 'EXECUTE'),
      ('public.designate_supervisor', 'authenticated', 'EXECUTE'),
      ('public.end_management_scope', 'authenticated', 'EXECUTE'),
      ('public.end_staff_role', 'authenticated', 'EXECUTE'),
      ('public.finish_recovery_grant', 'authenticated', 'EXECUTE'),
      ('public.lookup_account', 'authenticated', 'EXECUTE'),
      ('public.my_capabilities', 'authenticated', 'EXECUTE'),
      ('public.my_staff_record', 'authenticated', 'EXECUTE'),
      ('public.register_recovery_grant', 'authenticated', 'EXECUTE'),
      ('public.remove_regular_list_member', 'authenticated', 'EXECUTE'),
      ('public.remove_team_member', 'authenticated', 'EXECUTE'),
      ('public.resolve_identity_hold', 'authenticated', 'EXECUTE'),
      ('public.revoke_designation', 'authenticated', 'EXECUTE'),
      ('public.revoke_team_invite', 'authenticated', 'EXECUTE'),
      ('public.search_part_time_staff', 'authenticated', 'EXECUTE'),
      ('public.update_my_profile', 'authenticated', 'EXECUTE'),
      ('public.update_team', 'authenticated', 'EXECUTE'),
      ('public.use_recovery_grant', 'authenticated', 'EXECUTE'),
      ('public.abandon_identity_import', 'service_role', 'EXECUTE'),
      ('public.begin_identity_import', 'service_role', 'EXECUTE'),
      ('public.finish_identity_import', 'service_role', 'EXECUTE'),
      ('public.import_account_baselines', 'service_role', 'EXECUTE'),
      ('public.import_staff_link', 'service_role', 'EXECUTE'),
      -- M5-3
      ('app_private.me_can_manage_session', 'authenticated', 'EXECUTE'), ('app_private.me_can_manage_session', 'service_role', 'EXECUTE'),
      ('app_private.me_can_open', 'authenticated', 'EXECUTE'), ('app_private.me_can_open', 'service_role', 'EXECUTE'),
      ('app_private.me_can_open_class', 'authenticated', 'EXECUTE'), ('app_private.me_can_open_class', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_class', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_class', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_duty', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_duty', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_meeting', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_meeting', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_request', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_request', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_session', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_session', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_session_public', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_session_public', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_shift', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_shift', 'service_role', 'EXECUTE'),
      ('app_private.me_linked_in_session', 'authenticated', 'EXECUTE'), ('app_private.me_linked_in_session', 'service_role', 'EXECUTE'),
      ('app_private.me_manages', 'authenticated', 'EXECUTE'), ('app_private.me_manages', 'service_role', 'EXECUTE'),
      ('app_private.me_responsible_at', 'authenticated', 'EXECUTE'), ('app_private.me_responsible_at', 'service_role', 'EXECUTE'),
      ('app_private.me_session_responsible', 'authenticated', 'EXECUTE'), ('app_private.me_session_responsible', 'service_role', 'EXECUTE'),
      ('app_private.can_manage_duty', 'service_role', 'EXECUTE'),
      ('app_private.can_manage_session', 'service_role', 'EXECUTE'),
      ('app_private.can_manage_shift', 'service_role', 'EXECUTE'),
      ('app_private.can_open', 'service_role', 'EXECUTE'),
      ('app_private.can_open_class', 'service_role', 'EXECUTE'),
      ('app_private.can_open_meeting', 'service_role', 'EXECUTE'),
      ('app_private.can_open_supervisor', 'service_role', 'EXECUTE'),
      ('app_private.can_oversee_session', 'service_role', 'EXECUTE'),
      ('app_private.can_review_duty', 'service_role', 'EXECUTE'),
      ('app_private.can_review_shift', 'service_role', 'EXECUTE'),
      ('app_private.can_see_class', 'service_role', 'EXECUTE'),
      ('app_private.can_see_duty', 'service_role', 'EXECUTE'),
      ('app_private.can_see_meeting', 'service_role', 'EXECUTE'),
      ('app_private.can_see_request', 'service_role', 'EXECUTE'),
      ('app_private.can_see_session', 'service_role', 'EXECUTE'),
      ('app_private.can_see_session_public', 'service_role', 'EXECUTE'),
      ('app_private.can_see_shift', 'service_role', 'EXECUTE'),
      ('app_private.class_assigned', 'service_role', 'EXECUTE'),
      ('app_private.coverage_in_force', 'service_role', 'EXECUTE'),
      ('app_private.coverage_window', 'service_role', 'EXECUTE'),
      ('app_private.duty_holder', 'service_role', 'EXECUTE'),
      ('app_private.duty_sessions', 'service_role', 'EXECUTE'),
      ('app_private.linked_in_session', 'service_role', 'EXECUTE'),
      ('app_private.meeting_covered', 'service_role', 'EXECUTE'),
      ('app_private.responsible_at', 'service_role', 'EXECUTE'),
      ('app_private.session_responsible', 'service_role', 'EXECUTE'),
      ('public.accept_coverage', 'authenticated', 'EXECUTE'),
      ('public.archive_session', 'authenticated', 'EXECUTE'),
      ('public.assign_session_supervisor', 'authenticated', 'EXECUTE'),
      ('public.cancel_coverage', 'authenticated', 'EXECUTE'),
      ('public.cancel_duty', 'authenticated', 'EXECUTE'),
      ('public.cancel_shift', 'authenticated', 'EXECUTE'),
      ('public.create_session', 'authenticated', 'EXECUTE'),
      ('public.decline_coverage', 'authenticated', 'EXECUTE'),
      ('public.link_session_instructor', 'authenticated', 'EXECUTE'),
      ('public.list_vacancies', 'authenticated', 'EXECUTE'),
      ('public.materialise_shifts', 'authenticated', 'EXECUTE'),
      ('public.offer_coverage', 'authenticated', 'EXECUTE'),
      ('public.replace_classes', 'authenticated', 'EXECUTE'),
      ('public.replace_session_instructors', 'authenticated', 'EXECUTE'),
      ('public.revoke_coverage', 'authenticated', 'EXECUTE'),
      ('public.save_lesson_plan', 'authenticated', 'EXECUTE'),
      ('public.save_schematic', 'authenticated', 'EXECUTE'),
      ('public.unlink_session_instructor', 'authenticated', 'EXECUTE'),
      ('public.update_session', 'authenticated', 'EXECUTE'),
      ('public.expire_coverage_offers', 'service_role', 'EXECUTE'),
      -- M5-4
      ('app_private.class_details_ok', 'authenticated', 'EXECUTE'), ('app_private.class_details_ok', 'service_role', 'EXECUTE'),
      ('app_private.me_can_manage_template', 'authenticated', 'EXECUTE'), ('app_private.me_can_manage_template', 'service_role', 'EXECUTE'),
      ('app_private.me_can_open_supervisor', 'authenticated', 'EXECUTE'), ('app_private.me_can_open_supervisor', 'service_role', 'EXECUTE'),
      ('app_private.me_can_read_reports', 'authenticated', 'EXECUTE'), ('app_private.me_can_read_reports', 'service_role', 'EXECUTE'),
      ('app_private.me_can_read_template', 'authenticated', 'EXECUTE'), ('app_private.me_can_read_template', 'service_role', 'EXECUTE'),
      ('app_private.me_can_supervise_class', 'authenticated', 'EXECUTE'), ('app_private.me_can_supervise_class', 'service_role', 'EXECUTE'),
      ('app_private.me_entry_linked', 'authenticated', 'EXECUTE'), ('app_private.me_entry_linked', 'service_role', 'EXECUTE'),
      ('app_private.can_manage_template', 'service_role', 'EXECUTE'),
      ('app_private.can_read_reports', 'service_role', 'EXECUTE'),
      ('app_private.can_read_template', 'service_role', 'EXECUTE'),
      ('app_private.can_set_count', 'service_role', 'EXECUTE'),
      ('app_private.can_supervise_class', 'service_role', 'EXECUTE'),
      ('app_private.can_write_note', 'service_role', 'EXECUTE'),
      ('app_private.centre_in_family', 'service_role', 'EXECUTE'),
      ('app_private.entry_linked_to', 'service_role', 'EXECUTE'),
      ('app_private.template_matches_session', 'service_role', 'EXECUTE'),
      ('public.add_session_note', 'authenticated', 'EXECUTE'),
      ('public.create_report_template', 'authenticated', 'EXECUTE'),
      ('public.delete_custom_roster_group', 'authenticated', 'EXECUTE'),
      ('public.delete_report_submission', 'authenticated', 'EXECUTE'),
      ('public.delete_session_note', 'authenticated', 'EXECUTE'),
      ('public.publish_report_template', 'authenticated', 'EXECUTE'),
      ('public.replace_report_card_counts', 'authenticated', 'EXECUTE'),
      ('public.resolve_print_updates', 'authenticated', 'EXECUTE'),
      ('public.save_custom_roster_group', 'authenticated', 'EXECUTE'),
      ('public.save_report_template_draft', 'authenticated', 'EXECUTE'),
      ('public.set_class_level', 'authenticated', 'EXECUTE'),
      ('public.set_enrolment_level', 'authenticated', 'EXECUTE'),
      ('public.set_report_card_count', 'authenticated', 'EXECUTE'),
      ('public.submit_report', 'authenticated', 'EXECUTE'),
      ('public.sync_print_baselines', 'authenticated', 'EXECUTE'),
      ('public.update_session_note', 'authenticated', 'EXECUTE'),
      ('public.register_enrolments', 'service_role', 'EXECUTE'),
      -- M5-5
      ('public.result_registry', 'authenticated', 'EXECUTE'),
      ('public.result_admin', 'authenticated', 'EXECUTE'),
      ('public.result_apply', 'authenticated', 'EXECUTE'), ('public.result_apply', 'service_role', 'EXECUTE'),
      ('public.result_snapshot', 'authenticated', 'EXECUTE'), ('public.result_snapshot', 'service_role', 'EXECUTE'),
      ('public.result_mint', 'service_role', 'EXECUTE'),
      -- M5-6
      ('app_private.handoff_standing', 'service_role', 'EXECUTE'),
      ('public.cancel_handoff', 'authenticated', 'EXECUTE'),
      ('public.claim_handoff', 'authenticated', 'EXECUTE'),
      ('public.issue_handoff_key', 'authenticated', 'EXECUTE'),
      ('public.issue_workspace_key', 'authenticated', 'EXECUTE'),
      ('public.prepare_handoff', 'authenticated', 'EXECUTE'),
      ('public.read_handoff_content', 'authenticated', 'EXECUTE'),
      ('public.release_workspace_key', 'authenticated', 'EXECUTE'),
      ('public.revoke_workspace_keys', 'authenticated', 'EXECUTE'),
      ('public.store_handoff_content', 'authenticated', 'EXECUTE'),
      ('public.purge_short_lived', 'service_role', 'EXECUTE'),
      ('public.revoke_invalid_handoffs', 'service_role', 'EXECUTE')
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
    select n.nspname || '.' || p.proname as object,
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
  -- EXECUTE grants are specified by name. Reject overloads of granted
  -- routines so the allow-list cannot silently cover a second signature.
  select g.object, g.grantee, 'overloaded granted function'
  from (select distinct object, grantee from actual_fn_grants) g
  where (select count(*) from pg_catalog.pg_proc p
         join pg_catalog.pg_namespace n on n.oid = p.pronamespace
         where n.nspname || '.' || p.proname = g.object) > 1
  union all
  -- Unexpected function execute grants
  select object, grantee, 'unexpected: ' || privilege
  from (select object, grantee, privilege from actual_fn_grants except select object, grantee, privilege from expected_fn_grants) extra_fn
  union all
  -- Missing expected function execute grants
  select object, grantee, 'missing: ' || privilege
  from (select object, grantee, privilege from expected_fn_grants except select object, grantee, privilege from actual_fn_grants) miss_fn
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
