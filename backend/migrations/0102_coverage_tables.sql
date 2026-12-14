-- 0102 coverage tables (M5-3): requests, the meetings they cover, and the append-only history of
-- every version. Versioned, conditional, never deleted. Written only by the coverage RPCs of
-- 0130; the guards below make the state machine a second lock. Policies: 0150.

create table public.coverage_requests (
  id uuid not null default gen_random_uuid() primary key,
  duty_id uuid not null references public.duties(id) on delete restrict,
  arranger_account_id uuid not null references public.profiles(id) on delete restrict,
  substitute_account_id uuid not null references public.profiles(id) on delete restrict,
  created_by_account_id uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending','accepted','declined','cancelled','expired','replaced','revoked')),
  version integer not null default 1 check (version >= 1),
  time_zone text not null,
  shift_starts_at timestamptz not null,
  shift_ends_at timestamptz not null,
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  access_start timestamptz,
  access_end timestamptz,
  ended_at timestamptz,
  replaces_id uuid references public.coverage_requests(id) on delete restrict,
  check (arranger_account_id <> substitute_account_id),
  check (expires_at <= shift_ends_at),
  check (status <> 'accepted' or (accepted_at is not null and access_start is not null and access_end is not null)),
  check (access_end is null or access_end > access_start),
  unique (id, duty_id)
);
create index coverage_requests_duty_idx on public.coverage_requests (duty_id, status);
create index coverage_requests_substitute_idx on public.coverage_requests (substitute_account_id, status, access_end);

-- coverage_requests_guard: the state machine. pending -> accepted | declined | cancelled | expired |
-- revoked; accepted -> cancelled | revoked | replaced; everything else is final. Every change
-- raises the version by exactly one, so a writer that read an old version cannot overwrite a newer
-- one. The identity of an offer (who, what, when) never changes; the access window is set once,
-- at acceptance, and an acceptance carries accepted_at inside the window.
create function app_private.coverage_requests_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'coverage requests are never deleted' using errcode = '42501';
  end if;
  if (new.id, new.duty_id, new.arranger_account_id, new.substitute_account_id, new.created_by_account_id,
      new.time_zone, new.shift_starts_at, new.shift_ends_at, new.offered_at, new.expires_at, new.replaces_id)
     is distinct from
     (old.id, old.duty_id, old.arranger_account_id, old.substitute_account_id, old.created_by_account_id,
      old.time_zone, old.shift_starts_at, old.shift_ends_at, old.offered_at, old.expires_at, old.replaces_id) then
    raise exception 'the identity of a coverage request never changes' using errcode = '42501';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'a coverage request changes only to the next version' using errcode = '40001';
  end if;
  if not (old.status = 'pending' and new.status in ('accepted','declined','cancelled','expired','revoked')
       or old.status = 'accepted' and new.status in ('cancelled','revoked','replaced')) then
    raise exception 'coverage request cannot go from % to %', old.status, new.status using errcode = '55000';
  end if;
  if old.access_start is not null
     and (new.accepted_at, new.access_start, new.access_end) is distinct from (old.accepted_at, old.access_start, old.access_end) then
    raise exception 'the access window is set once, at acceptance' using errcode = '42501';
  end if;
  if new.status = 'accepted' and (new.accepted_at is null or new.access_start is null or new.access_end is null) then
    raise exception 'an acceptance carries its window' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.coverage_requests_guard() from public, anon;
create trigger coverage_requests_guard before update or delete on public.coverage_requests
  for each row execute function app_private.coverage_requests_guard();
create trigger coverage_requests_no_truncate before truncate on public.coverage_requests
  for each statement execute function app_private.schedule_no_truncate();

create table public.coverage_meetings (
  request_id uuid not null,
  duty_id uuid not null,
  meeting_id uuid not null references public.meetings(id) on delete restrict,
  holds boolean not null default false,
  primary key (request_id, meeting_id),
  foreign key (request_id, duty_id) references public.coverage_requests(id, duty_id) on delete restrict
);
-- The exclusion: two accepted requests cannot both hold one meeting of one duty. The second of two
-- competing replacements fails here.
create unique index coverage_meetings_one_holder on public.coverage_meetings (duty_id, meeting_id) where holds;
create unique index coverage_requests_one_pending on public.coverage_requests (duty_id, substitute_account_id)
  where status = 'pending';
create index coverage_meetings_meeting_idx on public.coverage_meetings (meeting_id);

-- coverage_meetings_guard: a request covers only meetings of its duty (same shift; for an
-- instructor duty only the classes of that schedule entry; for a supervisor duty only the sessions
-- its designation is responsible for). holds starts false and becomes true
-- only for an accepted request that has not ended; it is never deleted.
create function app_private.coverage_meetings_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_duty public.duties;
  v_status text;
  v_ended timestamptz;
begin
  if tg_op = 'DELETE' then
    raise exception 'coverage meetings are never deleted' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.request_id, new.duty_id, new.meeting_id)
       is distinct from (old.request_id, old.duty_id, old.meeting_id) then
    raise exception 'only holds of a coverage meeting may change' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.holds then
      raise exception 'a coverage meeting starts without holding' using errcode = '23514';
    end if;
    select * into v_duty from public.duties d where d.id = new.duty_id;
    if not exists (
        select 1 from public.meetings m
        join public.classes c on c.id = m.class_id
        where m.id = new.meeting_id and m.shift_id = v_duty.shift_id
          and (case when v_duty.role_code = 'supervisor'
                    then c.session_id in (select app_private.duty_sessions(new.duty_id))
                    else c.session_instructor_id = v_duty.session_instructor_id end)) then
      raise exception 'the meeting is not part of this duty' using errcode = '23514';
    end if;
  elsif new.holds and not old.holds then
    select r.status, r.ended_at into v_status, v_ended from public.coverage_requests r where r.id = new.request_id;
    if v_status is distinct from 'accepted' or v_ended is not null then
      raise exception 'only an accepted, unended request can hold a meeting' using errcode = '55000';
    end if;
  end if;
  return new;
end
$$;
revoke all on function app_private.coverage_meetings_guard() from public, anon;
create trigger coverage_meetings_guard before insert or update or delete on public.coverage_meetings
  for each row execute function app_private.coverage_meetings_guard();
create trigger coverage_meetings_no_truncate before truncate on public.coverage_meetings
  for each statement execute function app_private.schedule_no_truncate();

create table public.coverage_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.coverage_requests(id) on delete restrict,
  version integer not null,
  action text not null check (action in ('offered','accepted','declined','cancelled','expired','replaced','revoked','replacement_offered')),
  actor_account_id uuid,
  actor_capacity text not null check (actor_capacity in ('arranger','substitute','manager','system')),
  at timestamptz not null default now()
);
create index coverage_events_request_idx on public.coverage_events (request_id, id);

create function app_private.coverage_events_append_only() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'coverage_events is append-only' using errcode = '42501';
end
$$;
revoke all on function app_private.coverage_events_append_only() from public, anon;
create trigger coverage_events_append_only before update or delete on public.coverage_events
  for each row execute function app_private.coverage_events_append_only();
create trigger coverage_events_no_truncate before truncate on public.coverage_events
  for each statement execute function app_private.coverage_events_append_only();

alter table public.coverage_requests enable row level security;
alter table public.coverage_requests force row level security;
alter table public.coverage_meetings enable row level security;
alter table public.coverage_meetings force row level security;
alter table public.coverage_events enable row level security;
alter table public.coverage_events force row level security;
revoke all on public.coverage_requests, public.coverage_meetings, public.coverage_events
  from public, anon, authenticated, service_role;
