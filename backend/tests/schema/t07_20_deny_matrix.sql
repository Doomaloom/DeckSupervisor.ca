-- t07_20 cross-scope deny matrix (M5-7): table-driven matrix over 100% of public tables in
-- app_private.matrix_manifest (fails if any table is omitted), testing SELECT/INSERT/UPDATE/DELETE
-- across anon and all 9 authenticated personas with request.jwt.claims.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/personas.sql

select t_personas.world();

-- Move clock to 2040-01-07 10:00 Toronto so accepted_substitute (9) is inside the active shift window.
select t_sched.at('2040-01-07 10:00');
select t_sl.freeze(true);

-- ---- 1. Matrix coverage table: every table in app_private.matrix_manifest MUST appear here ------
create temp table t_matrix_spec (
  table_name text primary key,
  select_mode text not null check (select_mode in ('closed', 'open_ref', 'self_only', 'scoped')),
  write_mode  text not null check (write_mode in ('none', 'profiles', 'teams', 'team_centres', 'team_members', 'request_assignments')),
  probe_col   text not null
);
grant all on t_matrix_spec to public;

insert into t_matrix_spec (table_name, select_mode, write_mode, probe_col) values
  -- 0001-0099
  ('app_meta',                     'open_ref',  'none', 'key'),
  ('roles',                        'open_ref',  'none', 'code'),
  ('programs',                     'open_ref',  'none', 'id'),
  ('program_roles',                'open_ref',  'none', 'program_id'),
  ('centres',                      'open_ref',  'none', 'id'),
  ('centre_pools',                 'open_ref',  'none', 'id'),
  ('families',                     'open_ref',  'none', 'id'),
  ('family_centres',               'open_ref',  'none', 'id'),
  ('profiles',                     'self_only', 'profiles', 'id'),
  ('account_roles',                'self_only', 'none', 'id'),
  ('identity_import_runs',         'closed',    'none', 'id'),
  ('staff',                        'scoped',    'none', 'id'),
  ('staff_identity_links',         'scoped',    'none', 'id'),
  ('staff_identity_link_holds',    'scoped',    'none', 'id'),
  ('staff_regular_lists',          'scoped',    'none', 'id'),
  ('staff_roles',                  'scoped',    'none', 'id'),
  ('management_scopes',            'scoped',    'none', 'id'),
  ('supervisor_designations',      'scoped',    'none', 'staff_role_id'),
  ('admin_setup',                  'closed',    'none', 'id'),
  ('audit_events',                 'scoped',    'none', 'action'),
  ('teams',                        'scoped',    'teams', 'id'),
  ('team_centres',                 'scoped',    'team_centres', 'team_id'),
  ('team_members',                 'scoped',    'team_members', 'team_id'),
  ('team_invites',                 'scoped',    'none', 'id'),
  ('password_recovery_grants',     'scoped',    'none', 'id'),
  -- 0100-0199
  ('sessions',                     'scoped',    'none', 'id'),
  ('session_instructors',          'scoped',    'none', 'id'),
  ('classes',                      'scoped',    'none', 'id'),
  ('shifts',                       'scoped',    'none', 'id'),
  ('meetings',                     'scoped',    'none', 'id'),
  ('duties',                       'scoped',    'none', 'id'),
  ('coverage_requests',            'scoped',    'none', 'id'),
  ('coverage_meetings',            'scoped',    'none', 'request_id'),
  ('coverage_events',              'scoped',    'none', 'action'),
  ('schematics',                   'scoped',    'none', 'session_id'),
  ('request_assignments',          'scoped',    'request_assignments', 'id'),
  ('lesson_plans',                 'scoped',    'none', 'session_id'),
  -- 0200-0299
  ('curriculum_versions',          'open_ref',  'none', 'id'),
  ('curriculum_skills',            'open_ref',  'none', 'curriculum_version_id'),
  ('report_card_forms',            'open_ref',  'none', 'id'),
  ('report_card_form_maps',        'open_ref',  'none', 'form_id'),
  ('report_templates',             'scoped',    'none', 'id'),
  ('report_template_drafts',       'scoped',    'none', 'template_id'),
  ('report_template_versions',     'scoped',    'none', 'template_id'),
  ('report_submissions',           'scoped',    'none', 'id'),
  ('report_card_count_sets',       'scoped',    'none', 'session_id'),
  ('report_card_counts',           'scoped',    'none', 'session_id'),
  ('enrolments',                   'scoped',    'none', 'id'),
  ('enrolment_aliases',            'closed',    'none', 'class_id'),
  ('custom_roster_groups',         'scoped',    'none', 'id'),
  ('custom_roster_group_classes',  'scoped',    'none', 'group_id'),
  ('custom_roster_members',        'scoped',    'none', 'group_id'),
  ('roster_class_level_edits',     'scoped',    'none', 'class_id'),
  ('roster_enrolment_level_edits', 'scoped',    'none', 'enrolment_id'),
  ('print_baselines',              'scoped',    'none', 'class_id'),
  ('print_updates',                'scoped',    'none', 'class_id'),
  ('session_notes',                'scoped',    'none', 'id'),
  -- 0300-0399
  ('result_datasets',              'closed',    'none', 'session_id'),
  ('result_courses',               'closed',    'none', 'session_id'),
  ('result_enrollments',           'closed',    'none', 'session_id'),
  ('result_aliases',               'closed',    'none', 'session_id'),
  ('result_grants',                'closed',    'none', 'id'),
  ('result_records',               'closed',    'none', 'session_id'),
  ('result_history',               'closed',    'none', 'session_id'),
  ('result_operations',            'closed',    'none', 'session_id'),
  ('result_conflicts',             'closed',    'none', 'id'),
  ('result_curriculum',            'closed',    'none', 'version'),
  -- 0400-0499
  ('workspace_keys',               'closed',    'none', 'id'),
  ('handoffs',                     'scoped',    'none', 'id'),
  ('handoff_classes',              'scoped',    'none', 'handoff_id'),
  ('handoff_keys',                 'closed',    'none', 'handoff_id'),
  ('handoff_content',              'closed',    'none', 'handoff_id'),
  ('handoff_events',               'scoped',    'none', 'action');

