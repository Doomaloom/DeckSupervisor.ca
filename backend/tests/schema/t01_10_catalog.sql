-- t01_10 catalog (M5-1): shape of the foundation block and the generic lints that every later
-- block is also subject to (final_10_catalog_audit.sql repeats them on the finished schema).
\set ON_ERROR_STOP on
\o /dev/null
begin;

-- Objects named by the contract for block M5-1.
select t_support.eq((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname in (
    'app_meta','roles','programs','program_roles','centres','centre_pools','families','family_centres',
    'profiles','account_roles','identity_import_runs','staff','staff_identity_links',
    'staff_identity_link_holds','staff_regular_lists','staff_roles','management_scopes',
    'supervisor_designations','admin_setup','audit_events','teams','team_centres','team_members',
    'team_invites','password_recovery_grants')), 25::bigint, 't01_catalog 25 public tables of block M5-1 exist');
select t_support.eq((select count(*) from pg_class c where c.relnamespace = 'app_private'::regnamespace
  and c.relkind = 'r' and c.relname in ('schema_migrations', 'clock_offset')), 2::bigint,
  't01_catalog 2 app_private tables of block M5-1 exist (27 tables in total)');
select t_support.eq((select count(*) from pg_type t join pg_namespace n on n.oid = t.typnamespace
  where n.nspname = 'public' and t.typtype = 'd' and t.typname in ('label_text','note_text','sha256_hex')),
  3::bigint, 't01_catalog three domains exist');
select t_support.check(exists (select 1 from pg_trigger where tgname = 'on_auth_user_created' and tgrelid = 'auth.users'::regclass)
  and exists (select 1 from pg_trigger where tgname = 'on_auth_user_email_changed' and tgrelid = 'auth.users'::regclass),
  't01_catalog both auth.users triggers exist');

-- Reference seeds (contract section 5).
select t_support.eq((select string_agg(code || ':' || grant_path, ',' order by code) from public.roles),
  'central_admin:setup,instructor:automatic,programmer:appointment,supervisor:appointment', 't01_catalog role seeds');
select t_support.eq((select string_agg(code, ',') from public.programs), 'swimming', 't01_catalog only Swimming is seeded');
select t_support.eq((select id::text from public.programs where code = 'swimming'),
  '00000000-0000-0000-0000-000000005001', 't01_catalog swimming program id is 5001');
select t_support.eq((select string_agg(role_code, ',' order by role_code) from public.program_roles),
  'instructor,programmer,supervisor', 't01_catalog program_roles seed excludes central_admin');
select t_support.eq((select count(*) from public.admin_setup where consumed_at is null), 1::bigint, 't01_catalog admin_setup row 1 seeded unconsumed');
select t_support.eq((select offset_seconds from app_private.clock_offset), 0::bigint, 't01_catalog clock offset is zero');
select t_support.eq((select count(*) from public.centres), 0::bigint, 't01_catalog no centre data is seeded');

-- Domains reject out-of-range values.
select t_support.denies($$select repeat('x', 201)::public.label_text$$, '23514', 't01_catalog label_text rejects 201 characters');
select t_support.denies($$select repeat('x', 2001)::public.note_text$$, '23514', 't01_catalog note_text rejects 2001 characters');
select t_support.denies($$select 'ABC'::public.sha256_hex$$, '23514', 't01_catalog sha256_hex rejects non-hex');
select t_support.succeeds($$select repeat('a', 64)::public.sha256_hex$$, 't01_catalog sha256_hex accepts 64 lowercase hex');

-- Centre time zone is validated against pg_timezone_names.
select t_support.denies($$insert into public.centres (name, time_zone) values ('Bad', 'Mars/Olympus')$$, '22023', 't01_catalog invalid centre time zone refused');
select t_support.succeeds($$insert into public.centres (name) values ('Cedar')$$, 't01_catalog default Toronto zone accepted');
select t_support.denies($$insert into public.centres (name) values ('CEDAR')$$, '23505', 't01_catalog centre names unique case-insensitively');

