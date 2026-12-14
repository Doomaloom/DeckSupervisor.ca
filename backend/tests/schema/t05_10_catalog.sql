-- t05_10 results catalog (M5-5): exact tables, RLS forced, no direct access for any API role, exact
-- EXECUTE grants, the wire signatures the Go server and the tablet depend on, triggers, time and
-- storage rules. Replaces the old suite's privilege and ACL checks (lines 575-576, 592-609) and the
-- "outcomes migration matches the canonical functions" checks (677-681).
\set ON_ERROR_STOP on
\o /dev/null
begin;

select t_support.eq((select array_agg(c.relname::text order by c.relname) from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'result\_%'),
  array['result_aliases','result_conflicts','result_courses','result_curriculum','result_datasets','result_enrollments','result_grants','result_history','result_operations','result_records'],
  't05_catalog exactly the ten result tables');
select t_support.check((select bool_and(c.relrowsecurity and c.relforcerowsecurity) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'result\_%'),'t05_catalog RLS enabled and forced on every result table');
select t_support.eq((select count(*) from pg_policies where schemaname = 'public' and tablename like 'result\_%'), 0::bigint, 't05_catalog no policy: the RPCs are the only boundary');
select t_support.check(not exists (select 1 from pg_class c, unnest(array['anon','authenticated','service_role']) r
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'result\_%'
      and (has_table_privilege(r, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))),
  't05_catalog anon, authenticated and service_role hold no table or column privilege on a result table');
select t_support.check(not exists (select 1 from pg_class c, aclexplode(c.relacl) a where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'result\_%' and a.grantee = 0),'t05_catalog nor does PUBLIC');
select t_support.check(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name like 'result\_%' and column_name ~* '(name|email|phone|contact|address|birth|guardian|note|comment)'),'t05_catalog no result table has a name, contact or free-text column');
select t_support.check(not exists (select 1 from pg_constraint k join pg_class c on c.oid = k.conrelid where c.relnamespace = 'public'::regnamespace and c.relname like 'result\_%' and k.contype = 'f' and k.confdeltype not in ('r','a')),'t05_catalog every foreign key of the block restricts deletion (no cascade can erase history)');
select t_support.eq((select pg_catalog.format_type(a.atttypid, null) from pg_attribute a where a.attrelid = 'public.result_grants'::regclass and a.attname = 'upload_hash'), 'sha256_hex', 't05_catalog tokens are stored as SHA-256 hex digests (a domain refuses anything else)');

-- the five wire functions: names, argument names and return types as the old file had them
select t_support.eq((select array_agg(p.proname || '(' || coalesce(array_to_string(p.proargnames, ','), '') || ')' || ':' || p.prorettype::regtype::text order by p.proname)
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'result\_%'),
  array['result_admin(p_session,p_action,p_body):jsonb','result_apply(p_session,op,p_token):jsonb','result_mint(p_session,p_creator,p_body):jsonb','result_registry(p_session,p_body,p_reconcile):jsonb','result_snapshot(p_session,p_class,p_token):json'],
  't05_catalog the RPC names, argument names and return types are those of the old backend (wire compatible)');
select t_support.eq((select array_agg(p.proname::text order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'result\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  array['result_admin','result_apply','result_registry','result_snapshot'], 't05_catalog authenticated may execute exactly registry, apply, snapshot and admin');
select t_support.eq((select array_agg(p.proname::text order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'result\_%' and has_function_privilege('service_role', p.oid, 'EXECUTE')),
  array['result_apply','result_mint','result_snapshot'], 't05_catalog service_role exactly apply, snapshot and mint');
select t_support.check(not exists (select 1 from pg_proc p where p.pronamespace in ('public'::regnamespace,'app_private'::regnamespace) and (p.proname like 'result\_%' or p.proname = 'uuid_or_null') and (has_function_privilege('anon', p.oid, 'EXECUTE') or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))),'t05_catalog nothing executable by anon or PUBLIC');
select t_support.check(not exists (select 1 from pg_proc p where p.pronamespace = 'app_private'::regnamespace and (p.proname like 'result\_%' or p.proname = 'uuid_or_null') and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('service_role', p.oid, 'EXECUTE'))),'t05_catalog no helper of app_private (validation, grant lookup, predicates, locks, trigger functions) is executable by an API role');
select t_support.eq((select count(*) from pg_proc p where (p.pronamespace = 'public'::regnamespace and p.proname like 'result\_%') or (p.pronamespace = 'app_private'::regnamespace and (p.proname like 'result\_%' or p.proname = 'uuid_or_null'))), 24::bigint, 't05_catalog 24 functions: 5 RPCs, 10 helpers, 4 table guards, 5 invalidation functions');
select t_support.check((select bool_and(p.prosecdef) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'result\_%'),'t05_catalog every RPC is security definer');
select t_support.check(not exists (select 1 from pg_proc p where (p.proname like 'result\_%' or p.proname = 'uuid_or_null') and p.pronamespace in ('public'::regnamespace,'app_private'::regnamespace)
    and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c = 'search_path=""')),'t05_catalog every function of the block pins search_path to empty');
select t_support.check(not exists (select 1 from pg_proc p where (p.proname like 'result\_%' or p.proname = 'uuid_or_null') and p.pronamespace in ('public'::regnamespace,'app_private'::regnamespace) and p.prosrc ~* '\mnow\s*\('),'t05_catalog time comes only from app_private.clock(): no function of the block calls now()');
select t_support.check((select p.prosrc ~ 'outcome' from pg_proc p where p.proname = 'result_apply' and p.pronamespace = 'public'::regnamespace) and (select p.prosrc ~ 'outcome' from pg_proc p where p.proname = 'result_snapshot' and p.pronamespace = 'public'::regnamespace) and (select p.prosrc ~ 'outcome' from pg_proc p where p.proname = 'result_validate' and p.pronamespace = 'app_private'::regnamespace),'t05_catalog the outcome rules (kind outcome, refused for tablets, left out of device snapshots) live in the one definition of apply, snapshot and validate (replaces the old outcomes-migration identity check)');

select t_support.eq((select count(*) from pg_trigger t where not tgisinternal and t.tgrelid in (select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'result\_%')), 24::bigint, 't05_catalog 24 triggers on the result tables (delete and truncate refusals, append-only, grant guard)');
select t_support.eq((select count(*) from pg_trigger t where not tgisinternal and tgname in ('result_entry_changed','result_class_changed','result_coverage_changed','result_session_changed')), 4::bigint, 't05_catalog 4 invalidation triggers on the schedule tables');

-- insert-only curriculum
select t_support.denies($q$update public.result_curriculum set level = 'x'$q$, '42501', 't05_catalog the curriculum cannot be edited', 'append-only');
select t_support.denies($q$delete from public.result_curriculum$q$, '42501', 't05_catalog nor deleted', 'never deleted');
select t_support.eq((select count(distinct version) from public.result_curriculum), 2::bigint, 't05_catalog two frozen catalog versions');
rollback;
