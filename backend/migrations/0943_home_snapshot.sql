-- The role on Home depends on both the supervisor library and current
-- teaching assignments. Use exactly the projections of the individual reads,
-- with one caller, one clock and no intermediate trip to the browser.
create function public.my_swimming_home(p_teaching boolean)
  returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'library', public.my_session_snapshot(null, null),
    'assignments', case when p_teaching then public.my_instructor_schedule(null, true)->'sessions' else '[]'::jsonb end)
$$;

-- Preserve the account response shape, the per-table caller policies, and the
-- one narrow name lookup for invitations to teams the caller has not joined.
create function public.my_account_snapshot(p_home boolean)
  returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  caps jsonb := public.my_capabilities();
  actor uuid := auth.uid();
begin
  return jsonb_build_object(
    'capabilities', caps,
    'profile', (select jsonb_build_object(
      'id',p.id,'email',p.email,'first_name',p.first_name,'last_name',p.last_name,'preferred_location',p.preferred_location)
      from public.profiles p where p.id = actor),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object(
      'team_id',m.team_id,'role',m.role,
      'teams',case when t.id is not null then jsonb_build_object('name',t.name) end) order by m.team_id)
      from public.team_members m left join public.teams t on t.id=m.team_id where m.account_id=actor),'[]'::jsonb),
    'invites', coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'team_id',i.team_id,'invitee_account_id',i.invitee_account_id,'status',i.status,
      'teams',case when n.team_id is not null then jsonb_build_object('name',n.name) end) order by i.created_at,i.id)
      from public.team_invites i left join public.my_pending_team_names() n on n.team_id=i.team_id
      where i.invitee_account_id=actor and i.status='pending'),'[]'::jsonb),
    'home',case when p_home and (caps->>'emailConfirmed')::boolean then
        public.my_swimming_home(caps->'roles' @> '[{"role":"instructor","programId":null}]'::jsonb) end);
end
$$;

revoke all on function public.my_swimming_home(boolean), public.my_account_snapshot(boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.my_swimming_home(boolean), public.my_account_snapshot(boolean) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.my_swimming_home(boolean)','authenticated','EXECUTE'),
  ('public.my_account_snapshot(boolean)','authenticated','EXECUTE');
