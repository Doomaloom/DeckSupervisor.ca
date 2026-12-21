-- Reuse both existing permission checks. Only an active manager with setup
-- access can receive the combined page. Setup progress is private to its own
-- screen and term totals have a separate scope.
create function public.my_report_card_page(p_session uuid)
  returns jsonb language plpgsql stable strict security invoker set search_path = ''
as $$
declare
  setup jsonb := public.my_setup_snapshot(p_session);
  result jsonb := jsonb_build_object('detail', setup->'detail');
begin
  if setup ? 'progress' and setup#>>'{detail,sessions,0,id}' = p_session::text then
    result := result || jsonb_build_object('report_cards', jsonb_build_object(
      'snapshot', public.read_report_card_counts(p_session),
      'record', setup->'record'));
  end if;
  return result;
end
$$;

revoke all on function public.my_report_card_page(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_report_card_page(uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.my_report_card_page(uuid)','authenticated','EXECUTE');
