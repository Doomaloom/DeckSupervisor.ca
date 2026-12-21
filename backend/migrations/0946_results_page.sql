-- The supervisor's first attendance screen needs a session header, the
-- prepared registry and the first bounded page. Keep this invoker-rights:
-- the same functions still authorize the registry and every class read.
create function public.my_results_page(p_session uuid)
  returns json language plpgsql volatile strict security invoker set search_path = ''
as $$
declare
  detail jsonb := public.my_session_snapshot(p_session,null);
  selected jsonb := detail->'sessions'->0;
  registry jsonb;
  ids uuid[];
  first_page json;
begin
  if selected->>'id' is distinct from p_session::text
      or selected->>'archived_at' is not null
      or selected->>'responsible' is distinct from 'true' then
    return json_build_object('detail',detail);
  end if;

  perform public.prepare_result_registry(p_session);
  registry := public.result_registry(p_session);
  -- The client continues in the registry's class order, including when the
  -- first 32 classes alone require more than one page of records.
  ids := array(
    select (course->>'classId')::uuid
    from jsonb_array_elements(registry->'courses') with ordinality as c(course,position)
    group by course->>'classId' order by min(position) limit 32
  );
  if cardinality(ids) > 0 then
    first_page := public.read_current_results(p_session,registry->>'datasetId',ids);
  end if;
  return json_build_object('detail',detail,
    'results',json_build_object('registry',registry,'current',first_page));
end
$$;
revoke all on function public.my_results_page(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_results_page(uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.my_results_page(uuid)','authenticated','EXECUTE');
