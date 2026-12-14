-- t03_15 shifts, meetings, duties, coverage tables, schematics, request assignments, lesson plans
-- (M5-3, migrations 0101-0103): constraints, composite keys, state-machine guards, history guards.
-- Written as the owner (the table-level locks stand on their own); the RPC paths are t03_30 onward.
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();
select t_support.mk_user(9); select t_support.mk_user(10);
select t_support.as_user(t_support.uid(2));
insert into t_support.ids values ('des4', public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), true));
select t_support.as_owner();
-- Cedar session by the Cedar programmer, Maple session by the Maple programmer, one Jo and one Dana entry.
insert into public.sessions (id, program_id, centre_id, created_by_account_id, start_date, end_date, weekday, start_time, end_time) values
  ('00000000-0000-0000-0003-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2), '2027-01-02', '2027-03-27', 6, '09:00', '12:00'),
  ('00000000-0000-0000-0003-0000000000a2', t_support.id('swimming'), t_support.id('maple'), t_support.uid(3), '2027-01-02', '2027-03-27', 6, '09:00', '12:00');
insert into public.session_instructors (id, session_id, display_name, position) values
  ('00000000-0000-0000-0005-0000000000a1', '00000000-0000-0000-0003-0000000000a1', 'Jo', 0),
  ('00000000-0000-0000-0005-0000000000a2', '00000000-0000-0000-0003-0000000000a1', 'Dana', 1),
  ('00000000-0000-0000-0005-0000000000a3', '00000000-0000-0000-0003-0000000000a2', 'Pat', 0);
insert into public.classes (id, session_id, program_id, centre_id, code, level, session_instructor_id, start_time, end_time) values
  ('00000000-0000-0000-0006-0000000000a1', '00000000-0000-0000-0003-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), 'A', 'L1', '00000000-0000-0000-0005-0000000000a1', '10:00', '10:30'),
  ('00000000-0000-0000-0006-0000000000a2', '00000000-0000-0000-0003-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), 'B', 'L1', '00000000-0000-0000-0005-0000000000a1', '10:30', '11:00'),
  ('00000000-0000-0000-0006-0000000000a3', '00000000-0000-0000-0003-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), 'C', 'L2', '00000000-0000-0000-0005-0000000000a2', '10:00', '10:30'),
  ('00000000-0000-0000-0006-0000000000a4', '00000000-0000-0000-0003-0000000000a2', t_support.id('swimming'), t_support.id('maple'), 'A', 'L1', '00000000-0000-0000-0005-0000000000a3', '10:00', '10:30');
-- 2027-01-09 is a Saturday; Toronto is UTC-5 in winter, so 09:00-12:00 local is 14:00-17:00Z.
insert into public.shifts (id, centre_id, program_id, starts_at, ends_at, created_by_account_id) values
  ('00000000-0000-0000-0007-0000000000a1', t_support.id('cedar'), t_support.id('swimming'), '2027-01-09 14:00Z', '2027-01-09 17:00Z', t_support.uid(2)),
  ('00000000-0000-0000-0007-0000000000a2', t_support.id('maple'), t_support.id('swimming'), '2027-01-09 14:00Z', '2027-01-09 17:00Z', t_support.uid(3));

-- ---- t03_shifts ---------------------------------------------------------------------------------------
select t_support.denies($$insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id) values (t_support.id('cedar'), t_support.id('swimming'), '2027-01-09 17:00Z', '2027-01-09 14:00Z', t_support.uid(2))$$, '23514', 't03_shifts a shift starts before it ends');
select t_support.denies($$insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id, cancelled_at) values (t_support.id('cedar'), t_support.id('swimming'), '2027-01-09 14:00Z', '2027-01-09 17:00Z', t_support.uid(2), now())$$, '23514', 't03_shifts a cancellation names who cancelled');
select t_support.denies($$update public.shifts set starts_at = '2027-01-09 13:00Z' where id = '00000000-0000-0000-0007-0000000000a1'$$, '42501', 't03_shifts the times of a shift never change', 'cancellation columns');
select t_support.denies($$delete from public.shifts where id = '00000000-0000-0000-0007-0000000000a1'$$, '42501', 't03_shifts a shift is never deleted', 'never deleted');
select t_support.denies($$truncate public.shifts cascade$$, '42501', 't03_shifts a shift table is never truncated', 'cannot be truncated');

-- ---- t03_meetings -------------------------------------------------------------------------------------
insert into public.meetings (id, class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at) values
  ('00000000-0000-0000-0008-0000000000a1', '00000000-0000-0000-0006-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), '00000000-0000-0000-0007-0000000000a1', '2027-01-09', '2027-01-09 15:00Z', '2027-01-09 15:30Z'),
  ('00000000-0000-0000-0008-0000000000a2', '00000000-0000-0000-0006-0000000000a2', t_support.id('swimming'), t_support.id('cedar'), '00000000-0000-0000-0007-0000000000a1', '2027-01-09', '2027-01-09 15:30Z', '2027-01-09 16:00Z'),
  ('00000000-0000-0000-0008-0000000000a3', '00000000-0000-0000-0006-0000000000a3', t_support.id('swimming'), t_support.id('cedar'), '00000000-0000-0000-0007-0000000000a1', '2027-01-09', '2027-01-09 15:00Z', '2027-01-09 15:30Z');
select t_support.eq((select count(*) from public.meetings), 3::bigint, 't03_meetings three meetings fit their shift');
select t_support.denies($$insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at) values ('00000000-0000-0000-0006-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), '00000000-0000-0000-0007-0000000000a1', '2027-01-16', '2027-01-16 15:00Z', '2027-01-16 15:30Z')$$, '23514', 't03_meetings a meeting must lie inside its shift (another day)', 'inside its shift');
select t_support.denies($$insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at) values ('00000000-0000-0000-0006-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), '00000000-0000-0000-0007-0000000000a1', '2027-01-09', '2027-01-09 16:45Z', '2027-01-09 17:15Z')$$, '23514', 't03_meetings a meeting cannot run past the end of its shift', 'inside its shift');
select t_support.denies($$insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at) values ('00000000-0000-0000-0006-0000000000a4', t_support.id('swimming'), t_support.id('maple'), '00000000-0000-0000-0007-0000000000a1', '2027-01-09', '2027-01-09 15:00Z', '2027-01-09 15:30Z')$$, '23503', 't03_meetings the class and the shift must share centre and program (Maple class, Cedar shift)');
select t_support.denies($$insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at) values ('00000000-0000-0000-0006-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), '00000000-0000-0000-0007-0000000000a1', '2027-01-09', '2027-01-09 15:00Z', '2027-01-09 15:30Z')$$, '23505', 't03_meetings one meeting per class and lesson date');
select t_support.denies($$insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at) values ('00000000-0000-0000-0006-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), '00000000-0000-0000-0007-0000000000a1', '2027-01-10', '2027-01-09 16:00Z', '2027-01-09 16:30Z')$$, '23514', 't03_meetings the lesson date is the local date in the centre zone', 'lesson date');
select t_support.denies($$update public.meetings set ends_at = '2027-01-09 15:45Z' where id = '00000000-0000-0000-0008-0000000000a1'$$, '42501', 't03_meetings a meeting never changes', 'never changed');
select t_support.denies($$delete from public.meetings where id = '00000000-0000-0000-0008-0000000000a1'$$, '42501', 't03_meetings a meeting is never deleted', 'never changed');

-- ---- t03_duties ----------------------------------------------------------------------------------------
insert into public.duties (id, shift_id, role_code, session_instructor_id, created_by_account_id) values
  ('00000000-0000-0000-0009-0000000000a1', '00000000-0000-0000-0007-0000000000a1', 'instructor', '00000000-0000-0000-0005-0000000000a1', t_support.uid(2)),
  ('00000000-0000-0000-0009-0000000000a2', '00000000-0000-0000-0007-0000000000a1', 'instructor', '00000000-0000-0000-0005-0000000000a2', t_support.uid(2));
insert into public.duties (id, shift_id, role_code, designation_id, created_by_account_id) values
  ('00000000-0000-0000-0009-0000000000a3', '00000000-0000-0000-0007-0000000000a1', 'supervisor', t_support.id('des4'), t_support.uid(2));
select t_support.eq((select count(*) from public.duties), 3::bigint, 't03_duties instructor and supervisor duties are accepted');
select t_support.denies($$insert into public.duties (shift_id, role_code, designation_id, session_instructor_id, created_by_account_id) values ('00000000-0000-0000-0007-0000000000a1', 'supervisor', t_support.id('des4'), '00000000-0000-0000-0005-0000000000a1', t_support.uid(2))$$, '23514', 't03_duties a duty has one holder kind: supervisor with an instructor entry is refused');
select t_support.denies($$insert into public.duties (shift_id, role_code, created_by_account_id) values ('00000000-0000-0000-0007-0000000000a1', 'instructor', t_support.uid(2))$$, '23514', 't03_duties an instructor duty needs a schedule entry');
select t_support.denies($$insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id) values ('00000000-0000-0000-0007-0000000000a1', 'programmer', '00000000-0000-0000-0005-0000000000a1', t_support.uid(2))$$, '23514', 't03_duties only instructor and supervisor duties exist');
select t_support.denies($$insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id) values ('00000000-0000-0000-0007-0000000000a1', 'instructor', '00000000-0000-0000-0005-0000000000a1', t_support.uid(2))$$, '23505', 't03_duties one active duty per schedule entry and shift');
select t_support.denies($$insert into public.duties (shift_id, role_code, designation_id, created_by_account_id) values ('00000000-0000-0000-0007-0000000000a1', 'supervisor', t_support.id('des4'), t_support.uid(2))$$, '23505', 't03_duties one active supervisor duty per designation and shift');
select t_support.denies($$insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id) values ('00000000-0000-0000-0007-0000000000a1', 'instructor', '00000000-0000-0000-0005-0000000000a3', t_support.uid(2))$$, '23514', 't03_duties the schedule entry must belong to the centre and program of the shift (Maple entry, Cedar shift)', 'does not belong');
select t_support.denies($$update public.duties set shift_id = '00000000-0000-0000-0007-0000000000a2' where id = '00000000-0000-0000-0009-0000000000a1'$$, '42501', 't03_duties a duty never moves to another shift', 'cancellation');
update public.duties set cancelled_at = now() where id = '00000000-0000-0000-0009-0000000000a2';
select t_support.denies($$update public.duties set cancelled_at = null where id = '00000000-0000-0000-0009-0000000000a2'$$, '42501', 't03_duties a cancelled duty stays cancelled', 'stays cancelled');
select t_support.succeeds($$insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id) values ('00000000-0000-0000-0007-0000000000a1', 'instructor', '00000000-0000-0000-0005-0000000000a2', t_support.uid(2))$$, 't03_duties a cancelled duty no longer blocks a new one');
select t_support.denies($$delete from public.duties where id = '00000000-0000-0000-0009-0000000000a1'$$, '42501', 't03_duties a duty is never deleted', 'never deleted');
-- M5-6: the handoff invalidation triggers are deferred constraint triggers; events queued by the setup above would make TRUNCATE fail with 55006, so they run now
set constraints all immediate;
select t_support.denies($$truncate public.duties cascade$$, '42501', 't03_duties duties are never truncated', 'cannot be truncated');

-- ---- t03_coverage_requests ------------------------------------------------------------------------------
insert into public.coverage_requests (id, duty_id, arranger_account_id, substitute_account_id, created_by_account_id, time_zone, shift_starts_at, shift_ends_at, expires_at) values
  ('00000000-0000-0000-000a-0000000000a1', '00000000-0000-0000-0009-0000000000a1', t_support.uid(5), t_support.uid(9), t_support.uid(5), 'America/Toronto', '2027-01-09 14:00Z', '2027-01-09 17:00Z', '2027-01-09 17:00Z');
select t_support.eq((select status || version from public.coverage_requests), 'pending1', 't03_coverage_requests a request starts pending at version 1');
select t_support.denies($$insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, time_zone, shift_starts_at, shift_ends_at, expires_at) values ('00000000-0000-0000-0009-0000000000a1', t_support.uid(5), t_support.uid(5), t_support.uid(5), 'America/Toronto', '2027-01-09 14:00Z', '2027-01-09 17:00Z', '2027-01-09 17:00Z')$$, '23514', 't03_coverage_requests the arranger cannot be the substitute');
select t_support.denies($$insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, time_zone, shift_starts_at, shift_ends_at, expires_at) values ('00000000-0000-0000-0009-0000000000a1', t_support.uid(5), t_support.uid(9), t_support.uid(5), 'America/Toronto', '2027-01-09 14:00Z', '2027-01-09 17:00Z', '2027-01-09 17:00:01Z')$$, '23514', 't03_coverage_requests an offer expires no later than the shift ends');
select t_support.denies($$insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, time_zone, shift_starts_at, shift_ends_at, expires_at, status) values ('00000000-0000-0000-0009-0000000000a1', t_support.uid(5), t_support.uid(9), t_support.uid(5), 'America/Toronto', '2027-01-09 14:00Z', '2027-01-09 17:00Z', '2027-01-09 17:00Z', 'accepted')$$, '23514', 't03_coverage_requests an accepted request carries its window');
select t_support.denies($$insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, time_zone, shift_starts_at, shift_ends_at, expires_at, status) values ('00000000-0000-0000-0009-0000000000a1', t_support.uid(5), t_support.uid(9), t_support.uid(5), 'America/Toronto', '2027-01-09 14:00Z', '2027-01-09 17:00Z', '2027-01-09 17:00Z', 'maybe')$$, '23514', 't03_coverage_requests status is one of the seven values');
select t_support.denies($$insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, time_zone, shift_starts_at, shift_ends_at, expires_at, accepted_at, access_start, access_end) values ('00000000-0000-0000-0009-0000000000a1', t_support.uid(5), t_support.uid(9), t_support.uid(5), 'America/Toronto', '2027-01-09 14:00Z', '2027-01-09 17:00Z', '2027-01-09 17:00Z', now(), '2027-01-09 17:30Z', '2027-01-09 13:30Z')$$, '23514', 't03_coverage_requests the access window ends after it starts');
-- state machine
select t_support.denies($$update public.coverage_requests set status = 'accepted' where id = '00000000-0000-0000-000a-0000000000a1'$$, '40001', 't03_coverage_guard a change must carry the next version', 'next version');
select t_support.denies($$update public.coverage_requests set status = 'replaced', version = 2 where id = '00000000-0000-0000-000a-0000000000a1'$$, '55000', 't03_coverage_guard a pending request cannot become replaced', 'cannot go from');
select t_support.denies($$update public.coverage_requests set status = 'accepted', version = 2 where id = '00000000-0000-0000-000a-0000000000a1'$$, '23514', 't03_coverage_guard an acceptance must carry its window', 'window');
select t_support.denies($$update public.coverage_requests set substitute_account_id = t_support.uid(10), version = 2 where id = '00000000-0000-0000-000a-0000000000a1'$$, '42501', 't03_coverage_guard who was asked never changes', 'identity');
select t_support.denies($$update public.coverage_requests set expires_at = '2027-01-09 16:00Z', version = 2 where id = '00000000-0000-0000-000a-0000000000a1'$$, '42501', 't03_coverage_guard the expiry never changes', 'identity');
select t_support.denies($$delete from public.coverage_requests where id = '00000000-0000-0000-000a-0000000000a1'$$, '42501', 't03_coverage_guard a request is never deleted', 'never deleted');
select t_support.denies($$truncate public.coverage_requests cascade$$, '42501', 't03_coverage_guard requests are never truncated', 'cannot be truncated');
-- coverage_meetings
select t_support.denies($$insert into public.coverage_meetings (request_id, duty_id, meeting_id, holds) values ('00000000-0000-0000-000a-0000000000a1', '00000000-0000-0000-0009-0000000000a1', '00000000-0000-0000-0008-0000000000a1', true)$$, '23514', 't03_coverage_meetings a covered meeting starts without holding', 'without holding');
select t_support.denies($$insert into public.coverage_meetings (request_id, duty_id, meeting_id) values ('00000000-0000-0000-000a-0000000000a1', '00000000-0000-0000-0009-0000000000a1', '00000000-0000-0000-0008-0000000000a3')$$, '23514', 't03_coverage_meetings a meeting of another instructor''s class is not part of the duty (neighbouring class)', 'not part of this duty');
insert into public.coverage_meetings (request_id, duty_id, meeting_id) values
  ('00000000-0000-0000-000a-0000000000a1', '00000000-0000-0000-0009-0000000000a1', '00000000-0000-0000-0008-0000000000a1'),
  ('00000000-0000-0000-000a-0000000000a1', '00000000-0000-0000-0009-0000000000a1', '00000000-0000-0000-0008-0000000000a2');
