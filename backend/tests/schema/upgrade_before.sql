-- Upgrade test, step 1 (run at migration K, default after 0004): synthetic rows through the
-- interface that exists at that point (accounts via auth.users, reference and staff rows).
-- Not a t*.sql file: scripts/test-schema.sh runs it by name.
\set ON_ERROR_STOP on
\o /dev/null
-- Centres and staff exist before any RPC does.
insert into public.centres (name) values ('Cedar');
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0001-000000000001', 'user01@example.test', now(), '{}'),
  ('00000000-0000-0000-0001-000000000002', 'user02@example.test', now(), '{"role":"programmer"}'),
  ('00000000-0000-0000-0001-000000000003', 'user03@example.test', now(), '{}'),
  ('00000000-0000-0000-0001-000000000004', 'user04@example.test', null, '{}');
insert into public.staff (id, staff_ref, display_name, employment_status, source) values
  ('00000000-0000-0000-0002-000000000001', 'U-001', 'Upgrade One', 'full_time', 'import'),
  ('00000000-0000-0000-0002-000000000002', 'U-002', 'Upgrade Two', 'part_time', 'import');
insert into public.staff_identity_links (staff_id, subject, account_id, verified_at, verified_via) values
  ('00000000-0000-0000-0002-000000000001', '00000000-0000-0000-0001-000000000002', '00000000-0000-0000-0001-000000000002', now(), 'import'),
  ('00000000-0000-0000-0002-000000000002', '00000000-0000-0000-0001-000000000003', '00000000-0000-0000-0001-000000000003', now(), 'import');
insert into public.staff_regular_lists (staff_id, centre_id)
  select '00000000-0000-0000-0002-000000000002', id from public.centres where name = 'Cedar';
create schema t_upgrade;
create table t_upgrade.counts as
  select 'profiles' k, count(*) v from public.profiles
  union all select 'account_roles', count(*) from public.account_roles
  union all select 'staff', count(*) from public.staff
  union all select 'links', count(*) from public.staff_identity_links
  union all select 'centres', count(*) from public.centres;
