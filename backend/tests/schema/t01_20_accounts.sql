-- t01_20 accounts (M5-1): signup trigger, metadata, profile guard, roles, first central admin,
-- shared-access predicates, disabled accounts, the camp_group_leader fixture.
\set ON_ERROR_STOP on
\o /dev/null
begin;

-- ---- t01_signup_instructor_once -------------------------------------------------------------
select t_support.mk_user(10);
select t_support.eq((select count(*) from public.profiles where id = t_support.uid(10)), 1::bigint,
  't01_signup_instructor_once signup creates exactly one profile');
select t_support.eq((select string_agg(role_code || '/' || source, ',') from public.account_roles
  where account_id = t_support.uid(10)), 'instructor/signup', 't01_signup_instructor_once signup creates exactly one instructor role row from source signup');
select t_support.eq((select email from public.profiles where id = t_support.uid(10)), 'user10@example.test',
  't01_signup_instructor_once profile mirrors only the email');
-- A retried baseline, a replayed import and a repeated trigger all leave one row.
select app_private.ensure_account_baseline(t_support.uid(10), 'signup');
select app_private.ensure_account_baseline(t_support.uid(10), 'import');
select t_support.eq((select count(*) from public.account_roles where account_id = t_support.uid(10)), 1::bigint,
  't01_signup_instructor_once retry and import replay keep one instructor row');
select t_support.denies($$insert into public.account_roles (account_id, role_code, source) values (t_support.uid(10), 'instructor', 'signup')$$,
  '23505', 't01_signup_instructor_once a duplicate insert is refused by the unique key');
-- The fake provider mirrors accounts with an upsert; an update of an existing row must not add roles.
insert into auth.users (id, email, email_confirmed_at) values (t_support.uid(10), 'user10@example.test', now())
  on conflict (id) do update set email_confirmed_at = excluded.email_confirmed_at;
select t_support.eq((select count(*) from public.account_roles where account_id = t_support.uid(10)), 1::bigint,
  't01_signup_instructor_once a provider upsert of an existing account adds nothing');
-- Email change is mirrored to the profile.
update auth.users set email = 'renamed10@example.test' where id = t_support.uid(10);
select t_support.eq((select email from public.profiles where id = t_support.uid(10)), 'renamed10@example.test',
  't01_signup_instructor_once email change is mirrored to profiles');

-- ---- t01_metadata_role_ignored ---------------------------------------------------------------
select t_support.mk_user(11, true, '{"role":"programmer","account_type":"full_time","roles":["central_admin"],"is_admin":true}');
select t_support.eq((select string_agg(role_code, ',' order by role_code) from public.account_roles
  where account_id = t_support.uid(11)), 'instructor', 't01_metadata_role_ignored metadata role/programmer grants nothing but instructor');
select t_support.eq((select count(*) from public.staff_roles), 0::bigint, 't01_metadata_role_ignored no appointment came from metadata');
select t_support.check(not app_private.is_central_admin(t_support.uid(11)), 't01_metadata_role_ignored metadata cannot make a central admin');
select t_support.check(app_private.has_staff_role(t_support.uid(11), 'programmer', '00000000-0000-0000-0000-000000005001') is null,
  't01_metadata_role_ignored metadata cannot make a programmer');
-- Updating the metadata later changes nothing either.
update auth.users set raw_user_meta_data = '{"role":"central_admin"}' where id = t_support.uid(11);
select t_support.eq((select count(*) from public.account_roles where account_id = t_support.uid(11)), 1::bigint,
  't01_metadata_role_ignored a later metadata update changes no role');

-- ---- no client write path to roles and profiles ----------------------------------------------
select t_support.as_user(t_support.uid(11));
select t_support.denies($$insert into public.account_roles (account_id, role_code, source) values (t_support.uid(11), 'central_admin', 'setup')$$,
  '42501', 't01_first_public_signup_never_admin a client cannot insert account_roles', 'permission denied');
select t_support.denies($$update public.account_roles set role_code = 'central_admin' where account_id = t_support.uid(11)$$,
  '42501', 't01_first_public_signup_never_admin a client cannot update account_roles', 'permission denied');
select t_support.denies($$insert into public.profiles (id, email) values (gen_random_uuid(), 'x@example.test')$$,
  '42501', 't01 a client cannot insert profiles', 'permission denied');
select t_support.denies($$delete from public.profiles where id = t_support.uid(11)$$, '42501', 't01 a client cannot delete profiles', 'permission denied');
select t_support.denies($$select public.provision_central_admin(t_support.uid(11), now() + interval '1 day')$$,
  '42501', 't01_first_public_signup_never_admin an ordinary account cannot call provision_central_admin', 'permission denied');