select t_support.eq((select count(*) from public.coverage_meetings), 2::bigint, 't03_coverage_meetings both of Jo''s classes can be covered');
alter table public.coverage_meetings disable trigger user;
select t_support.denies($$insert into public.coverage_meetings (request_id, duty_id, meeting_id) values ('00000000-0000-0000-000a-0000000000a1', '00000000-0000-0000-0009-0000000000a3', '00000000-0000-0000-0008-0000000000a3')$$, '23503', 't03_coverage_meetings the request and duty must agree (composite key, guards off)');
alter table public.coverage_meetings enable trigger user;
select t_support.denies($$insert into public.coverage_meetings (request_id, duty_id, meeting_id) values ('00000000-0000-0000-000a-0000000000a1', '00000000-0000-0000-0009-0000000000a3', '00000000-0000-0000-0008-0000000000a3')$$, '23514', 't03_coverage_meetings a meeting of another duty cannot be added', 'not part of this duty');
select t_support.denies($$update public.coverage_meetings set holds = true$$, '55000', 't03_coverage_meetings a pending request cannot hold a meeting', 'accepted');
select t_support.denies($$update public.coverage_meetings set meeting_id = '00000000-0000-0000-0008-0000000000a3' where meeting_id = '00000000-0000-0000-0008-0000000000a1'$$, '42501', 't03_coverage_meetings only holds changes', 'only holds');
select t_support.denies($$delete from public.coverage_meetings$$, '42501', 't03_coverage_meetings a covered meeting is never deleted', 'never deleted');
-- accept it by hand: the guard lets the request hold, the unique index lets only one holder per duty and meeting
update public.coverage_requests set status = 'accepted', version = 2, accepted_at = '2027-01-09 14:10Z', access_start = '2027-01-09 14:10Z', access_end = '2027-01-09 17:30Z' where id = '00000000-0000-0000-000a-0000000000a1';
update public.coverage_meetings set holds = true;
select t_support.denies($$update public.coverage_requests set status = 'cancelled', access_end = '2027-01-09 20:00Z', version = 3 where id = '00000000-0000-0000-000a-0000000000a1'$$, '42501', 't03_coverage_guard the access window is set once, at acceptance', 'set once');
insert into public.coverage_requests (id, duty_id, arranger_account_id, substitute_account_id, created_by_account_id, time_zone, shift_starts_at, shift_ends_at, expires_at, status, version, accepted_at, access_start, access_end) values
  ('00000000-0000-0000-000a-0000000000a2', '00000000-0000-0000-0009-0000000000a1', t_support.uid(5), t_support.uid(10), t_support.uid(5), 'America/Toronto', '2027-01-09 14:00Z', '2027-01-09 17:00Z', '2027-01-09 17:00Z', 'accepted', 2, now(), '2027-01-09 14:10Z', '2027-01-09 17:30Z');
