-- 0012 Team and recovery RPCs (M5-1). Teams are a convenience: nothing here touches class
-- links, duties or any authority (D21).

create function public.create_team(p_name text, p_program uuid, p_centres uuid[]) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := pg_catalog.btrim(p_name);
  v_id uuid;
begin
  if v_uid is null or not app_private.has_scope_in_program(v_uid, p_program) then
    raise exception 'an active scope in the program is required' using errcode = '42501';
  end if;
  if v_name is null or v_name = '' then
    raise exception 'a team name is required' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_centres, '{}'::uuid[])) c(id)
             where c.id is null or not exists (select 1 from public.centres x where x.id = c.id and x.active)) then
    raise exception 'every centre must exist and be active' using errcode = '22023';
  end if;
  -- the Team's centres lie inside the owner's active scopes of the program
  if exists (select 1 from unnest(coalesce(p_centres, '{}'::uuid[])) c(id)
             where not app_private.manages(v_uid, p_program, c.id)) then
    raise exception 'every centre must lie inside one of your active scopes' using errcode = '42501';
  end if;
  insert into public.teams (owner_account_id, program_id, name) values (v_uid, p_program, v_name)
    returning id into v_id;
  insert into public.team_centres (team_id, centre_id)
    select distinct v_id, c.id from unnest(coalesce(p_centres, '{}'::uuid[])) c(id);
  perform app_private.write_audit(v_uid, 'team_created', 'team', v_id,
    jsonb_build_object('program_id', p_program, 'team_id', v_id), 'allowed');
  return v_id;
end
$$;
revoke all on function public.create_team(text, uuid, uuid[]) from public, anon;
grant execute on function public.create_team(text, uuid, uuid[]) to authenticated;

