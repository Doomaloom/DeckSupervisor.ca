-- final_10 catalog audit: the generic lints over the WHOLE built schema (every block that has
-- been built so far), run after all t*.sql files. Same functions as t01_10_catalog.sql; kept
-- here so that tables, functions and grants added by later blocks are held to the same rules.
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.eq((select count(*) from t_support.audit_rls()), 0::bigint, 'final every table in public and app_private has RLS enabled and forced');
select t_support.eq((select count(*) from t_support.audit_policies()), 0::bigint, 'final no always-true write policy; no policy open to public or anon');
select t_support.eq((select count(*) from t_support.audit_definers()), 0::bigint, 'final no security definer function without a pinned search_path');
select t_support.eq((select count(*) from t_support.audit_function_exposure()), 0::bigint, 'final no function in public or app_private executable by PUBLIC or anon');
select t_support.eq((select count(*) from t_support.audit_table_grants()), 0::bigint, 'final no PUBLIC/anon table privilege, no TRUNCATE/REFERENCES/TRIGGER, no grant option');
select t_support.eq((select count(*) from t_support.audit_grant_policy_pairs()), 0::bigint, 'final every authenticated table grant has a policy for that command');
select t_support.eq((select count(*) from t_support.audit_clock()), 0::bigint, 'final the clock offset is zero');
select t_support.eq((select count(*) from app_private.schema_migrations), (select count(*) from app_private.schema_migrations where checksum ~ '^[0-9a-f]{64}$'), 'final every ledger row has a checksum');
select t_support.check(not exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname in ('sessions_auth', 'refresh_tokens', 'auth_sessions')),
  'final no framework auth or session tables in public');
rollback;
