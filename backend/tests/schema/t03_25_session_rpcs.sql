-- t03_25 session, roster, class, shift, schematic, lesson plan and request assignment RPCs (M5-3):
-- authority, stale revisions, mass assignment, idempotence, time zones. Fixture: fixtures/schedule_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- ---- t03_create_session ------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('S4', public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('birch'),
  'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00', 'season', 'Spring', 'year', 2040)));
select t_support.eq((select count(*) from public.sessions where id = t_support.id('S4') and supervisor_designation_id = t_support.id('des7')), 1::bigint,
  't03_create_session a designated supervisor creates a session at any centre, bound to their own designation');
select t_support.denies($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('birch'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00', 'supervisor_designation_id', t_support.id('des4')))$$,
  '22023', 't03_create_session the designation cannot be chosen (no mass assignment)', 'unsupported field');
select t_support.denies($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('birch'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00', 'created_by_account_id', t_support.uid(2)))$$,
  '22023', 't03_create_session the author cannot be chosen', 'unsupported field');
select t_support.denies($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('birch'), 'start_date', '2040-04-01', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00'))$$,
  '22023', 't03_create_session a required field is missing', 'end_date');
select t_support.denies($$select public.create_session('[]'::jsonb)$$, '22023', 't03_create_session the body must be an object');
select t_support.denies($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('birch'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00', 'team_id', gen_random_uuid()))$$,
  '22023', 't03_create_session a Team the caller does not own or belong to is refused (and an unknown one looks the same)', 'not available');
select t_support.as_user(t_support.uid(12));
select t_support.succeeds($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('birch'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00'))$$,
  't03_create_session a programmer creates a session at a centre their family scope covers');
select t_support.eq((select count(*) from public.sessions where created_by_account_id = t_support.uid(12) and supervisor_designation_id is null), 1::bigint, 't03_create_session a programmer-created session has no supervisor yet (S3 was assigned one by the fixture)');
select t_support.denies($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('lake'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00'))$$,
  '42501', 't03_create_session the North programmer cannot create at Lake', 'not allowed');
select t_support.as_user(t_support.uid(13));
select t_support.denies($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('cedar'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00'))$$,
  '42501', 't03_create_session a Camps programmer cannot create a Swimming session', 'not allowed');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('cedar'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00'))$$,
  '42501', 't03_create_session a linked instructor cannot create a session', 'not allowed');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('cedar'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00'))$$,
  '42501', 't03_create_session the central admin cannot create a session', 'not allowed');
select t_support.as_user(t_support.uid(4));
select t_support.succeeds($$select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('lake'), 'start_date', '2040-04-01', 'end_date', '2040-06-30', 'weekday', 7, 'start_time', '08:00', 'end_time', '10:00'))$$,
  't03_create_session Alex, designated, can create at Lake though Lake is not his centre (citywide eligibility, bound to this session only)');
select t_support.eq((select count(*) from public.sessions), 1::bigint, 't03_create_session and he sees only that session, not Casey''s or Priya''s');
select t_support.as_anon();
select t_support.denies($$select public.create_session('{}'::jsonb)$$, '42501', 't03_create_session anon cannot', 'permission denied');
select t_support.as_owner();

-- ---- t03_update_session ---------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.eq((select season::text from public.update_session(t_support.id('S4'), '{"season":"Summer"}', t_sched.rev(t_support.id('S4')))), 'Summer', 't03_update_session a partial body changes only the named column');
select t_support.eq((select start_time::text from public.sessions where id = t_support.id('S4')), '08:00:00', 't03_update_session and does not null the others');
select t_support.denies($$select public.update_session(t_support.id('S4'), '{"season":"Fall"}', 1)$$, '40001', 't03_update_session a stale revision is refused', 'stale');
select t_support.denies($$select public.update_session(t_support.id('S4'), '{"program_id":"00000000-0000-0000-0000-000000005002"}', t_sched.rev(t_support.id('S4')))$$, '22023', 't03_update_session the program cannot be changed', 'unsupported field');
select t_support.denies($$select public.update_session(t_support.id('S4'), '{"supervisor_designation_id":null}', t_sched.rev(t_support.id('S4')))$$, '22023', 't03_update_session the supervisor cannot be changed here', 'unsupported field');
select t_support.denies($$select public.update_session(t_support.id('S4'), '{"end_date":"2039-01-01"}', t_sched.rev(t_support.id('S4')))$$, '23514', 't03_update_session the constraints still apply');
select t_support.denies($$select public.update_session(t_support.id('S1'), jsonb_build_object('centre_id', t_support.id('birch')), t_sched.rev(t_support.id('S1')))$$, '55000', 't03_update_session the centre cannot change once classes exist', 'only before');
select t_support.succeeds($$select public.update_session(t_support.id('S4'), jsonb_build_object('centre_id', t_support.id('cedar')), t_sched.rev(t_support.id('S4')))$$, 't03_update_session the centre can change before any class exists');
select t_support.eq((select centre_id from public.sessions where id = t_support.id('S4')), t_support.id('cedar'), 't03_update_session and it moved');
select t_support.as_user(t_support.uid(2));
select t_support.succeeds($$select public.update_session(t_support.id('S4'), jsonb_build_object('season', 'Spring'), t_sched.rev(t_support.id('S4')))$$, 't03_update_session the overseeing programmer may update');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.update_session(t_support.id('S4'), jsonb_build_object('season', 'Hack'), t_sched.rev(t_support.id('S4')))$$, '42501', 't03_update_session another centre''s programmer is denied', 'not allowed');
select t_support.eq(t_sched.deny_msg(format('select public.update_session(%L, %L, 1)', t_support.id('S4'), '{"season":"x"}')),
  t_sched.deny_msg(format('select public.update_session(%L, %L, 1)', gen_random_uuid(), '{"season":"x"}')), 't03_update_session a real session and a random id are refused identically (no existence oracle)');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.update_session(t_support.id('S4'), jsonb_build_object('season', 'Hack'), t_sched.rev(t_support.id('S4')))$$, '42501', 't03_update_session a designated supervisor of another session is denied', 'not allowed');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.update_session(t_support.id('S1'), jsonb_build_object('season', 'Hack'), t_sched.rev(t_support.id('S1')))$$, '42501', 't03_update_session a linked instructor is denied', 'not allowed');
select t_support.as_owner();

-- ---- t03_assign_supervisor ---------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.assign_session_supervisor(t_support.id('S4'), t_support.id('des4'), t_sched.rev(t_support.id('S4')))$$, '42501', 't03_assign_supervisor the responsible supervisor cannot hand the session over', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.assign_session_supervisor(t_support.id('S4'), t_support.id('des4'), 1)$$, '40001', 't03_assign_supervisor a stale revision is refused', 'stale');
select t_support.denies($$select public.assign_session_supervisor(t_support.id('S4'), gen_random_uuid(), t_sched.rev(t_support.id('S4')))$$, '22023', 't03_assign_supervisor an unknown designation is refused', 'not available');
select t_support.denies($$select public.assign_session_supervisor(t_support.id('S4'), t_support.id('prog2'), t_sched.rev(t_support.id('S4')))$$, '22023', 't03_assign_supervisor a programmer appointment is not a designation', 'not available');
select t_support.eq((select supervisor_designation_id from public.assign_session_supervisor(t_support.id('S4'), t_support.id('des4'), t_sched.rev(t_support.id('S4')))), t_support.id('des4'), 't03_assign_supervisor the overseeing programmer puts Alex in charge');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.sessions where id = t_support.id('S4')), 1::bigint, 't03_assign_supervisor Alex now sees and runs the session');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select supervisor_designation_id from public.assign_session_supervisor(t_support.id('S4'), null, t_sched.rev(t_support.id('S4')))), null::uuid, 't03_assign_supervisor the supervisor can be removed again');
select t_support.as_owner();

