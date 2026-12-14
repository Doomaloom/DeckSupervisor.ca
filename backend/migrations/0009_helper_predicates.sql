-- 0009 helper predicates (M5-1). All are definer, stable, with a pinned empty search_path, and
-- are the only code that reads auth.users or the appointment tables on behalf of policies.
-- Every time test goes through app_private.clock().
-- Two kinds of function live here. The parameterised predicates (they take an account id or a
-- timestamp) are executable by service_role and the owner only: an authenticated caller must not be
-- able to ask about somebody else's account or about another moment. Policies and invoker code use
-- the zero-argument "me_" wrappers at the end, which bind auth.uid() and clock() themselves.

create function app_private.account_usable(p_account uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_account
      and (u.banned_until is null or u.banned_until <= app_private.clock()))
$$;

-- The "shared access" predicate (Q4): usable AND the email is confirmed.
create function app_private.account_confirmed(p_account uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.account_usable(p_account)
    and exists (
      select 1 from auth.users u
      where u.id = p_account
        and u.email_confirmed_at is not null
        and u.email_confirmed_at <= app_private.clock())
$$;

create function app_private.is_central_admin(p_account uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.account_roles ar
    where ar.account_id = p_account and ar.role_code = 'central_admin' and ar.revoked_at is null)
    and app_private.account_confirmed(p_account)
$$;

-- The single active link decides which staff record an account is. A hold, a name match or an
-- old table never produces a result.
create function app_private.staff_for_account(p_account uuid) returns uuid
  language sql stable security definer set search_path = ''
as $$
  select l.staff_id
  from public.staff_identity_links l
  join public.staff s on s.id = l.staff_id
  where l.account_id = p_account and l.retired_at is null and s.active
    and app_private.account_usable(p_account)
$$;

create function app_private.has_staff_role(
  p_account uuid, p_role text, p_program uuid, p_at timestamptz default null
) returns uuid
  language sql stable security definer set search_path = ''
as $$
  select r.id
  from public.staff_roles r
  where r.staff_id = app_private.staff_for_account(p_account)
    and r.role_code = p_role
    and r.program_id = p_program
    and r.revoked_at is null
    and r.effective_from <= coalesce(p_at, app_private.clock())
    and (r.effective_to is null or coalesce(p_at, app_private.clock()) < r.effective_to)
    and app_private.account_confirmed(p_account)
$$;

-- Place AND program must match on the SAME scope row: Cedar Swimming plus Birch Camps
-- denies Cedar Camps.
create function app_private.manages(
  p_account uuid, p_program uuid, p_centre uuid, p_at timestamptz default null
) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.management_scopes ms
    where ms.staff_role_id = app_private.has_staff_role(p_account, 'programmer', p_program, p_at)
      and ms.program_id = p_program
      and ms.revoked_at is null
      and ms.effective_from <= coalesce(p_at, app_private.clock())
      and (ms.effective_to is null or coalesce(p_at, app_private.clock()) < ms.effective_to)
      and (ms.centre_id = p_centre
        or exists (
          select 1 from public.family_centres fc
          where fc.family_id = ms.family_id and fc.centre_id = p_centre
            and fc.effective_from <= coalesce(p_at, app_private.clock())
            and (fc.effective_to is null or coalesce(p_at, app_private.clock()) < fc.effective_to))))
$$;

-- A single-centre scope never manages the family.
create function app_private.manages_family(
  p_account uuid, p_program uuid, p_family uuid, p_at timestamptz default null
) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.management_scopes ms
    where ms.staff_role_id = app_private.has_staff_role(p_account, 'programmer', p_program, p_at)
      and ms.program_id = p_program
      and ms.family_id = p_family
      and ms.revoked_at is null
      and ms.effective_from <= coalesce(p_at, app_private.clock())
      and (ms.effective_to is null or coalesce(p_at, app_private.clock()) < ms.effective_to))
$$;

