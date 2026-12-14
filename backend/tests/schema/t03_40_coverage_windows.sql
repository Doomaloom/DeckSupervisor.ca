-- t03_40 coverage windows (M5-3): the Saturday example for both roles, late acceptance, the
-- exclusive end, only the named substitute accepts, cancel before start, offer rules, supervisor
-- coverage, the time-zone and midnight windows. Fixture: fixtures/schedule_world.sql.
-- Clock: t_sched.at('<Toronto wall time>') puts clock() in [that second, that second + 1 s).
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- ---- Saturday, instructor coverage: Jo arranges Sam for classes A and B (both of her 10:00 and 10:30) ----------------
select t_sched.at('2040-01-06 20:00');
select t_support.eq(t_sched.opens(9), '', 't03_saturday_instructor Sam opens nothing before any offer');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'r1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_owner();
select t_support.eq((select status || '/' || version || '/' || time_zone from public.coverage_requests where id = t_support.id('r1')), 'pending/1/America/Toronto', 't03_saturday_instructor the offer is pending at version 1 with the centre zone copied');
select t_support.eq((select expires_at at time zone 'UTC' from public.coverage_requests where id = t_support.id('r1')), '2040-01-07 17:00'::timestamp, 't03_saturday_instructor it expires when the shift ends (17:00Z)');
select t_support.eq((select shift_starts_at at time zone 'UTC' from public.coverage_requests where id = t_support.id('r1')), '2040-01-07 14:00'::timestamp, 't03_saturday_instructor and carries the shift''s absolute start');
select t_support.eq((select count(*) from public.coverage_meetings where request_id = t_support.id('r1') and not holds), 2::bigint, 't03_saturday_instructor the offer names both of Jo''s meetings, none holding yet');
select t_support.eq((select action || ':' || actor_capacity || ':' || version from public.coverage_events where request_id = t_support.id('r1')), 'offered:arranger:1', 't03_saturday_instructor the offer is in the history');
select t_support.eq((select count(*) from public.audit_events where action = 'coverage_offered'), 1::bigint, 't03_saturday_instructor and audited once');
select t_support.eq(t_sched.opens(9), '', 't03_saturday_instructor a pending offer opens nothing');
select t_support.as_user(t_support.uid(9));
select t_support.eq((select count(*) from public.coverage_requests), 1::bigint, 't03_saturday_instructor Sam sees the offer addressed to him');
select t_support.eq((select count(*) from public.classes) + (select count(*) from public.meetings), 0::bigint, 't03_saturday_instructor but no class or meeting row before he accepts');
select t_support.as_user(t_support.uid(10));
select t_support.eq((select count(*) from public.coverage_requests) + (select count(*) from public.coverage_events) + (select count(*) from public.coverage_meetings), 0::bigint, 't03_saturday_instructor Dana sees nothing of it');
select t_support.denies($$select public.accept_coverage(t_support.id('r1'), 1)$$, '42501', 't03_saturday_instructor only the named substitute accepts (Dana is refused)', 'not allowed');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.accept_coverage(t_support.id('r1'), 1)$$, '42501', 't03_saturday_instructor not even the arranger accepts', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.accept_coverage(t_support.id('r1'), 1)$$, '42501', 't03_saturday_instructor nor the responsible supervisor (D25: no manager approval, no manager acceptance)', 'not allowed');
select t_support.as_user(t_support.uid(9));
select t_sched.at('2040-01-07 07:00');
insert into t_support.ids select 'r1x', id from public.accept_coverage(t_support.id('r1'), 1);
select t_support.eq((select status || '/' || version from public.coverage_requests where id = t_support.id('r1')), 'accepted/2', 't03_saturday_instructor accepted at 07:00 is version 2');
select t_support.as_owner();
select t_support.eq((select access_start at time zone 'UTC' from public.coverage_requests where id = t_support.id('r1')), '2040-01-07 13:30'::timestamp, 't03_window early acceptance (07:00) opens at 08:30 local (13:30Z)');
select t_support.eq((select access_end at time zone 'UTC' from public.coverage_requests where id = t_support.id('r1')), '2040-01-07 17:30'::timestamp, 't03_window and closes at 12:30 local (17:30Z)');
select t_support.eq((select count(*) from public.coverage_meetings where request_id = t_support.id('r1') and holds), 2::bigint, 't03_saturday_instructor the accepted request holds both meetings');
select t_support.eq((select string_agg(action || ':' || actor_capacity || ':' || version, ',' order by id) from public.coverage_events where request_id = t_support.id('r1')), 'offered:arranger:1,accepted:substitute:2', 't03_saturday_instructor the history shows each version, actor capacity and the acceptance');
select t_support.eq((select count(*) from public.audit_events where action = 'coverage_accepted'), 1::bigint, 't03_saturday_instructor the acceptance is audited');
select t_support.check(not exists (select 1 from public.audit_events where action like 'coverage_%' and scope::text ~* '(@|example|Sam|Jo)'), 't03_audit_ids_only coverage audit rows carry ids only');
-- 08:29:59: still closed. 08:30:00: open. Neighbouring class and supervisor tools stay closed.
select t_sched.at('2040-01-07 08:29:59');
select t_support.eq(t_sched.opens(9), '', 't03_window at 08:29:59 Sam opens nothing');
select t_sched.at('2040-01-07 08:30:00');
select t_support.eq(t_sched.opens(9), 'A,B', 't03_window at 08:30:00 Sam opens exactly Jo''s two classes, A and B');
select t_support.check(not t_sched.can(9, 'class', t_support.id('cC')), 't03_saturday_instructor the neighbouring class C (same hour, Dana) is denied');
select t_support.check(not t_sched.can(9, 'class', t_support.id('cX')) and not t_sched.can(9, 'class', t_support.id('cL1')), 't03_saturday_instructor and a class of the other session and of another centre');
select t_support.check(t_sched.can(9, 'meeting', t_support.id('mA')) and t_sched.can(9, 'meeting', t_support.id('mB')) and not t_sched.can(9, 'meeting', t_support.id('mC')), 't03_saturday_instructor meeting level: A and B yes, C no');
select t_support.check(not t_sched.sup(9, t_support.id('S1')) and not t_sched.can(9, 'session_supervisor', t_support.id('S1')) and not t_sched.can(9, 'session_manage', t_support.id('S1')), 't03_saturday_instructor the supervisor tools and management of the session are denied to the instructor substitute');
select t_support.as_user(t_support.uid(9));
select t_support.eq((select string_agg(code, ',' order by code) from public.classes), 'A,B', 't03_saturday_instructor the class rows Sam can read are A and B');
select t_support.eq((select count(*) from public.meetings), 2::bigint, 't03_saturday_instructor and two meetings');
select t_support.eq((select count(*) from public.session_public_fields), 1::bigint, 't03_saturday_instructor the session in its public columns');
select t_support.eq((select count(*) from public.sessions), 0::bigint, 't03_saturday_instructor but not the full session row');
select t_support.eq((select count(*) from public.session_instructors), 0::bigint, 't03_saturday_instructor and no schedule entry of the session');
select t_support.eq((select count(*) from public.duties), 1::bigint, 't03_saturday_instructor Sam sees the duty he covers');
select t_support.eq((select count(*) from public.shifts), 1::bigint, 't03_saturday_instructor and its shift');
select t_support.denies($$select public.save_schematic(t_support.id('S1'), '{}', 0)$$, '42501', 't03_saturday_instructor he cannot edit the schematic', 'not allowed');
select t_support.eq((select revision from public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[]', 0)), 1, 't03_saturday_instructor but can plan the covered class A while covering it');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cC'), '2040-01-07', '[]', 0)$$, '42501', 't03_saturday_instructor not the neighbouring class', 'not allowed');
select t_support.as_owner();
select t_support.check(t_sched.can(5, 'class', t_support.id('cA')) and t_sched.opens(5) = 'A,B', 't03_saturday_instructor Jo keeps the term assignment while Sam covers (U5)');
select t_sched.at('2040-01-07 12:29:59');
select t_support.eq(t_sched.opens(9), 'A,B', 't03_window at 12:29:59 Sam still opens A and B');
select t_sched.at('2040-01-07 12:30:00');
select t_support.eq(t_sched.opens(9), '', 't03_window the end is exclusive: at 12:30:00 access is gone');
select t_support.as_user(t_support.uid(9));
select t_support.eq((select count(*) from public.classes) + (select count(*) from public.meetings) + (select count(*) from public.session_public_fields), 0::bigint, 't03_window and the rows are gone with it');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[]', 1)$$, '42501', 't03_window the plan cannot be saved after the window', 'not allowed');
select t_support.eq((select count(*) from public.coverage_requests), 1::bigint, 't03_window the request itself stays readable (history)');
select t_support.as_owner();
select t_support.eq((select count(*) from public.lesson_plans), 1::bigint, 't03_window the plan Sam saved stays with the class');
-- a historical correction never creates new access to a past shift: after the window, accepting a new offer is refused
select t_sched.at('2040-01-07 17:30:00');
select t_support.check(not t_sched.can(9, 'meeting', t_support.id('mA')), 't03_window half an hour after the shift the meeting is closed too');

