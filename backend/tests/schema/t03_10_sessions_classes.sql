-- t03_10 sessions, session instructors, classes (M5-3, migration 0100): table shape, the creation
-- guard, constraints and the history guards. Access through RPCs and policies: t03_20 onward.
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();
select t_support.as_user(t_support.uid(2));
insert into t_support.ids values ('des4', public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), true));
select t_support.as_owner();
insert into public.programs (id, code, name) values ('00000000-0000-0000-0000-000000005002', 'camps', 'Camps');
insert into public.program_roles values ('00000000-0000-0000-0000-000000005002', 'instructor'), ('00000000-0000-0000-0000-000000005002', 'programmer');
insert into t_support.ids values ('camps', '00000000-0000-0000-0000-000000005002');
insert into public.centre_pools (centre_id, name) values (t_support.id('cedar'), 'Lane pool'), (t_support.id('maple'), 'Maple pool');
insert into t_support.ids select 'pool_cedar', id from public.centre_pools where name = 'Lane pool';
insert into t_support.ids select 'pool_maple', id from public.centre_pools where name = 'Maple pool';

-- ---- t03_sessions_guard: who may create a session ---------------------------------------------------
-- A programmer with a covering scope creates a session with no supervisor yet (U16).
insert into public.sessions (id, program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000001', t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2), '2027-01-02', '2027-03-27', 6, '09:00', '12:00');
select t_support.eq((select supervisor_designation_id from public.sessions where id = '00000000-0000-0000-0003-000000000001'), null::uuid,
  't03_sessions_guard a programmer-created session has no supervisor yet');
-- A designated supervisor creates a session anywhere; the designation is forced to theirs.
insert into public.sessions (id, program_id, centre_id, created_by_account_id, supervisor_designation_id, start_date, end_date, weekday, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000002', t_support.id('swimming'), t_support.id('maple'), t_support.uid(4), null, '2027-01-02', '2027-03-27', 6, '09:00', '12:00');
select t_support.eq((select supervisor_designation_id from public.sessions where id = '00000000-0000-0000-0003-000000000002'), t_support.id('des4'),
  't03_sessions_guard a designated supervisor session is bound to the creator''s own designation');
-- A caller cannot choose someone else's designation: the supplied value is overwritten.
insert into public.sessions (id, program_id, centre_id, created_by_account_id, supervisor_designation_id, start_date, end_date, weekday, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000003', t_support.id('swimming'), t_support.id('cedar'), t_support.uid(4), gen_random_uuid(), '2027-01-02', '2027-03-27', 6, '09:00', '12:00');
select t_support.eq((select supervisor_designation_id from public.sessions where id = '00000000-0000-0000-0003-000000000003'), t_support.id('des4'),
  't03_sessions_guard a supplied designation id is ignored in favour of the creator''s own');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('swimming'), t_support.id('maple'), t_support.uid(2), '2027-01-02', '2027-03-27', 6, '09:00', '12:00')$$, '42501',
  't03_sessions_guard a programmer without a scope over the centre cannot create a session', 'not allowed');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('swimming'), t_support.id('cedar'), t_support.uid(5), '2027-01-02', '2027-03-27', 6, '09:00', '12:00')$$, '42501',
  't03_sessions_guard a plain instructor cannot create a session', 'not allowed');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('swimming'), t_support.id('cedar'), t_support.uid(8), '2027-01-02', '2027-03-27', 6, '09:00', '12:00')$$, '42501',
  't03_sessions_guard full-time staff without an appointment cannot create a session', 'not allowed');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('camps'), t_support.id('cedar'), t_support.uid(2), '2027-01-02', '2027-03-27', 6, '09:00', '12:00')$$, 'any',
  't03_sessions_guard a program the programmer does not hold cannot be used');
update auth.users set email_confirmed_at = null where id = t_support.uid(2);
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2), '2027-01-02', '2027-03-27', 6, '09:00', '12:00')$$, '42501',
  't03_sessions_guard an unconfirmed creator cannot create a session', 'not allowed');
update auth.users set email_confirmed_at = now() where id = t_support.uid(2);
update public.centres set active = false where id = t_support.id('maple');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('swimming'), t_support.id('maple'), t_support.uid(3), '2027-01-02', '2027-03-27', 6, '09:00', '12:00')$$, '42501',
  't03_sessions_guard an inactive centre cannot take a new session', 'not allowed');
update public.centres set active = true where id = t_support.id('maple');

