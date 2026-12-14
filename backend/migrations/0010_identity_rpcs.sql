-- 0010 identity RPCs (M5-1): capabilities, own profile, the one-time first central admin,
-- central-admin staff and link tools, and the identity importer steps.
-- Every function pins search_path; definer functions check authority inside; every grant is
-- explicit. Errors: 42501 not allowed, 22023 bad argument, 55000 wrong state, P0002 not found.

-- Screens only; never proof of access. Invoker: it reads only what the caller's policies show.
create function public.my_capabilities() returns jsonb
  language plpgsql stable set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_confirmed boolean;
  v_staff uuid;
  v_roles jsonb;
  v_designations jsonb;
begin
  if v_uid is null or not app_private.me_usable() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  v_confirmed := app_private.me_confirmed();
  v_staff := app_private.me_staff();

  select coalesce(jsonb_agg(x.item order by x.ord), '[]'::jsonb) into v_roles
  from (
    select ar.role_code as ord,
           jsonb_build_object('role', ar.role_code, 'programId', null::uuid, 'scopes', '[]'::jsonb) as item
    from public.account_roles ar
    where ar.account_id = v_uid and ar.revoked_at is null
      and (ar.role_code <> 'central_admin' or app_private.me_is_admin())
    union all
    select r.role_code || r.id::text,
           jsonb_build_object(
             'role', r.role_code, 'programId', r.program_id,
             'scopes', coalesce((
               select jsonb_agg(case when ms.centre_id is not null
                                     then jsonb_build_object('centreId', ms.centre_id)
                                     else jsonb_build_object('familyId', ms.family_id) end
                                order by ms.created_at, ms.id)
               from public.management_scopes ms
               where ms.staff_role_id = r.id and ms.revoked_at is null
                 and ms.effective_from <= app_private.clock()
                 and (ms.effective_to is null or app_private.clock() < ms.effective_to)),
               '[]'::jsonb))
    from public.staff_roles r
    where v_confirmed and v_staff is not null and r.staff_id = v_staff
      and r.revoked_at is null
      and r.effective_from <= app_private.clock()
      and (r.effective_to is null or app_private.clock() < r.effective_to)
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object('programId', r.program_id) order by r.program_id), '[]'::jsonb)
    into v_designations
  from public.staff_roles r
  join public.supervisor_designations d on d.staff_role_id = r.id
  where v_confirmed and v_staff is not null and r.staff_id = v_staff
    and r.revoked_at is null
    and r.effective_from <= app_private.clock()
    and (r.effective_to is null or app_private.clock() < r.effective_to);

  return jsonb_build_object(
    'accountId', v_uid,
    'emailConfirmed', v_confirmed,
    'roles', v_roles,
    'designations', v_designations,
    'staffLinked', v_staff is not null);
end
$$;
revoke all on function public.my_capabilities() from public, anon;
grant execute on function public.my_capabilities() to authenticated;

-- The caller's own staff record in full (staff_ref included). Table access to staff is limited to
-- the basic identity columns because a regular list makes other people's rows visible.
create function public.my_staff_record()
  returns table (id uuid, staff_ref text, display_name text, employment_status text, active boolean)
  language sql stable security definer set search_path = ''
as $$
  select s.id, s.staff_ref, s.display_name::text, s.employment_status, s.active
  from public.staff s
  where s.id = app_private.me_staff() and app_private.me_usable()
$$;
revoke all on function public.my_staff_record() from public, anon;
grant execute on function public.my_staff_record() to authenticated;

-- Updates the three allowed columns on the caller's own row; nothing else exists to update.
create function public.update_my_profile(
  p_first_name text, p_last_name text, p_preferred_location text
) returns public.profiles
  language plpgsql set search_path = ''
as $$
declare
  v_row public.profiles;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  update public.profiles
    set first_name = nullif(pg_catalog.btrim(p_first_name), ''),
        last_name = nullif(pg_catalog.btrim(p_last_name), ''),
        preferred_location = nullif(pg_catalog.btrim(p_preferred_location), '')
    where id = auth.uid()
    returning * into v_row;
  if not found then
    raise exception 'no profile for this account' using errcode = '42501';
  end if;
  return v_row;
