-- 0004 staff and links (M5-1): identity_import_runs, staff, staff_identity_links,
-- staff_identity_link_holds, staff_regular_lists. Rows come only from the identity importer or
-- the central-admin tool; no name, email or old-table match ever creates a link (D11).

create table public.identity_import_runs (
  id uuid not null default gen_random_uuid() primary key,
  input_digest public.sha256_hex not null,
  status text not null default 'running' check (status in ('running','complete','interrupted','abandoned')),
  counts jsonb not null default '{}'::jsonb,
  -- the account-baseline step (import_account_baselines): resumable by cursor, must be done to finish
  baseline_done boolean not null default false,
  baseline_cursor uuid,
  baseline_counts jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
-- At most one run is open at any time (begin_identity_import resumes it or refuses).
create unique index identity_import_runs_one_running on public.identity_import_runs ((true)) where status = 'running';

create table public.staff (
  id uuid not null default gen_random_uuid() primary key,
  staff_ref text not null unique check (char_length(staff_ref) between 1 and 64),
  display_name public.label_text not null,
  employment_status text not null check (employment_status in ('full_time','part_time')),
  active boolean not null default true,
  source text not null check (source in ('import','admin_tool')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- staff_guard: staff_ref and source never change; employment_status changes only while
-- admin_upsert_staff (0010) holds the transaction-local switch it sets. Nobody holds a write
-- grant on this table, so the switch is a second lock, not the only one.
create function app_private.staff_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.staff_ref is distinct from old.staff_ref or new.source is distinct from old.source then
    raise exception 'staff_ref and source are immutable' using errcode = '42501';
  end if;
  if new.employment_status is distinct from old.employment_status
     and coalesce(pg_catalog.current_setting('app_private.employment_change', true), '') <> 'admin_upsert_staff' then
    raise exception 'employment_status changes only through admin_upsert_staff' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.staff_guard() from public;
create trigger staff_guard before update on public.staff
  for each row execute function app_private.staff_guard();
create trigger staff_touch before update on public.staff
  for each row execute function app_private.touch_updated_at();

create table public.staff_identity_links (
  id uuid not null default gen_random_uuid() primary key,
  staff_id uuid not null references public.staff(id) on delete restrict,
  provider text not null default 'supabase_auth' check (provider ~ '^[a-z_]{2,30}$'),
  subject text not null check (char_length(subject) between 1 and 200),
  account_id uuid not null references public.profiles(id) on delete restrict,
  verified_at timestamptz not null,
  verified_via text not null check (verified_via in ('import','admin')),
  verified_by_account_id uuid references public.profiles(id) on delete set null,
  import_run_id uuid references public.identity_import_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  retired_reason text check (retired_reason in ('employment_ended','relinked','error','account_closed')),
  check ((retired_at is null) = (retired_reason is null)),
  check (provider <> 'supabase_auth' or subject = account_id::text)
);
-- Contract: unique (provider, subject). Because subject = account_id for the only provider, a
-- full unique key would make an account's link row a one-shot and forbid relinking after a
-- retirement ('relinked', 'error' reasons). It is therefore unique among ACTIVE links.
create unique index staff_identity_links_active_subject
  on public.staff_identity_links (provider, subject) where retired_at is null;
create unique index staff_identity_links_active_staff
  on public.staff_identity_links (staff_id) where retired_at is null;
create unique index staff_identity_links_active_account
  on public.staff_identity_links (account_id) where retired_at is null;

create table public.staff_identity_link_holds (
  id uuid not null default gen_random_uuid() primary key,
  staff_ref text not null check (char_length(staff_ref) between 1 and 64),
  provider text not null,
  subject text not null,
  account_id uuid,
  reason text not null check (reason in ('subject_conflict','staff_conflict','account_missing','account_unconfirmed','account_disabled','duplicate_input','staff_has_appointments')),
  import_run_id uuid references public.identity_import_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by_account_id uuid references public.profiles(id) on delete set null,
  check (resolved_by_account_id is null or resolved_at is not null)
);
create unique index staff_identity_link_holds_open
  on public.staff_identity_link_holds (provider, subject, reason) where resolved_at is null;

create table public.staff_regular_lists (
  id uuid not null default gen_random_uuid() primary key,
  staff_id uuid not null references public.staff(id) on delete cascade,
  centre_id uuid references public.centres(id) on delete restrict,
  family_id uuid references public.families(id) on delete restrict,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  check ((centre_id is null) <> (family_id is null)),
  check (effective_to is null or effective_to > effective_from)
);
create unique index staff_regular_lists_centre_key
  on public.staff_regular_lists (staff_id, centre_id, effective_from) where centre_id is not null;
create unique index staff_regular_lists_family_key
  on public.staff_regular_lists (staff_id, family_id, effective_from) where family_id is not null;

alter table public.identity_import_runs enable row level security;
alter table public.identity_import_runs force row level security;
alter table public.staff enable row level security;
alter table public.staff force row level security;
alter table public.staff_identity_links enable row level security;
alter table public.staff_identity_links force row level security;
alter table public.staff_identity_link_holds enable row level security;
alter table public.staff_identity_link_holds force row level security;
alter table public.staff_regular_lists enable row level security;
alter table public.staff_regular_lists force row level security;
revoke all on public.identity_import_runs, public.staff, public.staff_identity_links,
  public.staff_identity_link_holds, public.staff_regular_lists
  from public, anon, authenticated, service_role;
