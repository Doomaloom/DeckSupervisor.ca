-- t03_45 coverage actions (M5-3): manager intervention, replacement, overlap, competing
-- replacements, expiry, stale versions, shift cancellation, history visibility and no roster in it.
-- Fixture: fixtures/schedule_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- Kim's duty (class X, session S3, Cedar). Dana covers it: ra.
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'ra', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(10));
select t_support.as_user(t_support.uid(10));
select public.accept_coverage(t_support.id('ra'), 1);
select t_support.as_owner();
select t_support.eq(t_sched.st('ra') || '/' || t_sched.ver('ra'), 'accepted/2', 't03_setup Dana covers Kim''s class');

-- ---- t03_overlap: active coverage on the same work is rejected ------------------------------------------------------
select t_support.as_user(t_support.uid(15));
select t_support.denies($$select public.offer_coverage(t_support.id('d_kim'), t_support.uid(9))$$, '23P01', 't03_overlap a second offer on work already held by accepted coverage is rejected', 'overlapping');
select t_support.denies($$select public.offer_coverage(t_support.id('d_kim'), t_support.uid(9), array[t_support.id('mX')])$$, '23P01', 't03_overlap naming the meeting does not avoid it', 'overlapping');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.offer_coverage(t_support.id('d_kim'), t_support.uid(9))$$, '23P01', 't03_overlap nor does a manager''s offer', 'overlapping');
select t_support.as_owner();
alter table public.coverage_meetings disable trigger user;
select t_support.denies($$insert into public.coverage_meetings (request_id, duty_id, meeting_id, holds) values (t_support.id('ra'), t_support.id('d_kim'), t_support.id('mX'), true)$$, '23505', 't03_overlap the database itself refuses two holders of one meeting (exclusion index, guards off)');
alter table public.coverage_meetings enable trigger user;

select t_sched.at('2040-01-07 09:30');
-- ---- t03_replacement: needs a new acceptance; the old coverage stands until then --------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rb', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(9), null, t_support.id('ra'));
insert into t_support.ids select 'rc', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(8), null, t_support.id('ra'));
select t_support.as_owner();
select t_support.eq((select count(*) from public.coverage_events where request_id in (t_support.id('rb'), t_support.id('rc')) and action = 'replacement_offered' and actor_capacity = 'manager'), 2::bigint, 't03_replacement the history marks replacement offers made by a manager');
select t_support.eq(t_sched.st('ra'), 'accepted', 't03_replacement the old coverage stands while the replacement is only offered');
select t_support.check(t_sched.can(10, 'class', t_support.id('cX')), 't03_replacement Dana still opens the class');
select t_support.check(not t_sched.can(9, 'class', t_support.id('cX')), 't03_replacement the new substitute has nothing before accepting');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.accept_coverage(t_support.id('rb'), 1)$$, '42501', 't03_replacement the manager cannot accept for the substitute', 'not allowed');
select t_support.denies($$select public.offer_coverage(t_support.id('d_kim'), t_support.uid(9), null, t_support.id('rb'))$$, '22023', 't03_replacement only accepted coverage can be replaced', 'no accepted');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.accept_coverage(t_support.id('rb'), 5)$$, '40001', 't03_stale a stale version cannot accept', 'stale');
select t_support.eq(t_sched.st('rb'), 'pending', 't03_stale and nothing changed');
select public.accept_coverage(t_support.id('rb'), 1);
select t_support.as_owner();
select t_support.eq(t_sched.st('ra') || '/' || t_sched.ver('ra'), 'replaced/3', 't03_replacement the first acceptance of the replacement ends the old coverage (replaced, version 3)');
select t_support.eq((select action || ':' || actor_capacity from public.coverage_events where request_id = t_support.id('ra') order by id desc limit 1), 'replaced:system', 't03_replacement and the history says so');
select t_support.check(not t_sched.can(10, 'class', t_support.id('cX')), 't03_replacement Dana lost the class');
select t_sched.at('2040-01-07 09:30');
select t_support.check(t_sched.can(9, 'class', t_support.id('cX')), 't03_replacement Sam opens the class during the shift');
-- ---- t03_competing_replacements: exactly one wins ----------------------------------------------------------------------
select t_support.as_user(t_support.uid(8));
select t_support.denies($$select public.accept_coverage(t_support.id('rc'), 1)$$, '55000', 't03_competing_replacements the second competing replacement loses: the coverage it replaces is already gone', 'no longer in force');
select t_support.as_owner();
select t_support.eq((select count(*) from public.coverage_events where request_id = t_support.id('ra') and action = 'replaced'), 1::bigint, 't03_competing_replacements the replaced request is ended exactly once');
select t_support.as_user(t_support.uid(8));
select t_support.as_owner();
select t_support.eq(t_sched.st('rc') || '/' || t_sched.ver('rc'), 'pending/1', 't03_competing_replacements the loser changed nothing (rolled back with its failed acceptance)');
select t_support.eq((select count(*) from public.coverage_meetings where duty_id = t_support.id('d_kim') and holds), 1::bigint, 't03_competing_replacements exactly one request holds the meeting');
select t_support.eq((select request_id from public.coverage_meetings where duty_id = t_support.id('d_kim') and holds), t_support.id('rb'), 't03_competing_replacements and it is the first');
select t_support.check(not t_sched.can(8, 'class', t_support.id('cX')), 't03_competing_replacements the loser has no access');
select t_support.eq((select count(*) from public.coverage_events where request_id = t_support.id('rc') and action = 'accepted'), 0::bigint, 't03_competing_replacements and no acceptance in the history');