create function public.update_team(p_team uuid, p_name text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := pg_catalog.btrim(p_name);
begin
  if auth.uid() is null or not app_private.is_team_owner(p_team) then
    raise exception 'team owner only' using errcode = '42501';
  end if;
  if v_name is null or v_name = '' then
    raise exception 'a team name is required' using errcode = '22023';
  end if;
  update public.teams set name = v_name where id = p_team;
end
$$;
revoke all on function public.update_team(uuid, text) from public, anon;
grant execute on function public.update_team(uuid, text) to authenticated;

create function public.create_team_invite(p_team uuid, p_invitee uuid) returns uuid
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
  if exists (select 1 from public.team_members m where m.team_id = p_team and m.account_id = p_invitee) then
    raise exception 'already a member' using errcode = '55000';
  end if;
  select * into v_invite from public.team_invites where team_id = p_team and invitee_account_id = p_invitee for update;
  if found then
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
revoke all on function public.create_team_invite(uuid, uuid) from public, anon;
grant execute on function public.create_team_invite(uuid, uuid) to authenticated;

-- Port of backend/supabase_rls_reset.sql accept/decline/revoke, with the confirmed-email rule.
create function public.accept_team_invite(invite_id uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.team_invites;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_invite from public.team_invites where id = invite_id and status = 'pending' for update;
  if not found or v_invite.invitee_account_id is distinct from v_uid
     or not app_private.account_confirmed(v_uid)
     or not exists (select 1 from public.teams t where t.id = v_invite.team_id
                    and app_private.has_staff_role(t.owner_account_id, 'programmer', t.program_id) is not null) then
    raise exception 'Invite not found, not pending, or not authorized' using errcode = '42501';
  end if;
  insert into public.team_members (team_id, account_id, role) values (v_invite.team_id, v_uid, 'member')
    on conflict do nothing;
  update public.team_invites set status = 'accepted', responded_at = app_private.clock() where id = invite_id;
end
$$;
revoke all on function public.accept_team_invite(uuid) from public, anon;
grant execute on function public.accept_team_invite(uuid) to authenticated;

create function public.decline_team_invite(invite_id uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.team_invites;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_invite from public.team_invites where id = invite_id and status = 'pending' for update;
  if not found or v_invite.invitee_account_id is distinct from v_uid then
    raise exception 'Invite not found, not pending, or not authorized' using errcode = '42501';
  end if;
  update public.team_invites set status = 'declined', responded_at = app_private.clock() where id = invite_id;
end
$$;
revoke all on function public.decline_team_invite(uuid) from public, anon;
grant execute on function public.decline_team_invite(uuid) to authenticated;

create function public.revoke_team_invite(invite_id uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.team_invites;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_invite from public.team_invites where id = invite_id and status = 'pending' for update;
  if not found or not app_private.is_team_owner(v_invite.team_id) then
    raise exception 'Invite not found, not pending, or not authorized' using errcode = '42501';
  end if;
  update public.team_invites set status = 'revoked', responded_at = app_private.clock() where id = invite_id;
end
$$;
revoke all on function public.revoke_team_invite(uuid) from public, anon;
grant execute on function public.revoke_team_invite(uuid) to authenticated;

-- The owner removes a member, or the member leaves. No effect on class links.
create function public.remove_team_member(p_team uuid, p_account uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not (p_account = v_uid or app_private.is_team_owner(p_team)) then
    raise exception 'owner or the member only' using errcode = '42501';
  end if;
  delete from public.team_members where team_id = p_team and account_id = p_account;
end
$$;
revoke all on function public.remove_team_member(uuid, uuid) from public, anon;
grant execute on function public.remove_team_member(uuid, uuid) to authenticated;

-- One-use recovery grants (shape and behaviour of backend/supabase_recovery.sql; times come
-- from app_private.clock()). The Go server calls finish_recovery_grant; use_recovery_grant is
-- the contract's name for the success case and is kept as a thin alias.
-- Up to 5 live (non-expired, any state) grants per account; a duplicate id answers exactly like a fresh one (nothing is
-- written, nothing is said), so the call is no oracle for ids in use by other accounts.
create function public.register_recovery_grant(p_id text, p_expires timestamptz) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.me_usable()
     or p_expires <= app_private.clock() or p_expires > app_private.clock() + interval '15 minutes' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.password_recovery_grants where expires_at < app_private.clock();
  -- every non-expired grant counts, whatever its state (register + claim in a loop must not grow it)
  if (select count(*) from public.password_recovery_grants g
      where g.user_id = auth.uid()) >= 5 then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.password_recovery_grants (id, user_id, expires_at) values (p_id, auth.uid(), p_expires)
    on conflict (id) do nothing;
end
$$;
revoke all on function public.register_recovery_grant(text, timestamptz) from public, anon;
grant execute on function public.register_recovery_grant(text, timestamptz) to authenticated;

create function public.claim_recovery_grant(p_id text) returns boolean
  language plpgsql security definer set search_path = ''
as $$
declare
  v_changed bigint;
begin
  if auth.uid() is null or not app_private.me_usable() then
    return false;
  end if;
  update public.password_recovery_grants set state = 'claimed'
    where id = p_id and user_id = auth.uid() and expires_at > app_private.clock() and state = 'pending';
  get diagnostics v_changed = row_count;
  return v_changed = 1;
end
$$;
revoke all on function public.claim_recovery_grant(text) from public, anon;
grant execute on function public.claim_recovery_grant(text) to authenticated;

create function public.finish_recovery_grant(p_id text, p_success boolean) returns void
  language sql security definer set search_path = ''
as $$
  update public.password_recovery_grants
    set state = case when p_success then 'used' else 'pending' end
    where id = p_id and user_id = auth.uid() and state = 'claimed' and expires_at > app_private.clock()
      and app_private.me_usable()
$$;
revoke all on function public.finish_recovery_grant(text, boolean) from public, anon;
grant execute on function public.finish_recovery_grant(text, boolean) to authenticated;

create function public.use_recovery_grant(p_id text) returns void
  language sql security definer set search_path = ''
as $$
  select public.finish_recovery_grant(p_id, true)
$$;
revoke all on function public.use_recovery_grant(text) from public, anon;
grant execute on function public.use_recovery_grant(text) to authenticated;