select t_support.denies($$select app_private.ensure_account_baseline(t_support.uid(11), 'signup')$$, '42501', 't01 ensure_account_baseline is not callable by clients');
select t_support.as_anon();
select t_support.denies($$select public.provision_central_admin(t_support.uid(11), now() + interval '1 day')$$,
  '42501', 't01_first_admin_once_and_closed anon cannot call provision_central_admin');
select t_support.denies($$select * from public.profiles$$, '42501', 't01 anon cannot read profiles');
select t_support.denies($$select * from public.account_roles$$, '42501', 't01 anon cannot read account_roles');
select t_support.as_owner();

-- ---- t01_profile_update_columns_only ----------------------------------------------------------
select t_support.mk_user(12);
select t_support.mk_user(13);
select t_support.as_user(t_support.uid(12));
select t_support.eq((select count(*) from public.profiles), 1::bigint, 't01_profile_update_columns_only a client sees only its own profile row');
select t_support.eq(t_support.changed($$update public.profiles set first_name = 'Pat', last_name = 'Lee', preferred_location = 'Cedar' where id = t_support.uid(12)$$),
  1::bigint, 't01_profile_update_columns_only the owner can change first name, last name, preferred location');
select t_support.eq(t_support.changed($$update public.profiles set first_name = 'Hacked' where id = t_support.uid(13)$$), 0::bigint,
  't01_profile_update_columns_only a client cannot change another profile');
select t_support.denies($$update public.profiles set email = 'other@example.test' where id = t_support.uid(12)$$, '42501', 't01_profile_update_columns_only email is not writable');
select t_support.denies($$update public.profiles set id = t_support.uid(14) where id = t_support.uid(12)$$, '42501', 't01_profile_update_columns_only id is not writable');
select t_support.denies($$update public.profiles set created_at = now() - interval '1 year' where id = t_support.uid(12)$$, '42501', 't01_profile_update_columns_only created_at is not writable');
select t_support.denies($$update public.profiles set account_type = 'full_time' where id = t_support.uid(12)$$, '42703', 't01_profile_update_columns_only there is no account_type or role column to write');
select t_support.eq((select first_name from public.update_my_profile('Sam', 'Roe', 'Maple')), 'Sam', 't01_profile_update_columns_only update_my_profile updates the three fields');
select t_support.eq((select preferred_location from public.profiles where id = t_support.uid(12)), 'Maple', 't01_profile_update_columns_only update_my_profile result is stored');
select t_support.denies($$select public.update_my_profile(repeat('x', 201), null, null)$$, '23514', 't01_profile_update_columns_only names are bounded');
select t_support.eq((select count(*) from public.account_roles where account_id = t_support.uid(12)), 1::bigint, 't01_profile_update_columns_only profile updates leave roles untouched');
select t_support.as_owner();
-- The trigger is the second lock: even with a table-wide grant, an API role cannot change email.
grant update on public.profiles to authenticated;
select t_support.as_user(t_support.uid(12));
select t_support.denies($$update public.profiles set email = 'other@example.test' where id = t_support.uid(12)$$, '42501', 't01_profile_update_columns_only profiles_guard blocks email even if a grant were widened');
select t_support.as_owner();
revoke update on public.profiles from authenticated;
grant update (first_name, last_name, preferred_location) on public.profiles to authenticated;

-- ---- guards on account_roles --------------------------------------------------------------------
select t_support.denies($$insert into public.account_roles (account_id, role_code, source) values (t_support.uid(13), 'programmer', 'setup')$$,
  '42501', 't01 account_roles_guard refuses an appointment-path role even for the owner');
select t_support.denies($$insert into public.account_roles (account_id, role_code, source) values (t_support.uid(13), 'supervisor', 'setup')$$,
  '42501', 't01 account_roles_guard refuses supervisor');
select t_support.denies($$insert into public.account_roles (account_id, role_code, source) values (t_support.uid(13), 'central_admin', 'setup')$$,
  '42501', 't01_first_admin_once_and_closed central_admin cannot be inserted outside provision_central_admin, even by the owner');
select t_support.denies($$update public.account_roles set role_code = 'central_admin' where account_id = t_support.uid(13)$$, '42501',
  't01 account_roles rows are immutable except revoked_at');
select t_support.denies($$insert into public.staff_roles (staff_id, role_code, program_id, grantor_account_id)
  values (gen_random_uuid(), 'instructor', '00000000-0000-0000-0000-000000005001', t_support.uid(13))$$, '23514',
  't01 staff_roles never holds instructor rows');

