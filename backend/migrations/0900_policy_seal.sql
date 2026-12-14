-- 0900 policy seal (M5-7): matrix manifest, default privilege seal, and the four owner-only
-- security-invoker audit functions (schema-contract.md section 8.3, block 0900-0999).
-- Plain SQL only: no BEGIN/COMMIT, no IF NOT EXISTS, no extension.

-- ---- 1. Matrix manifest ------------------------------------------------------------------------
create table app_private.matrix_manifest (
  table_name text primary key,
  block text not null,
  has_select_policy boolean not null,
  note text not null
);
alter table app_private.matrix_manifest enable row level security;
alter table app_private.matrix_manifest force row level security;
revoke all on app_private.matrix_manifest from public, anon, authenticated, service_role;

insert into app_private.matrix_manifest (table_name, block, has_select_policy, note) values
  -- Block 0001-0099 (M5-1 foundation and identity)
  ('app_meta',                   '0001-0099', true,  'authenticated SELECT (schema_epoch only); service_role SELECT'),
  ('roles',                      '0001-0099', true,  'authenticated SELECT; service_role SELECT'),
  ('programs',                   '0001-0099', true,  'authenticated SELECT; service_role SELECT'),
  ('program_roles',              '0001-0099', true,  'authenticated SELECT; service_role SELECT'),
  ('centres',                    '0001-0099', true,  'authenticated SELECT; service_role SELECT'),
  ('centre_pools',               '0001-0099', true,  'authenticated SELECT; service_role SELECT'),
  ('families',                   '0001-0099', true,  'authenticated SELECT; service_role SELECT'),
  ('family_centres',             '0001-0099', true,  'authenticated SELECT; service_role SELECT'),
  ('profiles',                   '0001-0099', true,  'authenticated SELECT/UPDATE(3 cols) own usable; service_role SELECT'),
  ('account_roles',              '0001-0099', true,  'authenticated SELECT own usable; service_role SELECT'),
  ('identity_import_runs',       '0001-0099', false, 'closed: owner and service_role import RPCs only'),
  ('staff',                      '0001-0099', true,  'authenticated SELECT(6 cols) own or covered; service_role SELECT'),
  ('staff_identity_links',       '0001-0099', true,  'authenticated SELECT own active link'),
  ('staff_identity_link_holds',  '0001-0099', true,  'authenticated SELECT central_admin only'),
  ('staff_regular_lists',        '0001-0099', true,  'authenticated SELECT own or managed place'),
  ('staff_roles',                '0001-0099', true,  'authenticated SELECT visible appointments; service_role SELECT'),
  ('management_scopes',          '0001-0099', true,  'authenticated SELECT admin or scope owner'),
  ('supervisor_designations',    '0001-0099', true,  'authenticated SELECT visible designations; service_role SELECT'),
  ('admin_setup',                '0001-0099', false, 'closed: owner provisioning only'),
  ('audit_events',               '0001-0099', true,  'authenticated SELECT own/admin/scoped programmer; service_role SELECT'),
  ('teams',                      '0001-0099', true,  'authenticated SELECT/INSERT(3 cols)/UPDATE(name) owner or member'),
  ('team_centres',               '0001-0099', true,  'authenticated SELECT/INSERT/DELETE owner or member'),
  ('team_members',               '0001-0099', true,  'authenticated SELECT/DELETE self or owner'),
  ('team_invites',               '0001-0099', true,  'authenticated SELECT invitee or owner'),
  ('password_recovery_grants',   '0001-0099', true,  'authenticated SELECT own usable'),
  -- Block 0100-0199 (M5-3 schedule, shifts, duties, coverage)
  ('sessions',                   '0100-0199', true,  'authenticated SELECT via me_can_see_session'),
  ('session_instructors',        '0100-0199', true,  'authenticated SELECT manager or active linked instructor'),
  ('classes',                    '0100-0199', true,  'authenticated SELECT via me_can_see_class'),
  ('shifts',                     '0100-0199', true,  'authenticated SELECT via me_can_see_shift'),
  ('meetings',                   '0100-0199', true,  'authenticated SELECT via me_can_see_meeting'),
  ('duties',                     '0100-0199', true,  'authenticated SELECT via me_can_see_duty'),
  ('coverage_requests',          '0100-0199', true,  'authenticated SELECT via me_can_see_request'),
  ('coverage_meetings',          '0100-0199', true,  'authenticated SELECT via me_can_see_request'),
  ('coverage_events',            '0100-0199', true,  'authenticated SELECT via me_can_see_request'),
  ('schematics',                 '0100-0199', true,  'authenticated SELECT manager or linked instructor'),
  ('request_assignments',        '0100-0199', true,  'authenticated SELECT/INSERT/UPDATE/DELETE scoped programmer (SELECT also responsible supervisor)'),
  ('lesson_plans',               '0100-0199', true,  'authenticated SELECT class opener or responsible supervisor'),
  -- Block 0200-0299 (M5-4 content, reports, counts, enrolments; curriculum seeded by 0500)
  ('curriculum_versions',        '0200-0299', true,  'authenticated SELECT confirmed; seeded by 0500'),
  ('curriculum_skills',          '0200-0299', true,  'authenticated SELECT confirmed; seeded by 0500'),
  ('report_card_forms',          '0200-0299', true,  'authenticated SELECT confirmed'),
  ('report_card_form_maps',      '0200-0299', true,  'authenticated SELECT confirmed'),
  ('report_templates',           '0200-0299', true,  'authenticated SELECT manager or published reader'),
  ('report_template_drafts',     '0200-0299', true,  'authenticated SELECT template manager only'),
  ('report_template_versions',   '0200-0299', true,  'authenticated SELECT template reader'),
  ('report_submissions',         '0200-0299', true,  'authenticated SELECT report reader'),
  ('report_card_count_sets',     '0200-0299', true,  'authenticated SELECT session manager or supervisor'),
  ('report_card_counts',         '0200-0299', true,  'authenticated SELECT manager, supervisor or linked entry'),
  ('enrolments',                 '0200-0299', true,  'authenticated SELECT class opener or class supervisor'),
  ('enrolment_aliases',          '0200-0299', false, 'closed: keyed HMAC match keys; definer RPC only'),
  ('custom_roster_groups',       '0200-0299', true,  'authenticated SELECT owner supervisor or responsible supervisor'),
  ('custom_roster_group_classes','0200-0299', true,  'authenticated SELECT via custom_roster_groups'),
  ('custom_roster_members',      '0200-0299', true,  'authenticated SELECT via custom_roster_groups'),
  ('roster_class_level_edits',   '0200-0299', true,  'authenticated SELECT class opener or class supervisor'),
  ('roster_enrolment_level_edits','0200-0299', true, 'authenticated SELECT class opener or class supervisor'),
  ('print_baselines',            '0200-0299', true,  'authenticated SELECT class opener or class supervisor'),
  ('print_updates',              '0200-0299', true,  'authenticated SELECT via print_baselines'),
  ('session_notes',              '0200-0299', true,  'authenticated SELECT author or session manager'),
  -- Block 0300-0399 (M5-5 results and tablet)
  ('result_datasets',            '0300-0399', false, 'closed: RPC-only results boundary'),
  ('result_courses',             '0300-0399', false, 'closed: RPC-only results boundary'),
  ('result_enrollments',         '0300-0399', false, 'closed: RPC-only results boundary'),
  ('result_aliases',             '0300-0399', false, 'closed: RPC-only results boundary (unsalted tablet match keys)'),
  ('result_grants',              '0300-0399', false, 'closed: RPC-only results boundary'),
  ('result_records',             '0300-0399', false, 'closed: RPC-only results boundary'),
  ('result_history',             '0300-0399', false, 'closed: RPC-only results boundary'),
  ('result_operations',          '0300-0399', false, 'closed: RPC-only results boundary'),
  ('result_conflicts',           '0300-0399', false, 'closed: RPC-only results boundary'),
  ('result_curriculum',          '0300-0399', false, 'closed: RPC-only frozen tablet curriculum'),
  -- Block 0400-0499 (M5-6 short-lived data)
  ('workspace_keys',             '0400-0499', false, 'custodian-only (app_key_custodian); no authenticated access'),
  ('handoffs',                   '0400-0499', true,  'authenticated SELECT(14 cols) sender or recipient usable'),
  ('handoff_classes',            '0400-0499', true,  'authenticated SELECT via handoffs'),
  ('handoff_keys',               '0400-0499', false, 'custodian-only (app_key_custodian); no authenticated access'),
  ('handoff_content',            '0400-0499', false, 'custodian-only (app_blob_custodian); no authenticated access'),
  ('handoff_events',             '0400-0499', true,  'authenticated SELECT via handoffs');