-- Citywide: no centre argument (D15).
create function app_private.is_designated_supervisor(
  p_account uuid, p_program uuid, p_at timestamptz default null
) returns uuid
  language sql stable security definer set search_path = ''
as $$
  select r.id
  from public.staff_roles r
  join public.supervisor_designations d on d.staff_role_id = r.id
  where r.id = app_private.has_staff_role(p_account, 'supervisor', p_program, p_at)
$$;

-- The appointing programmer, while the appointing scope and their programmer row are active,
-- or the central admin. Any other programmer, a former programmer and the supervisor: false.
create function app_private.can_revoke_designation(
  p_actor uuid, p_designation uuid, p_at timestamptz default null
) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.supervisor_designations d where d.staff_role_id = p_designation)
    and (
      app_private.is_central_admin(p_actor)
      or exists (
        select 1
        from public.supervisor_designations d
        join public.management_scopes ms on ms.id = d.appointing_scope_id
        where d.staff_role_id = p_designation
          and d.appointed_by_staff_id = app_private.staff_for_account(p_actor)
          and ms.revoked_at is null
          and ms.effective_from <= coalesce(p_at, app_private.clock())
          and (ms.effective_to is null or coalesce(p_at, app_private.clock()) < ms.effective_to)
          and ms.staff_role_id = app_private.has_staff_role(p_actor, 'programmer', ms.program_id, p_at)))
$$;

-- Teams: convenience only. Owning a Team requires still being a programmer in its program.
create function app_private.is_team_owner(p_team uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = p_team
      and t.owner_account_id = auth.uid()
      and app_private.has_staff_role(auth.uid(), 'programmer', t.program_id) is not null)
$$;

create function app_private.is_team_member(p_team uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.team_members m
    where m.team_id = p_team and m.account_id = auth.uid())
    and app_private.account_usable(auth.uid())
$$;

-- Helpers added by this block (not in the contract's list) so that no policy needs a
-- cross-table subquery, which would recurse through row level security:

-- Any program: does an active scope of the account cover this centre or family?
create function app_private.manages_place(
  p_account uuid, p_centre uuid, p_family uuid, p_at timestamptz default null
) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.program_roles pr
    where pr.role_code = 'programmer'
      and case
        when p_centre is not null then app_private.manages(p_account, pr.program_id, p_centre, p_at)
        when p_family is not null then app_private.manages_family(p_account, pr.program_id, p_family, p_at)
        else false end)
$$;

-- The scope row belongs to the account's own staff record (no activity test).
create function app_private.owns_scope(p_account uuid, p_scope uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.management_scopes ms
    join public.staff_roles r on r.id = ms.staff_role_id
    where ms.id = p_scope and r.staff_id = app_private.staff_for_account(p_account))
$$;

-- The staff member is on a regular list that an active scope of the account covers, and is still
-- active part-time staff (a list entry left over from an employment change shows nothing). Used ONLY
-- by the staff row policy, which exposes the basic identity columns (no staff_ref, no source).
create function app_private.covers_staff(p_account uuid, p_staff uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.staff_regular_lists l
    join public.staff s on s.id = l.staff_id
    where l.staff_id = p_staff
      and s.active and s.employment_status = 'part_time'
      and l.effective_from <= app_private.clock()
      and (l.effective_to is null or app_private.clock() < l.effective_to)
      and app_private.manages_place(p_account, l.centre_id, l.family_id))
$$;

-- An active programmer appointment AND at least one active scope in the program. A programmer whose
-- scopes all ended keeps the title but not the directory, Team or lookup tools.
create function app_private.has_scope_in_program(p_account uuid, p_program uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.management_scopes ms
    where ms.staff_role_id = app_private.has_staff_role(p_account, 'programmer', p_program)
      and ms.program_id = p_program
      and ms.revoked_at is null
      and ms.effective_from <= app_private.clock()
      and (ms.effective_to is null or app_private.clock() < ms.effective_to))
$$;