-- ---- t03_roster: replace_session_instructors ------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.replace_session_instructors(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('id', t_support.id('si_jo'), 'display_name', 'Jo B', 'position', 0), jsonb_build_object('id', t_support.id('si_dana'), 'display_name', 'Dana', 'position', 1), jsonb_build_object('display_name', 'Newcomer', 'position', 2)),
  t_sched.rev(t_support.id('S1')))), 3::bigint, 't03_roster an update keeps existing entries and adds a new one');
select t_support.as_owner();
insert into t_support.ids select 'si_new', id from public.session_instructors where session_id = t_support.id('S1') and display_name = 'Newcomer';
select t_support.eq((select account_id from public.session_instructors where id = t_support.id('si_jo')), t_support.uid(5), 't03_roster links are preserved by id when the entry is renamed');
select t_support.eq((select display_name::text from public.session_instructors where id = t_support.id('si_jo')), 'Jo B', 't03_roster and the name changed');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), '[]', 1)$$, '40001', 't03_roster a stale revision is refused', 'stale');
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), jsonb_build_array(jsonb_build_object('display_name', 'X', 'account_id', t_support.uid(9))), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_roster a link cannot be set through the roster (no mass assignment)', 'invalid roster entry');
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), jsonb_build_array(jsonb_build_object('id', t_support.id('si_pat'), 'display_name', 'X')), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_roster an entry of another session is unknown here', 'unknown schedule entry');
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'display_name', 'X')), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_roster a made-up id is unknown too', 'unknown schedule entry');
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), jsonb_build_array(jsonb_build_object('id', t_support.id('si_jo'), 'display_name', 'X'), jsonb_build_object('id', t_support.id('si_jo'), 'display_name', 'Y')), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_roster a duplicate entry is refused', 'duplicate');
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), jsonb_build_array(jsonb_build_object('display_name', repeat('x', 201))), t_sched.rev(t_support.id('S1')))$$, '23514', 't03_roster a name is bounded text');
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), '{}', t_sched.rev(t_support.id('S1')))$$, '22023', 't03_roster the roster must be a list');
-- dropping Dana from the roster deactivates the entry, ends her access and keeps the row
select public.replace_session_instructors(t_support.id('S1'), jsonb_build_array(jsonb_build_object('id', t_support.id('si_jo'), 'display_name', 'Jo B'), jsonb_build_object('id', t_support.id('si_new'), 'display_name', 'Newcomer')), t_sched.rev(t_support.id('S1')));
select t_support.as_user(t_support.uid(10));
select t_support.eq((select count(*) from public.classes), 0::bigint, 't03_roster an entry dropped from the roster ends the account''s class access');
select t_support.as_owner();
select t_support.eq((select active from public.session_instructors where id = t_support.id('si_dana')), false, 't03_roster the dropped entry is deactivated, not deleted');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), jsonb_build_array(jsonb_build_object('id', t_support.id('si_dana'), 'display_name', 'Dana')), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_roster a removed entry cannot come back by its id', 'removed');
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(10))$$, '22023', 't03_roster nor be linked', 'cannot be linked');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select * from public.replace_session_instructors(t_support.id('S1'), '[]', t_sched.rev(t_support.id('S1')))$$, '42501', 't03_roster another session''s supervisor is denied', 'not allowed');
select t_support.as_owner();

