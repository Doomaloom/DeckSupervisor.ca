-- Synthetic OLD database, step 4: old work that must NOT be inherited by the new system: a Team
-- with members and invites, sessions, shares, rosters, notes, reports, report cards, schematics,
-- session-instructor links, results and recovery rows. All text values carry LEGACY-... markers so
-- the rehearsal can prove none of them reaches the new database. Invented data only.
\set ON_ERROR_STOP on
insert into public.teams (id, owner_id, name) values
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'LEGACY-TEAM Marlow Aquatics');
insert into public.team_members (team_id, user_id) values
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000007');
insert into public.team_invites (id, team_id, invitee_id) values
 ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009');

-- Three sessions owned by the former programmer; Robin is a session instructor on all three.
insert into public.sessions (id, team_id, created_by, session_day, session_season, session_year, location) values
 ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'Monday', 'Fall', 2026, 'Cedar'),
 ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'Tuesday', 'Fall', 2026, 'Cedar'),
 ('20000000-0000-4000-8000-000000000003', null, '00000000-0000-4000-8000-000000000001', 'Saturday', 'Fall', 2026, 'Maple');
insert into public.session_instructors (session_id, id, name, account_id, position) values
 ('20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'LEGACY-INSTR Robin Tessier', '00000000-0000-4000-8000-000000000007', 0),
 ('20000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000002', 'LEGACY-INSTR Robin Tessier', '00000000-0000-4000-8000-000000000007', 0),
 ('20000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000003', 'LEGACY-INSTR Robin Tessier', '00000000-0000-4000-8000-000000000007', 0),
 ('20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000004', 'LEGACY-INSTR Alex Chen', '00000000-0000-4000-8000-000000000002', 1);
insert into public.instructor_assignments (session_id, id, name, account_id, instructor_id) values
 ('20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'LEGACY-INSTR Robin Tessier', '00000000-0000-4000-8000-000000000007', '50000000-0000-4000-8000-000000000001');
insert into public.instructor_classes (id, session_id, assignment_id, code, level, start_time, end_time) values
 ('60000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'LEGACY-CLASS-A', '3', '17:00', '17:30');
insert into public.instructor_plans (session_id, class_id, week, rows, updated_by) values
 ('20000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', '2026-09-14', '[{"skill":"LEGACY-PLAN skill","activity":"LEGACY-PLAN lesson","location":"Lane 1","duration":10}]', '00000000-0000-4000-8000-000000000007');

insert into public.session_shares (session_id, share_date, shared_by, shared_with, allow_roster_edits) values
 ('20000000-0000-4000-8000-000000000001', '2026-09-14', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009', true),
 ('20000000-0000-4000-8000-000000000002', '2026-09-15', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', false);
insert into public.schematics (session_id, created_by, data) values
 ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '{"label":"LEGACY-SCHEMATIC"}');
insert into public.custom_rosters (id, session_id, owner_id, day, service_name, instructor, student_hashes) values
 ('20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'Monday', 'LEGACY-ROSTER Swim Kids', 'LEGACY-INSTR Robin Tessier', array[repeat('a', 64)]);
insert into public.roster_level_edits (session_id, created_by, code, level) values
 ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'LEGACY-CLASS-A', '4');
insert into public.roster_student_level_edits (session_id, created_by, code, student_name_hash, level) values
 ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'LEGACY-CLASS-A', repeat('b', 64), '4');
insert into public.session_notes (id, session_id, created_by, note_type, text, employee_name) values
 ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'general', 'LEGACY-NOTE owner note', 'LEGACY-EMP Dana Okafor');
insert into public.session_reports (id, session_id, created_by, title, report_data) values
 ('70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'LEGACY-REPORT Fall week 1', '{"summary":"LEGACY-REPORT body"}');
insert into public.report_cards (session, day, instructor, number_of_report_cards, team_id, created_by) values
 ('Fall 2026', 'Monday', 'LEGACY-INSTR Robin Tessier', 12, '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001');
insert into public.request_assignments (event_id, term, location, instructor) values
 ('evt-1', 'Fall', 'Cedar', 'LEGACY-INSTR Priya Nair');

-- Results rows (registry, enrolment, one record, one tablet grant).
insert into public.result_datasets (session_id, dataset_id) values
 ('20000000-0000-4000-8000-000000000001', 'decksupervisor:80000000-0000-4000-8000-000000000001');
insert into public.result_courses (session_id, source_id, class_id, instructor_id, lesson_dates) values
 ('20000000-0000-4000-8000-000000000001', 'LEGACY-COURSE-1', '60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', '["2026-09-14"]');
insert into public.result_enrollments (session_id, course_id, source_id, enrollment_id) values
 ('20000000-0000-4000-8000-000000000001', 'LEGACY-COURSE-1', 'LEGACY-SWIMMER-1', '90000000-0000-4000-8000-000000000001');
insert into public.result_records (session_id, record_id, class_id, enrollment_id, revision, record) values
 ('20000000-0000-4000-8000-000000000001', 'LEGACY-REC-1', '60000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', 1, '{"skill":"LEGACY-RESULT"}');
insert into public.result_history (session_id, record_id, revision, record) values
 ('20000000-0000-4000-8000-000000000001', 'LEGACY-REC-1', 1, '{"skill":"LEGACY-RESULT"}');
insert into public.result_grants (session_id, creator_id, instructor_id, class_ids, enrollment_ids, upload_hash, read_hash, expires_at, read_expires_at) values
 ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001',
  array['60000000-0000-4000-8000-000000000001']::uuid[], array['90000000-0000-4000-8000-000000000001']::uuid[],
  repeat('c', 64), repeat('d', 64), '2099-01-01 00:00+00', '2099-01-01 00:00+00');

-- A pending recovery grant for an account.
insert into public.password_recovery_grants (id, user_id, expires_at) values
 (repeat('e', 64), '00000000-0000-4000-8000-000000000004', '2099-01-01 00:00+00');
