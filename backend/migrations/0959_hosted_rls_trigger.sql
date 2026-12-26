-- Some Supabase projects install this public event trigger before the first
-- application migration. It only needs the implicit pg_catalog lookup. Keep
-- automatic RLS enabled, but remove direct API access to the definer.
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.rls_auto_enable()')
      and p.prorettype = 'pg_catalog.event_trigger'::regtype
      and p.proowner = current_user::regrole
  ) then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated, service_role;
    alter function public.rls_auto_enable() set search_path = '';
  end if;
end
$$;