-- ---- t03_late_acceptance: accepted at 09:20 starts at 09:20, ends at 12:30 --------------------------------------------------
select t_sched.at('2040-01-06 21:00');
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'r2', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(10));
select t_sched.at('2040-01-07 09:20:00');
select t_support.as_user(t_support.uid(10));
insert into t_support.ids select 'r2x', id from public.accept_coverage(t_support.id('r2'), 1);
select t_support.as_owner();
select t_support.eq((select access_start from public.coverage_requests where id = t_support.id('r2')), (select accepted_at from public.coverage_requests where id = t_support.id('r2')), 't03_late_acceptance access starts at the moment of acceptance');
select t_support.check((select accepted_at >= (timestamp '2040-01-07 14:20' at time zone 'UTC') and accepted_at < (timestamp '2040-01-07 14:20:01' at time zone 'UTC') from public.coverage_requests where id = t_support.id('r2')), 't03_late_acceptance the acceptance moment is 09:20 local');
select t_support.eq((select access_end at time zone 'UTC' from public.coverage_requests where id = t_support.id('r2')), '2040-01-07 17:30'::timestamp, 't03_late_acceptance and it still ends 30 minutes after the shift');
select t_support.eq(t_sched.opens(10), 'C,X', 't03_late_acceptance Dana opens her own class C and the covered class X, nothing else');
select t_support.check(not t_sched.can(10, 'class', t_support.id('cA')), 't03_late_acceptance not Jo''s classes');
select t_support.check(not t_sched.can(15, 'class', t_support.id('cC')), 't03_late_acceptance Kim keeps her term assignment and gains nothing');