-- The program under which an active scope of the account covers the place, or null. Used to name
-- the program in audit rows of regular-list changes.
create function app_private.program_managing_place(p_account uuid, p_centre uuid, p_family uuid)
  returns uuid
  language sql stable security definer set search_path = ''
as $$
  select pr.program_id
  from public.program_roles pr
  where pr.role_code = 'programmer'
    and case
      when p_centre is not null then app_private.manages(p_account, pr.program_id, p_centre)
      when p_family is not null then app_private.manages_family(p_account, pr.program_id, p_family)
      else false end
  order by pr.program_id
  limit 1
$$;

-- Does the staff record still hold an appointment that has not ended: a staff_roles row (programmer
-- or supervisor/designation) or a management scope of one of its roles? Relinking such a record to
-- another account would hand the new account the old holder's authority.
create function app_private.staff_has_active_appointment(p_staff uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
      select 1 from public.staff_roles r
      where r.staff_id = p_staff and r.revoked_at is null
        and (r.effective_to is null or app_private.clock() < r.effective_to))
    or exists (
      select 1 from public.management_scopes ms
      join public.staff_roles r on r.id = ms.staff_role_id
      where r.staff_id = p_staff and ms.revoked_at is null
        and (ms.effective_to is null or app_private.clock() < ms.effective_to))
$$;

-- Who may read a staff_roles row (also used for supervisor_designations): the central admin; the
-- holder through their own link; for supervisor rows, the programmer whose own scope made the
-- appointment. A regular list never makes an appointment visible.
create function app_private.can_see_staff_role(p_account uuid, p_staff_role uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.is_central_admin(p_account)
    or exists (
      select 1 from public.staff_roles r
      where r.id = p_staff_role
        and (
          r.staff_id = app_private.staff_for_account(p_account)
          or (r.role_code = 'supervisor' and exists (
            select 1 from public.supervisor_designations d
            join public.management_scopes ms on ms.id = d.appointing_scope_id
            where d.staff_role_id = r.id
              and ms.staff_role_id = app_private.has_staff_role(p_account, 'programmer', ms.program_id)))))
$$;

-- Who may read an audit row (policy helper): own actions, central admin, or a programmer whose
-- active scope matches the row's program and (centre or family).
create function app_private.can_read_audit(p_actor uuid, p_scope jsonb) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (
    p_actor = auth.uid()
    or app_private.is_central_admin(auth.uid())
    or (p_scope ? 'program_id' and (
      (p_scope ? 'centre_id'
        and app_private.manages(auth.uid(), (p_scope ->> 'program_id')::uuid, (p_scope ->> 'centre_id')::uuid))
      or (p_scope ? 'family_id'
        and app_private.manages_family(auth.uid(), (p_scope ->> 'program_id')::uuid, (p_scope ->> 'family_id')::uuid)))))
$$;

revoke all on function
  app_private.account_usable(uuid),
  app_private.account_confirmed(uuid),
  app_private.is_central_admin(uuid),
  app_private.staff_for_account(uuid),
  app_private.has_staff_role(uuid, text, uuid, timestamptz),
  app_private.manages(uuid, uuid, uuid, timestamptz),
  app_private.manages_family(uuid, uuid, uuid, timestamptz),
  app_private.is_designated_supervisor(uuid, uuid, timestamptz),
  app_private.can_revoke_designation(uuid, uuid, timestamptz),
  app_private.manages_place(uuid, uuid, uuid, timestamptz),
  app_private.owns_scope(uuid, uuid),
  app_private.covers_staff(uuid, uuid),
  app_private.program_managing_place(uuid, uuid, uuid),
  app_private.has_scope_in_program(uuid, uuid),
  app_private.staff_has_active_appointment(uuid),
  app_private.can_see_staff_role(uuid, uuid)
  from public, authenticated;
grant execute on function
  app_private.account_usable(uuid),
  app_private.account_confirmed(uuid),
  app_private.is_central_admin(uuid),
  app_private.staff_for_account(uuid),
  app_private.has_staff_role(uuid, text, uuid, timestamptz),
  app_private.manages(uuid, uuid, uuid, timestamptz),
  app_private.manages_family(uuid, uuid, uuid, timestamptz),
  app_private.is_designated_supervisor(uuid, uuid, timestamptz),
  app_private.can_revoke_designation(uuid, uuid, timestamptz),
  app_private.manages_place(uuid, uuid, uuid, timestamptz),
  app_private.owns_scope(uuid, uuid),
  app_private.covers_staff(uuid, uuid),
  app_private.program_managing_place(uuid, uuid, uuid),
  app_private.has_scope_in_program(uuid, uuid),
  app_private.staff_has_active_appointment(uuid),
  app_private.can_see_staff_role(uuid, uuid)
  to service_role;

-- Predicates that already bind auth.uid() inside (their arguments are objects, not accounts).
-- can_read_audit receives the audit row's own actor column; the answer depends only on auth.uid().
revoke all on function
  app_private.is_team_owner(uuid),
  app_private.is_team_member(uuid),
  app_private.can_read_audit(uuid, jsonb)
  from public;
grant execute on function
  app_private.is_team_owner(uuid),
  app_private.is_team_member(uuid),
  app_private.can_read_audit(uuid, jsonb)
  to authenticated, service_role;

-- ---- "me" wrappers: the only predicates an authenticated caller (and a policy) can reach -------
-- Each is bound to auth.uid() and clock(); null (no session) is false or null. There is no way to
-- point one at another account or another moment.

create function app_private.me_usable() returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.account_usable(auth.uid()), false) $$;

