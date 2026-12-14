-- 0203 print baselines, pending print updates and session notes (M5-4). Written only through the
-- definer RPCs of 0221; no privilege for anyone here (0250 grants SELECT to authenticated).
--
-- roster_hash: a hash of the roster CONTENTS of one class, computed by the client (the browser). It is
-- derived from participant names, so it is sensitive: it is never logged, never put in an audit row,
-- and it awaits the same owner decision as every other name-derived hash (contract U4 / D5): until that
-- decision it is a change indicator only, never a key, and no query joins on it.
-- class_details holds only what a printed class sheet header needs (code, level, times, weekday,
-- capacity and counts), validated by class_details_ok; no names.

-- Allow-list of the keys and value shapes of class_details. A class code or level is short text with
-- letters, digits, space and - . / + _ only (no @, no long digit run, so no email and no phone).
create function app_private.class_details_ok(p_details jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare
  v_k text;
  v_v jsonb;
begin
  if p_details is null or pg_catalog.jsonb_typeof(p_details) <> 'object' or pg_catalog.pg_column_size(p_details) > 2048 then
    return false;
  end if;
  for v_k, v_v in select e.key, e.value from pg_catalog.jsonb_each(p_details) e loop
    if v_k = 'code' then
      if pg_catalog.jsonb_typeof(v_v) <> 'string' or (v_v #>> '{}') !~ '^[A-Za-z0-9 ._/+-]{1,30}$' or (v_v #>> '{}') ~ '[0-9]{7,}' then return false; end if;
    elsif v_k in ('level', 'pool') then
      if pg_catalog.jsonb_typeof(v_v) <> 'string' or (v_v #>> '{}') !~ '^[A-Za-z0-9 ._/+-]{1,60}$' or (v_v #>> '{}') ~ '[0-9]{7,}' then return false; end if;
    elsif v_k = 'weekday' then
      if pg_catalog.jsonb_typeof(v_v) <> 'number' or (v_v #>> '{}') !~ '^[1-7]$' then return false; end if;
    elsif v_k in ('start_time', 'end_time') then
      if pg_catalog.jsonb_typeof(v_v) <> 'string' or (v_v #>> '{}') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
    elsif v_k in ('capacity', 'registered', 'waitlist') then
      if pg_catalog.jsonb_typeof(v_v) <> 'number' or (v_v #>> '{}') !~ '^[0-9]{1,4}$' then return false; end if;
    else
      return false;
    end if;
  end loop;
  return true;
end
$$;
revoke all on function app_private.class_details_ok(jsonb) from public, anon;
grant execute on function app_private.class_details_ok(jsonb) to authenticated, service_role;

create table public.print_baselines (
  class_id uuid primary key references public.classes(id) on delete cascade,
  session_id uuid not null,
  hash_version smallint not null check (hash_version >= 1),
  roster_hash public.sha256_hex not null,
  class_details jsonb not null default '{}'::jsonb check (app_private.class_details_ok(class_details)),
  updated_at timestamptz not null default now(),
  foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade
);
create index print_baselines_session_idx on public.print_baselines (session_id);

create table public.print_updates (
  class_id uuid primary key references public.print_baselines(class_id) on delete cascade,
  roster_hash public.sha256_hex not null,
  revision uuid not null default gen_random_uuid(),
  changed_at timestamptz not null default now()
);

create table public.session_notes (
  id uuid not null default gen_random_uuid() primary key,
  session_id uuid not null references public.sessions(id) on delete cascade,
  author_account_id uuid not null references public.profiles(id) on delete restrict,
  note_type text not null check (note_type in ('general','recognition','feedback','coaching','todo')),
  body public.note_text not null check (pg_catalog.btrim(body) <> ''),
  subject_staff_id uuid references public.staff(id) on delete set null,
  done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index session_notes_session_idx on public.session_notes (session_id, created_at);

-- Identity of a row never changes (a baseline never moves to another class or session, a note never to
-- another session, author or type). Staff deletion may set subject_staff_id null.
create function app_private.print_baselines_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.class_id is distinct from old.class_id or new.session_id is distinct from old.session_id then
    raise exception 'a baseline never moves to another class or session' using errcode = '42501';
  end if;
  return new;
end
$$;
create function app_private.print_updates_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.class_id is distinct from old.class_id then
    raise exception 'a print update never moves to another class' using errcode = '42501';
  end if;
  return new;
end
$$;
create function app_private.session_notes_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.session_id is distinct from old.session_id
     or new.author_account_id is distinct from old.author_account_id or new.note_type is distinct from old.note_type
     or new.created_at is distinct from old.created_at then
    raise exception 'a note never moves to another session, author or type' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.print_baselines_guard(), app_private.print_updates_guard(),
  app_private.session_notes_guard() from public, anon;
create trigger print_baselines_guard before update on public.print_baselines
  for each row execute function app_private.print_baselines_guard();
create trigger print_updates_guard before update on public.print_updates
  for each row execute function app_private.print_updates_guard();
create trigger session_notes_guard before update on public.session_notes
  for each row execute function app_private.session_notes_guard();

create trigger print_baselines_no_truncate before truncate on public.print_baselines
  for each statement execute function app_private.content_no_truncate();
create trigger print_updates_no_truncate before truncate on public.print_updates
  for each statement execute function app_private.content_no_truncate();
create trigger session_notes_no_truncate before truncate on public.session_notes
  for each statement execute function app_private.content_no_truncate();

alter table public.print_baselines enable row level security;
alter table public.print_baselines force row level security;
alter table public.print_updates enable row level security;
alter table public.print_updates force row level security;
alter table public.session_notes enable row level security;
alter table public.session_notes force row level security;
revoke all on public.print_baselines, public.print_updates, public.session_notes
  from public, anon, authenticated, service_role;
