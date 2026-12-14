-- 0101 shifts, meetings, duties (M5-3): a dated work interval at one centre for one program, one
-- class occurrence inside it, and one holder for one role on it. Instants are absolute
-- (timestamptz); the centre's zone is used only to build them (materialise_shifts, 0120).
-- Written only by the definer RPCs of 0120; guards below are a second lock. Policies: 0150.

create table public.shifts (
  id uuid not null default gen_random_uuid() primary key,
  centre_id uuid not null references public.centres(id) on delete restrict,
  program_id uuid not null references public.programs(id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_by_account_id uuid not null references public.profiles(id) on delete restrict,
  cancelled_at timestamptz,
  cancelled_by_account_id uuid references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (starts_at < ends_at),
  check ((cancelled_at is null) = (cancelled_by_account_id is null)),
  unique (id, centre_id, program_id)
);
create index shifts_scope_time on public.shifts (centre_id, program_id, starts_at);

-- A shift is never deleted and, once cancelled, stays cancelled. Only the cancellation columns
-- change, and only from null.
create function app_private.shifts_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'shifts are never deleted' using errcode = '42501';
  end if;
  if (new.id, new.centre_id, new.program_id, new.starts_at, new.ends_at, new.created_by_account_id, new.created_at)
     is distinct from
     (old.id, old.centre_id, old.program_id, old.starts_at, old.ends_at, old.created_by_account_id, old.created_at) then
    raise exception 'only the cancellation columns of a shift may change' using errcode = '42501';
  end if;
  if old.cancelled_at is not null
     and (new.cancelled_at, new.cancelled_by_account_id) is distinct from (old.cancelled_at, old.cancelled_by_account_id) then
    raise exception 'a cancelled shift stays cancelled' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.shifts_guard() from public, anon;
create trigger shifts_guard before update or delete on public.shifts
  for each row execute function app_private.shifts_guard();
create trigger shifts_no_truncate before truncate on public.shifts
  for each statement execute function app_private.schedule_no_truncate();

create table public.meetings (
  id uuid not null default gen_random_uuid() primary key,
  class_id uuid not null,
  program_id uuid not null,
  centre_id uuid not null,
  shift_id uuid not null,
  lesson_date date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (class_id, program_id, centre_id) references public.classes(id, program_id, centre_id) on delete restrict,
  foreign key (shift_id, centre_id, program_id) references public.shifts(id, centre_id, program_id) on delete restrict,
  check (starts_at < ends_at),
  unique (class_id, lesson_date)
);
create index meetings_shift_idx on public.meetings (shift_id);

-- meetings_inside_shift: a meeting lies inside its shift and its lesson date is the local date of
-- its start in the centre's zone.
create function app_private.meetings_inside_shift() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_shift public.shifts;
  v_zone text;
begin
  select * into v_shift from public.shifts s where s.id = new.shift_id;
  if not found or new.starts_at < v_shift.starts_at or new.ends_at > v_shift.ends_at then
    raise exception 'a meeting must lie inside its shift' using errcode = '23514';
  end if;
  select c.time_zone into v_zone from public.centres c where c.id = v_shift.centre_id;
  if new.lesson_date is distinct from (new.starts_at at time zone v_zone)::date then
    raise exception 'the lesson date must be the local date of the meeting in the centre zone' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.meetings_inside_shift() from public, anon;
create trigger meetings_inside_shift before insert or update on public.meetings
  for each row execute function app_private.meetings_inside_shift();

create function app_private.schedule_rows_immutable() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'rows of % are never changed or deleted', tg_table_name using errcode = '42501';
end
$$;
revoke all on function app_private.schedule_rows_immutable() from public, anon;
create trigger meetings_immutable before update or delete on public.meetings
  for each row execute function app_private.schedule_rows_immutable();
create trigger meetings_no_truncate before truncate on public.meetings
  for each statement execute function app_private.schedule_no_truncate();

create table public.duties (
  id uuid not null default gen_random_uuid() primary key,
  shift_id uuid not null references public.shifts(id) on delete restrict,
  role_code text not null references public.roles(code) on delete restrict
    check (role_code in ('instructor', 'supervisor')),
  session_instructor_id uuid references public.session_instructors(id) on delete restrict,
  designation_id uuid references public.supervisor_designations(staff_role_id) on delete restrict,
  created_by_account_id uuid not null references public.profiles(id) on delete restrict,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check ((role_code = 'instructor' and session_instructor_id is not null and designation_id is null)
      or (role_code = 'supervisor' and designation_id is not null and session_instructor_id is null)),
  unique (id, shift_id)
);
create unique index duties_instructor_once on public.duties (shift_id, session_instructor_id)
  where session_instructor_id is not null and cancelled_at is null;
create unique index duties_supervisor_once on public.duties (shift_id, designation_id)
  where designation_id is not null and cancelled_at is null;

-- duties_guard. Insert: the duty lies in the shift's centre and program (an instructor duty through
-- the session of its schedule entry, a supervisor duty through the program of its designation).
-- Update: only cancelled_at, once. Delete: never.
create function app_private.duties_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_shift public.shifts;
begin
  if tg_op = 'DELETE' then
    raise exception 'duties are never deleted' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if (new.id, new.shift_id, new.role_code, new.session_instructor_id, new.designation_id,
        new.created_by_account_id, new.created_at)
       is distinct from
       (old.id, old.shift_id, old.role_code, old.session_instructor_id, old.designation_id,
        old.created_by_account_id, old.created_at) then
      raise exception 'only the cancellation of a duty may change' using errcode = '42501';
    end if;
    if old.cancelled_at is not null and new.cancelled_at is distinct from old.cancelled_at then
      raise exception 'a cancelled duty stays cancelled' using errcode = '42501';
    end if;
    return new;
  end if;
  select * into v_shift from public.shifts s where s.id = new.shift_id;
  if new.role_code = 'instructor' then
    if not exists (
        select 1 from public.session_instructors si
        join public.sessions s on s.id = si.session_id
        where si.id = new.session_instructor_id
          and s.program_id = v_shift.program_id and s.centre_id = v_shift.centre_id) then
      raise exception 'the schedule entry does not belong to the centre and program of the shift' using errcode = '23514';
    end if;
  elsif not exists (
      select 1 from public.staff_roles r
      where r.id = new.designation_id and r.program_id = v_shift.program_id) then
    raise exception 'the designation does not belong to the program of the shift' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.duties_guard() from public, anon;
create trigger duties_guard before insert or update or delete on public.duties
  for each row execute function app_private.duties_guard();
create trigger duties_no_truncate before truncate on public.duties
  for each statement execute function app_private.schedule_no_truncate();

alter table public.shifts enable row level security;
alter table public.shifts force row level security;
alter table public.meetings enable row level security;
alter table public.meetings force row level security;
alter table public.duties enable row level security;
alter table public.duties force row level security;
revoke all on public.shifts, public.meetings, public.duties from public, anon, authenticated, service_role;
