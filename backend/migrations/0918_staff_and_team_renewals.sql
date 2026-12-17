-- Serialize grants for a role and preserve the history of expired assignments.
create or replace function public.add_management_scope(
  p_staff_role uuid, p_centre uuid, p_family uuid, p_effective_to timestamptz default null
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.staff_roles;
  v_id uuid;
  v_end timestamptz;
begin
  if v_actor is null or not app_private.is_central_admin(v_actor) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  if (p_centre is null) = (p_family is null) then
    raise exception 'give exactly one of centre or family' using errcode = '22023';
  end if;
  if p_effective_to is not null and p_effective_to <= app_private.clock() then
    raise exception 'effective_to must be in the future' using errcode = '22023';
  end if;
  select * into v_role from public.staff_roles
    where id = p_staff_role and role_code = 'programmer' and revoked_at is null for update;
  if not found then
    raise exception 'an active programmer appointment is required' using errcode = '55000';
  end if;
  if p_centre is not null and not exists (select 1 from public.centres c where c.id = p_centre and c.active) then
    raise exception 'centre not found or inactive' using errcode = 'P0002';
  end if;
  if p_family is not null and not exists (select 1 from public.families f where f.id = p_family) then
    raise exception 'family not found' using errcode = 'P0002';
  end if;
  select ms.id, ms.effective_to into v_id, v_end from public.management_scopes ms
    where ms.staff_role_id = p_staff_role and ms.revoked_at is null
      and ms.centre_id is not distinct from p_centre and ms.family_id is not distinct from p_family
    for update;
  if found then
    if v_end is null or v_end > app_private.clock() then
      return v_id;
    end if;
    perform public.end_management_scope(v_id, 'ended');
  end if;
  insert into public.management_scopes
      (staff_role_id, program_id, centre_id, family_id, effective_from, effective_to, created_by_account_id)
    values (p_staff_role, v_role.program_id, p_centre, p_family, app_private.clock(), p_effective_to, v_actor)
    returning id into v_id;
  perform app_private.write_audit(v_actor, 'scope_added', 'management_scope', v_id,
    jsonb_strip_nulls(jsonb_build_object('program_id', v_role.program_id, 'staff_role_id', p_staff_role,
      'centre_id', p_centre, 'family_id', p_family)), 'allowed');
  return v_id;
end
$$;

create or replace function public.create_team_invite(p_team uuid, p_invitee uuid) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.team_invites;
begin
  if v_uid is null or not app_private.is_team_owner(p_team) then
    raise exception 'team owner only' using errcode = '42501';
  end if;
  if p_invitee is null or p_invitee = v_uid
     or not exists (select 1 from public.profiles p where p.id = p_invitee)
     or not app_private.account_confirmed(p_invitee) then
    raise exception 'the invitee must be another confirmed account' using errcode = '55000';
  end if;
  -- Wait for any acceptance to commit before reading membership in a fresh statement.
  select * into v_invite from public.team_invites where team_id = p_team and invitee_account_id = p_invitee for update;
  if exists (select 1 from public.team_members m where m.team_id = p_team and m.account_id = p_invitee) then
    raise exception 'already a member' using errcode = '55000';
  end if;
  if v_invite.id is not null then
    if v_invite.status <> 'pending' then
      update public.team_invites
        set status = 'pending', responded_at = null, invited_by_account_id = v_uid, created_at = app_private.clock()
        where id = v_invite.id;
    end if;
  else
    insert into public.team_invites (team_id, invitee_account_id, invited_by_account_id)
      values (p_team, p_invitee, v_uid) returning * into v_invite;
  end if;
  perform app_private.write_audit(v_uid, 'team_invite_sent', 'account', p_invitee,
    jsonb_build_object('team_id', p_team), 'allowed');
  return v_invite.id;
end
$$;
