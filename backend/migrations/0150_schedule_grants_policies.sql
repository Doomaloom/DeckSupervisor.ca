-- 0150 grants and policies for the M5-3 tables (least privilege, default deny). Every table already
-- has row level security enabled and forced and no privilege for anyone (0100-0103). Here
-- authenticated receives SELECT where the contract's "Access" line allows it and nothing else: every
-- write goes through a definer RPC (0120, 0130), except request_assignments, which a programmer
-- writes directly under the place and program check. anon gets nothing. service_role gets nothing on
-- these tables (the Go server calls can_open and expire_coverage_offers). All policies are
-- `to authenticated`, use (select auth.uid()) and the me_ wrappers of 0110.

grant select on public.sessions to authenticated;
create policy sessions_select on public.sessions for select to authenticated
  using (app_private.me_can_see_session(id));

grant select on public.session_instructors to authenticated;
create policy session_instructors_select on public.session_instructors for select to authenticated
  using (app_private.me_can_manage_session(session_id)
         or (account_id = (select auth.uid()) and active and app_private.me_linked_in_session(session_id)));

grant select on public.classes to authenticated;
create policy classes_select on public.classes for select to authenticated
  using (app_private.me_can_see_class(id));

grant select on public.shifts to authenticated;
create policy shifts_select on public.shifts for select to authenticated
  using (app_private.me_can_see_shift(id));

grant select on public.meetings to authenticated;
create policy meetings_select on public.meetings for select to authenticated
  using (app_private.me_can_see_meeting(id));

grant select on public.duties to authenticated;
create policy duties_select on public.duties for select to authenticated
  using (app_private.me_can_see_duty(id));

grant select on public.coverage_requests to authenticated;
create policy coverage_requests_select on public.coverage_requests for select to authenticated
  using (app_private.me_can_see_request(id));

grant select on public.coverage_meetings to authenticated;
create policy coverage_meetings_select on public.coverage_meetings for select to authenticated
  using (app_private.me_can_see_request(request_id));

grant select on public.coverage_events to authenticated;
create policy coverage_events_select on public.coverage_events for select to authenticated
  using (app_private.me_can_see_request(request_id));

-- Managers write the layout through save_schematic; linked instructors of the session read it.
grant select on public.schematics to authenticated;
create policy schematics_select on public.schematics for select to authenticated
  using (app_private.me_can_manage_session(session_id) or app_private.me_linked_in_session(session_id));

-- Written through save_lesson_plan (can_open_class). Read: whoever opens the class (own link or
-- instructor coverage in window; unlinking ends it at once) and the responsible supervisor.
grant select on public.lesson_plans to authenticated;
create policy lesson_plans_select on public.lesson_plans for select to authenticated
  using (app_private.me_can_open_class(class_id) or app_private.me_session_responsible(session_id));

-- A programmer overseeing (program, centre) reads and writes; a designated supervisor responsible
-- for a session at that centre reads. Nobody else: not a new Instructor, not a Camps programmer.
grant select, insert, update, delete on public.request_assignments to authenticated;
create policy request_assignments_select on public.request_assignments for select to authenticated
  using (app_private.me_manages(program_id, centre_id) or app_private.me_responsible_at(program_id, centre_id));
create policy request_assignments_insert on public.request_assignments for insert to authenticated
  with check (app_private.me_manages(program_id, centre_id) and created_by_account_id = (select auth.uid()));
create policy request_assignments_update on public.request_assignments for update to authenticated
  using (app_private.me_manages(program_id, centre_id))
  with check (app_private.me_manages(program_id, centre_id));
create policy request_assignments_delete on public.request_assignments for delete to authenticated
  using (app_private.me_manages(program_id, centre_id));

grant select on public.session_public_fields, public.coverage_history to authenticated;