insert into public.coverage_meetings (request_id, duty_id, meeting_id) values ('00000000-0000-0000-000a-0000000000a2', '00000000-0000-0000-0009-0000000000a1', '00000000-0000-0000-0008-0000000000a1');
select t_support.denies($$update public.coverage_meetings set holds = true where request_id = '00000000-0000-0000-000a-0000000000a2'$$, '23505', 't03_coverage_meetings the exclusion: two accepted requests cannot hold one meeting of a duty', 'coverage_meetings_one_holder');
update public.coverage_requests set status = 'revoked', version = 3, ended_at = now() where id = '00000000-0000-0000-000a-0000000000a1';
select t_support.denies($$update public.coverage_requests set status = 'accepted', version = 4 where id = '00000000-0000-0000-000a-0000000000a1'$$, '55000', 't03_coverage_guard a revoked request is final', 'cannot go from');
-- coverage_events
insert into public.coverage_events (request_id, version, action, actor_account_id, actor_capacity) values ('00000000-0000-0000-000a-0000000000a1', 1, 'offered', t_support.uid(5), 'arranger');
select t_support.denies($$update public.coverage_events set action = 'accepted'$$, '42501', 't03_coverage_events history rows never change', 'append-only');
select t_support.denies($$delete from public.coverage_events$$, '42501', 't03_coverage_events history rows are never deleted', 'append-only');
select t_support.denies($$truncate public.coverage_events$$, '42501', 't03_coverage_events history is never truncated', 'append-only');
select t_support.denies($$insert into public.coverage_events (request_id, version, action, actor_capacity) values ('00000000-0000-0000-000a-0000000000a1', 2, 'invented', 'system')$$, '23514', 't03_coverage_events the action vocabulary is closed');
select t_support.denies($$insert into public.coverage_events (request_id, version, action, actor_capacity) values ('00000000-0000-0000-000a-0000000000a1', 2, 'accepted', 'robot')$$, '23514', 't03_coverage_events the capacity vocabulary is closed');
select t_support.denies($$insert into public.coverage_events (request_id, version, action, actor_capacity) values (gen_random_uuid(), 2, 'accepted', 'system')$$, '23503', 't03_coverage_events an event belongs to a request');

