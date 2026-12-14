-- TEST ONLY: the minimal Supabase auth surface for an EMPTY disposable database.
-- Never run this against a hosted project (the real `auth` schema already exists there).
-- Surface (docs/swimming-rebuild/schema-contract.md section 2): roles anon, authenticated,
-- service_role (bypassrls) and authenticator; auth.users with the six columns the fake Auth
-- provider mirrors; auth.uid(), auth.role(); usage on auth and public for the API roles.
-- Roles are cluster-wide, so they are created only when missing (several test databases share
-- one cluster); the schema and table are created without any guard so a second run fails loudly.
\set ON_ERROR_STOP on

do $roles$
begin
  if not exists (select from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
  if not exists (select from pg_roles where rolname = 'authenticator') then
    create role authenticator nologin noinherit;
  end if;
end
$roles$;
grant anon, authenticated, service_role to authenticator;

create schema auth;

create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  banned_until timestamptz,
  created_at timestamptz not null default now()
);

create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;

create function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
$$;

grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