-- ---- t03_offer_rules ------------------------------------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(5))$$, '22023', 't03_offer_rules the arranger cannot be the substitute', 'not eligible');
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(6))$$, '22023', 't03_offer_rules an unconfirmed account is not eligible', 'not eligible');
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), gen_random_uuid())$$, '22023', 't03_offer_rules an unknown account looks the same', 'not eligible');
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), null)$$, '22023', 't03_offer_rules a null substitute is refused', 'not eligible');
select t_support.denies($$select public.offer_coverage(t_support.id('d_dana'), t_support.uid(9))$$, '42501', 't03_offer_rules Jo cannot arrange coverage of Dana''s duty', 'not allowed');
select t_support.denies($$select public.offer_coverage(gen_random_uuid(), t_support.uid(9))$$, '42501', 't03_offer_rules an unknown duty looks the same', 'not allowed');
select t_support.eq(t_sched.deny_msg(format('select public.offer_coverage(%L, %L)', t_support.id('d_dana'), t_support.uid(9))), t_sched.deny_msg(format('select public.offer_coverage(%L, %L)', gen_random_uuid(), t_support.uid(9))), 't03_offer_rules no existence oracle: a real duty of someone else and a random id read the same');
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(9), array[t_support.id('mC')])$$, '22023', 't03_offer_rules a meeting of another instructor cannot be named', 'unknown meeting');
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(9), array[gen_random_uuid()])$$, '22023', 't03_offer_rules nor an unknown meeting', 'unknown meeting');
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(9), '{}')$$, '22023', 't03_offer_rules an empty meeting list covers nothing', 'nothing to cover');
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(9), null, gen_random_uuid())$$, '22023', 't03_offer_rules there is nothing to replace with an unknown request', 'no accepted coverage');
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(10), array[t_support.id('mB')])$$, '23P01', 't03_offer_rules a meeting still held by accepted coverage cannot be offered again (offer a replacement)', 'overlapping');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(9))$$, '42501', 't03_offer_rules the central admin cannot offer', 'not allowed');
select t_support.as_anon();
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(9))$$, '42501', 't03_offer_rules anon cannot', 'permission denied');
select t_support.as_owner();