-- ---- t03_schematics: an allow-list of keys and value shapes ----------------------------------------------
insert into public.schematics (session_id, data, updated_by_account_id) values
  ('00000000-0000-0000-0003-0000000000a1', '{"version":1,"cover":true,"assignments":[{"instructorId":"00000000-0000-0000-0005-0000000000a1","lane":1,"order":0}],"spaces":[{"id":"7b0d3c1e-4f5a-4a6b-8c7d-9e0f1a2b3c4d","kind":"lane","x":0,"y":10.5,"w":25,"h":2,"instructorId":"00000000-0000-0000-0005-0000000000a1"}]}', t_support.uid(2));
select t_support.eq((select count(*) from public.schematics), 1::bigint, 't03_schematics a layout of fixed keys, ids and numbers is accepted');
select t_support.denies($$update public.schematics set data = '{"lanes":[]}'$$, '23514', 't03_schematics an unknown root key is refused', 'never names');
select t_support.denies($$update public.schematics set data = '{"assignments":[{"instructorName":"Jo"}]}'$$, '23514', 't03_schematics a name key is refused', 'never names');
select t_support.denies($$update public.schematics set data = '{"assignments":[{"label":"Jo B"}]}'$$, '23514', 't03_schematics a free-text label under ANY other key is refused too (allow-list, not deny-list)', 'never names');
select t_support.denies($$update public.schematics set data = '{"spaces":[{"id":"x","note":"Jo is here"}]}'$$, '23514', 't03_schematics a note key in a space is refused', 'never names');
select t_support.denies($$update public.schematics set data = '{"spaces":[{"id":"Jo Smith"}]}'$$, '23514', 't03_schematics a space id is a machine token: spaces are refused', 'never names');
select t_support.denies($$update public.schematics set data = '{"spaces":[{"id":"jo@example.test"}]}'$$, '23514', 't03_schematics an email-shaped token is refused', 'never names');
select t_support.denies($$update public.schematics set data = '{"spaces":[{"kind":"Jo"}]}'$$, '23514', 't03_schematics kind is an enumeration', 'never names');
select t_support.denies($$update public.schematics set data = '{"spaces":[{"x":"Jo"}]}'$$, '23514', 't03_schematics a coordinate is a number', 'never names');
select t_support.denies($$update public.schematics set data = '{"spaces":[{"x":99999}]}'$$, '23514', 't03_schematics a coordinate is bounded', 'never names');
select t_support.denies($$update public.schematics set data = '{"assignments":[{"instructorId":"Jo"}]}'$$, '23514', 't03_schematics an instructor reference must be an id, not a name', 'this session');
select t_support.denies($$update public.schematics set data = '{"assignments":[{"instructorId":"00000000-0000-0000-0005-0000000000a3"}]}'$$, '23514', 't03_schematics an instructor of another session is refused', 'this session');
select t_support.denies($$update public.schematics set data = '{"assignments":[{"classIds":["00000000-0000-0000-0005-0000000000a1"]}]}'$$, '23514', 't03_schematics a class reference must be a class of this session', 'this session');
select t_support.denies($$update public.schematics set data = '{"version":2}'$$, '23514', 't03_schematics only version 1 exists', 'never names');
select t_support.denies($$update public.schematics set data = '{"cover":"yes"}'$$, '23514', 't03_schematics cover is a boolean', 'never names');
select t_support.denies($$update public.schematics set data = '[]'$$, '23514', 't03_schematics the layout is an object');
select t_support.denies($$update public.schematics set data = jsonb_build_object('assignments', (select jsonb_agg('{}'::jsonb) from generate_series(1, 201)))$$, '23514', 't03_schematics at most 200 assignments', 'never names');
select t_support.denies($$update public.schematics set data = jsonb_build_object('pad', repeat('x', 1100000))$$, '23514', 't03_schematics the layout is bounded to 1 MiB');
select t_support.denies($$truncate public.schematics$$, '42501', 't03_schematics a layout table is never wiped by truncate', 'cannot be truncated');
select t_support.denies($$truncate public.lesson_plans$$, '42501', 't03_lesson_plans plans are never wiped by truncate', 'cannot be truncated');
select t_support.denies($$truncate public.request_assignments$$, '42501', 't03_request_assignments assignments are never wiped by truncate', 'cannot be truncated');