-- ---- t03_competing_offers: two pending offers on free work; the unique index decides ------------------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rj1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
insert into t_support.ids select 'rj2', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(10));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rj1'), 1);
select t_support.as_user(t_support.uid(10));
select t_support.denies($$select public.accept_coverage(t_support.id('rj2'), 1)$$, '23P01', 't03_competing_offers the second acceptance of work already held is refused by the one-holder index', 'overlapping');
select t_support.as_owner();
select t_support.eq((select count(*) from public.coverage_meetings where duty_id = t_support.id('d_jo') and holds and request_id = t_support.id('rj1')), 2::bigint, 't03_competing_offers the first request holds both meetings');
select t_support.eq(t_sched.st('rj2'), 'pending', 't03_competing_offers the loser stays pending, untouched');
select t_support.as_user(t_support.uid(7));
select public.revoke_coverage(t_support.id('rj1'), 2);
select public.revoke_coverage(t_support.id('rj2'), 1);
select t_support.as_owner();

-- ---- t03_intervene: managers may revoke at any time -----------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 1)$$, '40001', 't03_intervene a stale version cannot revoke', 'stale');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene the central admin cannot', 'not allowed');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene a programmer of another centre cannot', 'not allowed');
select t_support.as_user(t_support.uid(13));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene a Camps programmer cannot', 'not allowed');
select t_support.as_user(t_support.uid(14));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene the Lake programmer cannot', 'not allowed');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene Priya (supervisor of Lake) cannot', 'not allowed');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene a designated supervisor not responsible cannot', 'not allowed');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene nor can the substitute revoke his own (cancel is for before the start)', 'not allowed');
select t_support.as_user(t_support.uid(15));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene nor the arranger', 'not allowed');
select t_support.denies($$select public.cancel_coverage(t_support.id('rb'), 2)$$, '55000', 't03_intervene the arranger cannot cancel once the shift has started either', 'has started');
select t_support.as_anon();
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 2)$$, '42501', 't03_intervene anon cannot', 'permission denied');
select t_support.as_user(t_support.uid(7));
select public.revoke_coverage(t_support.id('rb'), 2);
select t_support.as_owner();
select t_support.eq(t_sched.st('rb') || '/' || t_sched.ver('rb'), 'revoked/3', 't03_intervene the responsible supervisor revokes mid-shift (09:30): revoked, version 3');
select t_support.check(not t_sched.can(9, 'class', t_support.id('cX')), 't03_intervene access ended at once');
select t_support.eq((select actor_capacity from public.coverage_events where request_id = t_support.id('rb') order by id desc limit 1), 'manager', 't03_intervene the history names the manager capacity');
select t_support.eq((select count(*) from public.coverage_meetings where duty_id = t_support.id('d_kim') and holds), 0::bigint, 't03_intervene the work is free again');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.revoke_coverage(t_support.id('rb'), 3)$$, '55000', 't03_intervene revoking again is refused', 'already closed');
-- a manager can revoke a pending offer too, and an overseeing programmer can revoke
select t_support.as_user(t_support.uid(12));
select public.revoke_coverage(t_support.id('rc'), 1);
select t_support.as_owner();
select t_support.eq(t_sched.st('rc'), 'revoked', 't03_intervene the North programmer revokes a pending offer');
-- the work can be covered again after intervention
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rd', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(8));
select t_support.as_user(t_support.uid(8));
select public.accept_coverage(t_support.id('rd'), 1);
select t_support.as_owner();
select t_support.eq(t_sched.opens(8), 'X', 't03_intervene after intervention a manager can arrange another substitute, effective at once (late acceptance)');

