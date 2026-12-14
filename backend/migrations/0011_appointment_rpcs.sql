-- 0011 appointment RPCs (M5-1): the D13/D15/D22 matrix and the two lookup functions.
-- Authority is checked inside each definer function; denials raise 42501 (a raise also rolls
-- back anything written before it, so "denied" audit rows exist only where a function returns).

create function public.appoint_programmer(p_staff uuid, p_program uuid) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_staff public.staff;
  v_id uuid;
begin
  if v_actor is null or not app_private.is_central_admin(v_actor) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  select * into v_staff from public.staff where id = p_staff and active for update;
  if not found then
    raise exception 'staff record not found or inactive' using errcode = 'P0002';
  end if;
  if v_staff.employment_status <> 'full_time' then
    raise exception 'a programmer must be full-time staff' using errcode = '55000';
  end if;
  if p_staff = app_private.staff_for_account(v_actor) then
    raise exception 'an administrator cannot appoint their own staff record' using errcode = '42501';
  end if;
  if not exists (select 1 from public.program_roles pr where pr.program_id = p_program and pr.role_code = 'programmer') then
    raise exception 'the program does not use the programmer role' using errcode = '22023';
  end if;
  select r.id into v_id from public.staff_roles r
    where r.staff_id = p_staff and r.program_id = p_program and r.role_code = 'programmer' and r.revoked_at is null;
  if found then
    return v_id;
  end if;
  insert into public.staff_roles (staff_id, role_code, program_id, grantor_account_id, grantor_staff_id, effective_from)
    values (p_staff, 'programmer', p_program, v_actor, app_private.staff_for_account(v_actor), app_private.clock())
    returning id into v_id;
  perform app_private.write_audit(v_actor, 'programmer_appointed', 'staff_role', v_id,
    jsonb_build_object('program_id', p_program, 'staff_role_id', v_id), 'allowed');
  return v_id;
end
$$;
revoke all on function public.appoint_programmer(uuid, uuid) from public, anon;
grant execute on function public.appoint_programmer(uuid, uuid) to authenticated;