-- Generic lints (also run on the finished schema).
select t_support.eq((select count(*) from t_support.audit_rls()), 0::bigint, 't01_catalog every table has RLS enabled and forced');
select t_support.eq((select count(*) from t_support.audit_policies()), 0::bigint, 't01_catalog no always-true write policy and none open to public/anon');
select t_support.eq((select count(*) from t_support.audit_definers()), 0::bigint, 't01_catalog no security definer function without a pinned search_path');
select t_support.eq((select count(*) from t_support.audit_function_exposure()), 0::bigint, 't01_catalog no function executable by PUBLIC or anon');
select t_support.eq((select count(*) from t_support.audit_table_grants()), 0::bigint, 't01_catalog no PUBLIC/anon table privilege, no TRUNCATE/REFERENCES/TRIGGER, no grant option');
select t_support.eq((select count(*) from t_support.audit_grant_policy_pairs()), 0::bigint, 't01_catalog every authenticated grant has a matching policy');
select t_support.eq((select count(*) from t_support.audit_clock()), 0::bigint, 't01_catalog clock offset audit clean');

-- Exact table privileges of the block (least privilege): table-level and column-level.
select t_support.eq((
  select string_agg(x, E'\n' order by x) from (
    select c.relname || ' ' || r.rolname || ' ' || a.privilege_type as x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
    where n.nspname = 'public' and c.relkind = 'r' and a.grantee <> c.relowner
      and c.relname in ('app_meta','roles','programs','program_roles','centres','centre_pools','families','family_centres',
        'profiles','account_roles','identity_import_runs','staff','staff_identity_links','staff_identity_link_holds',
        'staff_regular_lists','staff_roles','management_scopes','supervisor_designations','admin_setup','audit_events',
        'teams','team_centres','team_members','team_invites','password_recovery_grants')
    union all
    select c.relname || '.' || att.attname || ' ' || r.rolname || ' ' || a.privilege_type
    from pg_attribute att join pg_class c on c.oid = att.attrelid join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(att.attacl) a join pg_roles r on r.oid = a.grantee
    where n.nspname = 'public' and att.attacl is not null and c.relkind = 'r'
  ) s),
  (select string_agg(x, E'\n' order by x) from unnest(array[
    'account_roles authenticated SELECT','account_roles service_role SELECT',
    'app_meta authenticated SELECT','app_meta service_role SELECT',
    'audit_events authenticated SELECT','audit_events service_role SELECT',
    'centre_pools authenticated SELECT','centre_pools service_role SELECT',
    'centres authenticated SELECT','centres service_role SELECT',
    'families authenticated SELECT','families service_role SELECT',
    'family_centres authenticated SELECT','family_centres service_role SELECT',
    'management_scopes authenticated SELECT',
    'password_recovery_grants authenticated SELECT',
    'profiles authenticated SELECT','profiles service_role SELECT',
    'profiles.first_name authenticated UPDATE','profiles.last_name authenticated UPDATE',
    'profiles.preferred_location authenticated UPDATE',
    'program_roles authenticated SELECT','program_roles service_role SELECT',
    'programs authenticated SELECT','programs service_role SELECT',
    'roles authenticated SELECT','roles service_role SELECT',
    'staff service_role SELECT','staff.active authenticated SELECT','staff.created_at authenticated SELECT',
    'staff.display_name authenticated SELECT','staff.employment_status authenticated SELECT',
    'staff.id authenticated SELECT','staff.updated_at authenticated SELECT',
    'staff_identity_link_holds authenticated SELECT',
    'staff_identity_links authenticated SELECT',
    'staff_regular_lists authenticated SELECT',
    'staff_roles authenticated SELECT','staff_roles service_role SELECT',
    'supervisor_designations authenticated SELECT','supervisor_designations service_role SELECT',
    'team_centres authenticated DELETE','team_centres authenticated INSERT','team_centres authenticated SELECT',
    'team_invites authenticated SELECT',
    'team_members authenticated DELETE','team_members authenticated SELECT',
    'teams authenticated SELECT','teams.name authenticated UPDATE',
    'teams.owner_account_id authenticated INSERT','teams.name authenticated INSERT','teams.program_id authenticated INSERT'
  ]) x), 't01_catalog exact least-privilege grants of the 25 public tables (none on admin_setup, import runs)');

