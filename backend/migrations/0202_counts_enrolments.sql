-- 0202 report card totals, opaque enrolments, custom roster groups and level edits (M5-4).
-- Totals: one non-negative count per session and schedule entry, replaced atomically per session
-- (DB:96). Participants: only opaque enrolment ids scoped to a class and its session; no name, no
-- contact and no hash of a name is stored except the session-scoped match key in enrolment_aliases,
-- which no client role can read (U4). Written only by the RPCs of 0220. Foreign keys into the
-- schedule block are ON DELETE RESTRICT (sessions, classes and entries are never deleted anyway).

-- ---- totals ----------------------------------------------------------------------------------------------
create table public.report_card_count_sets (
  session_id uuid primary key references public.sessions(id) on delete restrict,
  revision integer not null default 1 check (revision >= 1),
  updated_by_account_id uuid not null references public.profiles(id) on delete restrict,
  updated_at timestamptz not null default now()
);

create function app_private.count_sets_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or new.session_id is distinct from old.session_id or new.revision <> old.revision + 1 then
    raise exception 'a count set moves one revision at a time and is never deleted' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.count_sets_guard() from public, anon;
create trigger report_card_count_sets_guard before update or delete on public.report_card_count_sets
  for each row execute function app_private.count_sets_guard();

create table public.report_card_counts (
  session_id uuid not null references public.report_card_count_sets(session_id) on delete restrict,
  session_instructor_id uuid not null,
  card_count integer not null check (card_count between 0 and 1000),
  author_account_id uuid not null references public.profiles(id) on delete restrict,
  revision integer not null check (revision >= 1),
  updated_at timestamptz not null default now(),
  primary key (session_id, session_instructor_id),
  foreign key (session_id, session_instructor_id)
    references public.session_instructors(session_id, id) on delete restrict
);

create function app_private.counts_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.session_id is distinct from old.session_id or new.session_instructor_id is distinct from old.session_instructor_id then
    raise exception 'a count never moves to another session or entry' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.counts_guard() from public, anon;
create trigger report_card_counts_guard before update on public.report_card_counts
  for each row execute function app_private.counts_guard();

-- ---- enrolments ------------------------------------------------------------------------------------------
create table public.enrolments (
  id uuid not null default gen_random_uuid() primary key,
  session_id uuid not null,
  class_id uuid not null,
  active boolean not null default true,
  created_by_account_id uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (session_id, class_id) references public.classes(session_id, id) on delete restrict,
  unique (session_id, id),
  unique (class_id, id)
);
create index enrolments_class_idx on public.enrolments (class_id);

-- An enrolment never moves to another class or session, and is never deleted (inactive stays).
create function app_private.enrolments_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or new.id is distinct from old.id or new.session_id is distinct from old.session_id
     or new.class_id is distinct from old.class_id or new.created_at is distinct from old.created_at
     or new.created_by_account_id is distinct from old.created_by_account_id then
    raise exception 'an enrolment never moves and is never deleted' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.enrolments_guard() from public, anon;
create trigger enrolments_guard before update or delete on public.enrolments
  for each row execute function app_private.enrolments_guard();

-- The stored match key is a KEYED value: the Go API computes HMAC-SHA256 (secret held outside the
-- database) over (session id, class id, client key); the database never sees a client key or a name hash
-- it could reverse. One key identifies one enrolment per CLASS: the same key in two classes of a session
-- gives two independent enrolments, so nothing reveals what another class holds.
create table public.enrolment_aliases (
  session_id uuid not null,
  class_id uuid not null,
  enrolment_id uuid not null,
  match_key public.sha256_hex not null,
  primary key (enrolment_id),
  unique (class_id, match_key),
  foreign key (session_id, enrolment_id) references public.enrolments(session_id, id) on delete restrict,
  foreign key (class_id, enrolment_id) references public.enrolments(class_id, id) on delete restrict
);

create trigger enrolment_aliases_immutable before update or delete on public.enrolment_aliases
  for each row execute function app_private.content_rows_immutable();

-- ---- custom roster groups ----------------------------------------------------------------------------------
create table public.custom_roster_groups (
  id uuid primary key,
  session_id uuid not null references public.sessions(id) on delete restrict,
  owner_account_id uuid not null references public.profiles(id) on delete restrict,
  label public.label_text not null check (pg_catalog.btrim(label) <> '' and pg_catalog.char_length(label) <= 60),
  weekday smallint check (weekday between 1 and 7),
  session_instructor_id uuid,
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (session_id, session_instructor_id)
    references public.session_instructors(session_id, id) on delete restrict,
  unique (session_id, id)
);
create index custom_roster_groups_owner_idx on public.custom_roster_groups (session_id, owner_account_id);

create function app_private.groups_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.session_id is distinct from old.session_id
     or new.owner_account_id is distinct from old.owner_account_id then
    raise exception 'a group never moves to another session or owner' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.groups_guard() from public, anon;
create trigger custom_roster_groups_guard before update on public.custom_roster_groups
  for each row execute function app_private.groups_guard();

create table public.custom_roster_group_classes (
  group_id uuid not null,
  session_id uuid not null,
  class_id uuid not null,
  primary key (group_id, class_id),
  foreign key (session_id, group_id) references public.custom_roster_groups(session_id, id) on delete cascade,
  foreign key (session_id, class_id) references public.classes(session_id, id) on delete restrict
);

