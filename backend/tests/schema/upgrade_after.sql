-- Upgrade test, step 2 (after the remaining migrations are applied): the rows survived, the
-- ledger is complete, and the new functions and policies work on the survivors.
-- Variables: :expected_migrations = number of migration files.
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.eq((select v from t_upgrade.counts where k = 'profiles'), (select count(*) from public.profiles), 'upgrade profiles survived');
select t_support.eq((select v from t_upgrade.counts where k = 'account_roles'), (select count(*) from public.account_roles), 'upgrade account_roles survived');
select t_support.eq((select v from t_upgrade.counts where k = 'staff'), (select count(*) from public.staff), 'upgrade staff survived');
select t_support.eq((select v from t_upgrade.counts where k = 'links'), (select count(*) from public.staff_identity_links), 'upgrade links survived');
select t_support.eq((select v from t_upgrade.counts where k = 'centres'), (select count(*) from public.centres), 'upgrade centres survived');
select t_support.eq((select count(*) from public.account_roles where role_code = 'instructor'), 4::bigint, 'upgrade: every account has exactly its one instructor role');
select t_support.eq((select count(*) from public.account_roles where role_code <> 'instructor'), 0::bigint, 'upgrade: hostile metadata granted nothing before or after');
select t_support.eq((select count(*) from app_private.schema_migrations), :expected_migrations::bigint, 'upgrade ledger lists every migration file');
select t_support.eq((select count(distinct version) from app_private.schema_migrations), :expected_migrations::bigint, 'upgrade ledger has no duplicate version');
select t_support.check((select bool_and(applied_at is not null and name <> '') from app_private.schema_migrations), 'upgrade ledger rows are complete');
-- The new interface works on the old rows.
select t_support.check(public.provision_central_admin('00000000-0000-0000-0001-000000000001', now() + interval '1 day') is not null, 'upgrade provisioning works on a pre-existing account');
select t_support.as_user('00000000-0000-0000-0001-000000000001');
select t_support.check(public.appoint_programmer('00000000-0000-0000-0002-000000000001', '00000000-0000-0000-0000-000000005001') is not null, 'upgrade a pre-existing full-time staff record can be appointed');
insert into t_support.ids select 'role', id from public.staff_roles where role_code = 'programmer';
select public.add_management_scope(t_support.id('role'), c.id, null) from public.centres c where c.name = 'Cedar';
select t_support.as_owner();
select t_support.check(app_private.manages('00000000-0000-0000-0001-000000000002', '00000000-0000-0000-0000-000000005001', (select id from public.centres where name = 'Cedar')),
  'upgrade the link imported before the RPCs existed carries authority');
select t_support.as_user('00000000-0000-0000-0001-000000000002');
select t_support.check(public.designate_supervisor('00000000-0000-0000-0002-000000000002', '00000000-0000-0000-0000-000000005001',
  (select id from public.management_scopes limit 1), true) is not null, 'upgrade the programmer designates a pre-existing part-time staff record');
select t_support.eq((select count(*) from public.staff), 2::bigint, 'upgrade policies applied to old rows: the programmer sees own and covered staff only');
select t_support.as_user('00000000-0000-0000-0001-000000000004');
select t_support.eq((select count(*) from public.staff), 0::bigint, 'upgrade policies applied to old rows: an unlinked account sees no staff');
select t_support.eq((select count(*) from public.profiles), 1::bigint, 'upgrade policies applied to old rows: an account sees only its own profile');
select t_support.as_owner();
rollback;