-- Exact EXECUTE grants of the block's functions. 'a'=authenticated, 's'=service_role.
select t_support.eq((
  select string_agg(x, E'\n' order by x) from (
    select n.nspname || '.' || p.proname || ' ' ||
      (case when has_function_privilege('authenticated', p.oid, 'execute') then 'a' else '' end) ||
      (case when has_function_privilege('service_role', p.oid, 'execute') then 's' else '' end) as x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.prokind = 'f'
  ) s),
  (select string_agg(x, E'\n' order by x) from unnest(array[
    'app_private.account_confirmed s','app_private.account_roles_guard ','app_private.account_usable s',
    'app_private.admin_setup_closed ','app_private.audit_events_append_only ','app_private.audit_scope_ok as',
    'app_private.can_read_audit as','app_private.can_revoke_designation s',
    'app_private.can_see_staff_role s','app_private.centres_time_zone_valid ','app_private.clock as',
    'app_private.covers_staff s','app_private.ensure_account_baseline ','app_private.guard_profile_update ',
    'app_private.handle_new_auth_user ','app_private.has_staff_role s','app_private.is_central_admin s',
    'app_private.is_designated_supervisor s','app_private.is_team_member as','app_private.is_team_owner as',
    'app_private.management_scopes_guard ','app_private.manages s','app_private.manages_family s',
    'app_private.has_scope_in_program s','app_private.staff_has_active_appointment s','app_private.me_has_scope_in_program as','app_private.manages_place s','app_private.me_manages_team_centre as','app_private.staff_roles_immutable_guard ','app_private.appointments_no_truncate ','app_private.management_scopes_immutable_guard ','app_private.program_managing_place s','app_private.owns_scope s','app_private.staff_for_account s',
    'app_private.me_can_see_staff_role as','app_private.me_confirmed as','app_private.me_covers_staff as',
    'app_private.me_is_admin as','app_private.me_manages_place as','app_private.me_owns_scope as',
    'app_private.me_programmer_role as','app_private.me_staff as','app_private.me_usable as',
    'app_private.staff_guard ','app_private.staff_roles_guard ','app_private.sync_profile_email ',
    'app_private.touch_updated_at ','app_private.write_audit ',
    'public.accept_team_invite a','public.add_management_scope a','public.admin_link_staff_account a',
    'public.admin_retire_staff_link a','public.admin_upsert_staff a','public.appoint_programmer a',
    'public.begin_identity_import s','public.abandon_identity_import s','public.import_account_baselines s','public.claim_recovery_grant a','public.create_team a',
    'public.create_team_invite a','public.decline_team_invite a','public.designate_supervisor a',
    'public.end_management_scope a','public.end_staff_role a','public.finish_identity_import s',
    'public.finish_recovery_grant a','public.import_staff_link s','public.lookup_account a',
    'public.my_capabilities a','public.resolve_identity_hold a','public.admin_list_staff_links a','public.my_staff_record a','public.add_regular_list_member a','public.remove_regular_list_member a','public.provision_central_admin ','public.register_recovery_grant a',
    'public.remove_team_member a','public.revoke_designation a','public.revoke_team_invite a',
    'public.search_part_time_staff a','public.update_my_profile a','public.update_team a',
    'public.use_recovery_grant a'
  ]) x), 't01_catalog exact EXECUTE grants of every function (provisioning, baseline and writers: none)');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace)),
  83::bigint, 't01_catalog function count 83 = contract 44 + 3 recovery functions + 36 helper, wrapper and trigger functions (added: my_staff_record, two regular-list RPCs; the contract lists none of them)');

-- Every trigger the contract lists exists with the contract's timing.
select t_support.eq((select count(*) from pg_trigger t where not tgisinternal and tgname in (
  'centres_time_zone_valid','profiles_guard','profiles_touch','account_roles_guard','staff_guard',
  'staff_roles_guard','management_scopes_guard','admin_setup_closed','audit_events_append_only',
  'staff_roles_immutable_guard','management_scopes_immutable_guard','staff_roles_no_truncate',
  'management_scopes_no_truncate','supervisor_designations_no_truncate')), 14::bigint,
  't01_catalog the contract''s table triggers exist');
select t_support.check(not exists (select 1 from pg_proc p where p.pronamespace = 'app_private'::regnamespace
  and p.proname = 'clock' and not p.prosecdef), 't01_catalog clock() is definer so the offset table needs no grant');

-- No object belongs to a framework auth/session store: only the contract's tables exist.
select t_support.eq((select count(*) from pg_class c where c.relnamespace in ('public'::regnamespace, 'app_private'::regnamespace)
  and c.relkind = 'r' and c.relname ~ '(session|token|refresh|identit)' and c.relname not in
  ('staff_identity_links', 'staff_identity_link_holds', 'identity_import_runs')), 0::bigint,
  't01_catalog no framework auth/session tables in the application schema');

rollback;
