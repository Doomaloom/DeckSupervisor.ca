-- fixtures/personas.sql (M5-7): full 10-persona world + unmapped role fixture across blocks
-- 0001-0500, built through the real interface on top of schedule_world.sql, content_world.sql and
-- shortlived_world.sql. Included (\ir) inside a rolled-back test transaction.
--
-- Personas:
--   anon : guest (t_support.as_anon())
--    1   : Central Admin (provisioned, confirmed, no program appointment)
--    2   : Cedar-Swimming Programmer (scope Cedar; owns Team, regular list, request_assignment, templates)
--    3   : Maple-Swimming Programmer (scope Maple; cross-centre)
--    5   : Direct-linked Instructor (no staff record, no Team; linked to si_jo on Cedar S1 classes cA, cB)
--    7   : Designated Supervisor (part-time staff, designated at Cedar Swimming; responsible for S1)
--    9   : Accepted Substitute (instructor, accepted coverage for S1 duty d_dana / class cC on 2040-01-07)
--   13   : Cedar-Camps Programmer (scope family North incl. Cedar, program Camps; cross-program)
--   16   : Team member (instructor, no staff record, member of Cedar Team, NO session link/coverage)
--   17   : New unlinked Instructor (no staff record, no Team, no session link; has recovery grant + pending invite)
--   18   : Retained former Programmer (staff linked, former Cedar-Swimming programmer whose scope & role were ended)
\set ON_ERROR_STOP on

\ir schedule_world.sql
\ir content_world.sql
\ir shortlived_world.sql

create schema t_personas;
grant usage on schema t_personas to public;

create function t_personas.world() returns void language plpgsql as $$
declare
  v_form uuid;
  v_team uuid;
  v_inv uuid;
  v_role18 uuid;
  v_scope18 uuid;
  v_staff18 uuid;
  v_run uuid;
  v_req uuid;
  v_tpub uuid;
  v_tdraft uuid;
  v_enr_a uuid;
  v_enr_c uuid;
  v_grp uuid;
  v_s1 uuid;