-- ---- t03_request_assignments ----------------------------------------------------------------------------
insert into public.request_assignments (id, program_id, centre_id, event_id, term, instructor_label, created_by_account_id)
  values ('00000000-0000-0000-000b-0000000000a1', t_support.id('swimming'), t_support.id('cedar'), 'EV-1', 'Winter 2027', 'Jo', t_support.uid(2));
select t_support.denies($$insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (t_support.id('swimming'), t_support.id('cedar'), 'EV-1', 'Winter 2027', 'Dana', t_support.uid(2))$$, '23505', 't03_request_assignments one row per program, centre, term and event');
select t_support.succeeds($$insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (t_support.id('swimming'), t_support.id('maple'), 'EV-1', 'Winter 2027', 'Dana', t_support.uid(3))$$, 't03_request_assignments the same event at another centre is separate');
select t_support.denies($$update public.request_assignments set centre_id = t_support.id('maple') where id = '00000000-0000-0000-000b-0000000000a1'$$, '42501', 't03_request_assignments a row never moves to another centre', 'never change');
select t_support.denies($$update public.request_assignments set created_by_account_id = t_support.uid(3) where id = '00000000-0000-0000-000b-0000000000a1'$$, '42501', 't03_request_assignments the author never changes', 'never change');
select t_support.succeeds($$update public.request_assignments set instructor_label = 'Jo B' where id = '00000000-0000-0000-000b-0000000000a1'$$, 't03_request_assignments the label may change');