-- ---- t03_classes: replace_classes ----------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select * from public.replace_classes(t_support.id('S1'), jsonb_build_array(jsonb_build_object('code', 'A', 'level', 'L', 'session_instructor_id', t_support.id('si_dana'), 'start_time', '10:00', 'end_time', '10:30')), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_classes an inactive entry cannot take a class', 'unknown schedule entry');
select t_support.denies($$select * from public.replace_classes(t_support.id('S1'), jsonb_build_array(jsonb_build_object('code', 'A', 'level', 'L', 'session_instructor_id', t_support.id('si_pat'), 'start_time', '10:00', 'end_time', '10:30')), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_classes an entry of another session cannot take a class', 'unknown schedule entry');
select t_support.denies($$select * from public.replace_classes(t_support.id('S1'), jsonb_build_array(jsonb_build_object('code', 'A', 'level', 'L', 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:00', 'end_time', '10:30', 'active', false)), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_classes unknown class fields are refused', 'invalid class entry');
select t_support.denies($$select * from public.replace_classes(t_support.id('S1'), jsonb_build_array(jsonb_build_object('code', 'A', 'level', 'L', 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:00', 'end_time', '10:30'), jsonb_build_object('code', 'A', 'level', 'L', 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:30', 'end_time', '11:00')), t_sched.rev(t_support.id('S1')))$$, '22023', 't03_classes a duplicate code is refused', 'duplicate');
select t_support.denies($$select * from public.replace_classes(t_support.id('S1'), jsonb_build_array(jsonb_build_object('code', 'A', 'level', 'L', 'pool_id', t_support.id('pool_lake'), 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:00', 'end_time', '10:30')), t_sched.rev(t_support.id('S1')))$$, '23503', 't03_classes a pool of another centre is refused');
select t_support.denies($$select * from public.replace_classes(t_support.id('S1'), jsonb_build_array(jsonb_build_object('code', 'A', 'level', 'L', 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:30', 'end_time', '10:00')), t_sched.rev(t_support.id('S1')))$$, '23514', 't03_classes the end time must follow the start time');
select t_support.eq((select string_agg(code || ':' || active::text, ',' order by code) from public.replace_classes(t_support.id('S1'), jsonb_build_array(
  jsonb_build_object('code', 'A', 'level', 'Swimmer 1', 'pool_id', t_support.id('pool_cedar'), 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:00', 'end_time', '10:30'),
  jsonb_build_object('code', 'D', 'level', 'Swimmer 4', 'session_instructor_id', t_support.id('si_new'), 'start_time', '11:00', 'end_time', '11:30')), t_sched.rev(t_support.id('S1')))),
  'A:true,B:false,C:false,D:true', 't03_classes upsert by code; classes missing from the list become inactive, never deleted');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select string_agg(code, ',') from public.classes), 'A', 't03_classes Jo no longer opens the deactivated class B');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select * from public.replace_classes(t_support.id('S1'), '[]', t_sched.rev(t_support.id('S1')))$$, '42501', 't03_classes another session''s supervisor is denied', 'not allowed');
select t_support.as_owner();

-- ---- t03_materialise: shifts, meetings and duties from the weekly pattern ------------------------------------------------
select t_support.eq((select count(*) from public.shifts), 2::bigint, 't03_materialise the world has two shifts: Cedar (shared by S1 and S3) and Lake');
select t_support.eq((select count(*) from public.meetings), 5::bigint, 't03_materialise five meetings (A, B, C, X, L1)');
select t_support.eq((select count(*) from public.duties where shift_id = t_support.id('sh1')), 4::bigint, 't03_materialise Cedar: Jo, Dana, Kim and one supervisor duty for Casey (both sessions share it)');
select t_support.eq((select starts_at at time zone 'UTC' from public.shifts where id = t_support.id('sh1')), '2040-01-07 14:00'::timestamp, 't03_materialise Saturday 09:00 Toronto in January is 14:00Z');
select t_support.eq((select ends_at at time zone 'UTC' from public.shifts where id = t_support.id('sh1')), '2040-01-07 17:00'::timestamp, 't03_materialise and 12:00 is 17:00Z');
select t_support.eq((select starts_at at time zone 'UTC' from public.meetings where id = t_support.id('mB')), '2040-01-07 15:30'::timestamp, 't03_materialise class B (10:30 local) starts at 15:30Z');
select t_support.eq((select lesson_date from public.meetings where id = t_support.id('mB')), '2040-01-07'::date, 't03_materialise and its lesson date is the local date');
select t_support.as_user(t_support.uid(7));
select t_support.eq(public.materialise_shifts(t_support.id('S1'), array['2040-01-07'::date, '2040-01-07'::date]), 0::integer, 't03_materialise it is idempotent: nothing new, no duplicate');
select t_support.eq((select count(*) from public.meetings) + (select count(*) from public.duties), (select count(*) from public.meetings) + (select count(*) from public.duties), 't03_materialise (self-check)');
select t_support.denies($$select public.materialise_shifts(t_support.id('S1'), array['2040-01-08'::date])$$, '22023', 't03_materialise a Sunday is not a Saturday lesson date', 'not a lesson date');
select t_support.denies($$select public.materialise_shifts(t_support.id('S1'), array['2040-04-07'::date])$$, '22023', 't03_materialise a date outside the session is refused', 'not a lesson date');
select t_support.denies($$select public.materialise_shifts(t_support.id('S1'), (select array_agg(d::date) from generate_series('2040-01-14'::date, '2060-01-14'::date, interval '7 days') d))$$, '22023', 't03_materialise at most 120 dates at a time', 'at most 120');
select t_support.eq(public.materialise_shifts(t_support.id('S1'), array['2040-01-14'::date, '2040-01-21'::date]), 2::integer, 't03_materialise two further Saturdays create two shifts');
select t_support.eq(public.materialise_shifts(t_support.id('S1'), null), 0::integer, 't03_materialise a null list creates nothing');
select t_support.as_user(t_support.uid(12));
select t_support.eq(public.materialise_shifts(t_support.id('S3'), array['2040-01-14'::date]), 0::integer, 't03_materialise the second session at the same time reuses the first one''s shift (a shift can span sessions)');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.materialise_shifts(t_support.id('S1'), array['2040-01-28'::date])$$, '42501', 't03_materialise another session''s supervisor is denied', 'not allowed');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.materialise_shifts(t_support.id('S1'), array['2040-01-28'::date])$$, '42501', 't03_materialise a linked instructor is denied', 'not allowed');
select t_support.denies($$insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id) values (t_support.id('cedar'), t_support.id('swimming'), now(), now() + interval '1 hour', t_support.uid(5))$$, '42501', 't03_materialise the shifts table has no insert grant', 'permission denied');
select t_support.as_owner();
select t_support.eq((select count(*) from public.duties d join public.shifts sh on sh.id = d.shift_id where d.role_code = 'supervisor' and sh.starts_at > '2040-01-08'), 2::bigint, 't03_materialise each new shift has one supervisor duty');

-- ---- t03_cancel: shifts and duties ------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(12));
select public.assign_session_supervisor(t_support.id('S3'), t_support.id('des4'), t_sched.rev(t_support.id('S3')));
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.cancel_shift(t_support.id('sh1'))$$, '42501', 't03_cancel a supervisor cannot cancel a shift that carries another supervisor''s session', 'not allowed');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.cancel_shift(t_support.id('sh1'))$$, '42501', 't03_cancel nor can the other one (S1 is not theirs)', 'not allowed');
select t_support.denies($$select public.cancel_duty(t_support.id('d_jo'))$$, '42501', 't03_cancel a supervisor cannot cancel a duty of another session', 'not allowed');
select t_support.as_user(t_support.uid(12));
select t_support.succeeds($$select public.assign_session_supervisor(t_support.id('S3'), t_support.id('des7'), t_sched.rev(t_support.id('S3')))$$, 't03_cancel (restore Casey as S3''s supervisor)');
select t_support.as_user(t_support.uid(7));
select t_support.succeeds($$select public.cancel_duty(t_support.id('d_dana'))$$, 't03_cancel the responsible supervisor cancels a duty of their session');
select t_support.as_owner();
select t_support.check((select cancelled_at is not null from public.duties where id = t_support.id('d_dana')), 't03_cancel the duty is cancelled, not deleted');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.cancel_shift(t_support.id('sh1'))$$, '42501', 't03_cancel the central admin has no operational access', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.succeeds($$select public.cancel_shift(t_support.id('sh1'))$$, 't03_cancel the overseeing programmer cancels the shift');
select t_support.as_owner();
select t_support.check((select cancelled_at is not null and cancelled_by_account_id = t_support.uid(2) from public.shifts where id = t_support.id('sh1')), 't03_cancel it records who cancelled');
select t_support.as_user(t_support.uid(7));
select t_support.eq(public.materialise_shifts(t_support.id('S1'), array['2040-01-07'::date]), 0::integer, 't03_cancel a cancelled shift is not recreated by materialising again');
select t_support.succeeds($$select public.cancel_shift(t_support.id('sh1'))$$, 't03_cancel cancelling again is a no-op');
select t_support.as_owner();

-- ---- t03_dst and midnight: instants come from the centre zone, never from adding 24 hours ---------------------------------------
-- Spring forward: Sunday 2040-03-11 in Toronto. 01:00 EST = 06:00Z; 04:00 EDT = 08:00Z: three local hours, two real hours.
select t_sched.reset_clock();
create temp table t_ids (k text primary key, v jsonb);
grant all on t_ids to public;
insert into t_ids select 'spring', t_sched.one_class_session(7, 'cedar', 7, '01:00', '04:00', '01:30', '03:30', 15, '2040-03-11');
select t_support.eq((select starts_at at time zone 'UTC' from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'spring')), '2040-03-11 06:00'::timestamp, 't03_dst spring forward: the shift starts at 06:00Z (01:00 EST)');
select t_support.eq((select ends_at at time zone 'UTC' from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'spring')), '2040-03-11 08:00'::timestamp, 't03_dst and ends at 08:00Z (04:00 EDT): the day is 23 hours long');
select t_support.eq((select ends_at - starts_at from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'spring')), interval '2 hours', 't03_dst three local hours are two real hours on that day');
select t_support.eq((select (starts_at at time zone 'UTC')::text || ' ' || (ends_at at time zone 'UTC')::text from public.meetings where id = (select (v ->> 'meeting')::uuid from t_ids where k = 'spring')), '2040-03-11 06:30:00 2040-03-11 07:30:00', 't03_dst the meeting 01:30 EST to 03:30 EDT is one real hour');
select t_support.eq((select lesson_date from public.meetings where id = (select (v ->> 'meeting')::uuid from t_ids where k = 'spring')), '2040-03-11'::date, 't03_dst the lesson date is the local date');
-- a wall time inside the gap (02:30 does not exist) resolves forward, deterministically
insert into t_ids select 'gap', t_sched.one_class_session(7, 'birch', 7, '02:30', '04:30', '03:45', '04:15', 9, '2040-03-11');
select t_support.eq((select starts_at at time zone 'UTC' from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'gap')), '2040-03-11 07:30'::timestamp, 't03_dst a start inside the spring gap (02:30) resolves to 03:30 EDT = 07:30Z');
-- Fall back: Sunday 2040-11-04. 00:30 EDT = 04:30Z; 03:00 EST = 08:00Z: 2.5 local hours, 3.5 real hours.
insert into t_ids select 'fall', t_sched.one_class_session(7, 'cedar', 7, '00:30', '03:00', '01:15', '02:45', 10, '2040-11-04');
select t_support.eq((select starts_at at time zone 'UTC' from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'fall')), '2040-11-04 04:30'::timestamp, 't03_dst fall back: the shift starts at 04:30Z (00:30 EDT)');
select t_support.eq((select ends_at at time zone 'UTC' from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'fall')), '2040-11-04 08:00'::timestamp, 't03_dst and ends at 08:00Z (03:00 EST)');
select t_support.eq((select ends_at - starts_at from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'fall')), interval '3 hours 30 minutes', 't03_dst the repeated hour makes the shift 3.5 real hours');
-- Midnight: a late Saturday shift and an early Sunday shift (2040-01-14 and 2040-01-15)
insert into t_ids select 'late', t_sched.one_class_session(7, 'cedar', 6, '23:00', '23:59', '23:15', '23:45', 9, '2040-01-14');
insert into t_ids select 'early', t_sched.one_class_session(7, 'birch', 7, '00:00', '01:00', '00:10', '00:50', 10, '2040-01-15');
select t_support.eq((select ends_at at time zone 'UTC' from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'late')), '2040-01-15 04:59'::timestamp, 't03_midnight a 23:59 Saturday end is 04:59Z Sunday');
select t_support.eq((select starts_at at time zone 'UTC' from public.shifts where id = (select (v ->> 'shift')::uuid from t_ids where k = 'early')), '2040-01-15 05:00'::timestamp, 't03_midnight a 00:00 Sunday start is 05:00Z');
select t_support.eq((select lesson_date from public.meetings where id = (select (v ->> 'meeting')::uuid from t_ids where k = 'early')), '2040-01-15'::date, 't03_midnight the early meeting belongs to Sunday');
select t_support.denies($$select t_sched.one_class_session(7, 'cedar', 6, '09:00', '10:00', '09:30', '10:30', 9, '2040-02-04')$$, '22023', 't03_materialise a class that runs past the session end is refused', 'outside the session times');
select t_support.as_owner();

