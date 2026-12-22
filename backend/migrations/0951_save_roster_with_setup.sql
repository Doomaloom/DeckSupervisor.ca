-- When the importer is opening the session, return its setup data with
-- the print revisions. The caller sees the same rows as a separate read.
create function public.save_roster_with_setup(
  p_session uuid, p_expected_revision integer, p_rosters jsonb,
  p_baselines jsonb, p_empty_hash text
) returns jsonb
  language plpgsql security invoker set search_path = ''
as $$
declare
  saved jsonb;
  page jsonb;
begin
  saved := public.save_roster_batch(p_session, p_expected_revision, p_rosters, p_baselines, p_empty_hash);
  -- Only the optional read can fail independently. Keep all write errors
  -- visible and let the browser reopen the page if a snapshot is unavailable.
  begin
    page := public.my_setup_snapshot(p_session);
  exception when others then
    return saved;
  end;
  return saved || jsonb_build_object('setup', page);
end
$$;

revoke all on function public.save_roster_with_setup(uuid,integer,jsonb,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_roster_with_setup(uuid,integer,jsonb,jsonb,text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.save_roster_with_setup(uuid,integer,jsonb,jsonb,text)','authenticated','EXECUTE');