-- ---- t03_lesson_plans -----------------------------------------------------------------------------------
insert into public.lesson_plans (session_id, class_id, week, rows, updated_by_account_id) values
  ('00000000-0000-0000-0003-0000000000a1', '00000000-0000-0000-0006-0000000000a1', '2027-01-09',
   '[{"skill":"Float","activity":"Back float","location":"Lane 2","duration":10}]', t_support.uid(5));
select t_support.eq((select count(*) from public.lesson_plans), 1::bigint, 't03_lesson_plans a plan for a lesson date of the session is accepted');
select t_support.denies($$insert into public.lesson_plans (session_id, class_id, week, rows, updated_by_account_id) values ('00000000-0000-0000-0003-0000000000a1', '00000000-0000-0000-0006-0000000000a1', '2027-01-10', '[]', t_support.uid(5))$$, '23514', 't03_lesson_plans the week must be a Saturday of the session', 'lesson date');
select t_support.denies($$insert into public.lesson_plans (session_id, class_id, week, rows, updated_by_account_id) values ('00000000-0000-0000-0003-0000000000a1', '00000000-0000-0000-0006-0000000000a1', '2026-12-26', '[]', t_support.uid(5))$$, '23514', 't03_lesson_plans the week must lie inside the session dates', 'lesson date');
select t_support.denies($$insert into public.lesson_plans (session_id, class_id, week, rows, updated_by_account_id) values ('00000000-0000-0000-0003-0000000000a1', '00000000-0000-0000-0006-0000000000a4', '2027-01-16', '[]', t_support.uid(5))$$, '23503', 't03_lesson_plans the class must belong to the session');
select t_support.denies($$update public.lesson_plans set rows = '{"a":1}'$$, '23514', 't03_lesson_plans rows are an array');
select t_support.denies($$update public.lesson_plans set rows = '[{"skill":"x","activity":"y","location":"Lane 2","duration":10,"extra":1}]'$$, '23514', 't03_lesson_plans unknown row fields are refused', 'Invalid activity row');
select t_support.denies($$update public.lesson_plans set rows = '[{"skill":"x","activity":"y","location":"The roof","duration":10}]'$$, '23514', 't03_lesson_plans the location is a pool place', 'Invalid activity row');
select t_support.denies($$update public.lesson_plans set rows = '[{"skill":"x","activity":"y","location":"Lane 2","duration":241}]'$$, '23514', 't03_lesson_plans the duration is 1 to 240', 'Invalid activity row');
select t_support.denies($$update public.lesson_plans set rows = (select jsonb_agg('{"skill":"x","activity":"y","location":"Lane 2","duration":5}'::jsonb) from generate_series(1, 201))$$, '23514', 't03_lesson_plans at most 200 rows', 'Too many');
select t_support.succeeds($$update public.lesson_plans set rows = '[{"skill":"x","activity":"y","location":"Lane 2","duration":5,"workout":{"version":1,"title":"Sprint","sections":{"warmUp":[{"repetitions":2,"distance":25,"activity":"kick","notes":""}],"mainSet":[{"repetitions":4,"distance":50,"activity":"free","notes":"","timing":{"kind":"rest","seconds":20}}],"coolDown":[{"repetitions":1,"distance":25,"activity":"easy","notes":""}]}}}]'$$, 't03_lesson_plans a valid workout is accepted');
select t_support.denies($$update public.lesson_plans set rows = '[{"skill":"x","activity":"y","location":"Lane 2","duration":5,"workout":{"version":1,"title":"Sprint","sections":{"warmUp":[],"mainSet":[],"coolDown":[]}}}]'$$, '23514', 't03_lesson_plans an empty workout section is refused', 'Invalid activity row');
select t_support.denies($$update public.lesson_plans set rows = (select jsonb_build_array(jsonb_build_object('skill', repeat('x', 262144), 'activity', 'y', 'location', 'Lane 2', 'duration', 5)))$$, 'any', 't03_lesson_plans the rows are bounded in size');
select t_support.as_owner();
rollback;