-- ---- t03_schematics -------------------------------------------------------------------------------------------------------
select t_sched.reset_clock();
select t_support.as_user(t_support.uid(7));
select t_support.eq((select revision from public.save_schematic(t_support.id('S1'), jsonb_build_object('assignments', jsonb_build_array(jsonb_build_object('lane', 1, 'instructorId', t_support.id('si_jo')))), 0)), 1, 't03_schematics the first save has revision 1');
select t_support.eq((select revision from public.save_schematic(t_support.id('S1'), jsonb_build_object('assignments', jsonb_build_array(jsonb_build_object('lane', 2, 'instructorId', t_support.id('si_jo')))), 1)), 2, 't03_schematics each save bumps the revision');
select t_support.denies($$select public.save_schematic(t_support.id('S1'), '{}', 1)$$, '40001', 't03_schematics a stale tab cannot overwrite a newer layout', 'stale');
select t_support.denies($$select public.save_schematic(t_support.id('S2'), '{}', 0)$$, '42501', 't03_schematics another session''s supervisor is denied', 'not allowed');
select t_support.denies($$select public.save_schematic(t_support.id('S1'), jsonb_build_object('assignments', jsonb_build_array(jsonb_build_object('instructorName', 'Jo'))), 2)$$, '23514', 't03_schematics an instructor name is refused by the trigger behind the RPC', 'never names');
select t_support.denies($$select public.save_schematic(t_support.id('S1'), jsonb_build_object('assignments', jsonb_build_array(jsonb_build_object('instructorId', t_support.id('si_pat')))), 2)$$, '23514', 't03_schematics an instructor of another session is refused', 'this session');
select t_support.denies($$select public.save_schematic(t_support.id('S1'), '[]', 2)$$, '22023', 't03_schematics the layout is an object');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select revision from public.schematics), 2, 't03_schematics the linked instructor reads the layout');
select t_support.denies($$select public.save_schematic(t_support.id('S1'), '{}', 2)$$, '42501', 't03_schematics but cannot save it', 'not allowed');
select t_support.denies($$update public.schematics set data = '{}'$$, '42501', 't03_schematics nor write the table', 'permission denied');
select t_support.as_user(t_support.uid(9));
select t_support.eq((select count(*) from public.schematics), 0::bigint, 't03_schematics an account linked to nothing sees no layout');
select t_support.as_user(t_support.uid(15));
select t_support.eq((select count(*) from public.schematics), 0::bigint, 't03_schematics an instructor of another session sees none either');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.schematics), 1::bigint, 't03_schematics the overseeing programmer reads it');
select t_support.as_user(t_support.uid(14));
select t_support.eq((select count(*) from public.schematics), 0::bigint, 't03_schematics the Lake programmer does not');
select t_support.as_owner();

