-- Synthetic OLD database, step 1 (identity rehearsal M5-8): the Supabase `auth` surface the legacy
-- SQL expects, for an EMPTY disposable database in its own throwaway cluster. Superset of
-- backend/tests/rls/rls_bootstrap.sql (same roles, auth.users, auth.uid, auth.role) with the columns
-- the new schema's importer reads (email, email_confirmed_at, banned_until). TEST ONLY.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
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
