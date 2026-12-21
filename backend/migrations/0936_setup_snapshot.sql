-- Only the setup screen needs the layout and the caller's private choices.
-- Keep normal session details small and retain each table's visibility rules.
create function public.my_setup_snapshot(p_session uuid)
  returns jsonb language plpgsql stable strict security invoker set search_path = ''
as $$
declare
  detail jsonb := public.my_session_snapshot(p_session,null);
  selected jsonb := detail->'sessions'->0;
begin
  if selected->>'archived_at' is null and
     ((selected->>'responsible')::boolean or (selected->>'oversees')::boolean) then
    return jsonb_build_object(
      'detail',detail,
      'progress',public.session_setup(p_session,null),
      'record',(select jsonb_build_object('session_id',s.session_id,'revision',s.revision,
          'data',s.data,'updated_at',s.updated_at)
        from public.schematics s where s.session_id=p_session));
  end if;
  return jsonb_build_object('detail',detail);
end
$$;
revoke all on function public.my_setup_snapshot(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_setup_snapshot(uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.my_setup_snapshot(uuid)','authenticated','EXECUTE');