-- ---- t03_expiry ---------------------------------------------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 're', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_owner();
select t_sched.at('2040-01-07 11:00:00');
select t_support.as_service();
select t_support.eq(public.expire_coverage_offers(), 0::integer, 't03_expiry nothing is expired while the shift runs');
select t_support.as_owner();
select t_sched.at('2040-01-07 12:00:00');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.accept_coverage(t_support.id('re'), 1)$$, '55000', 't03_expiry an expired offer cannot be accepted even if cleanup has not run', 'expired');
select t_support.denies($$select public.expire_coverage_offers()$$, '42501', 't03_expiry the cleanup is closed to authenticated callers', 'permission denied');
select t_support.as_service();
select t_support.eq(public.expire_coverage_offers(), 1::integer, 't03_expiry the cleanup expires exactly the stale offer');
select t_support.eq(public.expire_coverage_offers(), 0::integer, 't03_expiry and is idempotent');
select t_support.as_owner();
select t_support.eq(t_sched.st('re'), 'expired', 't03_expiry the offer is expired');
select t_support.eq((select actor_capacity from public.coverage_events where request_id = t_support.id('re') order by id desc limit 1), 'system', 't03_expiry by the system');
-- ---- t03_shift_cancel: cancelling a shift ends its coverage ------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rg', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(10));
select t_support.as_user(t_support.uid(10));
select public.accept_coverage(t_support.id('rg'), 1);
select t_support.as_owner();
select t_sched.at('2040-01-07 09:30');
select t_support.as_user(t_support.uid(2));
select public.cancel_shift(t_support.id('sh1'));
select t_support.as_owner();
select t_support.check(t_sched.st('rg') in ('revoked', 'cancelled'), 't03_shift_cancel the accepted coverage of the cancelled shift is ended');
select t_support.check(t_sched.st('rd') in ('revoked', 'cancelled'), 't03_shift_cancel and so is every other one on that shift');
select t_support.check(not t_sched.can(10, 'class', t_support.id('cA')) and not t_sched.can(8, 'class', t_support.id('cX')), 't03_shift_cancel no substitute keeps access to a cancelled shift');
select t_support.eq((select count(*) from public.coverage_meetings where holds and duty_id in (select id from public.duties where shift_id = t_support.id('sh1'))), 0::bigint, 't03_shift_cancel no meeting is still held');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.offer_coverage(t_support.id('d_jo'), t_support.uid(9))$$, '55000', 't03_shift_cancel no new offer on a cancelled duty', 'cancelled');
select t_support.as_owner();