-- Fail immediately if any manifest table is omitted or mismatched
select t_support.eq(
  (select count(*) from app_private.matrix_manifest m left join t_matrix_spec s on s.table_name = m.table_name where s.table_name is null)
  + (select count(*) from t_matrix_spec s left join app_private.matrix_manifest m on m.table_name = s.table_name where m.table_name is null)
  + (select count(*) from app_private.matrix_manifest m join t_matrix_spec s on s.table_name = m.table_name where m.has_select_policy <> (s.select_mode <> 'closed')),
  0::bigint,
  't07_matrix t_matrix_spec matches 100% of app_private.matrix_manifest tables and select flags'
);

-- ---- 2. ANON: zero SELECT/INSERT/UPDATE/DELETE on every manifest table -------------------------
select t_support.as_anon();
select t_support.denies(format('select %I from public.%I limit 1', s.probe_col, s.table_name), '42501', 't07_matrix anon SELECT denied on ' || s.table_name, 'permission denied')
  from t_matrix_spec s order by s.table_name;
select t_support.denies(format('insert into public.%I default values', s.table_name), '42501', 't07_matrix anon INSERT denied on ' || s.table_name, 'permission denied')
  from t_matrix_spec s order by s.table_name;
select t_support.denies(format('update public.%I set %I = %I', s.table_name, s.probe_col, s.probe_col), '42501', 't07_matrix anon UPDATE denied on ' || s.table_name, 'permission denied')
  from t_matrix_spec s order by s.table_name;
select t_support.denies(format('delete from public.%I', s.table_name), '42501', 't07_matrix anon DELETE denied on ' || s.table_name, 'permission denied')
  from t_matrix_spec s order by s.table_name;
select t_support.denies($$select * from public.session_public_fields$$, '42501', 't07_matrix anon SELECT denied on session_public_fields', 'permission denied');
select t_support.denies($$select * from public.coverage_history$$, '42501', 't07_matrix anon SELECT denied on coverage_history', 'permission denied');
select t_support.as_owner();

-- ---- 3. AUTHENTICATED: closed tables and read-only write denials across all 9 personas ---------
do $$
declare
  v_personas integer[] := array[17, 5, 16, 7, 2, 13, 1, 9, 18];
  v_p integer;
  r record;