-- ---- t03_lesson_plans ---------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.eq((select revision from public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[{"skill":"Float","activity":"Back float","location":"Lane 2","duration":10}]', 0)), 1, 't03_lesson_plans a linked instructor saves a plan for her class');
select t_support.eq((select revision from public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[]', 1)), 2, 't03_lesson_plans each save bumps the revision');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[]', 1)$$, '40001', 't03_lesson_plans a stale tab is refused', 'stale');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cA'), '2040-01-08', '[]', 0)$$, '23514', 't03_lesson_plans the week must be a lesson date of the session', 'lesson date');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cA'), '2040-01-14', '[{"skill":"x"}]', 0)$$, '23514', 't03_lesson_plans invalid rows are refused', 'Invalid activity row');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cC'), '2040-01-07', '[]', 0)$$, '42501', 't03_lesson_plans she cannot plan Dana''s class', 'not allowed');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cX'), '2040-01-07', '[]', 0)$$, '42501', 't03_lesson_plans nor a class of another session', 'not allowed');
select t_support.eq(t_sched.deny_msg(format('select public.save_lesson_plan(%L, %L, %L, 0)', t_support.id('cC'), '2040-01-07', '[]')), t_sched.deny_msg(format('select public.save_lesson_plan(%L, %L, %L, 0)', gen_random_uuid(), '2040-01-07', '[]')),
  't03_lesson_plans an unauthorised class and a random id are refused identically');