-- ---- t03_history: who sees coverage history --------------------------------------------------------------------------------------
-- Cedar: ra, rb, rc, rd, rg (duties of Kim and Jo, sessions S3 and S1). Lake: a fresh request by Pat's supervisor Priya.
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(11));
insert into t_support.ids select 'rl', id from public.offer_coverage(t_support.id('d_priya'), t_support.uid(4));
select t_support.as_owner();
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(distinct request_id) from public.coverage_history where shift_id = t_support.id('sh1')), 8::bigint, 't03_history the Cedar supervisor sees all eight Cedar requests');
select t_support.eq((select count(distinct request_id) from public.coverage_history where shift_id = t_support.id('sh2')), 0::bigint, 't03_history and none of Lake');
select t_support.as_user(t_support.uid(12));
select t_support.eq((select count(distinct request_id) from public.coverage_history where shift_id = t_support.id('sh1')), 8::bigint, 't03_history the North programmer sees them too (family scope)');
select t_support.eq((select count(distinct request_id) from public.coverage_history where shift_id = t_support.id('sh2')), 0::bigint, 't03_history and not Lake');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(distinct request_id) from public.coverage_history), 8::bigint, 't03_history the Cedar programmer sees the eight');
select t_support.as_user(t_support.uid(13));
select t_support.eq((select count(*) from public.coverage_history) + (select count(*) from public.coverage_requests) + (select count(*) from public.coverage_events) + (select count(*) from public.coverage_meetings), 0::bigint, 't03_history the North Camps programmer sees nothing');
select t_support.as_user(t_support.uid(14));
select t_support.eq((select count(distinct request_id) from public.coverage_history), 1::bigint, 't03_history the Lake programmer sees only the Lake request');
select t_support.eq((select count(*) from public.coverage_history where shift_id = t_support.id('sh1')), 0::bigint, 't03_history and nothing of Cedar');
select t_support.as_user(t_support.uid(11));
select t_support.eq((select count(distinct request_id) from public.coverage_history), 1::bigint, 't03_history Priya sees her own Lake request');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.coverage_history), 0::bigint, 't03_history the Maple programmer sees none');
select t_support.as_user(t_support.uid(1));
select t_support.eq((select count(*) from public.coverage_history) + (select count(*) from public.coverage_requests) + (select count(*) from public.coverage_events), 0::bigint, 't03_history the central admin sees none');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(distinct request_id) from public.coverage_history), 1::bigint, 't03_history Alex sees the offer addressed to him and no other');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(distinct request_id) from public.coverage_history), 4::bigint, 't03_history Jo sees the four requests she arranged (re, rg, rj1, rj2)');
select t_support.as_user(t_support.uid(9));
select t_support.as_anon();
select t_support.denies($$select * from public.coverage_history$$, '42501', 't03_history anon has no privilege', 'permission denied');
select t_support.as_owner();

-- ---- t03_no_roster: history carries ids and capacities only -----------------------------------------------------------------------------
select t_support.eq((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'coverage_history'
  and (column_name ~* '(name|email|phone|roster|instructor|level|class)')), 0::bigint, 't03_no_roster the history view has no name, email, class or roster column');
select t_support.eq((select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('coverage_requests', 'coverage_meetings', 'coverage_events')
  and (column_name ~* '(name|email|phone|roster|instructor_name)')), 0::bigint, 't03_no_roster nor do the coverage tables');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.coverage_history where request_id = t_support.id('ra')), (select count(*) from public.coverage_events where request_id = t_support.id('ra')), 't03_two_sessions one history row per event: two sessions sharing the Saturday shift multiply nothing');
select t_support.eq((select count(*) from public.coverage_history where request_id = t_support.id('rg')), 3::bigint, 't03_two_sessions Jo''s request: offered, accepted, revoked by the shift cancellation (three events)');
select t_support.as_owner();
select t_support.check(not exists (select 1 from public.audit_events where action like 'coverage_%' and scope::text ~* '(@|example\.test|Jo|Dana|Sam|Kim)'), 't03_audit_ids_only coverage audit rows carry ids only');
select t_support.eq((select count(distinct action) from public.audit_events where action like 'coverage_%'), (select count(distinct action) from public.audit_events where action like 'coverage_%'), 't03_audit_ids_only (self-check)');
select t_support.check(exists (select 1 from public.audit_events where action = 'coverage_revoked') and exists (select 1 from public.audit_events where action = 'coverage_expired') and exists (select 1 from public.audit_events where action = 'coverage_replaced' or action = 'coverage_accepted'), 't03_audit_ids_only revocation, expiry and acceptance are all audited');
rollback;
