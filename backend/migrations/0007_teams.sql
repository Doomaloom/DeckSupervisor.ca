-- 0007 teams (M5-1): a Team is a convenience grouping. Owning or joining one grants no authority
-- over any class, session, schedule or result (D21).

create table public.teams (
  id uuid not null default gen_random_uuid() primary key,
  owner_account_id uuid not null references public.profiles(id) on delete restrict,
  program_id uuid not null references public.programs(id) on delete restrict,
  name public.label_text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, program_id)
);
create trigger teams_touch before update on public.teams
  for each row execute function app_private.touch_updated_at();

create table public.team_centres (
  team_id uuid not null references public.teams(id) on delete cascade,
  centre_id uuid not null references public.centres(id) on delete restrict,
  primary key (team_id, centre_id)
);

create table public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  account_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role = 'member'),
  created_at timestamptz not null default now(),
  primary key (team_id, account_id)
);

create table public.team_invites (
  id uuid not null default gen_random_uuid() primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  invitee_account_id uuid not null references public.profiles(id) on delete cascade,
  invited_by_account_id uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','accepted','declined','revoked')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (team_id, invitee_account_id)
);

alter table public.teams enable row level security;
alter table public.teams force row level security;
alter table public.team_centres enable row level security;
alter table public.team_centres force row level security;
alter table public.team_members enable row level security;
alter table public.team_members force row level security;
alter table public.team_invites enable row level security;
alter table public.team_invites force row level security;
revoke all on public.teams, public.team_centres, public.team_members, public.team_invites
  from public, anon, authenticated, service_role;