select t_support.eq((select count(*) from public.lesson_plans), 1::bigint, 't03_lesson_plans she reads her plan');
select t_support.as_user(t_support.uid(10));
select t_support.eq((select count(*) from public.lesson_plans), 0::bigint, 't03_lesson_plans Dana does not see it');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.lesson_plans), 1::bigint, 't03_lesson_plans the responsible supervisor reads it');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[]', 2)$$, '42501', 't03_lesson_plans but cannot write it', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.lesson_plans), 0::bigint, 't03_lesson_plans an overseeing programmer has no plan access (schedules and totals only)');
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.lesson_plans), 0::bigint, 't03_lesson_plans unlinking ends the access at once');
select t_support.denies($$select public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[]', 2)$$, '42501', 't03_lesson_plans and the saving', 'not allowed');
select t_support.as_owner();
select t_support.eq((select count(*) from public.lesson_plans), 1::bigint, 't03_lesson_plans the plan stays with the class');

-- ---- t03_request_assignments ------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(12));
select t_support.succeeds($$insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (t_support.id('swimming'), t_support.id('cedar'), 'EV-1', 'Winter 2040', 'Jo', auth.uid())$$, 't03_request_assignments an overseeing programmer inserts');
select t_support.denies($$insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (t_support.id('swimming'), t_support.id('lake'), 'EV-1', 'Winter 2040', 'Jo', auth.uid())$$, '42501', 't03_request_assignments not at a centre outside the scope', 'row-level security');
select t_support.denies($$insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (t_support.id('camps'), t_support.id('cedar'), 'EV-2', 'Winter 2040', 'Jo', auth.uid())$$, '42501', 't03_request_assignments not for a program the programmer does not hold (Cedar Swimming and Birch Camps deny Cedar Camps)', 'row-level security');
select t_support.denies($$insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (t_support.id('swimming'), t_support.id('cedar'), 'EV-3', 'Winter 2040', 'Jo', t_support.uid(2))$$, '42501', 't03_request_assignments the author is the caller', 'row-level security');
select t_support.eq((select count(*) from public.request_assignments), 1::bigint, 't03_request_assignments the programmer reads it');
select t_support.eq(t_support.changed($$update public.request_assignments set instructor_label = 'Jo B'$$), 1::bigint, 't03_request_assignments and updates it');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.request_assignments), 1::bigint, 't03_request_assignments the Cedar programmer reads it as well');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.request_assignments), 1::bigint, 't03_request_assignments a supervisor responsible for a Cedar session reads it');
select t_support.eq(t_support.changed($$update public.request_assignments set instructor_label = 'X'$$), 0::bigint, 't03_request_assignments but cannot update it');
select t_support.eq(t_support.changed($$delete from public.request_assignments$$), 0::bigint, 't03_request_assignments nor delete it');
select t_support.denies($$insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (t_support.id('swimming'), t_support.id('cedar'), 'EV-9', 't', 'x', auth.uid())$$, '42501', 't03_request_assignments nor insert (a supervisor is not a programmer)', 'row-level security');
select t_support.as_user(t_support.uid(11));
select t_support.eq((select count(*) from public.request_assignments), 0::bigint, 't03_request_assignments Priya, responsible at Lake only, reads nothing of Cedar');
select t_support.as_user(t_support.uid(13));
select t_support.eq((select count(*) from public.request_assignments), 0::bigint, 't03_request_assignments a Camps programmer reads none');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.request_assignments), 0::bigint, 't03_request_assignments a linked instructor reads none');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.request_assignments), 0::bigint, 't03_request_assignments a designated supervisor responsible for nothing at Cedar reads none');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.request_assignments), 0::bigint, 't03_request_assignments the Maple programmer reads none');
select t_support.as_user(t_support.uid(1));
select t_support.eq((select count(*) from public.request_assignments), 0::bigint, 't03_request_assignments the central admin reads none');
select t_support.as_anon();
select t_support.denies($$select * from public.request_assignments$$, '42501', 't03_request_assignments anon has no privilege', 'permission denied');
select t_support.as_user(t_support.uid(12));
select t_support.eq(t_support.changed($$delete from public.request_assignments$$), 1::bigint, 't03_request_assignments the overseeing programmer may delete');
select t_support.as_owner();