begin
  -- Base schedule + content world (accounts 1..15, Cedar/Maple/Birch/Lake, North family, S1/S2/S3/SAM/SPM)
  perform t_content.world();
  v_s1 := t_support.id('S1');

  -- Populate both readable form tables so a missing SELECT policy cannot
  -- pass simply because a test table is empty.
  insert into public.report_card_forms (program_id, form_version, pdf_ref, curriculum_version_id)
  values (t_support.id('swimming'), 99, 'sha256:0123abcd', '00000000-0000-4000-8000-000000005102')
  returning id into v_form;
  insert into public.report_card_form_maps values
    (v_form, 'ParentandTot2', '{"level":"ParentandTot2","fields":{},"criteria":{}}');

  -- Personas 16 (Team member), 17 (New unlinked Instructor), 18 (Retained former Programmer), 19 (held import)
  perform t_support.mk_user(16);
  perform t_support.mk_user(17);
  perform t_support.mk_user(18);
  perform t_support.mk_user(19);

  -- Account 18: former Cedar-Swimming Programmer whose scope & appointment were ended (retained as Instructor)
  perform t_support.as_user(t_support.uid(1));
  v_staff18 := public.admin_upsert_staff('S-018', 'Former Programmer 18', 'full_time');
  insert into t_support.ids values ('staff18', v_staff18);
  insert into t_support.ids values ('link18', public.admin_link_staff_account(v_staff18, t_support.uid(18)));
  v_role18 := public.appoint_programmer(v_staff18, t_support.id('swimming'));
  v_scope18 := public.add_management_scope(v_role18, t_support.id('cedar'), null);
  insert into t_support.ids values ('prog18', v_role18), ('scope18', v_scope18);
  perform public.end_management_scope(v_scope18, 'ended');
  perform public.end_staff_role(v_role18, 'ended');

  -- Identity link hold row (tested so staff_identity_link_holds is non-empty and admin-only)
  perform t_support.as_service();
  v_run := public.begin_identity_import(repeat('b', 64));
  perform public.import_staff_link(v_run, 'S-018', 'Former Programmer 18', 'full_time', 'supabase_auth', t_support.uid(19)::text, t_support.uid(19), now());
  perform public.abandon_identity_import(v_run);

  -- Cedar-Swimming Programmer (2): regular list member (staff7), Team (member 16, pending invite 17), request_assignment
  perform t_support.as_user(t_support.uid(2));
  perform public.add_regular_list_member(t_support.id('staff7'), t_support.id('cedar'), null);
  v_team := public.create_team('Cedar Team', t_support.id('swimming'), array[t_support.id('cedar')]);
  insert into t_support.ids values ('team_cedar', v_team);
  v_inv := public.create_team_invite(v_team, t_support.uid(16));
  insert into t_support.ids values ('inv_17', public.create_team_invite(v_team, t_support.uid(17)));
  perform t_support.as_user(t_support.uid(16));
  perform public.accept_team_invite(v_inv);

  -- Request assignment (direct DML by Cedar-Swimming Programmer 2)
  perform t_support.as_user(t_support.uid(2));
  insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id)
  values (t_support.id('swimming'), t_support.id('cedar'), 'EV-100', 'Winter 2040', 'Jo', t_support.uid(2));

  -- Report templates (published T + unpublished draft T_draft by Cedar-Swimming Programmer 2)
  v_tpub := t_content.cedar_template();
  perform t_support.as_user(t_support.uid(2));
  v_tdraft := public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Unpublished draft');
  insert into t_support.ids values ('T_draft', v_tdraft);

  -- Recovery grant for New unlinked Instructor (17)
  perform t_support.as_user(t_support.uid(17));
  perform public.register_recovery_grant(repeat('c', 64), now() + interval '10 minutes');

  -- Clock at 2040-01-07 08:00 Toronto: Casey (7) offers d_dana coverage to Sam (9), Sam accepts
  perform t_sched.at('2040-01-07 08:00');
  perform t_sl.freeze(true);
  perform t_support.as_user(t_support.uid(7));
  v_req := (public.offer_coverage(t_support.id('d_dana'), t_support.uid(9))).id;
  insert into t_support.ids values ('cov_sam', v_req);
  perform t_support.as_user(t_support.uid(9));
  perform public.accept_coverage(v_req, 1);

  -- Advance to 2040-01-07 10:00 Toronto (inside shift + coverage window) for workspace key, handoff, lesson plan
  perform t_sched.at('2040-01-07 10:00');
  perform t_support.as_user(t_support.uid(7));
  perform public.save_schematic(v_s1, jsonb_build_object(
    'version', 1, 'cover', false,
    'assignments', jsonb_build_array(jsonb_build_object('instructorId', t_support.id('si_jo'), 'classIds', jsonb_build_array(t_support.id('cA')), 'lane', 1, 'order', 0)),
    'spaces', jsonb_build_array()
  ), 0);
  perform public.submit_report(v_s1, v_tpub, t_content.answers_v1());
  perform public.replace_report_card_counts(v_s1, 0, jsonb_build_array(
    jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 4),
    jsonb_build_object('session_instructor_id', t_support.id('si_dana'), 'count', 3)));

  -- Enrolments (cA and cC) + custom roster group + level edits + print baselines/updates + note
  perform t_support.as_service();
  select enrolment_id into v_enr_a from public.register_enrolments(t_support.uid(7), t_support.id('cA'), array[t_content.key(1)]) where enrolment_id is not null;
  select enrolment_id into v_enr_c from public.register_enrolments(t_support.uid(7), t_support.id('cC'), array[t_content.key(2)]) where enrolment_id is not null;
  insert into t_support.ids values ('enr_a', v_enr_a), ('enr_c', v_enr_c);

  perform t_support.as_user(t_support.uid(7));
  v_grp := gen_random_uuid();
  perform public.save_custom_roster_group(v_grp, v_s1, 'Morning pod', 6::smallint, array[t_support.id('cA')], array[v_enr_a], 0, t_support.id('si_jo'));
  insert into t_support.ids values ('grp_s1', v_grp);
  perform public.set_class_level(t_support.id('cA'), 'Swimmer 2');
  perform public.set_class_level(t_support.id('cC'), 'Swimmer 3');
  perform public.set_enrolment_level(t_support.id('cA'), v_enr_a, 'Swimmer 2');
  perform public.set_enrolment_level(t_support.id('cC'), v_enr_c, 'Swimmer 3');
  perform public.sync_print_baselines(v_s1, jsonb_build_array(
    t_content.pc('cA', '1'),
    t_content.pc('cC', '2')));
  perform public.sync_print_baselines(v_s1, jsonb_build_array(
    t_content.pc('cA', '3'),
    t_content.pc('cC', '4')));
  perform public.add_session_note(v_s1, 'general', 'Morning check complete', t_support.id('staff7'));

  -- Direct-linked instructor (5): lesson plan on cA, workspace key on cA, handoff to Casey (7)
  perform t_support.as_user(t_support.uid(5));
  perform public.save_lesson_plan(t_support.id('cA'), '2040-01-07'::date, '[{"skill":"Float","activity":"Back float","location":"Lane 2","duration":10}]'::jsonb, 0);
  perform public.issue_workspace_key('roster', v_s1, t_support.id('cA'), app_private.clock());
  perform t_sl.send('p5_7', 5, 7, array['cA']);

  -- Results dataset & device grant (Casey 7 + service_role)
  perform t_support.as_user(t_support.uid(7));
  perform public.result_registry(v_s1, jsonb_build_object(
    'schemaVersion', 1,
    'sessionId', v_s1,
    'datasetId', 'decksupervisor:80000000-0000-0000-0000-0000000000a9',
    'courses', jsonb_build_array(jsonb_build_object(
      'sourceId', 'session:' || v_s1 || ':course:000101',
      'classId', t_support.id('cA'),
      'instructorId', t_support.id('si_jo'),
      'lessonDates', jsonb_build_array('2040-01-07'),
      'swimmers', jsonb_build_array(jsonb_build_object(
        'sourceId', '90000000-0000-0000-0000-0000000000b1',
        'enrollmentId', '90000000-0000-0000-0000-0000000000b1',
        'matchKey', repeat('d', 64)
      ))
    ))
  ), false);
  perform t_support.as_service();
  perform public.result_mint(v_s1, t_support.uid(7), jsonb_build_object(
    'datasetId', 'decksupervisor:80000000-0000-0000-0000-0000000000a9',
    'instructorId', t_support.id('si_jo'),
    'uploadHash', repeat('e', 64),
    'readHash', repeat('f', 64),
    'courses', jsonb_build_array(jsonb_build_object(
      'sourceId', 'session:' || v_s1 || ':course:000101',
      'classId', t_support.id('cA'),
      'instructorId', t_support.id('si_jo'),
      'lessonDates', jsonb_build_array('2040-01-07'),
      'swimmers', jsonb_build_array(jsonb_build_object(
        'sourceId', '90000000-0000-0000-0000-0000000000b1',
        'enrollmentId', '90000000-0000-0000-0000-0000000000b1',
        'matchKey', repeat('d', 64)
      ))
    ))
  ));

  -- Always restore clock to 0 so policy-seal / migration_order_check sees a clean runtime clock
  perform t_sl.freeze(false);
  perform t_sched.reset_clock();
  perform t_support.as_owner();
end $$;
