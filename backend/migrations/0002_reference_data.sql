-- 0002 reference data (M5-1): app_meta, roles, programs, program_roles, centres, centre_pools,
-- families, family_centres, and the reference seeds the contract names (section 5).
-- Access (grants and policies) is written in 0020.

create table public.app_meta (
  key text primary key check (key ~ '^[a-z][a-z_]{1,40}$'),
  value text not null,
  updated_at timestamptz not null default now()
);
insert into public.app_meta (key, value) values ('schema_epoch', '1');

create table public.roles (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  label public.label_text not null,
  grant_path text not null check (grant_path in ('automatic','setup','appointment','program_defined')),
  created_at timestamptz not null default now()
);
insert into public.roles (code, label, grant_path) values
  ('instructor', 'Instructor', 'automatic'),
  ('supervisor', 'Supervisor', 'appointment'),
  ('programmer', 'Programmer', 'appointment'),
  ('central_admin', 'Central administrator', 'setup');

create table public.programs (
  id uuid not null default gen_random_uuid() primary key,
  code text not null unique check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name public.label_text not null,
  created_at timestamptz not null default now()
);
insert into public.programs (id, code, name)
  values ('00000000-0000-0000-0000-000000005001', 'swimming', 'Swimming');

create table public.program_roles (
  program_id uuid not null references public.programs(id) on delete restrict,
  role_code text not null references public.roles(code) on delete restrict,
  primary key (program_id, role_code)
);
-- central_admin is deliberately not mapped: central administration is not a program duty.
insert into public.program_roles (program_id, role_code) values
  ('00000000-0000-0000-0000-000000005001', 'instructor'),
  ('00000000-0000-0000-0000-000000005001', 'supervisor'),
  ('00000000-0000-0000-0000-000000005001', 'programmer');

create table public.centres (
  id uuid not null default gen_random_uuid() primary key,
  name public.label_text not null,
  time_zone text not null default 'America/Toronto',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index centres_name_key on public.centres (lower(name));

create function app_private.centres_time_zone_valid() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.time_zone) then
    raise exception 'unknown time zone' using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function app_private.centres_time_zone_valid() from public;
create trigger centres_time_zone_valid before insert or update of time_zone on public.centres
  for each row execute function app_private.centres_time_zone_valid();
create trigger centres_touch before update on public.centres
  for each row execute function app_private.touch_updated_at();

create table public.centre_pools (
  id uuid not null default gen_random_uuid() primary key,
  centre_id uuid not null references public.centres(id) on delete restrict,
  name public.label_text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (centre_id, name),
  unique (id, centre_id)
);

create table public.families (
  id uuid not null default gen_random_uuid() primary key,
  name public.label_text not null unique,
  created_at timestamptz not null default now()
);

create table public.family_centres (
  id uuid not null default gen_random_uuid() primary key,
  family_id uuid not null references public.families(id) on delete restrict,
  centre_id uuid not null references public.centres(id) on delete restrict,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  check (effective_to is null or effective_to > effective_from),
  unique (family_id, centre_id, effective_from)
);
create index family_centres_centre_idx on public.family_centres (centre_id, effective_from);

-- Row level security: enabled and forced on every table in the migration that creates it.
-- Explicit revokes matter on hosted Supabase, whose default privileges grant to API roles.
alter table public.app_meta enable row level security;
alter table public.app_meta force row level security;
alter table public.roles enable row level security;
alter table public.roles force row level security;
alter table public.programs enable row level security;
alter table public.programs force row level security;
alter table public.program_roles enable row level security;
alter table public.program_roles force row level security;
alter table public.centres enable row level security;
alter table public.centres force row level security;
alter table public.centre_pools enable row level security;
alter table public.centre_pools force row level security;
alter table public.families enable row level security;
alter table public.families force row level security;
alter table public.family_centres enable row level security;
alter table public.family_centres force row level security;
revoke all on public.app_meta, public.roles, public.programs, public.program_roles, public.centres,
  public.centre_pools, public.families, public.family_centres
  from public, anon, authenticated, service_role;