begin
  foreach v_p in array v_personas loop
    perform t_support.as_user(t_support.uid(v_p));

    -- Closed tables: SELECT, INSERT, UPDATE, DELETE all fail with permission denied
    for r in
      select s.table_name, s.probe_col
      from t_matrix_spec s
      where s.select_mode = 'closed'
      order by s.table_name
    loop
      perform t_support.denies(format('select %I from public.%I limit 1', r.probe_col, r.table_name),
        '42501', format('t07_matrix p%s closed SELECT denied on %s', v_p, r.table_name), 'permission denied');
    end loop;

    -- Non-writable tables: INSERT, UPDATE, DELETE all fail with permission denied
    for r in
      select s.table_name, s.probe_col
      from t_matrix_spec s
      where s.write_mode = 'none'
      order by s.table_name
    loop
      perform t_support.denies(format('insert into public.%I default values', r.table_name),
        '42501', format('t07_matrix p%s INSERT denied on %s', v_p, r.table_name), 'permission denied');
      perform t_support.denies(format('update public.%I set %I = %I', r.table_name, r.probe_col, r.probe_col),
        '42501', format('t07_matrix p%s UPDATE denied on %s', v_p, r.table_name), 'permission denied');
      perform t_support.denies(format('delete from public.%I', r.table_name),
        '42501', format('t07_matrix p%s DELETE denied on %s', v_p, r.table_name), 'permission denied');
    end loop;

    -- Column-restricted tables refuse select *
    perform t_support.denies('select * from public.staff', '42501', format('t07_matrix p%s staff select * denied', v_p), 'permission denied');
    perform t_support.denies('select * from public.handoffs', '42501', format('t07_matrix p%s handoffs select * denied', v_p), 'permission denied');
  end loop;
  perform t_support.as_owner();
end
$$;

-- ---- 4. Narrow-write tables: cross-scope & unauthorized write denials --------------------------
do $$
declare
  v_p integer;
begin
  -- profiles: INSERT/DELETE/email UPDATE denied; cross-account UPDATE affects 0 rows
  foreach v_p in array array[17, 5, 16, 7, 2, 13, 1, 9, 18] loop
    perform t_support.as_user(t_support.uid(v_p));
    perform t_support.denies('insert into public.profiles default values', '42501', format('t07_matrix p%s profiles INSERT denied', v_p), 'permission denied');
    perform t_support.denies('delete from public.profiles', '42501', format('t07_matrix p%s profiles DELETE denied', v_p), 'permission denied');
    perform t_support.denies('update public.profiles set email = ''x@example.test''', '42501', format('t07_matrix p%s profiles email UPDATE denied', v_p), 'permission denied');
    perform t_support.eq(t_support.changed(format('update public.profiles set first_name = ''X'' where id <> %L', t_support.uid(v_p))),
      0::bigint, format('t07_matrix p%s cannot update other profiles', v_p));
  end loop;

  -- teams / team_centres / team_members: outsiders cannot insert/update/delete Cedar Team
  foreach v_p in array array[17, 5, 16, 7, 13, 1, 9, 18] loop
    perform t_support.as_user(t_support.uid(v_p));
    if v_p <> 13 then
      perform t_support.denies(
        format('insert into public.teams (owner_account_id, program_id, name) values (%L, %L, ''Rogue'')', t_support.uid(v_p), t_support.id('swimming')),
        '42501', format('t07_matrix p%s cannot insert swimming team', v_p));
    else
      -- Camps programmer (13) cannot insert a Swimming team either
      perform t_support.denies(
        format('insert into public.teams (owner_account_id, program_id, name) values (%L, %L, ''CrossProg'')', t_support.uid(v_p), t_support.id('swimming')),
        '42501', 't07_matrix p13 Camps programmer cannot insert swimming team');
    end if;
    perform t_support.eq(t_support.changed(format('update public.teams set name = ''Hijack'' where id = %L', t_support.id('team_cedar'))),
      0::bigint, format('t07_matrix p%s cannot update Cedar Team', v_p));
    perform t_support.denies(
      format('insert into public.team_centres (team_id, centre_id) values (%L, %L)', t_support.id('team_cedar'), t_support.id('maple')),
      '42501', format('t07_matrix p%s cannot insert into Cedar team_centres', v_p));
    perform t_support.eq(t_support.changed(format('delete from public.team_centres where team_id = %L', t_support.id('team_cedar'))),
      0::bigint, format('t07_matrix p%s cannot delete Cedar team_centres', v_p));
  end loop;
  -- Team member (16) cannot remove another member, nor insert team_members directly
  perform t_support.as_user(t_support.uid(16));
  perform t_support.denies('insert into public.team_members default values', '42501', 't07_matrix p16 team_members INSERT denied', 'permission denied');
  perform t_support.denies('delete from public.teams', '42501', 't07_matrix p16 teams DELETE denied', 'permission denied');

  -- request_assignments: only Cedar-Swimming Programmer (2) writes at (swimming, cedar); Camps prog (13), Admin (1), Supervisor (7), Instructors (17,5,16,9,18) cannot
  foreach v_p in array array[17, 5, 16, 7, 13, 1, 9, 18] loop
    perform t_support.as_user(t_support.uid(v_p));
    perform t_support.denies(
      format('insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (%L, %L, ''E2'', ''W'', ''I'', %L)',
             t_support.id('swimming'), t_support.id('cedar'), t_support.uid(v_p)),
      '42501', format('t07_matrix p%s cannot insert Cedar swimming request_assignments', v_p));
    perform t_support.eq(t_support.changed('update public.request_assignments set term = ''X'''),
      0::bigint, format('t07_matrix p%s cannot update Cedar swimming request_assignments', v_p));
    perform t_support.eq(t_support.changed('delete from public.request_assignments'),
      0::bigint, format('t07_matrix p%s cannot delete Cedar swimming request_assignments', v_p));
  end loop;
  -- Cedar-Swimming Programmer (2) CAN write request_assignments in own scope, and CANNOT in Maple
  perform t_support.as_user(t_support.uid(2));
  perform t_support.denies(
    format('insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (%L, %L, ''E3'', ''W'', ''I'', %L)',
           t_support.id('swimming'), t_support.id('maple'), t_support.uid(2)),
    '42501', 't07_matrix p2 Cedar-Swimming prog cannot insert Maple request_assignments');
  perform t_support.succeeds(
    format('insert into public.request_assignments (program_id, centre_id, event_id, term, instructor_label, created_by_account_id) values (%L, %L, ''E4'', ''W'', ''I'', %L)',
           t_support.id('swimming'), t_support.id('cedar'), t_support.uid(2)),
    't07_matrix p2 Cedar-Swimming prog inserts own scope request_assignments');
  perform t_support.as_owner();
