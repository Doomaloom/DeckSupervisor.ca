-- t03_55 security review fixes (M5-3): a shift is shared, a duty is not (A, B); replacing the
-- supervisor ends the old one's work (C); the public session view cannot be used as an oracle (D);
-- coverage of dropped classes and archived sessions; replacement staleness; bounded offers; coverage
-- ends when the arranger stops holding the duty; contact data in plans; link audit rows.
-- Fixture: fixtures/schedule_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- ---- A: a designated supervisor sharing a shift with another supervisor gets nothing of that session -------------------
select t_sched.at('2040-01-06 12:00');
insert into t_support.ids values ('S4', t_sched.other_session(4, 'lake', 'Q'));
select t_support.as_owner();
select t_support.eq((select shift_id from public.meetings where class_id = t_support.id('Q_class')), t_support.id('sh2'), 't03_shared_shift Alex''s Lake session shares Priya''s shift');
select t_support.eq((select count(*) from public.duties where shift_id = t_support.id('sh2') and role_code = 'supervisor' and cancelled_at is null), 2::bigint, 't03_shared_shift the shift carries two supervisor duties');
select t_sched.at('2040-01-07 10:00');
select t_support.check(t_sched.can(4, 'session_supervisor', t_support.id('S4')), 't03_shared_shift Alex has the tools of his own session');
select t_support.check(not t_sched.can(4, 'session_supervisor', t_support.id('S2')) and not t_sched.sup(4, t_support.id('S2')), 't03_shared_shift but not of Priya''s session on the same shift (D15)');
select t_support.check(not t_sched.can(4, 'session_manage', t_support.id('S2')) and not t_sched.can(4, 'class', t_support.id('cL1')) and not t_sched.can(4, 'meeting', t_support.id('mL1')), 't03_shared_shift nor manage it, open its class or its meeting');
select t_support.check(not t_sched.can(11, 'session_supervisor', t_support.id('S4')) and not t_sched.can(11, 'meeting', (select id from public.meetings where class_id = t_support.id('Q_class'))), 't03_shared_shift and Priya has nothing of Alex''s');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.sessions where id = t_support.id('S2')) + (select count(*) from public.classes where session_id = t_support.id('S2'))
  + (select count(*) from public.meetings where id = t_support.id('mL1')) + (select count(*) from public.session_instructors where session_id = t_support.id('S2'))
  + (select count(*) from public.session_public_fields where id = t_support.id('S2')), 0::bigint, 't03_shared_shift Alex reads no row of Priya''s session (session, class, meeting, roster, public view)');
select t_support.eq((select count(*) from public.duties where id = t_support.id('d_priya')), 0::bigint, 't03_shared_shift nor Priya''s supervisor duty');
select t_support.eq((select count(*) from public.sessions where id = t_support.id('S4')), 1::bigint, 't03_shared_shift his own session is visible');
select t_support.denies($$select public.cancel_duty(t_support.id('d_priya'))$$, '42501', 't03_shared_shift he cannot cancel her duty', 'not allowed');
select t_support.denies($$select public.cancel_shift(t_support.id('sh2'))$$, '42501', 't03_shared_shift nor the shift she shares with him', 'not allowed');
select t_support.denies($$select public.offer_coverage(t_support.id('d_priya'), t_support.uid(9))$$, '42501', 't03_shared_shift nor offer coverage of her duty', 'not allowed');
select t_support.denies($$select public.save_schematic(t_support.id('S2'), '{}', 0)$$, '42501', 't03_shared_shift nor edit her schematic', 'not allowed');
select t_support.succeeds($$select public.cancel_duty((select id from public.duties where shift_id = t_support.id('sh2') and designation_id = t_support.id('des4')))$$, 't03_shared_shift but he can cancel his own supervisor duty');
select t_support.as_user(t_support.uid(11));
select t_support.eq((select count(*) from public.duties where designation_id = t_support.id('des4')), 0::bigint, 't03_shared_shift Priya does not see Alex''s duty row');
select t_support.eq((select count(*) from public.sessions where id = t_support.id('S4')), 0::bigint, 't03_shared_shift nor his session');
select t_support.as_owner();