-- Hosted Auth permits NULL timestamps. Model that shape inside this rolled-back test.
insert into auth.users (id, email, email_confirmed_at, created_at)
  values (t_support.uid(99), 'missing-time@example.test', now(), null);
select t_support.denies($$select public.provision_central_admin(t_support.uid(99), now())$$,
  '42501', 'missing creation time cannot bypass the setup cutoff', 'creation time is required');

-- ---- t01_first_admin_once_and_closed ------------------------------------------------------------
select t_support.mk_user(20, false);                -- unconfirmed
select t_support.mk_user(21);                       -- confirmed, will be disabled
update auth.users set banned_until = now() + interval '100 years' where id = t_support.uid(21);
select t_support.denies($$select public.provision_central_admin(t_support.uid(20), now() + interval '1 day')$$, '55000',
  't01_first_admin_once_and_closed an unconfirmed account cannot be provisioned');
select t_support.denies($$select public.provision_central_admin(t_support.uid(21), now() + interval '1 day')$$, '55000',
  't01_first_admin_once_and_closed a disabled account cannot be provisioned');
select t_support.denies($$select public.provision_central_admin(gen_random_uuid(), now() + interval '1 day')$$, '23503',
  't01_first_admin_once_and_closed an unknown account cannot be provisioned');
select t_support.denies($$select public.provision_central_admin(t_support.uid(13), now() - interval '1 day')$$, '42501',
  't01_first_admin_once_and_closed an account created after the setup reference cannot be named');
select t_support.denies($$select public.provision_central_admin(t_support.uid(13), null)$$, '22023',
  't01_first_admin_once_and_closed the reference time is required');
select t_support.eq((select count(*) from public.account_roles where role_code = 'central_admin'), 0::bigint,
  't01_first_admin_once_and_closed refused calls granted nothing');
select t_support.check(not app_private.is_central_admin(t_support.uid(13)), 't01_first_public_signup_never_admin the first public account is not an admin');
select t_support.check(public.provision_central_admin(t_support.uid(13), now() + interval '1 day', 'synthetic') is not null,
  't01_first_admin_once_and_closed provisioning works once on a synthetic account');
select t_support.check(app_private.is_central_admin(t_support.uid(13)), 't01_first_admin_once_and_closed the account is now a central admin');
select t_support.eq((select source from public.account_roles where account_id = t_support.uid(13) and role_code = 'central_admin'), 'setup',
  't01_first_admin_once_and_closed the role row has source setup');
select t_support.eq((select consumed_by_account from public.admin_setup where id = 1), t_support.uid(13),
  't01_first_admin_once_and_closed admin_setup records the account');
select t_support.eq((select count(*) from public.audit_events where action = 'central_admin_provisioned' and subject_id = t_support.uid(13)),
  1::bigint, 't01_first_admin_once_and_closed provisioning wrote one audit row');
select t_support.denies($$select public.provision_central_admin(t_support.uid(12), now() + interval '1 day')$$, '55000',
  't01_first_admin_once_and_closed the second call fails');
select t_support.denies($$select public.provision_central_admin(t_support.uid(13), now() + interval '1 day')$$, '55000',
  't01_first_admin_once_and_closed the same account cannot be provisioned twice');
select t_support.denies($$update public.admin_setup set note = 'x' where id = 1$$, '42501', 't01_first_admin_once_and_closed admin_setup is frozen once consumed');
select t_support.denies($$update public.admin_setup set consumed_at = null, consumed_by_account = null where id = 1$$, '42501', 't01_first_admin_once_and_closed the setup cannot be reopened');
select t_support.denies($$delete from public.admin_setup$$, '42501', 't01_first_admin_once_and_closed admin_setup cannot be deleted');
select t_support.denies($$truncate public.admin_setup$$, '42501', 't01_first_admin_once_and_closed admin_setup cannot be truncated');
select t_support.denies($$insert into public.admin_setup (id) values (2)$$, '23514', 't01_first_admin_once_and_closed there is only ever row 1');
select t_support.denies($$insert into public.account_roles (account_id, role_code, source) values (t_support.uid(12), 'central_admin', 'setup')$$,
  '42501', 't01_first_admin_once_and_closed a second central_admin has no path');
select t_support.eq((select count(*) from public.account_roles where role_code = 'central_admin'), 1::bigint,
  't01_first_admin_once_and_closed exactly one central admin exists');
-- Nobody but the owner can run it.
select t_support.as_user(t_support.uid(13));
select t_support.denies($$select public.provision_central_admin(t_support.uid(12), now() + interval '1 day')$$, '42501',
  't01_first_admin_once_and_closed even the central admin cannot call provision_central_admin through the API');