-- ---- constraints --------------------------------------------------------------------------------------
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2), '2027-03-27', '2027-01-02', 6, '09:00', '12:00')$$, '23514', 't03_sessions_constraints the end date cannot precede the start date');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2), '2027-01-02', '2027-03-27', 6, '12:00', '09:00')$$, '23514', 't03_sessions_constraints the end time must follow the start time');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time)
  values (t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2), '2027-01-02', '2027-03-27', 8, '09:00', '12:00')$$, '23514', 't03_sessions_constraints weekday is 1 to 7');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time, year)
  values (t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2), '2027-01-02', '2027-03-27', 6, '09:00', '12:00', 1999)$$, '23514', 't03_sessions_constraints year is 2000 to 2100');
select t_support.denies($$insert into public.sessions (program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time, season)
  values (t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2), '2027-01-02', '2027-03-27', 6, '09:00', '12:00', repeat('x', 201))$$, '23514', 't03_sessions_constraints season is bounded text');
-- Team: must belong to the same program; deleting a Team only clears the reference.
insert into public.teams (id, owner_account_id, program_id, name) values ('00000000-0000-0000-0004-000000000001', t_support.uid(2), t_support.id('swimming'), 'Cedar crew');
update public.sessions set team_id = '00000000-0000-0000-0004-000000000001' where id = '00000000-0000-0000-0003-000000000001';
select t_support.eq((select team_id from public.sessions where id = '00000000-0000-0000-0003-000000000001'), '00000000-0000-0000-0004-000000000001'::uuid, 't03_sessions_constraints a session may name a Team of its program');
delete from public.teams where id = '00000000-0000-0000-0004-000000000001';
select t_support.eq((select team_id from public.sessions where id = '00000000-0000-0000-0003-000000000001'), null::uuid, 't03_sessions_constraints deleting the Team clears only the reference');
select t_support.eq((select count(*) from public.sessions), 3::bigint, 't03_sessions_constraints the session survived the Team deletion');

-- ---- revision and identity ---------------------------------------------------------------------------
update public.sessions set season = 'Winter' where id = '00000000-0000-0000-0003-000000000001';
select t_support.eq((select revision from public.sessions where id = '00000000-0000-0000-0003-000000000001'), 4::integer, 't03_sessions_touch every update bumps the revision (team set, team cleared, season)');
select t_support.denies($$update public.sessions set program_id = t_support.id('camps') where id = '00000000-0000-0000-0003-000000000001'$$, '42501', 't03_sessions_guard the program of a session never changes', 'identity columns');
select t_support.denies($$update public.sessions set created_by_account_id = t_support.uid(3) where id = '00000000-0000-0000-0003-000000000001'$$, '42501', 't03_sessions_guard the creator never changes', 'identity columns');
select t_support.denies($$update public.sessions set supervisor_designation_id = gen_random_uuid() where id = '00000000-0000-0000-0003-000000000001'$$, '22023', 't03_sessions_guard a designation must be a supervisor designation of the session program', 'does not belong');

-- ---- session_instructors ------------------------------------------------------------------------------
insert into public.session_instructors (id, session_id, display_name, position) values
  ('00000000-0000-0000-0005-000000000001', '00000000-0000-0000-0003-000000000001', 'Jo', 0),
  ('00000000-0000-0000-0005-000000000002', '00000000-0000-0000-0003-000000000001', 'Dana', 1),
  ('00000000-0000-0000-0005-000000000003', '00000000-0000-0000-0003-000000000002', 'Other', 0);
select t_support.eq((select display_name::text from public.session_instructors where id = '00000000-0000-0000-0005-000000000001'), 'Jo', 't03_session_instructors a schedule entry needs no account, Team or staff record');
select t_support.denies($$insert into public.session_instructors (session_id, position) values ('00000000-0000-0000-0003-000000000001', -1)$$, '23514', 't03_session_instructors position is not negative');
select t_support.denies($$insert into public.session_instructors (session_id, position, account_id) values ('00000000-0000-0000-0003-000000000001', 5, t_support.uid(5))$$, '23514', 't03_session_instructors an account without a link time is refused (account and linked_at go together)');
select t_support.denies($$insert into public.session_instructors (session_id, position, linked_at) values ('00000000-0000-0000-0003-000000000001', 5, now())$$, '23514', 't03_session_instructors a link time without an account is refused');
select t_support.denies($$insert into public.session_instructors (session_id, position) values (gen_random_uuid(), 1)$$, '23503', 't03_session_instructors the session must exist');
select t_support.denies($$update public.session_instructors set session_id = '00000000-0000-0000-0003-000000000002' where id = '00000000-0000-0000-0005-000000000001'$$, '42501', 't03_session_instructors a schedule entry never moves to another session', 'never moves');
-- one active link per account and session
update public.session_instructors set account_id = t_support.uid(5), linked_at = now() where id = '00000000-0000-0000-0005-000000000001';
select t_support.denies($$update public.session_instructors set account_id = t_support.uid(5), linked_at = now() where id = '00000000-0000-0000-0005-000000000002'$$, '23505', 't03_session_instructors one active link per account and session');
update public.session_instructors set active = false where id = '00000000-0000-0000-0005-000000000001';
select t_support.succeeds($$update public.session_instructors set account_id = t_support.uid(5), linked_at = now() where id = '00000000-0000-0000-0005-000000000002'$$, 't03_session_instructors an inactive entry no longer blocks the account');
update public.session_instructors set active = true, account_id = null, linked_at = null where id in ('00000000-0000-0000-0005-000000000001', '00000000-0000-0000-0005-000000000002');
select t_support.eq((select count(*) from public.session_instructors where account_id is not null), 0::bigint, 't03_session_instructors rows cleared for the class tests');

