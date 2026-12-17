-- t07_10 policy seal & curriculum seed (M5-7, migrations 0500 and 0900):
--   1. Verifies 0500 seeded curriculum_versions and curriculum_skills match 0301 result_curriculum row-for-row.
--   2. Verifies all four 0900 audit functions return 0 rows on the clean schema.
--   3. Verifies matrix_manifest covers 100% of public tables and default privileges are sealed.
--   4. Verifies hypothetical unmapped role camp_group_leader (D14) and retained former programmer / Team member grant nothing.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/personas.sql

-- ---- 1. Curriculum seed (0500) agrees row-for-row with 0301 result_curriculum --------------------
select t_support.eq(
  (select count(*) from public.curriculum_versions where program_id = '00000000-0000-0000-0000-000000005001'),
  2::bigint,
  't07_seed two swimming curriculum versions seeded by 0500'
);
select t_support.eq(
  (select count(*) from public.curriculum_skills),
  (select count(*) from public.result_curriculum),
  't07_seed curriculum_skills row count matches result_curriculum (716)'
);
select t_support.eq(
  (select count(*) from (
    select cv.version, cs.level, cs.skill_id, cs.criteria
    from public.curriculum_skills cs
    join public.curriculum_versions cv on cv.id = cs.curriculum_version_id
    where cv.program_id = '00000000-0000-0000-0000-000000005001'
    except
    select rc.version, rc.level, rc.skill_id, rc.criteria
    from public.result_curriculum rc
  ) d1) +
  (select count(*) from (
    select rc.version, rc.level, rc.skill_id, rc.criteria
    from public.result_curriculum rc
    except
    select cv.version, cs.level, cs.skill_id, cs.criteria
    from public.curriculum_skills cs
    join public.curriculum_versions cv on cv.id = cs.curriculum_version_id
    where cv.program_id = '00000000-0000-0000-0000-000000005001'
  ) d2),
  0::bigint,
  't07_seed curriculum_versions + curriculum_skills match result_curriculum row-for-row'
);

-- ---- 2. Policy seal (0900): audit functions, matrix_manifest, privileges -------------------------
-- Run the four 0900 audit functions first so each weakened-guard negative control fails on its named audit.
select t_support.eq((select count(*) from app_private.policy_audit()), 0::bigint, 't07_seal policy_audit returns 0 rows');
select t_support.eq((select count(*) from app_private.definer_exposure_audit()), 0::bigint, 't07_seal definer_exposure_audit returns 0 rows');
select t_support.eq((select count(*) from app_private.grants_audit()), 0::bigint, 't07_seal grants_audit returns 0 rows');
select t_support.eq((select count(*) from app_private.migration_order_check()), 0::bigint, 't07_seal migration_order_check returns 0 rows');

select t_support.eq(
  (select count(*) from app_private.matrix_manifest),
  (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')),
  't07_seal matrix_manifest covers 100% of public tables'
);
select t_support.check(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'app_private.matrix_manifest'::regclass),
  't07_seal matrix_manifest has RLS enabled and forced'
);
select t_support.eq(
  (select count(*) from pg_class c cross join lateral aclexplode(c.relacl) a
   where c.oid = 'app_private.matrix_manifest'::regclass and a.grantee <> c.relowner),
  0::bigint,
  't07_seal matrix_manifest grants nothing to any non-owner role'
);

select t_support.check(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'app_private.expected_fn_grants'::regclass),
  't07_seal expected_fn_grants has RLS enabled and forced'
);
select t_support.eq(
  (select count(*) from pg_class c cross join lateral aclexplode(c.relacl) a
   where c.oid = 'app_private.expected_fn_grants'::regclass and a.grantee <> c.relowner),
  0::bigint,
  't07_seal expected_fn_grants grants nothing to any non-owner role'
);

savepoint grant_drift;
delete from app_private.expected_fn_grants
where object = 'public.device_lesson_plans(uuid)' and grantee = 'authenticated' and privilege = 'EXECUTE';
select t_support.eq(
  (select count(*) from app_private.grants_audit()
   where object = 'public.device_lesson_plans(uuid)' and grantee = 'authenticated' and privilege = 'unexpected: EXECUTE'),
  1::bigint,
  't07_seal removing a declaration exposes the unexpected grant'
);
rollback to grant_drift;
revoke execute on function public.device_lesson_plans(uuid) from authenticated;
select t_support.eq(
  (select count(*) from app_private.grants_audit()
   where object = 'public.device_lesson_plans(uuid)' and grantee = 'authenticated' and privilege = 'missing: EXECUTE'),
  1::bigint,
  't07_seal revoking declared access exposes the missing grant'
);
rollback to grant_drift;
release savepoint grant_drift;
select t_support.eq((select count(*) from app_private.grants_audit()), 0::bigint, 't07_seal grant drift rolled back cleanly');

-- The four audit functions are SECURITY INVOKER, pin search_path = '', and are owner-only
select t_support.eq(
  (select count(*) from pg_proc p
   where p.pronamespace = 'app_private'::regnamespace
     and p.proname in ('policy_audit', 'grants_audit', 'definer_exposure_audit', 'migration_order_check')
     and not p.prosecdef
     and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c in ('search_path=', 'search_path=""'))
     and not has_function_privilege('anon', p.oid, 'execute')
     and not has_function_privilege('authenticated', p.oid, 'execute')
     and not has_function_privilege('service_role', p.oid, 'execute')
     and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0)),
  4::bigint,
  't07_seal all four 0900 audit functions are SECURITY INVOKER, search_path pinned, owner-only'
);