-- ---- Saturday, supervisor coverage: Priya will miss Lake; Alex (designated, Cedar) covers ---------------------------------------------
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.offer_coverage(t_support.id('d_priya'), t_support.uid(9))$$, '22023', 't03_saturday_supervisor a supervisor duty needs a substitute with a current Swimming designation (Sam has none)', 'not eligible');
select t_support.denies($$select public.offer_coverage(t_support.id('d_priya'), t_support.uid(5))$$, '22023', 't03_saturday_supervisor nor does any instructor qualify', 'not eligible');
insert into t_support.ids select 'r3', id from public.offer_coverage(t_support.id('d_priya'), t_support.uid(4));
select t_support.as_user(t_support.uid(4));
select t_sched.at('2040-01-07 07:00');
select t_support.eq(t_sched.sup(4, t_support.id('S2')), false, 't03_saturday_supervisor before accepting, Alex has no supervisor tools at Lake');
insert into t_support.ids select 'r3x', id from public.accept_coverage(t_support.id('r3'), 1);
select t_support.as_owner();
select t_sched.at('2040-01-07 08:29:59');
select t_support.eq(t_sched.sup(4, t_support.id('S2')), false, 't03_saturday_supervisor at 08:29:59 closed');
select t_sched.at('2040-01-07 08:30:00');
select t_support.eq(t_sched.sup(4, t_support.id('S2')), true, 't03_saturday_supervisor at 08:30 Alex opens the supervisor tools of the Lake session');
select t_support.check(t_sched.can(4, 'session_supervisor', t_support.id('S2')) and not t_sched.can(4, 'session_manage', t_support.id('S2')), 't03_saturday_supervisor the tools, not the management of the session (no programmer powers)');
select t_support.check(not t_sched.sup(4, t_support.id('S1')) and not t_sched.sup(4, t_support.id('S3')), 't03_saturday_supervisor the Cedar sessions stay closed to him');
select t_support.eq(t_sched.opens(4), '', 't03_saturday_supervisor covering the supervisor duty opens no instructor class');
select t_support.check(t_sched.can(4, 'meeting', t_support.id('mL1')), 't03_saturday_supervisor the Lake meeting is covered (meeting_covered for either role)');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.sessions), 1::bigint, 't03_saturday_supervisor Alex reads the Lake session row while covering');
select t_support.eq((select count(*) from public.classes), 1::bigint, 't03_saturday_supervisor and the Lake class');
select t_support.as_owner();
select t_sched.at('2040-01-07 12:29:59');
select t_support.eq(t_sched.sup(4, t_support.id('S2')), true, 't03_saturday_supervisor at 12:29:59 still open');
select t_sched.at('2040-01-07 12:30:00');
select t_support.eq(t_sched.sup(4, t_support.id('S2')), false, 't03_saturday_supervisor at 12:30:00 the access is gone');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.sessions), 0::bigint, 't03_saturday_supervisor and so is the Lake session row');
select t_support.as_owner();
select t_support.check(app_private.is_designated_supervisor(t_support.uid(4), t_support.id('swimming')) is not null, 't03_saturday_supervisor Alex stays eligible to supervise Swimming citywide');
select t_sched.at('2040-01-07 13:00');
select t_support.check(not t_sched.sup(4, t_support.id('S2')), 't03_saturday_supervisor the afternoon needs a new assignment or coverage');
-- a designated supervisor whose designation ends before accepting is no longer eligible
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'r4', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4));
select t_support.as_user(t_support.uid(12));
select public.revoke_designation(t_support.id('des4'), 'citywide_revocation');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.accept_coverage(t_support.id('r4'), 1)$$, '55000', 't03_saturday_supervisor accept rechecks eligibility: a revoked designation cannot accept', 'not eligible');
select t_support.as_owner();

