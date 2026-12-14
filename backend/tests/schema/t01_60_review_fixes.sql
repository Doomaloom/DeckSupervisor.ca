-- t01_60 review fixes (M5-1, second round): every case reproduces an attack from the independent
-- security review and fails on the code as it was at 331b7dc.
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();

-- ---- SF3 helper predicates are not oracles (t01_helpers_not_executable) -----------------------------
select t_support.as_user(t_support.uid(8));
select t_support.denies($$select app_private.is_central_admin(t_support.uid(1))$$, '42501', 't01_helpers_not_executable is_central_admin(account) is closed', 'permission denied');
select t_support.denies($$select app_private.staff_for_account(t_support.uid(2))$$, '42501', 't01_helpers_not_executable staff_for_account(account) is closed', 'permission denied');
select t_support.denies($$select app_private.manages(t_support.uid(3), t_support.id('swimming'), t_support.id('maple'))$$, '42501', 't01_helpers_not_executable manages(account, ...) is closed', 'permission denied');
select t_support.denies($$select app_private.has_staff_role(t_support.uid(3), 'programmer', t_support.id('swimming'), '2020-01-01')$$, '42501', 't01_helpers_not_executable has_staff_role at an arbitrary time is closed', 'permission denied');
select t_support.denies($$select app_private.account_usable(t_support.uid(2))$$, '42501', 't01_helpers_not_executable account_usable(account) is closed', 'permission denied');
select t_support.denies($$select app_private.account_confirmed(t_support.uid(6))$$, '42501', 't01_helpers_not_executable account_confirmed(account) is closed', 'permission denied');
select t_support.denies($$select app_private.can_see_staff_role(t_support.uid(1), t_support.id('prog2'))$$, '42501', 't01_helpers_not_executable can_see_staff_role(account, role) is closed', 'permission denied');
select t_support.check(app_private.me_is_admin() = false and app_private.me_usable() and app_private.me_staff() = t_support.id('staff8'),
  't01_helpers_not_executable the me_ wrappers answer only for the caller');
select t_support.as_user(t_support.uid(1));
select t_support.check(app_private.me_is_admin(), 't01_helpers_not_executable me_is_admin is true for the admin');

-- The catalog rule: no function executable by authenticated takes an account or timestamp
-- parameter unless it is on this list, each with the reason it is safe.
select t_support.as_owner();
select t_support.eq((
  select coalesce(string_agg(x, E'\n' order by x), '') from (
    select n.nspname || '.' || p.proname as x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.prokind = 'f'
      and has_function_privilege('authenticated', p.oid, 'execute')
      and pg_get_function_identity_arguments(p.oid) ~* '(account|actor|invitee|user|timestamp)'
  ) s),
  (select string_agg(x, E'\n' order by x) from unnest(array[
    -- central admin only (checked inside); the account is the thing being linked
    'public.admin_link_staff_account',
    -- central admin only; p_effective_to is a future end date validated against clock()
    'public.add_management_scope',
    -- row column of audit_events handed in by its policy; the answer depends on auth.uid() only
    'app_private.can_read_audit',
    -- team owner only (checked inside); the invitee is the object, the answer reveals nothing
    'public.create_team_invite',
    -- the owner or the member themself (checked inside)
    'public.remove_team_member',
    -- binds auth.uid() as the recovering account; expiry is capped at 15 minutes from clock()
    'public.register_recovery_grant'
  ]) x), 't01_helpers_not_executable no function executable by authenticated takes an account or timestamp parameter beyond the reviewed allow-list');

-- ---- SF4 unconfirmed admin (t01_unconfirmed_admin) --------------------------------------------------------
update auth.users set email_confirmed_at = null where id = t_support.uid(1);
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.admin_upsert_staff('S-900', 'Nine', 'part_time')$$, '42501', 't01_unconfirmed_admin an admin with an unconfirmed email cannot use admin tools', 'central admin only');
select t_support.check(not app_private.me_is_admin(), 't01_unconfirmed_admin is not a central admin');
select t_support.check(not exists (select 1 from jsonb_array_elements(public.my_capabilities() -> 'roles') r where r ->> 'role' = 'central_admin'),
  't01_unconfirmed_admin capabilities do not list central_admin');
select t_support.as_owner();
update auth.users set email_confirmed_at = now() where id = t_support.uid(1);
select t_support.as_user(t_support.uid(1));
select t_support.succeeds($$select public.admin_upsert_staff('S-900', 'Nine', 'part_time')$$, 't01_unconfirmed_admin confirming the email restores the admin');
select t_support.as_owner();

rollback;
