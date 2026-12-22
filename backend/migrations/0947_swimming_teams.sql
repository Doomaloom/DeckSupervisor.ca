-- The team picker and its first panel share one RLS snapshot. The optional
-- selection only changes which visible team opens. It grants no access.
create function public.my_swimming_teams(p_manage boolean, p_selected uuid)
  returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  swimming constant uuid := '00000000-0000-0000-0000-000000005001';
  actor uuid := auth.uid();
  manage boolean := coalesce(p_manage, false) and app_private.me_has_scope_in_program(swimming);
  choices jsonb;
  selected jsonb;
  team uuid;
  panel jsonb;
  centres jsonb := '[]';
begin
  if actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- Keep owned teams first, then joined teams, each in the original picker order.
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'name', t.name, 'owner', manage and t.owner_account_id = actor)
    order by (manage and t.owner_account_id = actor) desc, t.name, t.id), '[]'::jsonb)
    into choices
  from public.teams t
  where t.program_id = swimming
    and ((manage and t.owner_account_id = actor) or exists (
      select 1 from public.team_members m where m.team_id = t.id and m.account_id = actor));

  if manage then
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)
      order by c.name, c.id), '[]'::jsonb) into centres
    from public.centres c
    where c.active and app_private.me_manages(swimming, c.id);
  end if;

  select item into selected from jsonb_array_elements(choices) item where item->>'id' = p_selected::text;
  selected := coalesce(selected, choices->0);
  if selected is not null then
    team := (selected->>'id')::uuid;
    panel := jsonb_build_object(
      'team_id', team,
      'members', coalesce((select jsonb_agg(to_jsonb(m) order by m.account_id)
        from public.team_member_names(team) m), '[]'::jsonb),
      'invites', case when (selected->>'owner')::boolean then
        coalesce((select jsonb_agg(jsonb_build_object(
          'id', i.id, 'invitee_account_id', i.invitee_account_id) order by i.created_at, i.id)
          from public.team_invites i
          where i.team_id = team and i.invited_by_account_id = actor and i.status = 'pending'), '[]'::jsonb)
        else '[]'::jsonb end);
  end if;
  return jsonb_build_object('account_id', actor, 'can_manage', manage,
    'teams', choices, 'centres', centres, 'panel', panel);
end
$$;

revoke all on function public.my_swimming_teams(boolean,uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_swimming_teams(boolean,uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.my_swimming_teams(boolean,uuid)','authenticated','EXECUTE');