end
$$;
revoke all on function public.update_my_profile(text, text, text) from public, anon;
grant execute on function public.update_my_profile(text, text, text) to authenticated;

-- The one-time first central admin. Owner only: no API role holds EXECUTE.
create function public.provision_central_admin(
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

create function public.admin_upsert_staff(
  p_staff_ref text, p_display_name text, p_employment_status text
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_name text := pg_catalog.btrim(p_display_name);
  v_row public.staff;
begin
  if v_actor is null or not app_private.is_central_admin(v_actor) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  if p_staff_ref is null or char_length(p_staff_ref) not between 1 and 64
     or v_name is null or v_name = ''
     or p_employment_status is null or p_employment_status not in ('full_time', 'part_time') then
    raise exception 'invalid staff data' using errcode = '22023';
  end if;
  select * into v_row from public.staff where staff_ref = p_staff_ref for update;
  if not found then
    insert into public.staff (staff_ref, display_name, employment_status, source)
      values (p_staff_ref, v_name, p_employment_status, 'admin_tool')
      returning * into v_row;
    perform app_private.write_audit(v_actor, 'staff_created', 'staff', v_row.id, '{}'::jsonb, 'allowed');
    return v_row.id;
  end if;
  if v_row.display_name is distinct from v_name
     or v_row.employment_status is distinct from p_employment_status then
    -- An appointment is only valid for its employment kind (programmer: full time, supervisor:
    -- part time); changing the kind needs the appointment ended first.
    if v_row.employment_status is distinct from p_employment_status and exists (
        select 1 from public.staff_roles r
        where r.staff_id = v_row.id and r.revoked_at is null
          and ((r.role_code = 'programmer' and p_employment_status <> 'full_time')
            or (r.role_code = 'supervisor' and p_employment_status <> 'part_time'))) then
      raise exception 'end the active appointment before changing employment' using errcode = '55000';
    end if;
    perform pg_catalog.set_config('app_private.employment_change', 'admin_upsert_staff', true);
    update public.staff set display_name = v_name, employment_status = p_employment_status
      where id = v_row.id;
    perform pg_catalog.set_config('app_private.employment_change', '', true);
    perform app_private.write_audit(v_actor, 'staff_updated', 'staff', v_row.id, '{}'::jsonb, 'allowed');
  end if;
  return v_row.id;
end
$$;
revoke all on function public.admin_upsert_staff(text, text, text) from public, anon;
grant execute on function public.admin_upsert_staff(text, text, text) to authenticated;

create function public.admin_link_staff_account(p_staff uuid, p_account uuid) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_link public.staff_identity_links;
begin
  if v_actor is null or not app_private.is_central_admin(v_actor) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  -- lock the staff row first: a concurrent appointment and this link cannot interleave
  perform 1 from public.staff s where s.id = p_staff and s.active for update;
  if not found then
    raise exception 'staff record not found or inactive' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_account)
     or not app_private.account_confirmed(p_account) then
    raise exception 'account must exist, be confirmed and enabled' using errcode = '55000';
  end if;
  select * into v_link from public.staff_identity_links l
    where l.retired_at is null and (l.staff_id = p_staff or l.account_id = p_account);
  if found then
    if v_link.staff_id = p_staff and v_link.account_id = p_account then
      return v_link.id;
    end if;
    raise exception 'staff record or account already has an active link' using errcode = '55000';
  end if;
  -- A staff record that was linked before and still holds an appointment must not pass its
  -- authority to a new account: end the appointments first (or retire with employment_ended).
  if exists (select 1 from public.staff_identity_links l where l.staff_id = p_staff and l.retired_at is not null)
     and app_private.staff_has_active_appointment(p_staff) then
    raise exception 'the staff record still holds appointments; end them before relinking' using errcode = '55000';
  end if;
  insert into public.staff_identity_links
      (staff_id, provider, subject, account_id, verified_at, verified_via, verified_by_account_id)
    values (p_staff, 'supabase_auth', p_account::text, p_account, app_private.clock(), 'admin', v_actor)
    returning * into v_link;
  perform app_private.write_audit(v_actor, 'staff_linked', 'staff_link', v_link.id, '{}'::jsonb, 'allowed');
  return v_link.id;
end
$$;
revoke all on function public.admin_link_staff_account(uuid, uuid) from public, anon;
grant execute on function public.admin_link_staff_account(uuid, uuid) to authenticated;

-- Retiring keeps the row (duty history); authority ends because staff_for_account() only sees
-- active links.
create function public.admin_retire_staff_link(p_link uuid, p_reason text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_link public.staff_identity_links;
  v_scope public.management_scopes;
  v_role public.staff_roles;
begin
  if v_actor is null or not app_private.is_central_admin(v_actor) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('employment_ended', 'relinked', 'error', 'account_closed') then
    raise exception 'invalid retire reason' using errcode = '22023';
  end if;
  -- staff row first (same order as the link and appoint paths), then the link
  perform 1 from public.staff s
    where s.id = (select l.staff_id from public.staff_identity_links l where l.id = p_link) for update;
  select * into v_link from public.staff_identity_links where id = p_link for update;
  if not found then
    raise exception 'link not found' using errcode = 'P0002';
  end if;
  if v_link.retired_at is not null then
    return;
  end if;
  update public.staff_identity_links
    set retired_at = app_private.clock(), retired_reason = p_reason where id = p_link;
  perform app_private.write_audit(v_actor, 'staff_link_retired', 'staff_link', p_link, '{}'::jsonb, 'allowed');
  -- The person left (or the account was closed): their appointments end in the same transaction,
  -- so a later link of the same staff record to another account inherits nothing.
  if p_reason in ('employment_ended', 'account_closed') then
    for v_scope in
      select ms.* from public.management_scopes ms
      join public.staff_roles r on r.id = ms.staff_role_id
      where r.staff_id = v_link.staff_id and ms.revoked_at is null for update of ms
    loop
      update public.management_scopes set revoked_at = app_private.clock(), revoked_by_account_id = v_actor
        where id = v_scope.id;
      perform app_private.write_audit(v_actor, 'scope_ended', 'management_scope', v_scope.id,
        jsonb_strip_nulls(jsonb_build_object('program_id', v_scope.program_id, 'staff_role_id', v_scope.staff_role_id,
          'centre_id', v_scope.centre_id, 'family_id', v_scope.family_id)), 'allowed');
    end loop;
    for v_role in
      select r.* from public.staff_roles r
      where r.staff_id = v_link.staff_id and r.revoked_at is null for update
    loop
      update public.staff_roles
        set revoked_at = app_private.clock(), revoked_by_account_id = v_actor, revoke_reason = 'appointment_ended'
        where id = v_role.id;
      perform app_private.write_audit(v_actor,
        case when v_role.role_code = 'programmer' then 'programmer_appointment_ended' else 'designation_revoked' end,
        'staff_role', v_role.id,
        jsonb_build_object('program_id', v_role.program_id, 'staff_role_id', v_role.id), 'allowed');
    end loop;
  end if;
end
$$;
revoke all on function public.admin_retire_staff_link(uuid, text) from public, anon;
grant execute on function public.admin_retire_staff_link(uuid, text) to authenticated;

-- Importer, steps 1, 3 and the baseline step (service_role only).
-- begin: the open run with the SAME input digest is resumed (its id is returned, nothing new is
-- created); a different digest is refused while any run is open (abandon it first). So a driver
-- that lost its state file after a kill finds its run again by the digest of its input.
create function public.begin_identity_import(p_input_digest text) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.identity_import_runs;
  v_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('swimming-rebuild:identity-import-begin'));
  select * into v_run from public.identity_import_runs where status = 'running' for update;
  if found then
    if v_run.input_digest = p_input_digest then
      return v_run.id;
    end if;
    raise exception 'another import run is still open; resume it with its own input or abandon it' using errcode = '55000';
  end if;
  insert into public.identity_import_runs (input_digest) values (p_input_digest) returning id into v_id;
  return v_id;
end
$$;
revoke all on function public.begin_identity_import(text) from public, anon, authenticated;
grant execute on function public.begin_identity_import(text) to service_role;

-- Explicitly abandons a run (the open one when p_run is null). Nothing the run already applied is
-- undone; a finished run cannot be abandoned. Returns the abandoned run id, or null when nothing
-- was open.
create function public.abandon_identity_import(p_run uuid default null) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.identity_import_runs
    set status = 'abandoned', finished_at = app_private.clock()
    where status = 'running' and (p_run is null or id = p_run)
    returning id into v_id;
  if v_id is null then
    if p_run is not null and not exists (select 1 from public.identity_import_runs where id = p_run) then
      raise exception 'import run not found' using errcode = 'P0002';
    end if;
    return null;
  end if;
  perform app_private.write_audit(null, 'identity_import_abandoned', 'identity_import_run', v_id, '{}'::jsonb, 'allowed');
  return v_id;
end
$$;
revoke all on function public.abandon_identity_import(uuid) from public, anon, authenticated;
grant execute on function public.abandon_identity_import(uuid) to service_role;

-- Baseline step: every account that exists in Auth gets its profile and its single Instructor role,
-- whether or not the import links it. Banned and unconfirmed accounts get the same baseline as
-- everyone (exactly what the sign-up trigger gives a new account: ensure_account_baseline does not
-- look at bans or confirmation); every authorization predicate still refuses them until they are
-- usable and confirmed, so unbanning or confirming later needs no import. Source is 'import'.
-- Idempotent and resumable: accounts are taken in id order after the run's cursor, p_batch at a
-- time; the call that sees a short batch marks the step done. One audit row per batch that created
-- anything (the run id only); a replay that creates nothing writes nothing.
create function public.import_account_baselines(p_run uuid, p_batch integer default 500) returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.identity_import_runs;
  v_ids uuid[];
  v_id uuid;
  v_new_profiles integer := 0;
  v_new_roles integer := 0;
  v_seen integer;
  v_done boolean;
  v_totals jsonb;
begin
  if p_batch is null or p_batch < 1 or p_batch > 5000 then
    raise exception 'batch size must be between 1 and 5000' using errcode = '22023';
  end if;
  select * into v_run from public.identity_import_runs where id = p_run for update;
  if not found or v_run.status <> 'running' then
    raise exception 'import run not found or not running' using errcode = '55000';
  end if;
  select coalesce(array_agg(q.id order by q.id), '{}'::uuid[]) into v_ids
  from (select u.id from auth.users u
        where v_run.baseline_cursor is null or u.id > v_run.baseline_cursor
        order by u.id limit p_batch) q;
  foreach v_id in array v_ids loop
    if not exists (select 1 from public.profiles p where p.id = v_id) then
      v_new_profiles := v_new_profiles + 1;
    end if;
    if not exists (select 1 from public.account_roles r where r.account_id = v_id and r.role_code = 'instructor') then
      v_new_roles := v_new_roles + 1;
    end if;
    perform app_private.ensure_account_baseline(v_id, 'import');
  end loop;
  v_seen := coalesce(pg_catalog.array_length(v_ids, 1), 0);
  v_done := v_seen < p_batch;
  v_totals := jsonb_build_object(
    'accounts', coalesce((v_run.baseline_counts ->> 'accounts')::integer, 0) + v_seen,
    'profiles_created', coalesce((v_run.baseline_counts ->> 'profiles_created')::integer, 0) + v_new_profiles,
    'roles_created', coalesce((v_run.baseline_counts ->> 'roles_created')::integer, 0) + v_new_roles);
  update public.identity_import_runs
    set baseline_cursor = case when v_seen > 0 then v_ids[v_seen] else baseline_cursor end,
        baseline_done = v_done,
        baseline_counts = v_totals
    where id = p_run;
  if v_new_profiles + v_new_roles > 0 then
    perform app_private.write_audit(null, 'account_baselines_applied', 'identity_import_run', p_run, '{}'::jsonb, 'allowed');
  end if;
  return jsonb_build_object('done', v_done, 'accounts_seen', v_seen, 'profiles_created', v_new_profiles,
    'roles_created', v_new_roles, 'totals', v_totals);
end
$$;
revoke all on function public.import_account_baselines(uuid, integer) from public, anon, authenticated;
grant execute on function public.import_account_baselines(uuid, integer) to service_role;

create function public.finish_identity_import(p_run uuid, p_status text, p_counts jsonb) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('complete', 'interrupted') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  -- Counts only: an object of small numbers under short snake_case keys (no names, no emails).
  if p_counts is null or pg_catalog.jsonb_typeof(p_counts) <> 'object'
     or pg_catalog.length(p_counts::text) > 2000
     or exists (select 1 from pg_catalog.jsonb_each(p_counts) e
                where e.key !~ '^[a-z_]{1,40}$' or pg_catalog.jsonb_typeof(e.value) <> 'number') then
    raise exception 'counts must be an object of numbers' using errcode = '22023';
  end if;
  if p_status = 'complete' and exists (
      select 1 from public.identity_import_runs r
      where r.id = p_run and r.status = 'running' and not r.baseline_done) then
    raise exception 'the account baseline step has not completed' using errcode = '55000';
  end if;
  update public.identity_import_runs
    set status = p_status, counts = p_counts, finished_at = app_private.clock()
    where id = p_run and status = 'running';
  if not found then
    raise exception 'import run not found or not running' using errcode = 'P0002';
  end if;
end
$$;
revoke all on function public.finish_identity_import(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.finish_identity_import(uuid, text, jsonb) to service_role;

-- Importer, step 2: one explicit synthetic input row (Q3). Never matches by name or email.
-- Returns 'applied', 'unchanged' or 'held:<reason>'. A replay of the same input changes nothing.
create function public.import_staff_link(
  p_run uuid, p_staff_ref text, p_display_name text, p_employment_status text,
  p_provider text, p_subject text, p_account_id uuid, p_verified_at timestamptz
) returns text
  language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.identity_import_runs;
  v_name text := pg_catalog.btrim(p_display_name);
  v_staff public.staff;
  v_link public.staff_identity_links;
  v_reason text;
  v_hold uuid;
  v_new_staff boolean := false;
  v_prior text;
begin
  select * into v_run from public.identity_import_runs where id = p_run for share;
  if not found or v_run.status <> 'running' then
    raise exception 'import run not found or not running' using errcode = '55000';
  end if;
  if p_staff_ref is null or char_length(p_staff_ref) not between 1 and 64
     or v_name is null or v_name = ''
     or p_employment_status is null or p_employment_status not in ('full_time', 'part_time')
     or p_provider is null or p_provider !~ '^[a-z_]{2,30}$'
     or p_subject is null or char_length(p_subject) not between 1 and 200
     or p_verified_at is null then
    raise exception 'invalid import row' using errcode = '22023';
  end if;

  if p_account_id is null or not exists (select 1 from auth.users u where u.id = p_account_id) then
    v_reason := 'account_missing';
  elsif not app_private.account_usable(p_account_id) then
    v_reason := 'account_disabled';
  elsif not app_private.account_confirmed(p_account_id) then
    v_reason := 'account_unconfirmed';
  elsif p_provider = 'supabase_auth' and p_subject <> p_account_id::text then
    v_reason := 'subject_conflict';
  else
    select * into v_staff from public.staff where staff_ref = p_staff_ref for update;
    -- Exactly the same link already active: nothing to change.
    select * into v_link from public.staff_identity_links l
      where l.provider = p_provider and l.subject = p_subject and l.retired_at is null;
    if found then
      if v_link.account_id = p_account_id and v_staff.id is not null and v_link.staff_id = v_staff.id then
        perform app_private.ensure_account_baseline(p_account_id, 'import');
        return 'unchanged';
      end if;
      v_reason := case when v_link.import_run_id = p_run then 'duplicate_input' else 'subject_conflict' end;
    elsif exists (select 1 from public.staff_identity_links l
                  where l.account_id = p_account_id and l.retired_at is null) then
      v_reason := 'subject_conflict';
    elsif v_staff.id is not null then
      select * into v_link from public.staff_identity_links l
        where l.staff_id = v_staff.id and l.retired_at is null;
      if found then
        v_reason := case when v_link.import_run_id = p_run then 'duplicate_input' else 'staff_conflict' end;
      elsif exists (select 1 from public.staff_identity_links l where l.staff_id = v_staff.id and l.retired_at is not null)
            and app_private.staff_has_active_appointment(v_staff.id) then
        -- a relink of a record that still holds appointments would inherit them
        v_reason := 'staff_has_appointments';
      end if;
    end if;
  end if;

  if v_reason is not null then
    -- Replays are idempotent: the conflict reasons (subject_conflict, staff_conflict, duplicate_input)
    -- are one class, because which of them applies depends on whether the earlier row came from this
    -- run or an earlier one. An open hold of the class for the same (provider, subject, staff_ref)
    -- answers with ITS reason and writes nothing.
    if v_reason in ('subject_conflict', 'staff_conflict', 'duplicate_input') then
      select h.reason into v_prior from public.staff_identity_link_holds h
        where h.provider = p_provider and h.subject = p_subject and h.staff_ref = p_staff_ref
          and h.resolved_at is null and h.reason in ('subject_conflict', 'staff_conflict', 'duplicate_input')
        order by h.created_at, h.id limit 1;
      if found then
        return 'held:' || v_prior;
      end if;
    end if;
    insert into public.staff_identity_link_holds (staff_ref, provider, subject, account_id, reason, import_run_id)
      values (p_staff_ref, p_provider, p_subject, p_account_id, v_reason, p_run)
      on conflict (provider, subject, reason) where resolved_at is null do nothing
      returning id into v_hold;
    if v_hold is not null then
      perform app_private.write_audit(null, 'staff_link_held', 'staff_link', v_hold, '{}'::jsonb, 'allowed');
    end if;
    return 'held:' || v_reason;
  end if;

  perform app_private.ensure_account_baseline(p_account_id, 'import');
  if v_staff.id is null then
    insert into public.staff (staff_ref, display_name, employment_status, source)
      values (p_staff_ref, v_name, p_employment_status, 'import')
      returning * into v_staff;
    v_new_staff := true;
  end if;
  insert into public.staff_identity_links
      (staff_id, provider, subject, account_id, verified_at, verified_via, import_run_id)
    values (v_staff.id, p_provider, p_subject, p_account_id, p_verified_at, 'import', p_run)
    returning * into v_link;
  if v_new_staff then
    perform app_private.write_audit(null, 'staff_created', 'staff', v_staff.id, '{}'::jsonb, 'allowed');
  end if;
  perform app_private.write_audit(null, 'staff_linked', 'staff_link', v_link.id, '{}'::jsonb, 'allowed');
  return 'applied';
end
$$;
revoke all on function public.import_staff_link(uuid, text, text, text, text, text, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.import_staff_link(uuid, text, text, text, text, text, uuid, timestamptz)
  to service_role;

-- Hold resolution is audited and goes through here only (no direct update on the table).
create function public.resolve_identity_hold(p_hold uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_hold public.staff_identity_link_holds;
begin
  if v_actor is null or not app_private.is_central_admin(v_actor) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  select * into v_hold from public.staff_identity_link_holds where id = p_hold for update;
  if not found then
    raise exception 'hold not found' using errcode = 'P0002';
  end if;
  if v_hold.resolved_at is not null then
    return;
  end if;
  update public.staff_identity_link_holds
    set resolved_at = app_private.clock(), resolved_by_account_id = v_actor where id = p_hold;
  perform app_private.write_audit(v_actor, 'staff_link_hold_resolved', 'staff_link', p_hold, '{}'::jsonb, 'allowed');
end
$$;
revoke all on function public.resolve_identity_hold(uuid) from public, anon;
grant execute on function public.resolve_identity_hold(uuid) to authenticated;

-- Every identity link of a staff record, retired ones included, for the central admin (the table
-- has no admin policy). Ids, state and timestamps only: no email, no name.
create function public.admin_list_staff_links(p_staff uuid)
  returns table (link_id uuid, staff_id uuid, account_id uuid, verified_via text, verified_at timestamptz,
                 created_at timestamptz, retired_at timestamptz, retired_reason text)
  language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.is_central_admin(auth.uid()) then
    raise exception 'central admin only' using errcode = '42501';
  end if;
  return query
    select l.id, l.staff_id, l.account_id, l.verified_via, l.verified_at, l.created_at, l.retired_at, l.retired_reason
    from public.staff_identity_links l
    where l.staff_id = p_staff
    order by l.created_at, l.id;
end
$$;
revoke all on function public.admin_list_staff_links(uuid) from public, anon;
grant execute on function public.admin_list_staff_links(uuid) to authenticated;
