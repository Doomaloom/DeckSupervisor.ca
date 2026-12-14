-- 0250 grants and policies for the M5-4 tables (least privilege, default deny). Every table already
-- has row level security enabled and forced and no privilege for anyone (0200-0202). authenticated
-- receives SELECT only, where the contract's "Access" line allows it; every write goes through a
-- definer RPC (0220). anon and service_role get nothing. enrolment_aliases gets no grant and no
-- policy at all: only definer code reads or writes the match keys.

grant select on public.curriculum_versions, public.curriculum_skills, public.report_card_forms,
  public.report_card_form_maps to authenticated;
create policy curriculum_versions_select on public.curriculum_versions for select to authenticated
  using (app_private.me_confirmed());
create policy curriculum_skills_select on public.curriculum_skills for select to authenticated
  using (app_private.me_confirmed());
create policy report_card_forms_select on public.report_card_forms for select to authenticated
  using (app_private.me_confirmed());
create policy report_card_form_maps_select on public.report_card_form_maps for select to authenticated
  using (app_private.me_confirmed());

grant select on public.report_templates, public.report_template_drafts, public.report_template_versions,
  public.report_submissions to authenticated;
-- the template row (title) of an UNPUBLISHED template is visible to its managers only; a supervisor sees a
-- template once it has a published version
create policy report_templates_select on public.report_templates for select to authenticated
  using (app_private.me_can_manage_template(id)
         or (latest_version_no >= 1 and app_private.me_can_read_template(id)));
-- drafts: programmers who manage the template NOW; a supervisor never sees a draft
create policy report_template_drafts_select on public.report_template_drafts for select to authenticated
  using (app_private.me_can_manage_template(template_id));
create policy report_template_versions_select on public.report_template_versions for select to authenticated
  using (app_private.me_can_read_template(template_id));
create policy report_submissions_select on public.report_submissions for select to authenticated
  using (app_private.me_can_read_reports(session_id));

grant select on public.report_card_count_sets, public.report_card_counts to authenticated;
create policy report_card_count_sets_select on public.report_card_count_sets for select to authenticated
  using (app_private.me_can_manage_session(session_id) or app_private.me_can_open_supervisor(session_id));
create policy report_card_counts_select on public.report_card_counts for select to authenticated
  using (app_private.me_can_manage_session(session_id) or app_private.me_can_open_supervisor(session_id)
         or app_private.me_entry_linked(session_id, session_instructor_id));

grant select on public.enrolments to authenticated;
create policy enrolments_select on public.enrolments for select to authenticated
  using (app_private.me_can_open_class(class_id) or app_private.me_can_supervise_class(class_id));

grant select on public.custom_roster_groups, public.custom_roster_group_classes, public.custom_roster_members to authenticated;
create policy custom_roster_groups_select on public.custom_roster_groups for select to authenticated
  using ((owner_account_id = (select auth.uid()) and app_private.me_can_open_supervisor(session_id))
         or app_private.me_session_responsible(session_id));
create policy custom_roster_group_classes_select on public.custom_roster_group_classes for select to authenticated
  using (exists (select 1 from public.custom_roster_groups g where g.id = group_id));
create policy custom_roster_members_select on public.custom_roster_members for select to authenticated
  using (exists (select 1 from public.custom_roster_groups g where g.id = group_id));

grant select on public.roster_class_level_edits, public.roster_enrolment_level_edits to authenticated;
create policy roster_class_level_edits_select on public.roster_class_level_edits for select to authenticated
  using (app_private.me_can_open_class(class_id) or app_private.me_can_supervise_class(class_id));
create policy roster_enrolment_level_edits_select on public.roster_enrolment_level_edits for select to authenticated
  using (app_private.me_can_open_class(class_id) or app_private.me_can_supervise_class(class_id));

-- Print baselines and pending print updates: whoever opens the class, and whoever has supervisor
-- authority over it (they are the ones who sync and resolve). Session notes: the author, and the
-- session's manager (responsible supervisor or overseeing programmer); instructors never read others'.
grant select on public.print_baselines, public.print_updates, public.session_notes to authenticated;
create policy print_baselines_select on public.print_baselines for select to authenticated
  using (app_private.me_can_open_class(class_id) or app_private.me_can_supervise_class(class_id));
create policy print_updates_select on public.print_updates for select to authenticated
  using (exists (select 1 from public.print_baselines b where b.class_id = print_updates.class_id));
create policy session_notes_select on public.session_notes for select to authenticated
  using (author_account_id = (select auth.uid()) or app_private.me_can_manage_session(session_id));