-- ---- classes ------------------------------------------------------------------------------------------
insert into public.classes (session_id, program_id, centre_id, code, level, pool_id, session_instructor_id, start_time, end_time) values
  ('00000000-0000-0000-0003-000000000001', t_support.id('swimming'), t_support.id('cedar'), 'A', 'Swimmer 1', t_support.id('pool_cedar'), '00000000-0000-0000-0005-000000000001', '10:00', '10:30');
select t_support.eq((select count(*) from public.classes), 1::bigint, 't03_classes a class carries its session''s program and centre');
select t_support.denies($$insert into public.classes (session_id, program_id, centre_id, code, level, session_instructor_id, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000001', t_support.id('swimming'), t_support.id('maple'), 'X', 'L', '00000000-0000-0000-0005-000000000001', '10:00', '10:30')$$, '23503', 't03_classes the centre must be the session''s centre');
select t_support.denies($$insert into public.classes (session_id, program_id, centre_id, code, level, session_instructor_id, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000001', t_support.id('camps'), t_support.id('cedar'), 'X', 'L', '00000000-0000-0000-0005-000000000001', '10:00', '10:30')$$, '23503', 't03_classes the program must be the session''s program');
select t_support.denies($$insert into public.classes (session_id, program_id, centre_id, code, level, pool_id, session_instructor_id, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000001', t_support.id('swimming'), t_support.id('cedar'), 'P', 'L', t_support.id('pool_maple'), '00000000-0000-0000-0005-000000000001', '10:00', '10:30')$$, '23503', 't03_classes a pool belongs to the session''s centre');
select t_support.denies($$insert into public.classes (session_id, program_id, centre_id, code, level, session_instructor_id, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000001', t_support.id('swimming'), t_support.id('cedar'), 'S', 'L', '00000000-0000-0000-0005-000000000003', '10:00', '10:30')$$, '23503', 't03_classes the instructor entry must belong to the same session');
select t_support.denies($$insert into public.classes (session_id, program_id, centre_id, code, level, session_instructor_id, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000001', t_support.id('swimming'), t_support.id('cedar'), 'A', 'L', '00000000-0000-0000-0005-000000000001', '10:00', '10:30')$$, '23505', 't03_classes class codes are unique within the session');
select t_support.denies($$insert into public.classes (session_id, program_id, centre_id, code, level, session_instructor_id, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000001', t_support.id('swimming'), t_support.id('cedar'), 'T', 'L', '00000000-0000-0000-0005-000000000001', '10:30', '10:00')$$, '23514', 't03_classes the end time must follow the start time');
select t_support.denies($$delete from public.session_instructors where id = '00000000-0000-0000-0005-000000000001'$$, '23001', 't03_classes an entry with classes cannot be deleted');
select t_support.succeeds($$insert into public.classes (session_id, program_id, centre_id, code, level, session_instructor_id, start_time, end_time)
  values ('00000000-0000-0000-0003-000000000002', t_support.id('swimming'), t_support.id('maple'), 'A', 'L', '00000000-0000-0000-0005-000000000003', '10:00', '10:30')$$, 't03_classes the same code may exist in another session');

-- ---- history guards -------------------------------------------------------------------------------------
select t_support.denies($$truncate public.sessions cascade$$, '42501', 't03_schedule_no_truncate sessions are never truncated', 'never truncated');
select t_support.denies($$truncate public.session_instructors cascade$$, '42501', 't03_schedule_no_truncate session instructors are never truncated', 'never truncated');
select t_support.denies($$truncate public.classes cascade$$, '42501', 't03_schedule_no_truncate classes are never truncated', 'never truncated');

-- ---- default deny until the policies of 0150 exist ----------------------------------------------------
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select * from public.sessions$$, '42501', 't03_default_deny an authenticated programmer has no table privilege on sessions yet', 'permission denied');
select t_support.as_anon();
select t_support.denies($$select * from public.classes$$, '42501', 't03_default_deny anon has no privilege on classes', 'permission denied');
select t_support.as_owner();
rollback;