-- ---- 2. Policy audit ---------------------------------------------------------------------------
create function app_private.policy_audit()
  returns table (object text, problem text)
  language sql stable security invoker set search_path = ''
as $$
  -- Tables in public or app_private without RLS enabled and forced
  select n.nspname || '.' || c.relname as object,
         'RLS not enabled and forced'::text as problem
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'app_private')
    and c.relkind in ('r', 'p')
    and not (c.relrowsecurity and c.relforcerowsecurity)

  union all

  -- Policies open to public or anon
  select p.schemaname || '.' || p.tablename || '.' || p.policyname,
         'policy open to public or anon'
  from pg_catalog.pg_policies p
  where p.schemaname in ('public', 'app_private')
    and p.roles && array['public', 'anon']::name[]

  union all

  -- Permissive using(true) or with check(true) policies for non-service roles
  -- (reference-data SELECT policies on the seven static/reference tables are the only permitted true clauses)
  select p.schemaname || '.' || p.tablename || '.' || p.policyname,
         'permissive always-true policy for non-service role'
  from pg_catalog.pg_policies p
  where p.schemaname in ('public', 'app_private')
    and not (p.roles = array['service_role']::name[])
    and p.permissive = 'PERMISSIVE'
    and not (p.cmd = 'SELECT' and p.schemaname = 'public'
             and p.roles = array['authenticated']::name[]
             and p.tablename in ('roles', 'programs', 'program_roles', 'centres', 'centre_pools', 'families', 'family_centres'))
    -- USING defaults to true. INSERT only uses WITH CHECK, which also defaults
    -- to true. UPDATE/ALL inherit USING when WITH CHECK is omitted.
    and ((p.cmd <> 'INSERT' and coalesce(p.qual, 'true') = 'true')
         or (p.cmd = 'INSERT' and coalesce(p.with_check, 'true') = 'true')
         or (p.cmd in ('UPDATE', 'ALL') and p.with_check = 'true'))

  union all

  -- Table/view/sequence privileges granted to PUBLIC or anon
  select n.nspname || '.' || c.relname,
         'table/view granted to ' || case when a.grantee = 0 then 'PUBLIC' else 'anon' end || ' (' || a.privilege_type || ')'
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join lateral pg_catalog.aclexplode(c.relacl) a
  where n.nspname in ('public', 'app_private')
    and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and a.grantee <> c.relowner
    and (a.grantee = 0 or a.grantee = 'anon'::regrole::oid)

  union all

  -- Column privileges granted to PUBLIC or anon
  select n.nspname || '.' || c.relname || '.' || att.attname,
         'column granted to ' || case when a.grantee = 0 then 'PUBLIC' else 'anon' end || ' (' || a.privilege_type || ')'
  from pg_catalog.pg_attribute att
  join pg_catalog.pg_class c on c.oid = att.attrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join lateral pg_catalog.aclexplode(att.attacl) a
  where n.nspname in ('public', 'app_private')
    and att.attacl is not null
    and (a.grantee = 0 or a.grantee = 'anon'::regrole::oid)

  union all

  -- Public tables missing from matrix_manifest
  select 'public.' || c.relname,
         'public table missing from app_private.matrix_manifest'
  from pg_catalog.pg_class c
  left join app_private.matrix_manifest m on m.table_name = c.relname
  where c.relnamespace = 'public'::regnamespace
    and c.relkind in ('r', 'p')
    and m.table_name is null

  union all

  -- Manifest entries whose public table no longer exists
  select 'public.' || m.table_name,
         'matrix_manifest entry has no matching public table'
  from app_private.matrix_manifest m
  left join pg_catalog.pg_class c
    on c.relnamespace = 'public'::regnamespace
   and c.relkind in ('r', 'p')
   and c.relname = m.table_name
  where c.oid is null

  union all

  -- Manifest has_select_policy agrees with actual authenticated SELECT policies
  select 'public.' || m.table_name,
         case when m.has_select_policy
              then 'matrix_manifest expects authenticated SELECT policy, none found'
              else 'unexpected authenticated SELECT policy on closed/custodian table' end
  from app_private.matrix_manifest m
  join pg_catalog.pg_class c
    on c.relnamespace = 'public'::regnamespace
   and c.relkind in ('r', 'p')
   and c.relname = m.table_name
  where m.has_select_policy <> exists (
    select 1 from pg_catalog.pg_policies p
    where p.schemaname = 'public'
      and p.tablename = m.table_name
      and p.cmd in ('SELECT', 'ALL')
      and (p.roles && array['authenticated']::name[])
  )
