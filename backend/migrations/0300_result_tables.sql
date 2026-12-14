-- 0300 results and tablet tables (M5-5): the result_* model keyed to the NEW sessions and classes.
-- A new system starts with zero grants, receipts and records. Nothing here is ever deleted or
-- truncated (history); written only by the definer functions of 0310 and 0320. No participant
-- names or contacts: opaque ids, opaque lowercase SHA-256 match keys, enumerated payloads only.
-- Grants and tokens: only SHA-256 hashes are stored. Access: none directly (RPCs only).

-- Source ids accept only the shapes the real producers send (a filter would let names through).
-- Swimmer: a uuid (the website sends crypto.randomUUID()). Course: `session:<uuid>:course:<code>` with
-- a code of [A-Za-z0-9-], at most 48 characters, and no phone-like code: digits only up to 8 digits
-- (six-digit codes such as 004201 are the real ones), otherwise fewer than 7 digits once separators
-- are removed (416-555-0100 and A1234567 are refused).
create function app_private.result_source_id_ok(p text, p_course boolean) returns boolean
  language sql immutable set search_path = ''
as $$
  select p is not null and case when p_course then
      p ~ '^session:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}:course:[A-Za-z0-9-]{1,48}$'
      and (pg_catalog.substring(p, ':course:(.*)$') ~ '^[0-9]{1,8}$'
           or pg_catalog.length(pg_catalog.regexp_replace(pg_catalog.substring(p, ':course:(.*)$'), '[^0-9]', '', 'g')) < 7)
    else p ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' end
$$;
revoke all on function app_private.result_source_id_ok(text, boolean) from public, anon;

create table public.result_datasets (
  session_id uuid not null primary key references public.sessions(id) on delete restrict,
  dataset_id text not null check (dataset_id ~ '^decksupervisor:[a-fA-F0-9-]{36}$'),
  created_at timestamptz not null default now()
);

create table public.result_courses (
  session_id uuid not null references public.result_datasets(session_id) on delete restrict,
  source_id text not null check (app_private.result_source_id_ok(source_id, true)),
  class_id uuid not null,
  instructor_id uuid not null,
  lesson_dates jsonb not null check (jsonb_typeof(lesson_dates) = 'array' and jsonb_array_length(lesson_dates) between 1 and 366),
  primary key (session_id, source_id),
  unique (session_id, class_id),
  foreign key (session_id, class_id) references public.classes(session_id, id) on delete restrict,
  foreign key (session_id, instructor_id) references public.session_instructors(session_id, id) on delete restrict
);

create table public.result_enrollments (
  session_id uuid not null,
  course_id text not null check (app_private.result_source_id_ok(course_id, true)),
  source_id text not null check (app_private.result_source_id_ok(source_id, false)),
  enrollment_id uuid not null,
  active boolean not null default true,
  primary key (session_id, course_id, source_id),
  unique (session_id, enrollment_id),
  foreign key (session_id, course_id) references public.result_courses(session_id, source_id) on delete restrict
);

create table public.result_aliases (
  session_id uuid not null,
  enrollment_id uuid not null,
  match_key text not null check (match_key ~ '^[a-f0-9]{64}$'),
  primary key (session_id, enrollment_id, match_key),
  unique (session_id, match_key),
  foreign key (session_id, enrollment_id) references public.result_enrollments(session_id, enrollment_id) on delete restrict
);

-- A grant is a hashed upload token and a hashed read token for ONE holder and ONE schedule entry.
-- Holding the token is never enough: every use re-checks, live, that the holder still holds every
-- class (own link, or the accepted coverage the grant rests on) and that nothing was invalidated.
create table public.result_grants (
  id uuid not null default gen_random_uuid() primary key,
  session_id uuid not null references public.sessions(id) on delete restrict,
  creator_id uuid not null references public.profiles(id) on delete restrict,
  holder_account_id uuid not null references public.profiles(id) on delete restrict,
  instructor_id uuid not null,
  link_stamp timestamptz,
  coverage_request_id uuid references public.coverage_requests(id) on delete restrict,
  -- when the creator's supervisor authority is accepted coverage: the request it rests on (never honoured under another)
  creator_coverage_request_id uuid references public.coverage_requests(id) on delete restrict,
  class_ids uuid[] not null check (cardinality(class_ids) between 1 and 50),
  enrollment_ids uuid[] not null check (cardinality(enrollment_ids) <= 1000),
  upload_hash public.sha256_hex not null unique,
  read_hash public.sha256_hex not null unique,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  read_expires_at timestamptz not null,
  revoked boolean not null default false,
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason in ('supervisor','instructor_changed','class_changed','coverage_ended','session_archived','supervisor_changed')),
  check (upload_hash <> read_hash),
  check (revoked = (revoked_at is not null)),
  check (read_expires_at <= expires_at),
  foreign key (session_id, instructor_id) references public.session_instructors(session_id, id) on delete restrict
);
create index result_grants_session_idx on public.result_grants (session_id) where not revoked;
create index result_grants_coverage_idx on public.result_grants (coverage_request_id) where coverage_request_id is not null and not revoked;
create index result_grants_creator_coverage_idx on public.result_grants (creator_coverage_request_id) where creator_coverage_request_id is not null and not revoked;