select t_support.as_service();
select t_support.denies($$select public.provision_central_admin(t_support.uid(12), now() + interval '1 day')$$, '42501',
  't01_first_admin_once_and_closed service_role cannot call provision_central_admin');
select t_support.as_owner();
select t_support.check(not has_function_privilege('anon', 'public.provision_central_admin(uuid,timestamptz,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.provision_central_admin(uuid,timestamptz,text)', 'execute')
  and not has_function_privilege('service_role', 'public.provision_central_admin(uuid,timestamptz,text)', 'execute'),
  't01_first_admin_once_and_closed no API role holds EXECUTE on provision_central_admin');

-- ---- shared access needs a confirmed email; personal tools do not ------------------------------------
select t_support.check(not app_private.account_confirmed(t_support.uid(20)) and app_private.account_usable(t_support.uid(20)),
  't01_link_requires_confirmed_account unconfirmed email: shared-access predicate false, account still usable');
select t_support.as_user(t_support.uid(20));
select t_support.eq((select count(*) from public.profiles), 1::bigint, 't01_link_requires_confirmed_account an unconfirmed account keeps its personal tools: own profile');
select t_support.eq((select first_name from public.update_my_profile('Unconfirmed', null, null)), 'Unconfirmed',
  't01_link_requires_confirmed_account an unconfirmed account can edit its profile');
select t_support.check((public.my_capabilities() ->> 'emailConfirmed')::boolean is false,
  't01_my_capabilities an unconfirmed account reports emailConfirmed false');
select t_support.as_owner();
update auth.users set email_confirmed_at = now() + interval '1 hour' where id = t_support.uid(20);
select t_support.check(not app_private.account_confirmed(t_support.uid(20)), 't01_link_requires_confirmed_account a confirmation dated in the future does not count yet');
update auth.users set email_confirmed_at = now() where id = t_support.uid(20);
select t_support.check(app_private.account_confirmed(t_support.uid(20)), 't01_link_requires_confirmed_account confirming the email opens shared access');

-- ---- disabled accounts ------------------------------------------------------------------------------
select t_support.check(not app_private.account_usable(t_support.uid(21)) and not app_private.account_confirmed(t_support.uid(21)),
  't01 a banned account is neither usable nor confirmed');
update auth.users set banned_until = now() - interval '1 second' where id = t_support.uid(21);
select t_support.check(app_private.account_usable(t_support.uid(21)), 't01 a ban whose end has passed no longer disables');
update auth.users set banned_until = now() + interval '100 years' where id = t_support.uid(21);
select t_support.as_user(t_support.uid(21));
select t_support.eq((select count(*) from public.profiles), 0::bigint, 't01 a disabled account reads nothing of its own through RLS');
select t_support.denies($$select public.my_capabilities()$$, '42501', 't01 a disabled account gets no capabilities');
select t_support.eq(t_support.changed($$update public.profiles set first_name = 'x' where id = t_support.uid(21)$$), 0::bigint, 't01 a disabled account cannot edit its profile');
select t_support.as_owner();
select t_support.check(not app_private.account_usable(gen_random_uuid()) and not app_private.account_usable(null), 't01 unknown and null accounts are not usable');

-- ---- t01 new role code with no grants (camp_group_leader fixture) -------------------------------------
insert into public.roles (code, label, grant_path) values ('camp_group_leader', 'Camp group leader', 'program_defined');
insert into public.programs (id, code, name) values ('00000000-0000-0000-0000-000000005002', 'camps', 'Camps');
select t_support.denies($$insert into public.account_roles (account_id, role_code, source) values (t_support.uid(12), 'camp_group_leader', 'setup')$$,
  '42501', 't01 a program_defined role cannot be granted through account_roles');
select t_support.denies($$insert into public.program_roles values ('00000000-0000-0000-0000-000000005001', 'nope')$$, '23503',
  't01 program_roles only names existing roles');
insert into public.program_roles values ('00000000-0000-0000-0000-000000005002', 'camp_group_leader');
select t_support.eq((select count(*) from public.staff_roles), 0::bigint, 't01 a role code with a catalogue row grants nothing');
select t_support.as_user(t_support.uid(12));
select t_support.eq((public.my_capabilities() -> 'roles' -> 0 ->> 'role'), 'instructor', 't01 the new role code appears in no capability list');
select t_support.eq(jsonb_array_length(public.my_capabilities() -> 'roles'), 1, 't01 only the automatic instructor role is listed');
select t_support.denies($$select public.appoint_programmer(gen_random_uuid(), '00000000-0000-0000-0000-000000005002')$$, '42501',
  't01 nothing reads the new role to authorize anything');
select t_support.as_owner();

rollback;