$$;
revoke all on function app_private.policy_audit() from public, anon, authenticated, service_role;

-- ---- 3. Grants audit ---------------------------------------------------------------------------
create function app_private.grants_audit()
  returns table (object text, grantee text, privilege text)
  language sql stable security invoker set search_path = ''
as $$
  with
  expected_rel_grants(object, grantee, privilege) as (
    values
      -- 0020
      ('public.app_meta', 'authenticated', 'SELECT'), ('public.app_meta', 'service_role', 'SELECT'),
      ('public.roles', 'authenticated', 'SELECT'), ('public.roles', 'service_role', 'SELECT'),
      ('public.programs', 'authenticated', 'SELECT'), ('public.programs', 'service_role', 'SELECT'),
      ('public.program_roles', 'authenticated', 'SELECT'), ('public.program_roles', 'service_role', 'SELECT'),
      ('public.centres', 'authenticated', 'SELECT'), ('public.centres', 'service_role', 'SELECT'),
      ('public.centre_pools', 'authenticated', 'SELECT'), ('public.centre_pools', 'service_role', 'SELECT'),
      ('public.families', 'authenticated', 'SELECT'), ('public.families', 'service_role', 'SELECT'),
      ('public.family_centres', 'authenticated', 'SELECT'), ('public.family_centres', 'service_role', 'SELECT'),
      ('public.profiles', 'authenticated', 'SELECT'), ('public.profiles', 'service_role', 'SELECT'),
      ('public.account_roles', 'authenticated', 'SELECT'), ('public.account_roles', 'service_role', 'SELECT'),
      ('public.staff', 'service_role', 'SELECT'),
      ('public.staff_identity_links', 'authenticated', 'SELECT'),
      ('public.staff_identity_link_holds', 'authenticated', 'SELECT'),
      ('public.staff_regular_lists', 'authenticated', 'SELECT'),
      ('public.staff_roles', 'authenticated', 'SELECT'), ('public.staff_roles', 'service_role', 'SELECT'),
      ('public.supervisor_designations', 'authenticated', 'SELECT'), ('public.supervisor_designations', 'service_role', 'SELECT'),
      ('public.management_scopes', 'authenticated', 'SELECT'),
      ('public.audit_events', 'authenticated', 'SELECT'), ('public.audit_events', 'service_role', 'SELECT'),
      ('public.teams', 'authenticated', 'SELECT'),
      ('public.team_centres', 'authenticated', 'SELECT'),
      ('public.team_centres', 'authenticated', 'INSERT'),
      ('public.team_centres', 'authenticated', 'DELETE'),
      ('public.team_members', 'authenticated', 'SELECT'),
      ('public.team_members', 'authenticated', 'DELETE'),
      ('public.team_invites', 'authenticated', 'SELECT'),
      ('public.password_recovery_grants', 'authenticated', 'SELECT'),
      -- 0150
      ('public.sessions', 'authenticated', 'SELECT'),
      ('public.session_instructors', 'authenticated', 'SELECT'),
      ('public.classes', 'authenticated', 'SELECT'),
      ('public.shifts', 'authenticated', 'SELECT'),
      ('public.meetings', 'authenticated', 'SELECT'),
      ('public.duties', 'authenticated', 'SELECT'),
      ('public.coverage_requests', 'authenticated', 'SELECT'),
      ('public.coverage_meetings', 'authenticated', 'SELECT'),
      ('public.coverage_events', 'authenticated', 'SELECT'),
      ('public.schematics', 'authenticated', 'SELECT'),
      ('public.lesson_plans', 'authenticated', 'SELECT'),
      ('public.request_assignments', 'authenticated', 'SELECT'),
      ('public.request_assignments', 'authenticated', 'INSERT'),
      ('public.request_assignments', 'authenticated', 'UPDATE'),
      ('public.request_assignments', 'authenticated', 'DELETE'),
      ('public.session_public_fields', 'authenticated', 'SELECT'),
      ('public.coverage_history', 'authenticated', 'SELECT'),
      -- 0250
      ('public.curriculum_versions', 'authenticated', 'SELECT'),
      ('public.curriculum_skills', 'authenticated', 'SELECT'),
      ('public.report_card_forms', 'authenticated', 'SELECT'),
      ('public.report_card_form_maps', 'authenticated', 'SELECT'),
      ('public.report_templates', 'authenticated', 'SELECT'),
      ('public.report_template_drafts', 'authenticated', 'SELECT'),
      ('public.report_template_versions', 'authenticated', 'SELECT'),
      ('public.report_submissions', 'authenticated', 'SELECT'),
      ('public.report_card_count_sets', 'authenticated', 'SELECT'),
      ('public.report_card_counts', 'authenticated', 'SELECT'),
      ('public.enrolments', 'authenticated', 'SELECT'),
      ('public.custom_roster_groups', 'authenticated', 'SELECT'),
      ('public.custom_roster_group_classes', 'authenticated', 'SELECT'),
      ('public.custom_roster_members', 'authenticated', 'SELECT'),
      ('public.roster_class_level_edits', 'authenticated', 'SELECT'),
      ('public.roster_enrolment_level_edits', 'authenticated', 'SELECT'),
      ('public.print_baselines', 'authenticated', 'SELECT'),
      ('public.print_updates', 'authenticated', 'SELECT'),
      ('public.session_notes', 'authenticated', 'SELECT'),
      -- 0490
      ('public.handoff_classes', 'authenticated', 'SELECT'),
      ('public.handoff_events', 'authenticated', 'SELECT')
  ),
  expected_col_grants(object, grantee, privilege) as (
    values
      ('public.profiles.first_name', 'authenticated', 'UPDATE'),
      ('public.profiles.last_name', 'authenticated', 'UPDATE'),
      ('public.profiles.preferred_location', 'authenticated', 'UPDATE'),
      ('public.staff.id', 'authenticated', 'SELECT'),
      ('public.staff.display_name', 'authenticated', 'SELECT'),
      ('public.staff.employment_status', 'authenticated', 'SELECT'),
      ('public.staff.active', 'authenticated', 'SELECT'),
      ('public.staff.created_at', 'authenticated', 'SELECT'),
      ('public.staff.updated_at', 'authenticated', 'SELECT'),
      ('public.teams.owner_account_id', 'authenticated', 'INSERT'),
      ('public.teams.program_id', 'authenticated', 'INSERT'),
      ('public.teams.name', 'authenticated', 'INSERT'),
      ('public.teams.name', 'authenticated', 'UPDATE'),
      ('public.handoffs.id', 'authenticated', 'SELECT'),
      ('public.handoffs.kind', 'authenticated', 'SELECT'),
      ('public.handoffs.sender_account_id', 'authenticated', 'SELECT'),
      ('public.handoffs.recipient_account_id', 'authenticated', 'SELECT'),
      ('public.handoffs.session_id', 'authenticated', 'SELECT'),
      ('public.handoffs.field_scope', 'authenticated', 'SELECT'),
      ('public.handoffs.created_at', 'authenticated', 'SELECT'),
      ('public.handoffs.expires_at', 'authenticated', 'SELECT'),
      ('public.handoffs.key_issued_at', 'authenticated', 'SELECT'),
      ('public.handoffs.content_stored_at', 'authenticated', 'SELECT'),
      ('public.handoffs.claimed_at', 'authenticated', 'SELECT'),
      ('public.handoffs.content_delivered_at', 'authenticated', 'SELECT'),
      ('public.handoffs.revoked_at', 'authenticated', 'SELECT'),
      ('public.handoffs.revoke_reason', 'authenticated', 'SELECT')
  ),
  expected_fn_grants(object, grantee, privilege) as (
    values
      -- M5-1
      ('app_private.audit_scope_ok', 'authenticated', 'EXECUTE'), ('app_private.audit_scope_ok', 'service_role', 'EXECUTE'),
      ('app_private.can_read_audit', 'authenticated', 'EXECUTE'), ('app_private.can_read_audit', 'service_role', 'EXECUTE'),
      ('app_private.clock', 'authenticated', 'EXECUTE'), ('app_private.clock', 'service_role', 'EXECUTE'),
      ('app_private.is_team_member', 'authenticated', 'EXECUTE'), ('app_private.is_team_member', 'service_role', 'EXECUTE'),
      ('app_private.is_team_owner', 'authenticated', 'EXECUTE'), ('app_private.is_team_owner', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_staff_role', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_staff_role', 'service_role', 'EXECUTE'),
      ('app_private.me_confirmed', 'authenticated', 'EXECUTE'), ('app_private.me_confirmed', 'service_role', 'EXECUTE'),
      ('app_private.me_covers_staff', 'authenticated', 'EXECUTE'), ('app_private.me_covers_staff', 'service_role', 'EXECUTE'),
      ('app_private.me_has_scope_in_program', 'authenticated', 'EXECUTE'), ('app_private.me_has_scope_in_program', 'service_role', 'EXECUTE'),
      ('app_private.me_is_admin', 'authenticated', 'EXECUTE'), ('app_private.me_is_admin', 'service_role', 'EXECUTE'),
      ('app_private.me_manages_place', 'authenticated', 'EXECUTE'), ('app_private.me_manages_place', 'service_role', 'EXECUTE'),
      ('app_private.me_manages_team_centre', 'authenticated', 'EXECUTE'), ('app_private.me_manages_team_centre', 'service_role', 'EXECUTE'),
      ('app_private.me_owns_scope', 'authenticated', 'EXECUTE'), ('app_private.me_owns_scope', 'service_role', 'EXECUTE'),
      ('app_private.me_programmer_role', 'authenticated', 'EXECUTE'), ('app_private.me_programmer_role', 'service_role', 'EXECUTE'),
      ('app_private.me_staff', 'authenticated', 'EXECUTE'), ('app_private.me_staff', 'service_role', 'EXECUTE'),
      ('app_private.me_usable', 'authenticated', 'EXECUTE'), ('app_private.me_usable', 'service_role', 'EXECUTE'),
      ('app_private.account_confirmed', 'service_role', 'EXECUTE'),
      ('app_private.account_usable', 'service_role', 'EXECUTE'),
      ('app_private.can_revoke_designation', 'service_role', 'EXECUTE'),
      ('app_private.can_see_staff_role', 'service_role', 'EXECUTE'),
      ('app_private.covers_staff', 'service_role', 'EXECUTE'),
      ('app_private.has_scope_in_program', 'service_role', 'EXECUTE'),
      ('app_private.has_staff_role', 'service_role', 'EXECUTE'),
      ('app_private.is_central_admin', 'service_role', 'EXECUTE'),
      ('app_private.is_designated_supervisor', 'service_role', 'EXECUTE'),
      ('app_private.manages', 'service_role', 'EXECUTE'),
      ('app_private.manages_family', 'service_role', 'EXECUTE'),
      ('app_private.manages_place', 'service_role', 'EXECUTE'),
      ('app_private.owns_scope', 'service_role', 'EXECUTE'),
      ('app_private.program_managing_place', 'service_role', 'EXECUTE'),
      ('app_private.staff_for_account', 'service_role', 'EXECUTE'),
      ('app_private.staff_has_active_appointment', 'service_role', 'EXECUTE'),
      ('public.accept_team_invite', 'authenticated', 'EXECUTE'),
      ('public.add_management_scope', 'authenticated', 'EXECUTE'),
      ('public.add_regular_list_member', 'authenticated', 'EXECUTE'),
      ('public.admin_link_staff_account', 'authenticated', 'EXECUTE'),
      ('public.admin_list_staff_links', 'authenticated', 'EXECUTE'),
      ('public.admin_retire_staff_link', 'authenticated', 'EXECUTE'),
      ('public.admin_upsert_staff', 'authenticated', 'EXECUTE'),
      ('public.appoint_programmer', 'authenticated', 'EXECUTE'),
      ('public.claim_recovery_grant', 'authenticated', 'EXECUTE'),
      ('public.create_team', 'authenticated', 'EXECUTE'),
      ('public.create_team_invite', 'authenticated', 'EXECUTE'),
      ('public.decline_team_invite', 'authenticated', 'EXECUTE'),
      ('public.designate_supervisor', 'authenticated', 'EXECUTE'),
      ('public.end_management_scope', 'authenticated', 'EXECUTE'),
      ('public.end_staff_role', 'authenticated', 'EXECUTE'),
      ('public.finish_recovery_grant', 'authenticated', 'EXECUTE'),
      ('public.lookup_account', 'authenticated', 'EXECUTE'),
      ('public.my_capabilities', 'authenticated', 'EXECUTE'),
      ('public.my_staff_record', 'authenticated', 'EXECUTE'),
      ('public.register_recovery_grant', 'authenticated', 'EXECUTE'),
      ('public.remove_regular_list_member', 'authenticated', 'EXECUTE'),
      ('public.remove_team_member', 'authenticated', 'EXECUTE'),
      ('public.resolve_identity_hold', 'authenticated', 'EXECUTE'),
      ('public.revoke_designation', 'authenticated', 'EXECUTE'),
      ('public.revoke_team_invite', 'authenticated', 'EXECUTE'),
      ('public.search_part_time_staff', 'authenticated', 'EXECUTE'),
      ('public.update_my_profile', 'authenticated', 'EXECUTE'),
      ('public.update_team', 'authenticated', 'EXECUTE'),
      ('public.use_recovery_grant', 'authenticated', 'EXECUTE'),
      ('public.abandon_identity_import', 'service_role', 'EXECUTE'),
      ('public.begin_identity_import', 'service_role', 'EXECUTE'),
      ('public.finish_identity_import', 'service_role', 'EXECUTE'),
      ('public.import_account_baselines', 'service_role', 'EXECUTE'),
      ('public.import_staff_link', 'service_role', 'EXECUTE'),
      -- M5-3
      ('app_private.me_can_manage_session', 'authenticated', 'EXECUTE'), ('app_private.me_can_manage_session', 'service_role', 'EXECUTE'),
      ('app_private.me_can_open', 'authenticated', 'EXECUTE'), ('app_private.me_can_open', 'service_role', 'EXECUTE'),
      ('app_private.me_can_open_class', 'authenticated', 'EXECUTE'), ('app_private.me_can_open_class', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_class', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_class', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_duty', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_duty', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_meeting', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_meeting', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_request', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_request', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_session', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_session', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_session_public', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_session_public', 'service_role', 'EXECUTE'),
      ('app_private.me_can_see_shift', 'authenticated', 'EXECUTE'), ('app_private.me_can_see_shift', 'service_role', 'EXECUTE'),
      ('app_private.me_linked_in_session', 'authenticated', 'EXECUTE'), ('app_private.me_linked_in_session', 'service_role', 'EXECUTE'),
      ('app_private.me_manages', 'authenticated', 'EXECUTE'), ('app_private.me_manages', 'service_role', 'EXECUTE'),
      ('app_private.me_responsible_at', 'authenticated', 'EXECUTE'), ('app_private.me_responsible_at', 'service_role', 'EXECUTE'),
      ('app_private.me_session_responsible', 'authenticated', 'EXECUTE'), ('app_private.me_session_responsible', 'service_role', 'EXECUTE'),
      ('app_private.can_manage_duty', 'service_role', 'EXECUTE'),
      ('app_private.can_manage_session', 'service_role', 'EXECUTE'),
      ('app_private.can_manage_shift', 'service_role', 'EXECUTE'),
      ('app_private.can_open', 'service_role', 'EXECUTE'),
      ('app_private.can_open_class', 'service_role', 'EXECUTE'),
      ('app_private.can_open_meeting', 'service_role', 'EXECUTE'),
      ('app_private.can_open_supervisor', 'service_role', 'EXECUTE'),
      ('app_private.can_oversee_session', 'service_role', 'EXECUTE'),
      ('app_private.can_review_duty', 'service_role', 'EXECUTE'),
      ('app_private.can_review_shift', 'service_role', 'EXECUTE'),
      ('app_private.can_see_class', 'service_role', 'EXECUTE'),
      ('app_private.can_see_duty', 'service_role', 'EXECUTE'),
      ('app_private.can_see_meeting', 'service_role', 'EXECUTE'),
      ('app_private.can_see_request', 'service_role', 'EXECUTE'),
      ('app_private.can_see_session', 'service_role', 'EXECUTE'),
      ('app_private.can_see_session_public', 'service_role', 'EXECUTE'),
      ('app_private.can_see_shift', 'service_role', 'EXECUTE'),
      ('app_private.class_assigned', 'service_role', 'EXECUTE'),
      ('app_private.coverage_in_force', 'service_role', 'EXECUTE'),
      ('app_private.coverage_window', 'service_role', 'EXECUTE'),
      ('app_private.duty_holder', 'service_role', 'EXECUTE'),
      ('app_private.duty_sessions', 'service_role', 'EXECUTE'),
      ('app_private.linked_in_session', 'service_role', 'EXECUTE'),
      ('app_private.meeting_covered', 'service_role', 'EXECUTE'),
      ('app_private.responsible_at', 'service_role', 'EXECUTE'),
      ('app_private.session_responsible', 'service_role', 'EXECUTE'),
      ('public.accept_coverage', 'authenticated', 'EXECUTE'),
      ('public.archive_session', 'authenticated', 'EXECUTE'),
      ('public.assign_session_supervisor', 'authenticated', 'EXECUTE'),
      ('public.cancel_coverage', 'authenticated', 'EXECUTE'),
      ('public.cancel_duty', 'authenticated', 'EXECUTE'),
      ('public.cancel_shift', 'authenticated', 'EXECUTE'),
      ('public.create_session', 'authenticated', 'EXECUTE'),
      ('public.decline_coverage', 'authenticated', 'EXECUTE'),
      ('public.link_session_instructor', 'authenticated', 'EXECUTE'),
      ('public.list_vacancies', 'authenticated', 'EXECUTE'),
      ('public.materialise_shifts', 'authenticated', 'EXECUTE'),
      ('public.offer_coverage', 'authenticated', 'EXECUTE'),
      ('public.replace_classes', 'authenticated', 'EXECUTE'),
      ('public.replace_session_instructors', 'authenticated', 'EXECUTE'),
      ('public.revoke_coverage', 'authenticated', 'EXECUTE'),
      ('public.save_lesson_plan', 'authenticated', 'EXECUTE'),
      ('public.save_schematic', 'authenticated', 'EXECUTE'),
      ('public.unlink_session_instructor', 'authenticated', 'EXECUTE'),
      ('public.update_session', 'authenticated', 'EXECUTE'),
      ('public.expire_coverage_offers', 'service_role', 'EXECUTE'),
      -- M5-4
      ('app_private.class_details_ok', 'authenticated', 'EXECUTE'), ('app_private.class_details_ok', 'service_role', 'EXECUTE'),
      ('app_private.me_can_manage_template', 'authenticated', 'EXECUTE'), ('app_private.me_can_manage_template', 'service_role', 'EXECUTE'),
      ('app_private.me_can_open_supervisor', 'authenticated', 'EXECUTE'), ('app_private.me_can_open_supervisor', 'service_role', 'EXECUTE'),
      ('app_private.me_can_read_reports', 'authenticated', 'EXECUTE'), ('app_private.me_can_read_reports', 'service_role', 'EXECUTE'),
      ('app_private.me_can_read_template', 'authenticated', 'EXECUTE'), ('app_private.me_can_read_template', 'service_role', 'EXECUTE'),
      ('app_private.me_can_supervise_class', 'authenticated', 'EXECUTE'), ('app_private.me_can_supervise_class', 'service_role', 'EXECUTE'),
      ('app_private.me_entry_linked', 'authenticated', 'EXECUTE'), ('app_private.me_entry_linked', 'service_role', 'EXECUTE'),
      ('app_private.can_manage_template', 'service_role', 'EXECUTE'),
      ('app_private.can_read_reports', 'service_role', 'EXECUTE'),
      ('app_private.can_read_template', 'service_role', 'EXECUTE'),
      ('app_private.can_set_count', 'service_role', 'EXECUTE'),
      ('app_private.can_supervise_class', 'service_role', 'EXECUTE'),
      ('app_private.can_write_note', 'service_role', 'EXECUTE'),
      ('app_private.centre_in_family', 'service_role', 'EXECUTE'),
      ('app_private.entry_linked_to', 'service_role', 'EXECUTE'),
      ('app_private.template_matches_session', 'service_role', 'EXECUTE'),
      ('public.add_session_note', 'authenticated', 'EXECUTE'),
      ('public.create_report_template', 'authenticated', 'EXECUTE'),
      ('public.delete_custom_roster_group', 'authenticated', 'EXECUTE'),
      ('public.delete_report_submission', 'authenticated', 'EXECUTE'),
      ('public.delete_session_note', 'authenticated', 'EXECUTE'),
      ('public.publish_report_template', 'authenticated', 'EXECUTE'),
      ('public.replace_report_card_counts', 'authenticated', 'EXECUTE'),
      ('public.resolve_print_updates', 'authenticated', 'EXECUTE'),
      ('public.save_custom_roster_group', 'authenticated', 'EXECUTE'),
      ('public.save_report_template_draft', 'authenticated', 'EXECUTE'),
      ('public.set_class_level', 'authenticated', 'EXECUTE'),
      ('public.set_enrolment_level', 'authenticated', 'EXECUTE'),
      ('public.set_report_card_count', 'authenticated', 'EXECUTE'),
      ('public.submit_report', 'authenticated', 'EXECUTE'),
      ('public.sync_print_baselines', 'authenticated', 'EXECUTE'),
      ('public.update_session_note', 'authenticated', 'EXECUTE'),
      ('public.register_enrolments', 'service_role', 'EXECUTE'),
      -- M5-5
      ('public.result_registry', 'authenticated', 'EXECUTE'),
      ('public.result_admin', 'authenticated', 'EXECUTE'),
      ('public.result_apply', 'authenticated', 'EXECUTE'), ('public.result_apply', 'service_role', 'EXECUTE'),
      ('public.result_snapshot', 'authenticated', 'EXECUTE'), ('public.result_snapshot', 'service_role', 'EXECUTE'),
      ('public.result_mint', 'service_role', 'EXECUTE'),
      -- M5-6
      ('app_private.handoff_standing', 'service_role', 'EXECUTE'),
      ('public.cancel_handoff', 'authenticated', 'EXECUTE'),
      ('public.claim_handoff', 'authenticated', 'EXECUTE'),
      ('public.issue_handoff_key', 'authenticated', 'EXECUTE'),
      ('public.issue_workspace_key', 'authenticated', 'EXECUTE'),
      ('public.prepare_handoff', 'authenticated', 'EXECUTE'),
      ('public.read_handoff_content', 'authenticated', 'EXECUTE'),
      ('public.release_workspace_key', 'authenticated', 'EXECUTE'),
      ('public.revoke_workspace_keys', 'authenticated', 'EXECUTE'),
      ('public.store_handoff_content', 'authenticated', 'EXECUTE'),
      ('public.purge_short_lived', 'service_role', 'EXECUTE'),
      ('public.revoke_invalid_handoffs', 'service_role', 'EXECUTE')
  ),
  audited_roles(roloid, rolname) as (
    select 0::oid, 'PUBLIC'
    union all
    select r.oid, r.rolname
    from pg_catalog.pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role', 'app_key_custodian', 'app_blob_custodian')
  ),
  actual_rel_grants as (
    select n.nspname || '.' || c.relname as object,
           ar.rolname as grantee,
           a.privilege_type as privilege
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    cross join lateral pg_catalog.aclexplode(c.relacl) a
    join audited_roles ar on ar.roloid = a.grantee
    where n.nspname in ('public', 'app_private')
      and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and a.grantee <> c.relowner
  ),
  actual_col_grants as (
    select n.nspname || '.' || c.relname || '.' || att.attname as object,
           ar.rolname as grantee,
           a.privilege_type || case when a.is_grantable then ' WITH GRANT OPTION' else '' end as privilege
    from pg_catalog.pg_attribute att
    join pg_catalog.pg_class c on c.oid = att.attrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    cross join lateral pg_catalog.aclexplode(att.attacl) a
    join audited_roles ar on ar.roloid = a.grantee
    where n.nspname in ('public', 'app_private')
      and att.attacl is not null
  ),
  actual_fn_grants as (
    select n.nspname || '.' || p.proname as object,
           ar.rolname as grantee,
           case when a.is_grantable then 'EXECUTE WITH GRANT OPTION' else 'EXECUTE' end as privilege
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
    join audited_roles ar on ar.roloid = a.grantee
    where n.nspname in ('public', 'app_private')
      and a.privilege_type = 'EXECUTE'
      and a.grantee <> p.proowner
  )
  -- Unexpected table/view grants (includes any anon/PUBLIC/extra authenticated/service_role/custodian grants)
  select object, grantee, 'unexpected: ' || privilege
  from (select object, grantee, privilege from actual_rel_grants except select object, grantee, privilege from expected_rel_grants) extra_rel
  union all
  -- Missing expected table/view grants
  select object, grantee, 'missing: ' || privilege
  from (select object, grantee, privilege from expected_rel_grants except select object, grantee, privilege from actual_rel_grants) miss_rel
  union all
  -- Unexpected column grants
  select object, grantee, 'unexpected column: ' || privilege
  from (select object, grantee, privilege from actual_col_grants except select object, grantee, privilege from expected_col_grants) extra_col
  union all
  -- Missing expected column grants
  select object, grantee, 'missing column: ' || privilege
  from (select object, grantee, privilege from expected_col_grants except select object, grantee, privilege from actual_col_grants) miss_col
  union all
  -- EXECUTE grants are specified by name. Reject overloads of granted
  -- routines so the allow-list cannot silently cover a second signature.
  select g.object, g.grantee, 'overloaded granted function'
  from (select distinct object, grantee from actual_fn_grants) g
  where (select count(*) from pg_catalog.pg_proc p
         join pg_catalog.pg_namespace n on n.oid = p.pronamespace
         where n.nspname || '.' || p.proname = g.object) > 1
  union all
  -- Unexpected function execute grants
  select object, grantee, 'unexpected: ' || privilege
  from (select object, grantee, privilege from actual_fn_grants except select object, grantee, privilege from expected_fn_grants) extra_fn
  union all
  -- Missing expected function execute grants
  select object, grantee, 'missing: ' || privilege
  from (select object, grantee, privilege from expected_fn_grants except select object, grantee, privilege from actual_fn_grants) miss_fn
  union all
  -- Grantable (WITH GRANT OPTION) check
  select n.nspname || '.' || c.relname, ar.rolname, 'with grant option: ' || a.privilege_type
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join lateral pg_catalog.aclexplode(c.relacl) a
  join audited_roles ar on ar.roloid = a.grantee
  where n.nspname in ('public', 'app_private') and a.is_grantable
  union all
  -- Explicit custodian separation checks (table names read dynamically so no function source couples secret tables)
  select 'public.' || m.table_name, 'app_key_custodian', 'custodian separation violation'
  from app_private.matrix_manifest m
  where m.note like '%app_blob_custodian%'
    and (pg_catalog.has_table_privilege('app_key_custodian', 'public.' || m.table_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         or pg_catalog.has_any_column_privilege('app_key_custodian', 'public.' || m.table_name, 'SELECT,INSERT,UPDATE,REFERENCES'))
  union all
  select 'public.' || m.table_name, 'app_blob_custodian', 'custodian separation violation'
  from app_private.matrix_manifest m
  where m.note like '%app_key_custodian%'
    and (pg_catalog.has_table_privilege('app_blob_custodian', 'public.' || m.table_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         or pg_catalog.has_any_column_privilege('app_blob_custodian', 'public.' || m.table_name, 'SELECT,INSERT,UPDATE,REFERENCES'))
  union all
  -- Schema-level restrictions
  select 'schema:' || s, r, 'unexpected schema privilege: ' || p
  from (values
    ('anon', 'app_private', 'USAGE'), ('anon', 'app_private', 'CREATE'),
    ('anon', 'public', 'CREATE'), ('authenticated', 'public', 'CREATE'),
    ('authenticated', 'app_private', 'CREATE'), ('service_role', 'public', 'CREATE'),
    ('service_role', 'app_private', 'CREATE'), ('app_key_custodian', 'public', 'CREATE'),
    ('app_key_custodian', 'app_private', 'CREATE'), ('app_blob_custodian', 'public', 'CREATE'),
    ('app_blob_custodian', 'app_private', 'CREATE')
  ) v(r, s, p)
  where pg_catalog.has_schema_privilege(r, s, p)
  union all
  select 'schema:public', 'PUBLIC', 'CREATE'
  where exists (
    select 1 from pg_catalog.pg_namespace n
    cross join lateral pg_catalog.aclexplode(n.nspacl) a
    where n.nspname = 'public' and a.grantee = 0 and a.privilege_type = 'CREATE'
  )
$$;
revoke all on function app_private.grants_audit() from public, anon, authenticated, service_role;

-- ---- 4. Definer exposure audit -----------------------------------------------------------------
create function app_private.definer_exposure_audit()
  returns table (function text, grantee text)
  language sql stable security invoker set search_path = ''
as $$
  -- SECURITY DEFINER executable by PUBLIC
  select p.oid::regprocedure::text, 'PUBLIC'::text
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app_private')
    and p.prosecdef
    and exists (
      select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
      where a.grantee = 0 and a.privilege_type = 'EXECUTE'
    )

  union all

  -- SECURITY DEFINER executable by anon
  select p.oid::regprocedure::text, 'anon'::text
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app_private')
    and p.prosecdef
    and pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')

  union all

  -- SECURITY DEFINER missing search_path = ''
  select p.oid::regprocedure::text, 'missing search_path='''''::text
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app_private')
    and p.prosecdef
    and not exists (
      select 1 from pg_catalog.unnest(coalesce(p.proconfig, '{}')) c
      where c in ('search_path=', 'search_path=""')
    )
$$;
revoke all on function app_private.definer_exposure_audit() from public, anon, authenticated, service_role;

-- ---- 5. Migration order & runtime guard check --------------------------------------------------
create function app_private.migration_order_check()
  returns table (version text, problem text)
  language sql stable security invoker set search_path = ''
as $$
  with ordered as (
    select m.version,
           m.name,
           m.checksum,
           m.applied_at,
           lag(m.version) over (order by m.applied_at, m.ctid) as prev_by_time,
           lag(m.applied_at) over (order by m.version) as prev_applied_at
    from app_private.schema_migrations m
  )
  -- Invalid version, empty name, invalid 64-hex checksum, or null timestamp
  select o.version, 'invalid ledger row (version/name/checksum/applied_at)'
  from ordered o
  where o.version !~ '^[0-9]{4}$'
     or o.name is null or o.name = ''
     or o.checksum !~ '^[0-9a-f]{64}$'
     or o.applied_at is null

  union all

  -- Out-of-order application (version decreased relative to application time, or higher version applied before lower version)
  select o.version, 'version out of ascending order (preceded by ' || o.prev_by_time || ')'
  from ordered o
  where o.prev_by_time is not null and o.prev_by_time >= o.version

  union all

  select o.version, 'applied_at earlier than preceding version'
  from ordered o
  where o.prev_applied_at is not null and o.applied_at < o.prev_applied_at

  union all

  -- Every shipped migration through this seal is required. File numbers intentionally have gaps.
  select req.v, 'missing required migration version'
  from pg_catalog.unnest(array[
    '0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010',
    '0011', '0012', '0020', '0100', '0101', '0102', '0103', '0110', '0120', '0130',
    '0150', '0200', '0201', '0202', '0203', '0210', '0220', '0221', '0250', '0300',
    '0301', '0310', '0320', '0330', '0350', '0400', '0410', '0420', '0430', '0440',
    '0490', '0500', '0900'
  ]) req(v)
  where not exists (select 1 from app_private.schema_migrations m where m.version = req.v)

  union all

  -- Clock offset must be exactly 0 outside tests
  select 'clock_offset'::text, 'clock_offset row missing or duplicate'
  where (select count(*) from app_private.clock_offset) <> 1

  union all

  select 'clock_offset'::text, 'clock_offset.offset_seconds is non-zero: ' || o.offset_seconds
  from app_private.clock_offset o
  where o.offset_seconds <> 0

  union all

  select 'clock_freeze'::text, 'clock_freeze row missing or duplicate'
  where (select count(*) from app_private.clock_freeze) <> 1

  union all

  select 'clock_freeze'::text, 'clock_freeze.frozen is true'
  from app_private.clock_freeze f
  where f.frozen
$$;
revoke all on function app_private.migration_order_check() from public, anon, authenticated, service_role;

-- ---- 6. Seal default privileges ----------------------------------------------------------------
-- PostgreSQL grants EXECUTE to PUBLIC globally by default. Per-schema revocation
-- can only remove schema-specific additions, so seal the migration role globally too.
alter default privileges revoke execute on functions from public, anon, authenticated, service_role;
alter default privileges in schema public, app_private revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema public, app_private revoke all on sequences from public, anon, authenticated, service_role;
alter default privileges in schema public, app_private revoke all on functions from public, anon, authenticated, service_role;