create function app_private.me_confirmed() returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.account_confirmed(auth.uid()), false) $$;

create function app_private.me_is_admin() returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.is_central_admin(auth.uid()), false) $$;

create function app_private.me_staff() returns uuid
  language sql stable security definer set search_path = ''
as $$ select app_private.staff_for_account(auth.uid()) $$;

-- The caller's active programmer appointment in the program (staff_roles id) or null.
create function app_private.me_programmer_role(p_program uuid) returns uuid
  language sql stable security definer set search_path = ''
as $$ select app_private.has_staff_role(auth.uid(), 'programmer', p_program) $$;

create function app_private.me_has_scope_in_program(p_program uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.has_scope_in_program(auth.uid(), p_program), false) $$;

-- A Team's centres lie inside the owner's active scopes of the Team's program.
create function app_private.me_manages_team_centre(p_team uuid, p_centre uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = p_team and t.owner_account_id = auth.uid()
      and app_private.manages(auth.uid(), t.program_id, p_centre))
$$;

create function app_private.me_manages_place(p_centre uuid, p_family uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.manages_place(auth.uid(), p_centre, p_family), false) $$;

create function app_private.me_owns_scope(p_scope uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.owns_scope(auth.uid(), p_scope), false) $$;

create function app_private.me_can_see_staff_role(p_staff_role uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_see_staff_role(auth.uid(), p_staff_role), false) $$;

create function app_private.me_covers_staff(p_staff uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.covers_staff(auth.uid(), p_staff), false) $$;

revoke all on function
  app_private.me_usable(), app_private.me_confirmed(), app_private.me_is_admin(), app_private.me_staff(),
  app_private.me_programmer_role(uuid), app_private.me_has_scope_in_program(uuid), app_private.me_manages_team_centre(uuid, uuid), app_private.me_manages_place(uuid, uuid),
  app_private.me_owns_scope(uuid), app_private.me_can_see_staff_role(uuid), app_private.me_covers_staff(uuid)
  from public;
grant execute on function
  app_private.me_usable(), app_private.me_confirmed(), app_private.me_is_admin(), app_private.me_staff(),
  app_private.me_programmer_role(uuid), app_private.me_has_scope_in_program(uuid), app_private.me_manages_team_centre(uuid, uuid), app_private.me_manages_place(uuid, uuid),
  app_private.me_owns_scope(uuid), app_private.me_can_see_staff_role(uuid), app_private.me_covers_staff(uuid)
  to authenticated, service_role;