-- ---- t03_assigned_duty: the supervisor duty follows the session's responsible designation ----------------------------------------------
-- (an owner-inserted duty of a designation that is not responsible for the session opens nothing: D15)
select t_sched.at('2040-01-06 19:00');
insert into public.duties (shift_id, role_code, designation_id, created_by_account_id) values (t_support.id('sh2'), 'supervisor', t_support.id('des7'), t_support.uid(7));
select t_sched.at('2040-01-07 10:00');
select t_support.check(not t_sched.sup(7, t_support.id('S2')), 't03_assigned_duty a duty of another designation on the shared shift opens nothing of Priya''s session');
update public.duties set cancelled_at = now() where designation_id = t_support.id('des7') and shift_id = t_support.id('sh2');
-- the real path: the Lake programmer puts Casey in charge of the Lake session
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(14));
select public.assign_session_supervisor(t_support.id('S2'), t_support.id('des7'), t_sched.rev(t_support.id('S2')));
select t_support.as_owner();
select t_support.eq((select count(*) from public.duties where shift_id = t_support.id('sh2') and role_code = 'supervisor' and designation_id = t_support.id('des7') and cancelled_at is null), 1::bigint, 't03_assigned_duty assigning a supervisor creates their duty on the session''s upcoming shifts');
select t_support.eq((select count(*) from public.duties where shift_id = t_support.id('sh2') and role_code = 'supervisor' and designation_id = t_support.id('des11') and cancelled_at is null), 0::bigint, 't03_assigned_duty and cancels the replaced supervisor''s duty');
select t_sched.at('2040-01-07 10:00');
select t_support.check(t_sched.sup(7, t_support.id('S2')), 't03_assigned_duty Casey now has the supervisor tools of the Lake session');
select t_support.check(not t_sched.sup(11, t_support.id('S2')), 't03_assigned_duty and Priya no longer has them');

-- ---- t03_cancel_before_start: either participant, even in the preparation window ----------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(10));
insert into t_support.ids select 'r5', id from public.offer_coverage(t_support.id('d_dana'), t_support.uid(15));
select t_support.as_user(t_support.uid(15));
select t_sched.at('2040-01-07 07:00');
select public.accept_coverage(t_support.id('r5'), 1);
select t_sched.at('2040-01-07 08:45:00');
select t_support.eq(t_sched.opens(15), 'C,X', 't03_cancel_before_start Kim covers C inside the preparation window');
select t_support.denies($$select public.cancel_coverage(t_support.id('r5'), 1)$$, '40001', 't03_cancel_before_start a stale version cannot cancel', 'stale');
select public.cancel_coverage(t_support.id('r5'), 2);
select t_support.eq(t_sched.st('r5') || '/' || t_sched.ver('r5'), 'cancelled/3', 't03_cancel_before_start the substitute cancels at 08:45: cancelled, version 3');
select t_support.eq(t_sched.opens(15), 'X', 't03_cancel_before_start access closes immediately');
select t_support.as_owner();
select t_support.eq((select action || ':' || actor_capacity from public.coverage_events where request_id = t_support.id('r5') order by id desc limit 1), 'cancelled:substitute', 't03_cancel_before_start the history names the capacity');
select t_support.check((select ended_at is not null and access_start is not null from public.coverage_requests where id = t_support.id('r5')), 't03_cancel_before_start the request is ended and the window it had is kept');
select t_support.check((select bool_and(not holds) from public.coverage_meetings where request_id = t_support.id('r5')), 't03_cancel_before_start the meetings are released');
select t_support.as_user(t_support.uid(15));
select t_support.denies($$select public.cancel_coverage(t_support.id('r5'), 3)$$, '55000', 't03_cancel_before_start a cancelled request cannot be cancelled again', 'already closed');
select t_support.denies($$select public.accept_coverage(t_support.id('r5'), 3)$$, '55000', 't03_cancel_before_start nor accepted again', 'not pending');
-- by the arranger, one second before the start
select t_support.as_user(t_support.uid(10));
select t_sched.at('2040-01-07 08:00');
insert into t_support.ids select 'r6', id from public.offer_coverage(t_support.id('d_dana'), t_support.uid(15));
select t_support.as_user(t_support.uid(15));
select public.accept_coverage(t_support.id('r6'), 1);
select t_support.as_user(t_support.uid(10));
select t_support.denies($$select public.cancel_coverage(t_support.id('r6'), 1)$$, '40001', 't03_cancel_before_start the arranger''s stale version is refused too', 'stale');
select t_sched.at('2040-01-07 08:59:59');
select public.cancel_coverage(t_support.id('r6'), 2);
select t_support.eq(t_sched.st('r6'), 'cancelled', 't03_cancel_before_start the arranger cancels at 08:59:59');
select t_support.as_owner();
select t_support.eq((select actor_capacity from public.coverage_events where request_id = t_support.id('r6') order by id desc limit 1), 'arranger', 't03_cancel_before_start as arranger');
select t_support.eq(t_sched.opens(15), 'X', 't03_cancel_before_start and Kim lost the covered class');
-- from the start onward: refused for the participants, open to the responsible staff
select t_support.as_user(t_support.uid(10));
select t_sched.at('2040-01-07 08:30');
insert into t_support.ids select 'r7', id from public.offer_coverage(t_support.id('d_dana'), t_support.uid(15));
select t_support.as_user(t_support.uid(15));
select public.accept_coverage(t_support.id('r7'), 1);
select t_sched.at('2040-01-07 09:00:00');
select t_support.denies($$select public.cancel_coverage(t_support.id('r7'), 2)$$, '55000', 't03_cancel_before_start at 09:00:00 the shift has started: the substitute cannot cancel', 'has started');
select t_support.as_user(t_support.uid(10));
select t_support.denies($$select public.cancel_coverage(t_support.id('r7'), 2)$$, '55000', 't03_cancel_before_start nor the arranger', 'has started');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.cancel_coverage(t_support.id('r7'), 2)$$, '42501', 't03_cancel_before_start a stranger is refused as not allowed', 'not allowed');
select t_support.as_owner();
select t_support.eq(t_sched.st('r7'), 'accepted', 't03_cancel_before_start the request stands');
select t_support.eq(t_sched.opens(15), 'C,X', 't03_cancel_before_start and the substitute still works');