-- ---- t03_vacancies -------------------------------------------------------------------------------------------------------------
select t_sched.at('2040-01-02 09:00');
select t_support.as_user(t_support.uid(12));
select t_support.eq((select string_agg(reason || ':' || n, ',' order by reason) from (select reason, count(*) n from public.list_vacancies(t_support.id('swimming'), '2040-01-01', '2040-02-01') group by reason) q),
  'instructor_unlinked:4', 't03_vacancies the unlinked Jo and the unlinked newcomer leave duties on 14 and 21 January without a holder; the cancelled shift is excluded');
select t_support.eq((select count(*) from public.list_vacancies(t_support.id('swimming'), '2040-01-01', '2040-01-10')), 0::bigint, 't03_vacancies the window limits the list');
select t_support.as_user(t_support.uid(14));
select t_support.eq((select count(*) from public.list_vacancies(t_support.id('swimming'), '2040-01-01', '2040-02-01')), 1::bigint, 't03_vacancies the Lake programmer sees only Lake: Pat has no account link');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select * from public.list_vacancies(t_support.id('swimming'), '2040-01-01', '2040-02-01')$$, '42501', 't03_vacancies a supervisor is not a programmer', 'not allowed');
select t_support.as_user(t_support.uid(13));
select t_support.denies($$select * from public.list_vacancies(t_support.id('swimming'), '2040-01-01', '2040-02-01')$$, '42501', 't03_vacancies a Camps programmer has no Swimming scope', 'not allowed');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select * from public.list_vacancies(t_support.id('swimming'), '2040-01-01', '2040-02-01')$$, '42501', 't03_vacancies the central admin has no operational access', 'not allowed');
select t_support.as_anon();
select t_support.denies($$select * from public.list_vacancies(t_support.id('swimming'), '2040-01-01', '2040-02-01')$$, '42501', 't03_vacancies anon cannot', 'permission denied');
-- a revoked designation leaves Priya's duty without an eligible holder
select t_support.as_user(t_support.uid(14));
select public.revoke_designation(t_support.id('des11'), 'citywide_revocation');
select t_support.eq((select string_agg(reason, ',' order by reason) from public.list_vacancies(t_support.id('swimming'), '2040-01-01', '2040-02-01')), 'designation_revoked,instructor_unlinked', 't03_vacancies a revoked designation flags the supervisor duty (D22)');
select t_support.as_owner();
rollback;
