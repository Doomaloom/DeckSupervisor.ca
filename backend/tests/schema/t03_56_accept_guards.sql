-- t03_56 guards of accept and the duty RPCs that a reviewer could have reverted unseen (M5-3).
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- the arranger must still hold the duty when the substitute accepts (a path with no hook: the
-- arranger's email is no longer confirmed)
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'r1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_owner();
update auth.users set email_confirmed_at = null where id = t_support.uid(5);
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.accept_coverage(t_support.id('r1'), 1)$$, '55000', 't03_arranger_holds an offer cannot be accepted once its arranger no longer holds the duty', 'arranger no longer holds');
select t_support.as_owner();
select t_support.eq(t_sched.st('r1'), 'pending', 't03_arranger_holds and nothing changed');
update auth.users set email_confirmed_at = now() where id = t_support.uid(5);
select t_support.as_user(t_support.uid(9));
select t_support.succeeds($$select public.accept_coverage(t_support.id('r1'), 1)$$, 't03_arranger_holds with the holder back the same offer is accepted');
select t_support.as_owner();

-- an offer made by a manager does not need the arranger to hold the duty (vacant duty)
select t_support.as_user(t_support.uid(2));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_dana'));
insert into t_support.ids select 'r2', id from public.offer_coverage(t_support.id('d_dana'), t_support.uid(8));
select t_support.as_user(t_support.uid(8));
select t_support.succeeds($$select public.accept_coverage(t_support.id('r2'), 1)$$, 't03_arranger_holds a manager''s offer for a vacant duty is accepted');
select t_support.as_owner();

-- cancel_duty ends the pending and accepted requests of the duty
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'r3', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(10));
select t_support.as_user(t_support.uid(10));
select public.accept_coverage(t_support.id('r3'), 1);
select t_support.as_user(t_support.uid(15));
select t_support.as_user(t_support.uid(2));
select public.cancel_duty(t_support.id('d_kim'));
select t_support.as_owner();
select t_support.eq(t_sched.st('r3'), 'revoked', 't03_cancel_duty cancelling a duty ends its accepted coverage');
select t_support.eq((select count(*) from public.coverage_meetings where duty_id = t_support.id('d_kim') and holds), 0::bigint, 't03_cancel_duty and frees its meetings');
select t_support.eq((select count(*) from public.audit_events where action = 'coverage_revoked' and subject_id = t_support.id('r3')), 1::bigint, 't03_cancel_duty with an audit row');
select t_support.eq((select count(*) from public.coverage_requests where duty_id = t_support.id('d_kim') and status in ('pending', 'accepted')), 0::bigint, 't03_cancel_duty and leaves nothing open');
select t_sched.at('2040-01-07 10:00');
select t_support.check(not t_sched.can(10, 'class', t_support.id('cX')), 't03_cancel_duty the substitute lost the class');

-- the centre of a session with classes does not change (a programmer or the supervisor)
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.update_session(t_support.id('S1'), jsonb_build_object('centre_id', t_support.id('birch')), t_sched.rev(t_support.id('S1')))$$, '55000', 't03_update_centre a session with classes cannot move to another centre', 'only before');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.update_session(t_support.id('S1'), jsonb_build_object('centre_id', t_support.id('birch')), t_sched.rev(t_support.id('S1')))$$, '55000', 't03_update_centre nor by the overseeing programmer', 'only before');
select t_support.as_owner();

-- a session with classes but no shift yet: the classes rule alone keeps the centre
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('S9', public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('cedar'),
  'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 6, 'start_time', '09:00', 'end_time', '12:00')));
select t_support.eq((select count(*) from public.replace_session_instructors(t_support.id('S9'), '[{"display_name":"Zed"}]', t_sched.rev(t_support.id('S9')))), 1::bigint, 't03_update_centre (setup: one entry)');
insert into t_support.ids select 'e9', id from public.session_instructors where session_id = t_support.id('S9');
select count(*) from public.replace_classes(t_support.id('S9'), jsonb_build_array(jsonb_build_object('code', 'Q', 'level', 'L', 'session_instructor_id', t_support.id('e9'), 'start_time', '10:00', 'end_time', '10:30')), t_sched.rev(t_support.id('S9')));
select t_support.denies($$select public.update_session(t_support.id('S9'), jsonb_build_object('centre_id', t_support.id('birch')), t_sched.rev(t_support.id('S9')))$$, '55000', 't03_update_centre a session with classes and no shift yet cannot move either', 'only before');
select t_support.as_owner();

-- link audit rows carry the linked account as the subject
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(9));
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'instructor_linked' and subject_kind = 'account' and subject_id = t_support.uid(9)), 1::bigint, 't03_link_audit the link audit row records the linked account id');
select t_support.eq((select count(*) from public.audit_events where action = 'instructor_unlinked' and subject_kind = 'account' and subject_id = t_support.uid(5)), 1::bigint, 't03_link_audit and the unlink audit row records the unlinked account id');
select t_support.eq((select count(*) from public.audit_events where action in ('instructor_linked', 'instructor_unlinked') and scope::text ~* '(@|example)'), 0::bigint, 't03_link_audit no name or email');

-- contact data in plans
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[{"skill":"call 416-555-0100","activity":"x","location":"Lane 2","duration":10}]', 0)$$, '23514', 't03_plan_contact a phone number in plan text is refused', 'Invalid activity row');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[{"skill":"x","activity":"mail jo@example.test","location":"Lane 2","duration":10}]', 0)$$, '23514', 't03_plan_contact an email in plan text is refused', 'Invalid activity row');
select t_support.as_owner();
rollback;