-- ---- t03_decline ----------------------------------------------------------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'r8', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(11));
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.decline_coverage(t_support.id('r8'), 1)$$, '42501', 't03_decline only the named substitute declines', 'not allowed');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.decline_coverage(t_support.id('r8'), 7)$$, '40001', 't03_decline a stale version is refused', 'stale');
select public.decline_coverage(t_support.id('r8'), 1);
select t_support.eq(t_sched.st('r8') || '/' || t_sched.ver('r8'), 'declined/2', 't03_decline pending to declined, version 2');
select t_support.denies($$select public.accept_coverage(t_support.id('r8'), 2)$$, '55000', 't03_decline a declined request cannot be accepted', 'not pending');
select t_support.denies($$select public.decline_coverage(t_support.id('r8'), 2)$$, '55000', 't03_decline nor declined again', 'not pending');
select t_support.as_owner();
select t_support.eq((select count(*) from public.coverage_events where request_id = t_support.id('r8') and action = 'declined' and actor_capacity = 'substitute'), 1::bigint, 't03_decline the history records it');
select t_support.eq(t_sched.sup(11, t_support.id('S1')), false, 't03_decline a declined offer grants nothing');

-- ---- t03_dst_windows: the window is absolute: it follows the real hours, not the wall clock -----------------------------------------------------
select t_sched.reset_clock();
create temp table t_ids (k text primary key, v jsonb);
grant all on t_ids to public;
insert into t_ids select 'spring', t_sched.one_class_session(7, 'cedar', 7, '01:00', '04:00', '01:30', '03:30', 15, '2040-03-11');
insert into t_support.ids select 'spring_duty', (v ->> 'duty')::uuid from t_ids where k = 'spring';
insert into t_support.ids select 'spring_class', (v ->> 'class')::uuid from t_ids where k = 'spring';
select t_sched.set_clock('2040-03-10 20:00Z');
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'rd', id from public.offer_coverage(t_support.id('spring_duty'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rd'), 1);
select t_support.as_owner();
select t_support.eq((select access_start at time zone 'UTC' from public.coverage_requests where id = t_support.id('rd')), '2040-03-11 05:30'::timestamp, 't03_dst_windows spring forward: access starts 30 real minutes before 06:00Z');
select t_support.eq((select access_end at time zone 'UTC' from public.coverage_requests where id = t_support.id('rd')), '2040-03-11 08:30'::timestamp, 't03_dst_windows and ends 30 real minutes after 08:00Z (04:30 EDT)');
select t_support.eq((select access_end - access_start from public.coverage_requests where id = t_support.id('rd')), interval '3 hours', 't03_dst_windows the window is three real hours on a 23-hour day');
select t_sched.set_clock('2040-03-11 05:29:59Z');
select t_support.eq(t_sched.opens(9), '', 't03_dst_windows 05:29:59Z: closed');
select t_sched.set_clock('2040-03-11 05:30:00Z');
select t_support.eq(t_sched.opens(9), 'Z', 't03_dst_windows 05:30:00Z (00:30 EST): open');
select t_sched.set_clock('2040-03-11 08:29:59Z');
select t_support.eq(t_sched.opens(9), 'Z', 't03_dst_windows 08:29:59Z: still open');
select t_sched.set_clock('2040-03-11 08:30:00Z');
select t_support.eq(t_sched.opens(9), '', 't03_dst_windows 08:30:00Z (04:30 EDT): closed (exclusive)');
-- fall back: the 3.5 real hours shift
insert into t_ids select 'fall', t_sched.one_class_session(7, 'cedar', 7, '00:30', '03:00', '01:15', '02:45', 10, '2040-11-04');
insert into t_support.ids select 'fall_duty', (v ->> 'duty')::uuid from t_ids where k = 'fall';
select t_sched.set_clock('2040-11-03 20:00Z');
select t_support.as_user(t_support.uid(10));
insert into t_support.ids select 'rf', id from public.offer_coverage(t_support.id('fall_duty'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rf'), 1);
select t_support.as_owner();
select t_support.eq((select (access_start at time zone 'UTC')::text || ' - ' || (access_end at time zone 'UTC')::text from public.coverage_requests where id = t_support.id('rf')), '2040-11-04 04:00:00 - 2040-11-04 08:30:00', 't03_dst_windows fall back: 04:00Z to 08:30Z, four and a half real hours');

-- ---- t03_midnight_windows ------------------------------------------------------------------------------------------------------------------
insert into t_ids select 'late', t_sched.one_class_session(7, 'cedar', 6, '23:00', '23:59', '23:15', '23:45', 15, '2040-01-14');
insert into t_support.ids select 'late_duty', (v ->> 'duty')::uuid from t_ids where k = 'late';
select t_sched.set_clock('2040-01-14 18:00Z');
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'rl', id from public.offer_coverage(t_support.id('late_duty'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rl'), 1);
select t_support.as_owner();
select t_support.eq((select access_end at time zone 'UTC' from public.coverage_requests where id = t_support.id('rl')), '2040-01-15 05:29'::timestamp, 't03_midnight_windows a shift ending 23:59 Saturday keeps access until 00:29 Sunday (05:29Z)');
select t_sched.at('2040-01-14 23:59:30');
select t_support.eq(t_sched.opens(9), 'Z', 't03_midnight_windows at 23:59:30 Saturday the late class is open');
select t_sched.at('2040-01-15 00:28:59');
select t_support.eq(t_sched.opens(9), 'Z', 't03_midnight_windows and after midnight at 00:28:59 Sunday');
select t_sched.at('2040-01-15 00:29:00');
select t_support.eq(t_sched.opens(9), '', 't03_midnight_windows at 00:29:00 Sunday it is gone');
insert into t_ids select 'early', t_sched.one_class_session(7, 'birch', 7, '00:00', '01:00', '00:10', '00:50', 10, '2040-01-15');
insert into t_support.ids select 'early_duty', (v ->> 'duty')::uuid from t_ids where k = 'early';
select t_sched.set_clock('2040-01-14 18:00Z');
select t_support.as_user(t_support.uid(10));
insert into t_support.ids select 're', id from public.offer_coverage(t_support.id('early_duty'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('re'), 1);
select t_support.as_owner();
select t_support.eq((select access_start at time zone 'UTC' from public.coverage_requests where id = t_support.id('re')), '2040-01-15 04:30'::timestamp, 't03_midnight_windows a shift starting 00:00 Sunday opens at 23:30 Saturday (04:30Z)');
select t_sched.at('2040-01-14 23:29:59');
select t_support.check(not t_sched.can(9, 'class', (select (v ->> 'class')::uuid from t_ids where k = 'early')), 't03_midnight_windows at 23:29:59 Saturday the early Sunday class is still closed');
select t_sched.at('2040-01-14 23:30:00');
select t_support.check(t_sched.can(9, 'class', (select (v ->> 'class')::uuid from t_ids where k = 'early')), 't03_midnight_windows at 23:30:00 Saturday it opens');
rollback;