end
$$;

-- ---- 5. Cross-scope SELECT matrix on all 57 readable tables across all 9 personas ---------------
create temp table t_read_matrix (
  persona_id integer not null,
  persona_name text not null,
  table_name text not null,
  expect_op text not null check (expect_op in ('zero', 'pos', 'eq1')),
  primary key (persona_id, table_name)
);
grant all on t_read_matrix to public;

-- Seed default expected visibility for every (persona, readable table) pair, then apply per-persona allowances
insert into t_read_matrix (persona_id, persona_name, table_name, expect_op)
select p.id, p.name, s.table_name,
  case
    when s.table_name in ('app_meta','profiles','account_roles') then 'eq1'
    when s.table_name in ('roles','programs','program_roles','centres','centre_pools','families','family_centres','curriculum_versions','curriculum_skills','report_card_forms','report_card_form_maps') then 'pos'
    else 'zero'
  end
from (values
  (17, 'new_instructor'),
  (5,  'direct_instructor'),
  (16, 'team_member'),
  (7,  'supervisor'),
  (2,  'cedar_swimming_prog'),
  (13, 'cedar_camps_prog'),
  (1,  'central_admin'),
  (9,  'accepted_substitute'),
  (18, 'former_programmer')
) as p(id, name)
cross join t_matrix_spec s
where s.select_mode <> 'closed';

-- Persona 17 (new unlinked Instructor): sees own recovery grant and own pending invite only
update t_read_matrix set expect_op = 'eq1' where persona_id = 17 and table_name in ('password_recovery_grants', 'team_invites');

-- Persona 16 (Team member): sees Cedar Team, its centres, members, and own accepted invite (0 session/schedule/content/handoff authority!)
update t_read_matrix set expect_op = 'pos' where persona_id = 16 and table_name in ('teams', 'team_centres', 'team_members', 'team_invites');

-- Persona 5 (Direct-linked Instructor): sees S1 schedule/classes/plan/schematic/counts/enrolments/edits/print/own handoff/own audit (NOT public.sessions, uses session_public_fields)
update t_read_matrix set expect_op = 'pos' where persona_id = 5 and table_name in (
  'audit_events',
  'session_instructors','classes','shifts','meetings','duties',
  'schematics','lesson_plans','report_card_counts','enrolments',
  'roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates',
  'handoffs','handoff_classes','handoff_events'
);