-- Only the central admin writes scopes; a programmer can never add or widen their own (U3).
create function public.add_management_scope(
  p_staff_role uuid, p_centre uuid, p_family uuid, p_effective_to timestamptz default null
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.staff_roles;
  v_id uuid;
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
    where id = p_staff_role and role_code = 'programmer' and revoked_at is null for share;
  if not found then
    raise exception 'an active programmer appointment is required' using errcode = '55000';
  end if;
  if p_centre is not null and not exists (select 1 from public.centres c where c.id = p_centre and c.active) then
    raise exception 'centre not found or inactive' using errcode = 'P0002';
  end if;
  if p_family is not null and not exists (select 1 from public.families f where f.id = p_family) then
    raise exception 'family not found' using errcode = 'P0002';
  end if;
  select ms.id into v_id from public.management_scopes ms
    where ms.staff_role_id = p_staff_role and ms.revoked_at is null
      and ms.centre_id is not distinct from p_centre and ms.family_id is not distinct from p_family;
  if found then
    return v_id;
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
revoke all on function public.add_management_scope(uuid, uuid, uuid, timestamptz) from public, anon;
grant execute on function public.add_management_scope(uuid, uuid, uuid, timestamptz) to authenticated;

-- management_scopes has no reason column; the reason is validated and not stored.
create function public.end_management_scope(p_scope uuid, p_reason text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_scope public.management_scopes;
begin
  if v_actor is null or not app_private.is_central_admin(v_actor) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('ended', 'local_change', 'citywide_revocation', 'appointment_ended') then
    raise exception 'invalid reason' using errcode = '22023';
  end if;
  select * into v_scope from public.management_scopes where id = p_scope for update;
  if not found then
    raise exception 'scope not found' using errcode = 'P0002';
  end if;
  if v_scope.revoked_at is not null then
    return;
  end if;
  update public.management_scopes set revoked_at = app_private.clock(), revoked_by_account_id = v_actor
    where id = p_scope;
  perform app_private.write_audit(v_actor, 'scope_ended', 'management_scope', p_scope,
    jsonb_strip_nulls(jsonb_build_object('program_id', v_scope.program_id, 'staff_role_id', v_scope.staff_role_id,
      'centre_id', v_scope.centre_id, 'family_id', v_scope.family_id)), 'allowed');
end
$$;
revoke all on function public.end_management_scope(uuid, text) from public, anon;
grant execute on function public.end_management_scope(uuid, text) to authenticated;

-- Programmer appointments only; a supervisor row goes through revoke_designation.
create function public.end_staff_role(p_staff_role uuid, p_reason text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.staff_roles;
begin
  if v_actor is null or not app_private.is_central_admin(v_actor) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('ended', 'local_change', 'citywide_revocation', 'appointment_ended') then
    raise exception 'invalid reason' using errcode = '22023';
  end if;
  select * into v_role from public.staff_roles where id = p_staff_role for update;
  if not found then
    raise exception 'appointment not found' using errcode = 'P0002';
  end if;
  if v_role.role_code <> 'programmer' then
    raise exception 'use revoke_designation for a supervisor' using errcode = '22023';
  end if;
  if v_role.revoked_at is not null then
    return;
  end if;
  update public.staff_roles
    set revoked_at = app_private.clock(), revoked_by_account_id = v_actor, revoke_reason = p_reason
    where id = p_staff_role;
  perform app_private.write_audit(v_actor, 'programmer_appointment_ended', 'staff_role', p_staff_role,
    jsonb_build_object('program_id', v_role.program_id, 'staff_role_id', p_staff_role), 'allowed');
end
$$;
revoke all on function public.end_staff_role(uuid, text) from public, anon;
grant execute on function public.end_staff_role(uuid, text) to authenticated;

-- A programmer with an active scope designates a part-time employee as supervisor. Eligibility
-- is citywide: the scope bounds nothing about where the supervisor may later work.
create function public.designate_supervisor(
  p_staff uuid, p_program uuid, p_scope uuid, p_part_time_confirmed boolean
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_prog_role uuid;
  v_my_staff uuid;
  v_scope public.management_scopes;
  v_target public.staff;
  v_existing uuid;
  v_appointed_by uuid;
  v_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  v_prog_role := app_private.has_staff_role(v_actor, 'programmer', p_program);
  if v_prog_role is null then
    raise exception 'an active programmer role in the program is required' using errcode = '42501';
  end if;
  v_my_staff := app_private.staff_for_account(v_actor);
  select * into v_scope from public.management_scopes ms
    where ms.id = p_scope and ms.staff_role_id = v_prog_role and ms.program_id = p_program
      and ms.revoked_at is null and ms.effective_from <= app_private.clock()
      and (ms.effective_to is null or app_private.clock() < ms.effective_to);
  if not found then
    raise exception 'an active scope of the caller in the program is required' using errcode = '42501';
  end if;
  if p_part_time_confirmed is distinct from true then
    raise exception 'part-time confirmation is required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.program_roles pr where pr.program_id = p_program and pr.role_code = 'supervisor') then
    raise exception 'the program does not use the supervisor role' using errcode = '22023';
  end if;
  if p_staff = v_my_staff then
    raise exception 'cannot designate oneself' using errcode = '42501';
  end if;
  select * into v_target from public.staff where id = p_staff and active for update;
  if not found or v_target.employment_status <> 'part_time' then
    raise exception 'the target must be active part-time staff' using errcode = '55000';
  end if;
  select r.id, d.appointed_by_staff_id into v_existing, v_appointed_by
    from public.staff_roles r join public.supervisor_designations d on d.staff_role_id = r.id
    where r.staff_id = p_staff and r.program_id = p_program and r.role_code = 'supervisor' and r.revoked_at is null;
  if found then
    if v_appointed_by = v_my_staff then
      return v_existing;
    end if;
    raise exception 'the staff member already holds an active designation' using errcode = '55000';
  end if;
  insert into public.staff_roles (staff_id, role_code, program_id, grantor_account_id, grantor_staff_id, effective_from)
    values (p_staff, 'supervisor', p_program, v_actor, v_my_staff, app_private.clock())
    returning id into v_id;
  insert into public.supervisor_designations
      (staff_role_id, appointed_by_staff_id, appointing_scope_id, part_time_confirmed_by_account_id, part_time_confirmed_at)
    values (v_id, v_my_staff, p_scope, v_actor, app_private.clock());
  perform app_private.write_audit(v_actor, 'supervisor_designated', 'staff_role', v_id,
    jsonb_strip_nulls(jsonb_build_object('program_id', p_program, 'staff_role_id', v_id,
      'centre_id', v_scope.centre_id, 'family_id', v_scope.family_id)), 'allowed');
  return v_id;
end
$$;
revoke all on function public.designate_supervisor(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.designate_supervisor(uuid, uuid, uuid, boolean) to authenticated;

-- p_designation is the supervisor's staff_roles id (the primary key of supervisor_designations).
-- The reason is validated; the stored reason is always 'citywide_revocation' (contract).
create function public.revoke_designation(p_designation uuid, p_reason text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.staff_roles;
  v_scope public.management_scopes;
begin
  if v_actor is null or not app_private.can_revoke_designation(v_actor, p_designation) then
    raise exception 'not allowed to revoke this designation' using errcode = '42501';
  end if;
  if p_reason is not null and p_reason not in ('ended', 'local_change', 'citywide_revocation', 'appointment_ended') then
    raise exception 'invalid reason' using errcode = '22023';
  end if;
  select * into v_role from public.staff_roles where id = p_designation for update;
  if v_role.revoked_at is not null then
    return;
  end if;
  update public.staff_roles
    set revoked_at = app_private.clock(), revoked_by_account_id = v_actor, revoke_reason = 'citywide_revocation'
    where id = p_designation;
  select ms.* into v_scope from public.supervisor_designations d
    join public.management_scopes ms on ms.id = d.appointing_scope_id
    where d.staff_role_id = p_designation;
  perform app_private.write_audit(v_actor, 'designation_revoked', 'staff_role', p_designation,
    jsonb_strip_nulls(jsonb_build_object('program_id', v_role.program_id, 'staff_role_id', p_designation,
      'centre_id', v_scope.centre_id, 'family_id', v_scope.family_id)), 'allowed');
end
$$;
revoke all on function public.revoke_designation(uuid, text) from public, anon;
grant execute on function public.revoke_designation(uuid, text) to authenticated;

-- Exact (case-insensitive) email match: no listing, no wildcards, at most one row, target must
-- be confirmed. 'session_link' depends on the schedule block (0100+): until app_private.
-- session_responsible(uuid, uuid, timestamptz) and public.sessions exist it denies; it calls that
-- function with three arguments, the third being app_private.clock(), to match its registered
-- signature. 'team_invite' needs the Team's owner with an active scope in the Team's program.
create function public.lookup_account(p_email text, p_purpose text, p_context uuid)
  returns table (account_id uuid, display_name text)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_allowed boolean := false;
  v_program uuid;
  v_centre uuid;
  v_team_program uuid;
begin
  if v_uid is null or not app_private.me_usable() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_email is null or char_length(v_email) < 3 or position('@' in v_email) < 2 then
    raise exception 'an exact email address is required' using errcode = '22023';
  end if;
  if p_purpose = 'team_invite' then
    -- the Team's owner, with an active scope in the Team's program
    select t.program_id into v_team_program from public.teams t where t.id = p_context;
    v_allowed := v_team_program is not null and app_private.is_team_owner(p_context)
                 and app_private.has_scope_in_program(v_uid, v_team_program);
  elsif p_purpose = 'session_link' then
    if p_context is not null
       and pg_catalog.to_regclass('public.sessions') is not null
       and pg_catalog.to_regprocedure('app_private.session_responsible(uuid,uuid,timestamptz)') is not null then
      execute 'select app_private.session_responsible($1, $2, $3)' into v_allowed
        using v_uid, p_context, app_private.clock();
      if not coalesce(v_allowed, false) then
        execute 'select s.program_id, s.centre_id from public.sessions s where s.id = $1'
          into v_program, v_centre using p_context;
        v_allowed := v_program is not null and app_private.manages(v_uid, v_program, v_centre);
      end if;
    end if;
  else
    raise exception 'unknown purpose' using errcode = '22023';
  end if;
  if not coalesce(v_allowed, false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select p.id,
           nullif(pg_catalog.btrim(pg_catalog.concat_ws(' ', p.first_name, p.last_name)), '')::text
    from public.profiles p
    where pg_catalog.lower(p.email) = v_email and app_private.account_confirmed(p.id)
    limit 1;
end
$$;
revoke all on function public.lookup_account(text, text, uuid) from public, anon;
grant execute on function public.lookup_account(text, text, uuid) to authenticated;

-- Programmer with an ACTIVE scope in the program only. Exact term: at least 3 characters, equal to
-- the whole display name or to one whole word of it (case-insensitive); no substring, no wildcard.
-- Active part-time staff only, at most 25 rows. Rate limiting is the Go layer's job.
create function public.search_part_time_staff(p_program uuid, p_term text, p_limit integer default 25)
  returns table (staff_id uuid, display_name text)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_term text := pg_catalog.lower(pg_catalog.btrim(p_term));
  v_limit integer := least(coalesce(p_limit, 25), 25);
begin
  if v_uid is null or not app_private.has_scope_in_program(v_uid, p_program) then
    raise exception 'an active scope in the program is required' using errcode = '42501';
  end if;
  if v_term is null or char_length(v_term) < 3 or v_limit < 1 then
    raise exception 'search term of at least 3 characters required' using errcode = '22023';
  end if;
  return query
    select s.id, s.display_name::text
    from public.staff s
    where s.employment_status = 'part_time' and s.active
      and (pg_catalog.lower(s.display_name) = v_term
        or v_term = any (pg_catalog.regexp_split_to_array(pg_catalog.lower(s.display_name), '[^[:alnum:]]+')))
    order by s.display_name, s.id
    limit v_limit;
end
$$;
revoke all on function public.search_part_time_staff(uuid, text, integer) from public, anon;
grant execute on function public.search_part_time_staff(uuid, text, integer) to authenticated;

-- Regular lists (soft affinity, never access). The table has no direct write path: a programmer
-- with an active scope over the place adds ACTIVE PART-TIME staff here. Unknown, inactive, full-time
-- and out-of-scope all answer the same way, so the call is no existence probe.
create function public.add_regular_list_member(
  p_staff uuid, p_centre uuid, p_family uuid, p_effective_to timestamptz default null
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_program uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if (p_centre is null) = (p_family is null) then
    raise exception 'give exactly one of centre or family' using errcode = '22023';
  end if;
  v_program := app_private.program_managing_place(v_uid, p_centre, p_family);
  if v_program is null
     or not exists (select 1 from public.staff s
                    where s.id = p_staff and s.active and s.employment_status = 'part_time') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_effective_to is not null and p_effective_to <= app_private.clock() then
    raise exception 'effective_to must be in the future' using errcode = '22023';
  end if;
  select l.id into v_id from public.staff_regular_lists l
    where l.staff_id = p_staff and l.centre_id is not distinct from p_centre
      and l.family_id is not distinct from p_family
      and (l.effective_to is null or app_private.clock() < l.effective_to);
  if found then
    return v_id;
  end if;
  insert into public.staff_regular_lists (staff_id, centre_id, family_id, effective_from, effective_to)
    values (p_staff, p_centre, p_family, app_private.clock(), p_effective_to)
    returning id into v_id;
  perform app_private.write_audit(v_uid, 'regular_list_added', 'staff_regular_list', v_id,
    jsonb_strip_nulls(jsonb_build_object('program_id', v_program, 'centre_id', p_centre, 'family_id', p_family)),
    'allowed');
  return v_id;
end
$$;
revoke all on function public.add_regular_list_member(uuid, uuid, uuid, timestamptz) from public, anon;
grant execute on function public.add_regular_list_member(uuid, uuid, uuid, timestamptz) to authenticated;

create function public.remove_regular_list_member(p_list uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.staff_regular_lists;
  v_program uuid;
begin
  if v_uid is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from public.staff_regular_lists where id = p_list for update;
  if found then
    v_program := app_private.program_managing_place(v_uid, v_row.centre_id, v_row.family_id);
  end if;
  if not found or v_program is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.staff_regular_lists where id = p_list;
  perform app_private.write_audit(v_uid, 'regular_list_removed', 'staff_regular_list', p_list,
    jsonb_strip_nulls(jsonb_build_object('program_id', v_program, 'centre_id', v_row.centre_id,
      'family_id', v_row.family_id)), 'allowed');
end
$$;
revoke all on function public.remove_regular_list_member(uuid) from public, anon;
grant execute on function public.remove_regular_list_member(uuid) to authenticated;