-- ---- B: coverage of a supervisor duty covers only the sessions of that duty's designation -----------------------------------
select t_sched.at('2040-01-06 12:00');
insert into t_support.ids values ('S5', t_sched.other_session(4, 'cedar', 'W'));
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rs', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(11));
select t_support.as_owner();
select t_support.eq((select count(*) from public.coverage_meetings cm join public.meetings m on m.id = cm.meeting_id where cm.request_id = t_support.id('rs') and m.class_id = t_support.id('W_class')), 0::bigint, 't03_coverage_shared_shift an offer of Casey''s duty does not name Alex''s meeting on the shared shift');
select t_support.eq((select count(*) from public.coverage_meetings where request_id = t_support.id('rs')), 4::bigint, 't03_coverage_shared_shift it names Casey''s own four meetings (A, B, C of S1 and X of S3)');
select t_support.as_user(t_support.uid(11));
select t_sched.at('2040-01-07 09:30');
select public.accept_coverage(t_support.id('rs'), 1);
select t_support.as_owner();
select t_support.check(t_sched.sup(11, t_support.id('S1')) and t_sched.sup(11, t_support.id('S3')), 't03_coverage_shared_shift the substitute has the tools of Casey''s sessions');
select t_support.check(not t_sched.sup(11, t_support.id('S5')) and not t_sched.can(11, 'meeting', (select id from public.meetings where class_id = t_support.id('W_class'))), 't03_coverage_shared_shift and none of Alex''s session on the same shift');
select t_support.as_user(t_support.uid(11));
select t_support.eq((select count(*) from public.sessions where id = t_support.id('S5')), 0::bigint, 't03_coverage_shared_shift she cannot read Alex''s session row');
select t_support.as_owner();
select t_support.denies($$insert into public.coverage_meetings (request_id, duty_id, meeting_id) values (t_support.id('rs'), t_support.id('d_casey'), (select id from public.meetings where class_id = t_support.id('W_class')))$$, '23514', 't03_coverage_shared_shift the table guard refuses a meeting of another supervisor''s session', 'not part of this duty');
-- the coverage is also checked at read time: if the session changes supervisor the substitute loses it
select t_support.as_user(t_support.uid(2));
select public.assign_session_supervisor(t_support.id('S3'), t_support.id('des4'), t_sched.rev(t_support.id('S3')));
select t_support.as_owner();

-- ---- C: replacing the responsible supervisor ends the old one's work at once -----------------------------------------------
select t_support.eq(t_sched.st('rs'), 'revoked', 't03_replace_supervisor coverage of the old supervisor''s duty that touches the session ends in the same transaction');
select t_support.check(not t_sched.sup(11, t_support.id('S1')), 't03_replace_supervisor the substitute loses the tools');
select t_support.check(not t_sched.sup(7, t_support.id('S3')) and t_sched.sup(7, t_support.id('S1')), 't03_replace_supervisor Casey loses S3 and keeps S1');
select t_support.check(t_sched.sup(4, t_support.id('S3')), 't03_replace_supervisor Alex has S3');
select t_support.eq((select count(*) from public.duties where id = t_support.id('d_casey') and cancelled_at is null), 1::bigint, 't03_replace_supervisor Casey''s duty stays: S1 still uses it');
select t_support.eq((select count(*) from public.audit_events where action = 'coverage_revoked' and subject_id = t_support.id('rs')), 1::bigint, 't03_replace_supervisor the end of the coverage is audited');
select t_support.eq((select actor_capacity from public.coverage_events where request_id = t_support.id('rs') order by id desc limit 1), 'manager', 't03_replace_supervisor and in the history');
select t_support.as_user(t_support.uid(2));
select public.assign_session_supervisor(t_support.id('S1'), null, t_sched.rev(t_support.id('S1')));
select t_support.as_owner();
select t_support.eq((select count(*) from public.duties where id = t_support.id('d_casey') and cancelled_at is not null), 1::bigint, 't03_replace_supervisor removing the supervisor cancels the designation''s duty when no session needs it');
select t_support.eq((select count(*) from public.audit_events where action = 'duty_cancelled' and subject_id = t_support.id('d_casey')), 1::bigint, 't03_replace_supervisor and audits it');
select t_support.check(not t_sched.sup(7, t_support.id('S1')), 't03_replace_supervisor Casey has no tools of S1 any more');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.sessions where id = t_support.id('S1')), 0::bigint, 't03_replace_supervisor he no longer reads it');
select t_support.as_owner();

