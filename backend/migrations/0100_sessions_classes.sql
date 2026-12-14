-- 0100 sessions, session instructors, classes (M5-3): a term schedule with a centre, a program, an
-- optional Team and recurring classes; the stable schedule entry (session_instructors) that carries
-- the optional direct account link. Written only by the definer RPCs of 0120; the guards below
-- are a second lock. Grants and policies: 0150. Predicates the link guard needs: 0110.

create table public.sessions (
  id uuid not null default gen_random_uuid() primary key,
  program_id uuid not null references public.programs(id) on delete restrict,
  centre_id uuid not null references public.centres(id) on delete restrict,
  created_by_account_id uuid not null references public.profiles(id) on delete restrict,
  supervisor_designation_id uuid references public.supervisor_designations(staff_role_id) on delete restrict,
  team_id uuid,
  season public.label_text,
  year integer check (year between 2000 and 2100),
  start_date date not null,
  end_date date not null,
  weekday smallint not null check (weekday between 1 and 7),
  start_time time not null,
  end_time time not null,
  archived_at timestamptz,
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (team_id, program_id) references public.teams(id, program_id) on delete set null (team_id),
  check (end_date >= start_date),
  check (end_time > start_time),
  unique (id, program_id, centre_id),
  unique (id, program_id)
);
create index sessions_scope_idx on public.sessions (program_id, centre_id, archived_at);
create index sessions_supervisor_idx on public.sessions (supervisor_designation_id);
create index sessions_team_idx on public.sessions (team_id);

-- sessions_guard. Insert: the creator is a usable, confirmed account that is either a programmer
-- whose active scope covers the centre (the session then has no supervisor yet, U16) or a
-- designated supervisor of the program (the session is bound to that designation, and only to this
-- session: a centre choice grants nothing on existing work). Any other creator gets the same
-- uniform refusal. Update: the designation must belong to the session's program, and the identity
-- columns never change.
create function app_private.sessions_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_designation uuid;
begin
  if tg_op = 'INSERT' then
    if not app_private.account_confirmed(new.created_by_account_id)
       or not exists (select 1 from public.centres c where c.id = new.centre_id and c.active) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if app_private.manages(new.created_by_account_id, new.program_id, new.centre_id) then
      new.supervisor_designation_id := null;
    else
      v_designation := app_private.is_designated_supervisor(new.created_by_account_id, new.program_id);
      if v_designation is null then
        raise exception 'not allowed' using errcode = '42501';
      end if;
      new.supervisor_designation_id := v_designation;
    end if;
  else
    if new.id is distinct from old.id or new.program_id is distinct from old.program_id
       or new.created_by_account_id is distinct from old.created_by_account_id
       or new.created_at is distinct from old.created_at then
      raise exception 'identity columns of a session never change' using errcode = '42501';
    end if;
  end if;
  if new.supervisor_designation_id is not null
     and (tg_op = 'INSERT' or new.supervisor_designation_id is distinct from old.supervisor_designation_id) then
    if not exists (
        select 1 from public.staff_roles r
        where r.id = new.supervisor_designation_id and r.role_code = 'supervisor'
          and r.program_id = new.program_id) then
      raise exception 'the designation does not belong to the program of the session' using errcode = '22023';
    end if;
  end if;
  return new;
end
$$;
revoke all on function app_private.sessions_guard() from public, anon;
create trigger sessions_guard before insert or update on public.sessions
  for each row execute function app_private.sessions_guard();

create function app_private.sessions_touch() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := pg_catalog.now();
  return new;
end
$$;
revoke all on function app_private.sessions_touch() from public, anon;
create trigger sessions_touch before update on public.sessions
  for each row execute function app_private.sessions_touch();

create table public.session_instructors (
  id uuid not null default gen_random_uuid() primary key,
  session_id uuid not null references public.sessions(id) on delete cascade,
  display_name public.label_text not null default '',
  account_id uuid references public.profiles(id) on delete restrict,
  position integer not null check (position >= 0),
  active boolean not null default true,
  linked_by_account_id uuid references public.profiles(id) on delete restrict,
  linked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, id),
  check ((account_id is null) = (linked_at is null))
);
create unique index session_instructors_account_once
  on public.session_instructors (session_id, account_id) where account_id is not null and active;
create index session_instructors_account_idx
  on public.session_instructors (account_id) where account_id is not null;
create trigger session_instructors_touch before update on public.session_instructors
  for each row execute function app_private.touch_updated_at();

-- A schedule entry never moves to another session. (The link guard, which needs the predicates of
-- 0110, is created there.)
create function app_private.session_instructors_immutable() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.session_id is distinct from old.session_id
     or new.created_at is distinct from old.created_at then
    raise exception 'a schedule entry never moves to another session' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.session_instructors_immutable() from public, anon;
create trigger session_instructors_immutable before update on public.session_instructors
  for each row execute function app_private.session_instructors_immutable();

create table public.classes (
  id uuid not null default gen_random_uuid() primary key,
  session_id uuid not null,
  program_id uuid not null,
  centre_id uuid not null,
  code public.label_text not null,
  level public.label_text not null,
  pool_id uuid,
  session_instructor_id uuid not null,
  start_time time not null,
  end_time time not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (session_id, program_id, centre_id)
    references public.sessions(id, program_id, centre_id) on delete cascade,
  foreign key (session_id, session_instructor_id)
    references public.session_instructors(session_id, id) on delete restrict,
  foreign key (pool_id, centre_id) references public.centre_pools(id, centre_id) on delete restrict,
  check (end_time > start_time),
  unique (session_id, code),
  unique (session_id, id),
  unique (id, program_id, centre_id)
);
create index classes_instructor_idx on public.classes (session_instructor_id) where active;

-- Schedule history is never wiped: TRUNCATE (also by cascade) is refused on every history table
-- of this block (the list grows in 0101 and 0102).
create function app_private.schedule_no_truncate() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'schedule tables cannot be truncated' using errcode = '42501';
end
$$;
revoke all on function app_private.schedule_no_truncate() from public, anon;
create trigger sessions_no_truncate before truncate on public.sessions
  for each statement execute function app_private.schedule_no_truncate();
create trigger session_instructors_no_truncate before truncate on public.session_instructors
  for each statement execute function app_private.schedule_no_truncate();
create trigger classes_no_truncate before truncate on public.classes
  for each statement execute function app_private.schedule_no_truncate();

-- A session is archived, never deleted; neither are its roster entries or classes. A delete of a
-- foundation row that would cascade into them is therefore refused too (the foreign keys into the
-- foundation are all ON DELETE RESTRICT, except teams, which only nulls sessions.team_id).
create function app_private.schedule_no_delete() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'schedule rows are archived or deactivated, never deleted' using errcode = '42501';
end
$$;
revoke all on function app_private.schedule_no_delete() from public, anon;
create trigger sessions_no_delete before delete on public.sessions
  for each row execute function app_private.schedule_no_delete();
create trigger session_instructors_no_delete before delete on public.session_instructors
  for each row execute function app_private.schedule_no_delete();
create trigger classes_no_delete before delete on public.classes
  for each row execute function app_private.schedule_no_delete();

alter table public.sessions enable row level security;
alter table public.sessions force row level security;
alter table public.session_instructors enable row level security;
alter table public.session_instructors force row level security;
alter table public.classes enable row level security;
alter table public.classes force row level security;
revoke all on public.sessions, public.session_instructors, public.classes
  from public, anon, authenticated, service_role;