-- Persona 9 (Accepted Substitute): sees S1 duty/coverage + class cC enrolments/edits/print + own audit (NOT public.sessions, not cA/cB, not handoffs, not templates)
update t_read_matrix set expect_op = 'pos' where persona_id = 9 and table_name in (
  'audit_events',
  'classes','shifts','meetings','duties','coverage_requests','coverage_meetings','coverage_events',
  'enrolments','roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates'
);

-- Persona 7 (Designated Supervisor): sees own staff/link/regular_list/roles/designations/audit + S1 schedule/content/published templates/handoffs
update t_read_matrix set expect_op = 'pos' where persona_id = 7 and table_name in (
  'staff','staff_identity_links','staff_regular_lists','staff_roles','supervisor_designations','audit_events',
  'sessions','session_instructors','classes','shifts','meetings','duties',
  'coverage_requests','coverage_meetings','coverage_events','schematics','request_assignments','lesson_plans',
  'report_templates','report_template_versions','report_submissions',
  'report_card_count_sets','report_card_counts','enrolments',
  'custom_roster_groups','custom_roster_group_classes','custom_roster_members',
  'roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes',
  'handoffs','handoff_classes','handoff_events'
);

-- Persona 2 (Cedar-Swimming Programmer): sees own staff/link/team/roles/scopes/audit + regular-listed staff7 + Cedar S1/S3/SAM/SPM schedule & content + template drafts (NO lesson_plans, NO custom_roster_groups, NO handoffs, NO holds)
update t_read_matrix set expect_op = 'pos' where persona_id = 2 and table_name in (
  'staff','staff_identity_links','staff_regular_lists','staff_roles','management_scopes','audit_events',
  'teams','team_centres','team_members','team_invites',
  'sessions','session_instructors','classes','shifts','meetings','duties',
  'coverage_requests','coverage_meetings','coverage_events','schematics','request_assignments',
  'report_templates','report_template_drafts','report_template_versions','report_submissions',
  'report_card_count_sets','report_card_counts','enrolments',
  'roster_class_level_edits','roster_enrolment_level_edits','print_baselines','print_updates','session_notes'
);

-- Persona 13 (Cedar-Camps Programmer): sees own staff13/link13/prog13/scope13/Camps audit + place-level Cedar regular list (and staff7 via covers_staff); ZERO Swimming/Cedar sessions, content, teams, handoffs!
update t_read_matrix set expect_op = 'pos' where persona_id = 13 and table_name in (
  'staff','staff_identity_links','staff_regular_lists','staff_roles','management_scopes','audit_events'
);

-- Persona 1 (Central Admin): holds 2 account_roles (instructor + central_admin), sees holds, staff_roles, management_scopes, supervisor_designations, audit_events; ZERO sessions, classes, content, teams, handoffs!
update t_read_matrix set expect_op = 'pos' where persona_id = 1 and table_name in (
  'account_roles','staff_identity_link_holds','staff_roles','management_scopes','supervisor_designations','audit_events'
);

-- Persona 18 (Retained former Programmer): sees ONLY own staff18/link18/revoked prog18/revoked scope18; ZERO active scopes/sessions/content/teams/handoffs!
update t_read_matrix set expect_op = 'pos' where persona_id = 18 and table_name in (
  'staff','staff_identity_links','staff_roles','management_scopes'
);

-- Verify the read matrix covers every (9 personas x 57 readable tables = 513) cell
select t_support.eq(
  (select count(*) from t_read_matrix),
  (9 * (select count(*) from app_private.matrix_manifest where has_select_policy))::bigint,
  't07_matrix read matrix covers all 9 personas x all 57 readable manifest tables'
);

do $$
declare
  r record;
  v_n bigint;
  v_col text;