-- ---- D: the public session view is no oracle ---------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.session_public_fields where 1 / (case when centre_id = t_support.id('lake') then 0 else 1 end) = 1), 1::bigint, 't03_view_barrier a division-by-zero oracle on an invisible row does not fire (only her own session is counted)');
select t_support.succeeds($$select count(*) from public.session_public_fields where (case when centre_id = t_support.id('lake') then season::int else 1 end) > 0$$, 't03_view_barrier nor does a cast oracle');
select t_support.succeeds($$select count(*) from public.session_public_fields where 1 / (case when centre_id = t_support.id('birch') then 0 else 1 end) = 1$$, 't03_view_barrier nor on a centre with no session at all');
select t_support.as_owner();
select t_support.eq((select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
  and not coalesce('security_invoker=true' = any (c.reloptions), false)
  and not coalesce('security_barrier=true' = any (c.reloptions), false)), 0::bigint, 't03_view_barrier every owner view in public (not security_invoker) has security_barrier set');

-- ---- SF1: coverage of a dropped class or an archived session ----------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rk', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_sched.at('2040-01-07 09:30');
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rk'), 1);
select t_support.as_owner();
select t_support.eq(t_sched.opens(9), 'A,B', 't03_coverage_inactive the substitute opens A and B');
select t_support.as_user(t_support.uid(2));
select count(*) from public.replace_classes(t_support.id('S1'), jsonb_build_array(
  jsonb_build_object('code', 'B', 'level', 'L', 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:30', 'end_time', '11:00'),
  jsonb_build_object('code', 'C', 'level', 'L', 'session_instructor_id', t_support.id('si_dana'), 'start_time', '10:00', 'end_time', '10:30')), t_sched.rev(t_support.id('S1')));
select t_support.as_owner();
select t_support.eq(t_sched.opens(9), 'B', 't03_coverage_inactive a class dropped from the session is no longer opened through coverage');
select t_support.as_user(t_support.uid(2));
select public.archive_session(t_support.id('S1'));
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.save_lesson_plan(t_support.id('cB'), '2040-01-07', '[]', 0)$$, '42501', 't03_coverage_inactive a substitute cannot save a plan on an archived session', 'not allowed');
select t_support.eq((select count(*) from public.classes), 0::bigint, 't03_coverage_inactive nor read its classes');
select t_support.as_owner();

-- ---- SF2: a replacement is void when the coverage it replaces is no longer in force ------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'ra', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(10));
select t_support.as_user(t_support.uid(10));
select public.accept_coverage(t_support.id('ra'), 1);
select t_support.as_user(t_support.uid(4));
select t_support.as_owner();
select t_support.as_user(t_support.uid(2));
insert into t_support.ids select 'rr', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(9), null, t_support.id('ra'));
select public.revoke_coverage(t_support.id('ra'), 2);
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.accept_coverage(t_support.id('rr'), 1)$$, '55000', 't03_replacement_stale a replacement cannot be accepted after the coverage it replaces was revoked', 'no longer in force');
select t_support.as_owner();
select t_support.eq(t_sched.st('rr'), 'pending', 't03_replacement_stale and the request stays as it was');

