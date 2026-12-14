-- 0005 appointments (M5-1): staff_roles, management_scopes, supervisor_designations.
-- Written only by the definer RPCs of 0010/0011; the guards below are a second lock.

create table public.staff_roles (
  id uuid not null default gen_random_uuid() primary key,
  staff_id uuid not null references public.staff(id) on delete restrict,
  role_code text not null check (role_code not in ('instructor','central_admin')),
  program_id uuid not null,
  grantor_account_id uuid not null references public.profiles(id) on delete restrict,
  grantor_staff_id uuid references public.staff(id) on delete restrict,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  revoked_at timestamptz,
  revoked_by_account_id uuid references public.profiles(id) on delete restrict,
  revoke_reason text check (revoke_reason in ('ended','local_change','citywide_revocation','appointment_ended')),
  created_at timestamptz not null default now(),
  foreign key (program_id, role_code) references public.program_roles(program_id, role_code) on delete restrict,
  unique (id, program_id),
  unique (id, role_code),
  check (effective_to is null or effective_to > effective_from),
  check ((revoked_at is null) = (revoked_by_account_id is null) and (revoked_at is null) = (revoke_reason is null))
);
create unique index staff_roles_active_key
  on public.staff_roles (staff_id, program_id, role_code) where revoked_at is null;

-- staff_roles_guard: programmer needs a full-time employee, supervisor a part-time one, and
-- nobody appoints themself (the grantor must not be the account linked to the staff record).
create function app_private.staff_roles_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
begin
  select s.employment_status into v_status from public.staff s where s.id = new.staff_id;
  if new.role_code = 'programmer' and v_status is distinct from 'full_time' then
    raise exception 'programmer requires full-time staff' using errcode = '23514';
  end if;
  if new.role_code = 'supervisor' and v_status is distinct from 'part_time' then
    raise exception 'supervisor requires part-time staff' using errcode = '23514';
  end if;
  if exists (
      select 1 from public.staff_identity_links l
      where l.staff_id = new.staff_id and l.retired_at is null
        and l.account_id = new.grantor_account_id) then
    raise exception 'an account cannot appoint its own staff record' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.staff_roles_guard() from public;
create trigger staff_roles_guard before insert on public.staff_roles
  for each row execute function app_private.staff_roles_guard();

-- Update and delete guards equal to the insert guards in strictness: an appointment's identity
-- columns never change after insert (only the revocation columns may), and appointments are never
-- deleted (they are duty and audit history).
create function app_private.staff_roles_immutable_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'appointments are never deleted' using errcode = '42501';
  end if;
  if (new.id, new.staff_id, new.role_code, new.program_id, new.grantor_account_id, new.grantor_staff_id,
      new.effective_from, new.effective_to, new.created_at)
     is distinct from
     (old.id, old.staff_id, old.role_code, old.program_id, old.grantor_account_id, old.grantor_staff_id,
      old.effective_from, old.effective_to, old.created_at) then
    raise exception 'only the revocation columns of an appointment may change' using errcode = '42501';
  end if;
  if old.revoked_at is not null and (new.revoked_at, new.revoked_by_account_id, new.revoke_reason)
     is distinct from (old.revoked_at, old.revoked_by_account_id, old.revoke_reason) then
    raise exception 'a revoked appointment is final' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.staff_roles_immutable_guard() from public;
create trigger staff_roles_immutable_guard before update or delete on public.staff_roles
  for each row execute function app_private.staff_roles_immutable_guard();

create table public.management_scopes (
  id uuid not null default gen_random_uuid() primary key,
  staff_role_id uuid not null,
  program_id uuid not null,
  centre_id uuid references public.centres(id) on delete restrict,
  family_id uuid references public.families(id) on delete restrict,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  revoked_at timestamptz,
  created_by_account_id uuid not null references public.profiles(id) on delete restrict,
  revoked_by_account_id uuid references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (staff_role_id, program_id) references public.staff_roles(id, program_id) on delete restrict,
  check ((centre_id is null) <> (family_id is null)),
  check (effective_to is null or effective_to > effective_from),
  check ((revoked_at is null) = (revoked_by_account_id is null))
);
create unique index management_scopes_active_centre
  on public.management_scopes (staff_role_id, centre_id) where centre_id is not null and revoked_at is null;
create unique index management_scopes_active_family
  on public.management_scopes (staff_role_id, family_id) where family_id is not null and revoked_at is null;
create index management_scopes_place on public.management_scopes (program_id, centre_id, family_id);

create function app_private.management_scopes_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
      select 1 from public.staff_roles r
      where r.id = new.staff_role_id and r.role_code = 'programmer') then
    raise exception 'a management scope belongs to a programmer appointment' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.management_scopes_guard() from public;
create trigger management_scopes_guard before insert on public.management_scopes
  for each row execute function app_private.management_scopes_guard();

create table public.supervisor_designations (
  staff_role_id uuid primary key,
  role_code text not null default 'supervisor' check (role_code = 'supervisor'),
  appointed_by_staff_id uuid not null references public.staff(id) on delete restrict,
  appointing_scope_id uuid not null references public.management_scopes(id) on delete restrict,
  part_time_confirmed_by_account_id uuid not null references public.profiles(id) on delete restrict,
  part_time_confirmed_at timestamptz not null,
  foreign key (staff_role_id, role_code) references public.staff_roles(id, role_code) on delete restrict
);
create index supervisor_designations_scope_idx on public.supervisor_designations (appointing_scope_id);

create function app_private.management_scopes_immutable_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'scopes are never deleted' using errcode = '42501';
  end if;
  if (new.id, new.staff_role_id, new.program_id, new.centre_id, new.family_id, new.effective_from,
      new.effective_to, new.created_by_account_id, new.created_at)
     is distinct from
     (old.id, old.staff_role_id, old.program_id, old.centre_id, old.family_id, old.effective_from,
      old.effective_to, old.created_by_account_id, old.created_at) then
    raise exception 'only the revocation columns of a scope may change' using errcode = '42501';
  end if;
  if old.revoked_at is not null and (new.revoked_at, new.revoked_by_account_id)
     is distinct from (old.revoked_at, old.revoked_by_account_id) then
    raise exception 'a revoked scope is final' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.management_scopes_immutable_guard() from public;
create trigger management_scopes_immutable_guard before update or delete on public.management_scopes
  for each row execute function app_private.management_scopes_immutable_guard();

-- TRUNCATE (also by cascade from staff or profiles) never wipes appointment history.
create function app_private.appointments_no_truncate() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'appointment tables are never truncated' using errcode = '42501';
end
$$;
revoke all on function app_private.appointments_no_truncate() from public;
create trigger staff_roles_no_truncate before truncate on public.staff_roles
  for each statement execute function app_private.appointments_no_truncate();
create trigger management_scopes_no_truncate before truncate on public.management_scopes
  for each statement execute function app_private.appointments_no_truncate();
create trigger supervisor_designations_no_truncate before truncate on public.supervisor_designations
  for each statement execute function app_private.appointments_no_truncate();

alter table public.staff_roles enable row level security;
alter table public.staff_roles force row level security;
alter table public.management_scopes enable row level security;
alter table public.management_scopes force row level security;
alter table public.supervisor_designations enable row level security;
alter table public.supervisor_designations force row level security;
revoke all on public.staff_roles, public.management_scopes, public.supervisor_designations
  from public, anon, authenticated, service_role;