begin
  for r in
    select rm.persona_id, rm.persona_name, rm.table_name, rm.expect_op, s.probe_col
    from t_read_matrix rm
    join t_matrix_spec s on s.table_name = rm.table_name
    order by rm.persona_id, rm.table_name
  loop
    perform t_support.as_user(t_support.uid(r.persona_id));
    v_col := r.probe_col;
    execute format('select count(%I) from public.%I', v_col, r.table_name) into v_n;
    if r.expect_op = 'zero' and v_n <> 0 then
      raise exception 'FAIL: t07_matrix % (p%) expected 0 rows in public.%, got %', r.persona_name, r.persona_id, r.table_name, v_n;
    elsif r.expect_op = 'eq1' and v_n <> 1 then
      raise exception 'FAIL: t07_matrix % (p%) expected 1 row in public.%, got %', r.persona_name, r.persona_id, r.table_name, v_n;
    elsif r.expect_op = 'pos' and v_n <= 0 then
      raise exception 'FAIL: t07_matrix % (p%) expected >0 rows in public.%, got %', r.persona_name, r.persona_id, r.table_name, v_n;
    end if;
  end loop;
  perform t_support.as_owner();
end
$$;
select t_support.check(true, 't07_matrix all 513 readable-table persona cells matched exact expected visibility');

-- Extra precision cross-scope isolation assertions:
-- 13 (Cedar-Camps Programmer) sees ZERO swimming audit rows, ZERO swimming staff_roles/management_scopes
select t_support.as_user(t_support.uid(13));
select t_support.eq((select count(*) from public.audit_events where scope ->> 'program_id' = t_support.id('swimming')::text), 0::bigint, 't07_matrix Cedar-Camps prog sees 0 Swimming audit rows');
select t_support.eq((select count(*) from public.staff_roles where program_id = t_support.id('swimming')), 0::bigint, 't07_matrix Cedar-Camps prog sees 0 Swimming staff_roles');
-- 9 (Accepted Substitute) sees ONLY cC in enrolments/print_baselines/edits (0 rows for cA, cB), and sees S1 via session_public_fields
select t_support.as_user(t_support.uid(9));
select t_support.eq((select count(*) from public.enrolments where class_id <> t_support.id('cC')), 0::bigint, 't07_matrix accepted substitute sees 0 non-cC enrolments');
select t_support.eq((select count(*) from public.print_baselines where class_id <> t_support.id('cC')), 0::bigint, 't07_matrix accepted substitute sees 0 non-cC print_baselines');
select t_support.eq((select count(*) from public.session_public_fields where id = t_support.id('S1')), 1::bigint, 't07_matrix accepted substitute sees S1 via session_public_fields');
-- 5 (Direct-linked Instructor) sees ONLY cA/cB in enrolments/classes (0 rows for cC), only own audit row, and S1 via session_public_fields
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cC')), 0::bigint, 't07_matrix direct instructor sees 0 cC enrolments');
select t_support.eq((select count(*) from public.handoffs where id <> t_support.id('h_p5_7')), 0::bigint, 't07_matrix direct instructor sees only own handoff');
select t_support.eq((select count(*) from public.audit_events where actor_account_id is distinct from t_support.uid(5)), 0::bigint, 't07_matrix direct instructor sees only own audit events');
select t_support.check((select count(*) from public.session_public_fields where id = t_support.id('S1')) = 1, 't07_matrix direct instructor sees S1 via session_public_fields');
-- 17, 16, 13, 1, 18 see 0 rows in session_public_fields and coverage_history
select t_support.as_user(t_support.uid(17));
select t_support.eq((select count(*) from public.session_public_fields) + (select count(*) from public.coverage_history), 0::bigint, 't07_matrix new instructor sees 0 view rows');
select t_support.as_user(t_support.uid(16));
select t_support.eq((select count(*) from public.session_public_fields) + (select count(*) from public.coverage_history), 0::bigint, 't07_matrix team member sees 0 view rows');
select t_support.eq((select count(*) from public.team_invites where invitee_account_id <> t_support.uid(16)), 0::bigint, 't07_matrix team member sees only own accepted invite');
select t_support.as_user(t_support.uid(13));
select t_support.eq((select count(*) from public.session_public_fields) + (select count(*) from public.coverage_history), 0::bigint, 't07_matrix Cedar-Camps prog sees 0 view rows');
select t_support.as_user(t_support.uid(1));
select t_support.eq((select count(*) from public.session_public_fields) + (select count(*) from public.coverage_history), 0::bigint, 't07_matrix central admin sees 0 view rows');
select t_support.as_user(t_support.uid(18));
select t_support.eq((select count(*) from public.session_public_fields) + (select count(*) from public.coverage_history), 0::bigint, 't07_matrix former programmer sees 0 view rows');
select t_support.as_owner();

rollback;