-- ---- SF4: coverage ends when the arranger stops holding the duty --------------------------------------------------------------
-- unlink
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(10));
insert into t_support.ids select 'rd1', id from public.offer_coverage(t_support.id('d_dana'), t_support.uid(8));
select t_support.as_user(t_support.uid(8));
select public.accept_coverage(t_support.id('rd1'), 1);
select t_support.as_user(t_support.uid(2));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_dana'));
select t_support.as_owner();
select t_support.eq(t_sched.st('rd1'), 'revoked', 't03_holder_ends unlinking the holder ends the accepted coverage of her duty');
select t_support.eq((select count(*) from public.coverage_requests where duty_id = t_support.id('d_dana') and status = 'pending'), 0::bigint, 't03_holder_ends and cancels every pending offer of it');
select t_support.eq((select actor_capacity from public.coverage_events where request_id = t_support.id('rd1') order by id desc limit 1), 'manager', 't03_holder_ends with a history row');
select t_support.eq((select count(*) from public.audit_events where action = 'coverage_revoked' and subject_id = t_support.id('rd1')), 1::bigint, 't03_holder_ends and an audit row');
-- a manager can arrange new coverage of the vacant duty afterwards
select t_support.as_user(t_support.uid(2));
select t_support.succeeds($$select public.offer_coverage(t_support.id('d_dana'), t_support.uid(8))$$, 't03_holder_ends a manager can arrange new coverage for the vacant duty');
select t_support.as_owner();
-- roster removal (Kim's entry of the second session)
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'rkm', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(8));
select t_support.as_user(t_support.uid(2));
select count(*) from public.replace_session_instructors(t_support.id('S3'), '[]', t_sched.rev(t_support.id('S3')));
select t_support.as_owner();
select t_support.eq(t_sched.st('rkm'), 'revoked', 't03_holder_ends removing the entry from the roster ends the coverage of its duty');
-- cancel_duty on the Lake duty
select t_sched.at('2040-01-06 21:00');
select t_support.as_user(t_support.uid(11));
insert into t_support.ids select 'rp', id from public.offer_coverage(t_support.id('d_priya'), t_support.uid(4));
select t_support.as_user(t_support.uid(14));
select public.cancel_duty(t_support.id('d_priya'));
select t_support.as_owner();
select t_support.eq(t_sched.st('rp'), 'revoked', 't03_holder_ends cancelling the duty ends its pending offers');
select t_support.as_user(t_support.uid(14));
select t_support.denies($$select public.offer_coverage(t_support.id('d_priya'), t_support.uid(4))$$, '55000', 't03_holder_ends and no offer on a cancelled duty', 'cancelled');
select t_support.as_owner();
-- designation revoked
select t_sched.at('2040-01-06 21:00');
select t_support.as_user(t_support.uid(4));
insert into t_support.ids select 'rv', id from public.offer_coverage((select id from public.duties where shift_id = t_support.id('sh1') and designation_id = t_support.id('des4') and cancelled_at is null), t_support.uid(11));
select t_support.as_user(t_support.uid(12));
select public.revoke_designation(t_support.id('des4'), 'citywide_revocation');
select t_support.as_owner();
select t_support.eq(t_sched.st('rv'), 'revoked', 't03_holder_ends revoking the supervisor''s designation ends coverage of their duty');
select t_support.eq((select actor_capacity from public.coverage_events where request_id = t_support.id('rv') order by id desc limit 1), 'system', 't03_holder_ends recorded as a system action');

-- ---- SF3: bounded offers -------------------------------------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(2));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(9));
select t_support.denies($$select public.offer_coverage(t_support.id('d_kim'), t_support.uid(9))$$, '55000', 't03_offer_cap a second pending offer to the same substitute for the same duty is refused', 'too many open offers');
select t_support.denies($$insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, status, version, time_zone, shift_starts_at, shift_ends_at, offered_at, expires_at)
  select duty_id, arranger_account_id, substitute_account_id, created_by_account_id, status, 1, time_zone, shift_starts_at, shift_ends_at, offered_at, expires_at from public.coverage_requests where substitute_account_id = t_support.uid(9) and duty_id = t_support.id('d_kim')$$, '42501', 't03_offer_cap the table has no insert grant for a manager', 'permission denied');
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(5));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(10));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(3));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(4));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(7));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(8));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(11));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(12));
select public.offer_coverage(t_support.id('d_kim'), t_support.uid(13));
select t_support.denies($$select public.offer_coverage(t_support.id('d_kim'), t_support.uid(14))$$, '55000', 't03_offer_cap the eleventh pending offer on a duty is refused', 'too many open offers');
select t_support.as_owner();
select t_support.eq((select count(*) from public.coverage_requests where duty_id = t_support.id('d_kim') and status = 'pending'), 10::bigint, 't03_offer_cap ten pending offers stand');
select t_support.denies($$insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, status, version, time_zone, shift_starts_at, shift_ends_at, offered_at, expires_at)
  select duty_id, arranger_account_id, substitute_account_id, created_by_account_id, status, 1, time_zone, shift_starts_at, shift_ends_at, offered_at, expires_at from public.coverage_requests where substitute_account_id = t_support.uid(9) and duty_id = t_support.id('d_kim')$$, '23505', 't03_offer_cap the database itself allows one pending request per duty and substitute (unique index)');

rollback;