create table public.custom_roster_members (
  group_id uuid not null,
  session_id uuid not null,
  enrolment_id uuid not null,
  primary key (group_id, enrolment_id),
  foreign key (session_id, group_id) references public.custom_roster_groups(session_id, id) on delete cascade,
  foreign key (session_id, enrolment_id) references public.enrolments(session_id, id) on delete restrict
);

-- A member's enrolment belongs to one of the group's source classes (same session by the keys).
create function app_private.group_members_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
      select 1 from public.enrolments e join public.custom_roster_group_classes gc
        on gc.class_id = e.class_id and gc.group_id = new.group_id and gc.session_id = new.session_id
      where e.id = new.enrolment_id and e.session_id = new.session_id) then
    raise exception 'the enrolment is not in a source class of the group' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.group_members_guard() from public, anon;
create trigger custom_roster_members_guard before insert or update on public.custom_roster_members
  for each row execute function app_private.group_members_guard();

-- Level text of a roster edit: short, letters digits spaces and + - / . only, no date-like text, no long
-- digit runs, at most six digits in all, no email or phone-like text. Validation against the curriculum's level names arrives when the curriculum is seeded.
-- (A database cannot detect a participant name; this only keeps the field from holding sentences.)
create function app_private.level_text_ok(p_level text) returns boolean
  language sql immutable set search_path = ''
as $$
  select p_level is not null and pg_catalog.char_length(p_level) between 1 and 40
    and p_level ~ '^[A-Za-z0-9 +/.-]+$' and pg_catalog.btrim(p_level) <> ''
    and p_level !~ '[0-9]{4}[-/.][0-9]{1,2}[-/.][0-9]{1,2}' and p_level !~ '[0-9]{1,2}[-/.][0-9]{1,2}[-/.][0-9]{2,4}'
    and p_level !~ '[0-9]{5,}'
    and pg_catalog.char_length(pg_catalog.regexp_replace(p_level, '[^0-9]', '', 'g')) <= 6
    and not app_private.text_has_contact(p_level)
$$;
revoke all on function app_private.level_text_ok(text) from public, anon;

-- ---- level edits ---------------------------------------------------------------------------------------------
create table public.roster_class_level_edits (
  class_id uuid primary key,
  session_id uuid not null,
  level text not null check (app_private.level_text_ok(level)),
  updated_by_account_id uuid not null references public.profiles(id) on delete restrict,
  updated_at timestamptz not null default now(),
  foreign key (session_id, class_id) references public.classes(session_id, id) on delete restrict
);

create table public.roster_enrolment_level_edits (
  class_id uuid not null,
  enrolment_id uuid not null,
  session_id uuid not null,
  level text not null check (app_private.level_text_ok(level)),
  updated_by_account_id uuid not null references public.profiles(id) on delete restrict,
  updated_at timestamptz not null default now(),
  primary key (class_id, enrolment_id),
  foreign key (session_id, class_id) references public.classes(session_id, id) on delete restrict,
  foreign key (class_id, enrolment_id) references public.enrolments(class_id, id) on delete restrict
);

create trigger report_card_count_sets_no_truncate before truncate on public.report_card_count_sets
  for each statement execute function app_private.content_no_truncate();
create trigger report_card_counts_no_truncate before truncate on public.report_card_counts
  for each statement execute function app_private.content_no_truncate();
create trigger enrolments_no_truncate before truncate on public.enrolments
  for each statement execute function app_private.content_no_truncate();
create trigger enrolment_aliases_no_truncate before truncate on public.enrolment_aliases
  for each statement execute function app_private.content_no_truncate();
create trigger custom_roster_groups_no_truncate before truncate on public.custom_roster_groups
  for each statement execute function app_private.content_no_truncate();
create trigger custom_roster_group_classes_no_truncate before truncate on public.custom_roster_group_classes
  for each statement execute function app_private.content_no_truncate();
create trigger custom_roster_members_no_truncate before truncate on public.custom_roster_members
  for each statement execute function app_private.content_no_truncate();
create trigger roster_class_level_edits_no_truncate before truncate on public.roster_class_level_edits
  for each statement execute function app_private.content_no_truncate();
create trigger roster_enrolment_level_edits_no_truncate before truncate on public.roster_enrolment_level_edits
  for each statement execute function app_private.content_no_truncate();

alter table public.report_card_count_sets enable row level security;
alter table public.report_card_count_sets force row level security;
alter table public.report_card_counts enable row level security;
alter table public.report_card_counts force row level security;
alter table public.enrolments enable row level security;
alter table public.enrolments force row level security;
alter table public.enrolment_aliases enable row level security;
alter table public.enrolment_aliases force row level security;
alter table public.custom_roster_groups enable row level security;
alter table public.custom_roster_groups force row level security;
alter table public.custom_roster_group_classes enable row level security;
alter table public.custom_roster_group_classes force row level security;
alter table public.custom_roster_members enable row level security;
alter table public.custom_roster_members force row level security;
alter table public.roster_class_level_edits enable row level security;
alter table public.roster_class_level_edits force row level security;
alter table public.roster_enrolment_level_edits enable row level security;
alter table public.roster_enrolment_level_edits force row level security;
revoke all on public.report_card_count_sets, public.report_card_counts, public.enrolments,
  public.enrolment_aliases, public.custom_roster_groups, public.custom_roster_group_classes,
  public.custom_roster_members, public.roster_class_level_edits, public.roster_enrolment_level_edits
  from public, anon, authenticated, service_role;