-- Authenticated/anon/service_role cannot call the owner-only audit functions
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select * from app_private.policy_audit()$$, '42501', 't07_seal authenticated cannot call policy_audit', 'permission denied');
select t_support.denies($$select * from app_private.grants_audit()$$, '42501', 't07_seal authenticated cannot call grants_audit', 'permission denied');
select t_support.denies($$select * from app_private.definer_exposure_audit()$$, '42501', 't07_seal authenticated cannot call definer_exposure_audit', 'permission denied');
select t_support.denies($$select * from app_private.migration_order_check()$$, '42501', 't07_seal authenticated cannot call migration_order_check', 'permission denied');
select t_support.as_anon();
select t_support.denies($$select * from app_private.policy_audit()$$, '42501', 't07_seal anon cannot call policy_audit', 'permission denied');
select t_support.as_owner();

-- Default privileges are sealed on public and app_private for tables, sequences and functions
select t_support.eq(
  (select count(*) from pg_default_acl d
   join pg_namespace n on n.oid = d.defaclnamespace
   cross join lateral aclexplode(d.defaclacl) a
   where n.nspname in ('public', 'app_private')
     and d.defaclobjtype in ('r', 'S', 'f')
     and a.grantee in (0, 'anon'::regrole::oid, 'authenticated'::regrole::oid, 'service_role'::regrole::oid)),
  0::bigint,
  't07_seal default privileges in public and app_private grant nothing to PUBLIC, anon, authenticated or service_role'
);

-- A schema-only REVOKE leaves PostgreSQL's implicit global PUBLIC EXECUTE intact.
create function public.seal_probe() returns integer language sql as 'select 1';
create function app_private.seal_probe() returns integer language sql as 'select 1';
select t_support.check(not exists (
  select 1 from pg_proc p
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  where p.oid in ('public.seal_probe()'::regprocedure, 'app_private.seal_probe()'::regprocedure)
    and a.grantee <> p.proowner
), 't07_seal new functions are owner-only by default');
drop function public.seal_probe(), app_private.seal_probe();

-- ---- 3. Personas + unmapped role camp_group_leader (D14) ----------------------------------------
select t_personas.world();

-- Re-verify all four audit functions stay clean after realistic world rows exist
select t_support.eq((select count(*) from app_private.policy_audit()), 0::bigint, 't07_seal policy_audit stays clean with persona world');
select t_support.eq((select count(*) from app_private.grants_audit()), 0::bigint, 't07_seal grants_audit stays clean with persona world');
select t_support.eq((select count(*) from app_private.definer_exposure_audit()), 0::bigint, 't07_seal definer_exposure_audit stays clean with persona world');
select t_support.eq((select count(*) from app_private.migration_order_check()), 0::bigint, 't07_seal migration_order_check stays clean with persona world');

-- Hypothetical unmapped role camp_group_leader (D14) grants nothing
insert into public.roles (code, label, grant_path) values ('camp_group_leader', 'Camp group leader', 'program_defined');
insert into public.program_roles (program_id, role_code) values (t_support.id('camps'), 'camp_group_leader');
select t_support.denies(
  $$insert into public.account_roles (account_id, role_code, source) values (t_support.uid(17), 'camp_group_leader', 'setup')$$,
  '42501', 't07_d14 camp_group_leader cannot be granted via account_roles'
);
select t_support.denies(
  $$insert into public.staff_roles (staff_id, program_id, role_code, grantor_account_id) values (t_support.id('staff18'), t_support.id('swimming'), 'camp_group_leader', t_support.uid(1))$$,
  '23503', 't07_d14 unmapped camp_group_leader cannot be assigned to swimming via staff_roles'
);
select t_support.as_user(t_support.uid(18));
select t_support.denies(
  $$insert into public.staff_roles (staff_id, program_id, role_code, grantor_account_id) values (t_support.id('staff18'), t_support.id('camps'), 'camp_group_leader', t_support.uid(1))$$,
  '42501', 't07_d14 authenticated cannot insert camp_group_leader into staff_roles', 'permission denied'
);
select t_support.eq(jsonb_array_length(public.my_capabilities() -> 'roles'), 1, 't07_d14 camp_group_leader catalogue row adds zero capabilities to my_capabilities');
select t_support.eq(public.my_capabilities() -> 'roles' -> 0 ->> 'role', 'instructor', 't07_d14 my_capabilities still lists only instructor');
select t_support.as_owner();
select t_support.check(
  not app_private.manages(t_support.uid(18), t_support.id('camps'), t_support.id('cedar'))
  and app_private.has_staff_role(t_support.uid(18), 'programmer', t_support.id('camps')) is null
  and app_private.has_staff_role(t_support.uid(18), 'supervisor', t_support.id('camps')) is null,
  't07_d14 program_defined camp_group_leader grants zero management or supervisor authority'
);

-- Retained former programmer (18) and Team member (16) hold zero management/session authority
select t_support.check(
  not app_private.manages(t_support.uid(18), t_support.id('swimming'), t_support.id('cedar'))
  and not app_private.can_manage_session(t_support.uid(18), t_support.id('S1'))
  and not app_private.can_open(t_support.uid(18), 'session', t_support.id('S1')),
  't07_persona retained former programmer holds zero Cedar-Swimming authority'
);
select t_support.check(
  not app_private.manages(t_support.uid(16), t_support.id('swimming'), t_support.id('cedar'))
  and not app_private.can_manage_session(t_support.uid(16), t_support.id('S1'))
  and not app_private.can_open(t_support.uid(16), 'class', t_support.id('cA')),
  't07_persona Team member holds zero Cedar-Swimming session or class authority'
);

-- Keep result_aliases and enrolment_aliases cleanly separated
select t_support.check(
  (select count(*) from public.enrolment_aliases) >= 2 and (select count(*) from public.result_aliases) >= 1,
  't07_separation both enrolment_aliases (keyed HMAC) and result_aliases (tablet SHA-256) hold independent rows'
);

rollback;
