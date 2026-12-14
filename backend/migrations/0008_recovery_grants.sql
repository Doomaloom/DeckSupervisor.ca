-- 0008 recovery grants (M5-1): the one-use password recovery ledger, shape unchanged from
-- backend/supabase_recovery.sql. No passwords or provider tokens are stored. Functions: 0012.
-- A recovery never recreates a removed grant: this table holds no role or link data.

create table public.password_recovery_grants (
  id text primary key check (length(id) = 64),
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  state text not null default 'pending' check (state in ('pending','claimed','used'))
);

alter table public.password_recovery_grants enable row level security;
alter table public.password_recovery_grants force row level security;
revoke all on public.password_recovery_grants from public, anon, authenticated, service_role;
