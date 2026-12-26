-- Hosted auth.users permits a missing creation timestamp. Fail closed when
-- the one-time admin setup cutoff cannot be established.
create or replace function public.provision_central_admin(
  p_account_id uuid, p_not_created_after timestamptz, p_note text default null
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_setup public.admin_setup;
  v_created timestamptz;
  v_role uuid;
begin
  if p_account_id is null or p_not_created_after is null then
    raise exception 'account and reference time are required' using errcode = '22023';
  end if;
  select * into v_setup from public.admin_setup where id = 1 for update;
  if not found then
    raise exception 'admin_setup row is missing' using errcode = '55000';
  end if;
  if v_setup.consumed_at is not null then
    raise exception 'central admin setup was already used' using errcode = '55000';
  end if;
  select u.created_at into v_created from auth.users u where u.id = p_account_id;
  if not found or not exists (select 1 from public.profiles p where p.id = p_account_id) then
    raise exception 'account does not exist' using errcode = '23503';
  end if;
  if not app_private.account_confirmed(p_account_id) then
    raise exception 'account must be confirmed and enabled' using errcode = '55000';
  end if;
  if v_created is null then
    raise exception 'account creation time is required' using errcode = '42501';
  end if;
  if v_created > p_not_created_after then
    raise exception 'account was created after the setup reference' using errcode = '42501';
  end if;
  update public.admin_setup
    set consumed_at = app_private.clock(), consumed_by_account = p_account_id,
        reference_cutoff = p_not_created_after, note = p_note
    where id = 1;
  insert into public.account_roles (account_id, role_code, source)
    values (p_account_id, 'central_admin', 'setup')
    returning id into v_role;
  perform app_private.write_audit(null, 'central_admin_provisioned', 'account', p_account_id,
    '{}'::jsonb, 'allowed');
  return v_role;
end
$$;
revoke all on function public.provision_central_admin(uuid, timestamptz, text)
  from public, anon, authenticated, service_role;
