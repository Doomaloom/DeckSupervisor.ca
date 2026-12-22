-- An upload from a selected session still needs the other matching sessions
-- to catch ambiguous CSVs. Read both views with the same caller and snapshot.
create function public.my_targeted_import(p_session uuid, p_blocks jsonb)
  returns jsonb language plpgsql stable strict security invoker set search_path = ''
as $$
declare
  options jsonb := public.my_session_snapshot(null, p_blocks);
begin
  if options->'sessions' @> jsonb_build_array(jsonb_build_object('id', p_session)) then
    return jsonb_build_object('options', options, 'target', public.my_session_snapshot(p_session, null));
  end if;
  return jsonb_build_object('options', options);
end
$$;

revoke all on function public.my_targeted_import(uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.my_targeted_import(uuid,jsonb) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.my_targeted_import(uuid,jsonb)','authenticated','EXECUTE');