create table public.result_records (
  session_id uuid not null references public.sessions(id) on delete restrict,
  record_id text not null,
  class_id uuid not null,
  enrollment_id uuid not null,
  revision integer not null check (revision >= 1),
  record jsonb not null,
  primary key (session_id, record_id)
);
create index result_records_class_idx on public.result_records (session_id, class_id);

create table public.result_history (
  session_id uuid not null references public.sessions(id) on delete restrict,
  record_id text not null,
  revision integer not null check (revision >= 1),
  record jsonb not null,
  grant_id uuid references public.result_grants(id) on delete restrict,   -- the device grant that wrote it (per-grant revision limit)
  primary key (session_id, record_id, revision)
);

-- One receipt per (session, operation id): a retried operation can never apply twice.
create table public.result_operations (
  session_id uuid not null references public.sessions(id) on delete restrict,
  operation_id uuid not null,
  operation_hash public.sha256_hex not null,
  operation jsonb,
  receipt jsonb not null,
  class_id uuid not null,                       -- the class the caller proved authority over
  grant_id uuid references public.result_grants(id) on delete restrict,   -- the device grant, null for the website
  rejected boolean not null default false,      -- a stored invalid-operation receipt (capped per grant, per website account and per session)
  account_id uuid,                              -- the website caller, null for a device
  primary key (session_id, operation_id)
);
create index result_operations_rejected_grant_idx on public.result_operations (grant_id) where rejected;
create index result_operations_rejected_session_idx on public.result_operations (session_id) where rejected;
create index result_operations_rejected_account_idx on public.result_operations (session_id, account_id) where rejected;

create table public.result_conflicts (
  id uuid not null default gen_random_uuid() primary key,
  session_id uuid not null references public.sessions(id) on delete restrict,
  class_id uuid not null,
  operation jsonb not null,
  current_record jsonb,
  success boolean not null,
  resolved boolean not null default false,
  resolution text check (resolution in ('current','incoming')),
  resolved_by uuid,
  resolved_at timestamptz,
  grant_id uuid references public.result_grants(id) on delete restrict,   -- the device grant that created it (per-grant cap)
  created_by uuid                                                        -- the website account that created it (per-account cap)
);
create index result_conflicts_open_idx on public.result_conflicts (session_id) where not resolved;
create index result_conflicts_open_grant_idx on public.result_conflicts (grant_id) where grant_id is not null and not resolved;
create index result_conflicts_open_account_idx on public.result_conflicts (session_id, created_by) where created_by is not null and not resolved;
create index result_conflicts_session_idx on public.result_conflicts (session_id);

-- Frozen curriculum criteria (generated from the tablet catalogs); insert-only reference data.
create table public.result_curriculum (
  version text not null,
  level text not null,
  skill_id text not null,
  criteria jsonb not null,
  primary key (version, skill_id)
);

-- ---- history is never deleted or truncated -----------------------------------------------------
create function app_private.result_no_delete() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'result rows are never deleted' using errcode = '42501';
end
$$;
create function app_private.result_no_truncate() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'result tables cannot be truncated' using errcode = '42501';
end
$$;
revoke all on function app_private.result_no_delete(), app_private.result_no_truncate() from public, anon;

-- result_history and result_operations are append-only; curriculum is insert-only.
create function app_private.result_append_only() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'result history is append-only' using errcode = '42501';
end
$$;
revoke all on function app_private.result_append_only() from public, anon;
create trigger result_history_append_only before update on public.result_history
  for each row execute function app_private.result_append_only();
create trigger result_operations_append_only before update on public.result_operations
  for each row execute function app_private.result_append_only();
create trigger result_curriculum_append_only before update on public.result_curriculum
  for each row execute function app_private.result_append_only();

-- A grant never un-revokes and never changes what it was issued for.
create function app_private.result_grants_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if (new.id, new.session_id, new.creator_id, new.holder_account_id, new.instructor_id, new.link_stamp,
      new.coverage_request_id, new.creator_coverage_request_id, new.class_ids, new.enrollment_ids, new.upload_hash, new.read_hash,
      new.created_at, new.expires_at, new.read_expires_at)
     is distinct from
     (old.id, old.session_id, old.creator_id, old.holder_account_id, old.instructor_id, old.link_stamp,
      old.coverage_request_id, old.creator_coverage_request_id, old.class_ids, old.enrollment_ids, old.upload_hash, old.read_hash,
      old.created_at, old.expires_at, old.read_expires_at) then
    raise exception 'a grant never changes' using errcode = '42501';
  end if;
  if old.revoked and not new.revoked then
    raise exception 'a revoked grant is never reinstated' using errcode = '42501';
  end if;
  if old.revoked and (new.revoked_at, new.revoke_reason) is distinct from (old.revoked_at, old.revoke_reason) then
    raise exception 'a revoked grant is final' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.result_grants_guard() from public, anon;
create trigger result_grants_guard before update on public.result_grants
  for each row execute function app_private.result_grants_guard();

do $$
declare t text;
begin
  foreach t in array array['result_datasets','result_courses','result_enrollments','result_aliases','result_grants',
                           'result_records','result_history','result_operations','result_conflicts','result_curriculum'] loop
    execute format('create trigger %I before delete on public.%I for each row execute function app_private.result_no_delete()', t || '_no_delete', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function app_private.result_no_truncate()', t || '_no_truncate', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
