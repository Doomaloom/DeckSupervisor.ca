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
    -- scope holder only (checked inside); p_effective_to is a future end date validated against clock()
    'public.add_regular_list_member',
    -- row column of audit_events handed in by its policy; the answer depends on auth.uid() only
    'app_private.can_read_audit',
    -- team owner only (checked inside); the invitee is the object, the answer reveals nothing
    'public.create_team_invite',
    -- the owner or the member themself (checked inside)
    'public.remove_team_member',
    -- binds auth.uid() as the recovering account; expiry is capped at 15 minutes from clock()
    'public.register_recovery_grant',
    -- M5-3: the account being linked is checked against the session's manager inside
    'public.link_session_instructor',
    -- M5-3: programmer scope checked inside; the dates are a reporting window
    'public.list_vacancies',
    -- M5-6: p_original_at is the browser's import time; it must not lie in the future nor be older than 24 h (checked against clock()) and only ever shortens a key's life
    'public.issue_workspace_key',
    -- Expected account for device restore. Mismatches are refused. Authority is always auth.uid().
    'public.roster_workspace_keys'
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

-- ---- M1 regular lists (t01_regular_list_rpc, t01_regular_list_basic_identity_only) -------------------------
-- The attack: a Cedar programmer lists Maple's people on a Cedar list and reads them. The part-time
-- supervisor of Maple (account 7, designated by programmer 3) is eligible to be listed; the full-time
-- Maple programmer (staff 3) is not.
select t_support.as_user(t_support.uid(3));
insert into t_support.ids values ('sup7', public.designate_supervisor(t_support.id('staff7'), t_support.id('swimming'), t_support.id('scope3'), true));
select t_support.as_user(t_support.uid(2));
select t_support.denies($$insert into public.staff_regular_lists (staff_id, centre_id) values (t_support.id('staff3'), t_support.id('cedar'))$$, '42501',
  't01_regular_list_rpc the table has no direct insert path', 'permission denied');
select t_support.denies($$select public.add_regular_list_member(t_support.id('staff3'), t_support.id('cedar'), null)$$, '42501',
  't01_regular_list_rpc a full-time programmer cannot be listed', 'not allowed');
select t_support.denies($$select public.add_regular_list_member(gen_random_uuid(), t_support.id('cedar'), null)$$, '42501',
  't01_regular_list_rpc an unknown staff id is refused with the same message (no existence oracle)', 'not allowed');
select t_support.denies($$select public.add_regular_list_member(t_support.id('staff7'), t_support.id('maple'), null)$$, '42501',
  't01_regular_list_rpc a place outside the caller''s scope is refused with the same message', 'not allowed');
select t_support.denies($$select public.add_regular_list_member(t_support.id('staff7'), gen_random_uuid(), null)$$, '42501',
  't01_regular_list_rpc an unknown centre looks the same', 'not allowed');
select t_support.eq((select count(*) from public.staff), 1::bigint, 't01_regular_list_rpc nothing leaked by the refused attempts');
select t_support.check(public.add_regular_list_member(t_support.id('staff7'), t_support.id('cedar'), null) is not null,
  't01_regular_list_rpc an active part-time staff member of any centre can be listed');
select t_support.eq((select count(*) from public.staff), 2::bigint, 't01_regular_list_basic_identity_only the listed staff row becomes visible');
select t_support.eq((select display_name::text from public.staff where id = t_support.id('staff7')), 'Staff 7', 't01_regular_list_basic_identity_only display name is visible');
select t_support.denies($$select staff_ref from public.staff$$, '42501', 't01_regular_list_basic_identity_only staff_ref is not readable', 'permission denied');
select t_support.denies($$select source from public.staff$$, '42501', 't01_regular_list_basic_identity_only source is not readable', 'permission denied');
select t_support.denies($$select * from public.staff$$, '42501', 't01_regular_list_basic_identity_only select * is refused', 'permission denied');
select t_support.eq((select count(*) from public.staff_roles where staff_id = t_support.id('staff7')), 0::bigint,
  't01_regular_list_basic_identity_only the listed supervisor''s staff_roles row stays hidden');
select t_support.eq((select count(*) from public.supervisor_designations), 0::bigint,
  't01_regular_list_basic_identity_only the designation stays hidden from a programmer who did not make it');
select t_support.eq((select count(*) from public.management_scopes), 1::bigint,
  't01_regular_list_basic_identity_only only the caller''s own scope is visible');
select t_support.eq((select staff_ref from public.my_staff_record()), 'S-002', 't01_regular_list_basic_identity_only my_staff_record gives the caller their own staff_ref');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.staff_roles where staff_id = t_support.id('staff7')), 1::bigint,
  't01_regular_list_basic_identity_only the appointing programmer still sees the designation they made');
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'regular_list_added'), 1::bigint, 't01_regular_list_rpc an addition is audited once');
select t_support.eq((select scope ->> 'program_id' from public.audit_events where action = 'regular_list_added'), t_support.id('swimming')::text,
  't01_regular_list_rpc the audit row names the program of the covering scope');
select t_support.eq((select count(*) from public.audit_events where action = 'regular_list_added' and actor_account_id is null), 0::bigint, 't01_regular_list_rpc the audit row names the actor');
-- a leftover entry shows nothing once the staff member is inactive
update public.staff set active = false where id = t_support.id('staff7');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.staff), 1::bigint, 't01_regular_list_basic_identity_only an inactive staff member is no longer visible through a list');
select t_support.as_owner();
update public.staff set active = true where id = t_support.id('staff7');
-- removal
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.remove_regular_list_member((select id from public.staff_regular_lists limit 1))$$, '42501',
  't01_regular_list_rpc a programmer of another centre cannot remove the entry', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.remove_regular_list_member(gen_random_uuid())$$, '42501', 't01_regular_list_rpc an unknown list id looks the same', 'not allowed');
select public.remove_regular_list_member((select id from public.staff_regular_lists where staff_id = t_support.id('staff7')));
select t_support.eq((select count(*) from public.staff), 1::bigint, 't01_regular_list_rpc removal hides the row again');
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'regular_list_removed'), 1::bigint, 't01_regular_list_rpc a removal is audited');


-- ---- SF1 an ended scope closes the directory, Team creation and lookup (t01_ended_scope_tools) -----------
-- Programmer 2 keeps the programmer appointment but loses the only scope; programmer 3 keeps theirs.
select t_support.as_user(t_support.uid(2));
select t_support.check((select count(*) from public.search_part_time_staff(t_support.id('swimming'), 'Staff', 25)) >= 1,
  't01_ended_scope_tools with a scope the programmer searches the directory');
insert into t_support.ids values ('team2', public.create_team('Cedar crew', t_support.id('swimming'), array[t_support.id('cedar')]));
select t_support.as_user(t_support.uid(1));
select public.end_management_scope(t_support.id('scope2'), 'ended');
select t_support.as_user(t_support.uid(2));
select t_support.check(app_private.me_programmer_role(t_support.id('swimming')) is not null, 't01_ended_scope_tools the appointment itself is still active');
select t_support.denies($$select * from public.search_part_time_staff(t_support.id('swimming'), 'Staff', 25)$$, '42501',
  't01_ended_scope_tools search needs an active scope', 'active scope');
select t_support.denies($$select public.create_team('Late', t_support.id('swimming'), array[t_support.id('cedar')])$$, '42501',
  't01_ended_scope_tools create_team needs an active scope', 'in the program is required');
select t_support.denies($$insert into public.teams (owner_account_id, program_id, name) values (t_support.uid(2), t_support.id('swimming'), 'Direct')$$, '42501',
  't01_ended_scope_tools a direct Team insert is refused too', 'row-level security');
select t_support.denies($$select * from public.lookup_account('user05@example.test', 'team_invite', t_support.id('team2'))$$, '42501',
  't01_ended_scope_tools lookup_account for a Team needs an active scope', 'not allowed');
select t_support.as_user(t_support.uid(3));
insert into t_support.ids values ('team3', public.create_team('Maple crew', t_support.id('swimming'), array[t_support.id('maple')]));
select t_support.eq((select count(*) from public.lookup_account('user05@example.test', 'team_invite', t_support.id('team3'))), 1::bigint,
  't01_ended_scope_tools a programmer with a scope still finds an exact email');

-- ---- SF1 exact-term search with a cap (t01_search_exact_term) ------------------------------------------------
select t_support.eq((select count(*) from public.search_part_time_staff(t_support.id('swimming'), 'Sta', 25)), 0::bigint,
  't01_search_exact_term a prefix is not a match');
select t_support.eq((select count(*) from public.search_part_time_staff(t_support.id('swimming'), 'taff', 25)), 0::bigint,
  't01_search_exact_term a substring is not a match');
select t_support.eq((select count(*) from public.search_part_time_staff(t_support.id('swimming'), 'staff 4', 25)), 1::bigint,
  't01_search_exact_term the whole display name matches, case-insensitively');
select t_support.eq((select count(*) from public.search_part_time_staff(t_support.id('swimming'), 'STAFF', 25)), 2::bigint,
  't01_search_exact_term one whole word matches (both part-time staff)');
select t_support.as_owner();
insert into public.staff (staff_ref, display_name, employment_status, source)
  select 'S-5' || lpad(g::text, 2, '0'), 'Capword ' || g, 'part_time', 'admin_tool' from generate_series(1, 30) g;
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.search_part_time_staff(t_support.id('swimming'), 'capword', 1000)), 25::bigint,
  't01_search_exact_term the result is capped at 25 rows');


-- ---- SF2 relinking never inherits authority (t01_relink_inheritance) ----------------------------------------------
-- The reviewer's attack: admin retires a programmer's link ('relinked'), links the same staff record to
-- another account, which then holds the programmer role and scope.
select t_support.as_user(t_support.uid(1));
select public.admin_retire_staff_link(t_support.id('link2'), 'relinked');
select t_support.denies($$select public.admin_link_staff_account(t_support.id('staff2'), t_support.uid(5))$$, '55000',
  't01_relink_inheritance the admin cannot link a record that still holds appointments', 'before relinking');
select t_support.as_service();
insert into t_support.ids values ('run1', public.begin_identity_import(repeat('a', 64)));
select t_support.eq(public.import_staff_link(t_support.id('run1'), 'S-002', 'Staff 2', 'full_time', 'supabase_auth', t_support.uid(5)::text, t_support.uid(5), now()),
  'held:staff_has_appointments', 't01_relink_inheritance the importer holds the same relink instead of applying it');
select t_support.as_owner();
select t_support.eq((select count(*) from public.staff_identity_links where staff_id = t_support.id('staff2') and retired_at is null), 0::bigint,
  't01_relink_inheritance no active link was created');
select t_support.eq((select count(*) from public.staff_identity_link_holds where reason = 'staff_has_appointments'), 1::bigint,
  't01_relink_inheritance a hold records the refused relink');
select t_support.as_user(t_support.uid(5));
select t_support.eq(jsonb_array_length(public.my_capabilities() -> 'roles'), 1, 't01_relink_inheritance the would-be heir holds no appointment');
-- A first link of a never-linked record is unaffected; ending the appointments first allows the relink.
select t_support.as_user(t_support.uid(1));
select public.end_management_scope(t_support.id('scope2'), 'ended');
select public.end_staff_role(t_support.id('prog2'), 'ended');
select t_support.succeeds($$select public.admin_link_staff_account(t_support.id('staff2'), t_support.uid(5))$$,
  't01_relink_inheritance after the appointments ended the relink is allowed');

-- Retiring because employment ended or the account closed ends the appointments with audit rows.
select t_support.as_user(t_support.uid(3));
insert into t_support.ids values ('sup7b', public.designate_supervisor(t_support.id('staff7'), t_support.id('swimming'), t_support.id('scope3'), true));
select t_support.as_user(t_support.uid(1));
select public.admin_retire_staff_link(t_support.id('link3'), 'employment_ended');
select public.admin_retire_staff_link(t_support.id('link7'), 'account_closed');
select t_support.as_owner();
select t_support.eq((select count(*) from public.staff_roles where staff_id in (t_support.id('staff3'), t_support.id('staff7')) and revoked_at is null), 0::bigint,
  't01_retire_ends_appointments no active appointment remains for the two retired staff records');
select t_support.eq((select count(*) from public.staff_roles where staff_id in (t_support.id('staff3'), t_support.id('staff7')) and revoke_reason = 'appointment_ended'), 2::bigint,
  't01_retire_ends_appointments the appointments carry the reason appointment_ended');
select t_support.eq((select count(*) from public.management_scopes ms join public.staff_roles r on r.id = ms.staff_role_id
  where r.staff_id = t_support.id('staff3') and ms.revoked_at is null), 0::bigint, 't01_retire_ends_appointments the scope ended too');
select t_support.eq((select count(*) from public.audit_events where action = 'scope_ended' and subject_id = t_support.id('scope3')), 1::bigint,
  't01_retire_ends_appointments the scope end is audited');
select t_support.eq((select count(*) from public.audit_events where action = 'designation_revoked' and subject_id = t_support.id('sup7b')), 1::bigint,
  't01_retire_ends_appointments the supervisor designation end is audited');
select t_support.eq((select count(*) from public.audit_events where action = 'programmer_appointment_ended' and subject_id = t_support.id('prog3')), 1::bigint,
  't01_retire_ends_appointments the programmer end is audited');
select t_support.mk_user(9);
select t_support.as_user(t_support.uid(1));
insert into t_support.ids values ('link9b', public.admin_link_staff_account(t_support.id('staff3'), t_support.uid(9)));
select t_support.as_owner();
select t_support.check(not app_private.manages(t_support.uid(9), t_support.id('swimming'), t_support.id('maple')) and app_private.has_staff_role(t_support.uid(9), 'programmer', t_support.id('swimming')) is null,
  't01_retire_ends_appointments the new holder of the record inherits no authority');
-- A retire with another reason leaves appointments, and retiring twice stays quiet.
select t_support.as_user(t_support.uid(1));
select t_support.succeeds($$select public.admin_retire_staff_link(t_support.id('link7'), 'account_closed')$$, 't01_retire_ends_appointments retiring twice is a no-op');


-- ---- SF5 recovery grants (t01_recovery_grant_flooding) --------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select public.register_recovery_grant(repeat('1', 64), now() + interval '10 minutes');
select public.register_recovery_grant(repeat('2', 64), now() + interval '10 minutes');
select public.register_recovery_grant(repeat('3', 64), now() + interval '10 minutes');
select public.register_recovery_grant(repeat('4', 64), now() + interval '10 minutes');
select public.register_recovery_grant(repeat('5', 64), now() + interval '10 minutes');
select t_support.denies($$select public.register_recovery_grant(repeat('6', 64), now() + interval '10 minutes')$$, '42501',
  't01_recovery_grant_flooding a sixth pending grant is refused', 'not allowed');
select t_support.eq((select count(*) from public.password_recovery_grants), 5::bigint, 't01_recovery_grant_flooding five stay');
select t_support.eq(public.claim_recovery_grant(repeat('1', 64)), true, 't01_recovery_grant_flooding a claimed grant is no longer pending');
select t_support.denies($$select public.register_recovery_grant(repeat('6', 64), now() + interval '10 minutes')$$, '42501',
  't01_recovery_grant_flooding a claimed grant still counts against the cap', 'not allowed');
-- register + claim in a loop (the review's flood) stays at five rows
do $loop$
begin
  for i in 1..30 loop
    begin
      perform public.register_recovery_grant(lpad(i::text, 64, 'f'), now() + interval '10 minutes');
      perform public.claim_recovery_grant(lpad(i::text, 64, 'f'));
    exception when insufficient_privilege then null;
    end;
  end loop;
end
$loop$;
select t_support.eq((select count(*) from public.password_recovery_grants), 5::bigint, 't01_recovery_grant_flooding register+claim in a loop cannot grow past the cap');
-- no existence oracle: the same id from another account is silently ignored, exactly like a new one
select t_support.as_user(t_support.uid(8));
select t_support.succeeds($$select public.register_recovery_grant(repeat('2', 64), now() + interval '10 minutes')$$,
  't01_recovery_grant_no_oracle registering an id that exists elsewhere answers like a fresh one');
select t_support.eq((select count(*) from public.password_recovery_grants), 0::bigint, 't01_recovery_grant_no_oracle and wrote nothing for the caller');
select t_support.as_owner();
select t_support.eq((select user_id from public.password_recovery_grants where id = repeat('2', 64)), t_support.uid(5), 't01_recovery_grant_no_oracle the original grant is untouched');
-- claim and finish check the account is usable
select t_support.as_user(t_support.uid(5));
select t_support.eq(public.claim_recovery_grant(repeat('2', 64)), true, 't01_recovery_grant_usable a usable account claims');
select t_support.as_owner();
update auth.users set banned_until = now() + interval '1 day' where id = t_support.uid(5);
select t_support.as_user(t_support.uid(5));
select t_support.eq(public.claim_recovery_grant(repeat('3', 64)), false, 't01_recovery_grant_usable a banned account cannot claim');
select public.finish_recovery_grant(repeat('2', 64), true);
select t_support.as_owner();
select t_support.eq((select state from public.password_recovery_grants where id = repeat('2', 64)), 'claimed', 't01_recovery_grant_usable a banned account cannot finish');

-- ---- SF6 offboarding is never deletion (t01_account_deletion_restricted) -------------------------------------------
select t_support.denies($$delete from auth.users where id = t_support.uid(4)$$, '23001',
  't01_account_deletion_restricted an account that was ever linked cannot be deleted');
select t_support.denies($$delete from public.profiles where id = t_support.uid(4)$$, '23001',
  't01_account_deletion_restricted nor its profile');

-- ---- SF7 hold resolution (t01_hold_resolution) ---------------------------------------------------------------------
select t_support.denies($$insert into public.staff_identity_link_holds (staff_ref, provider, subject, reason, resolved_by_account_id) values ('x', 'p', 's', 'duplicate_input', t_support.uid(1))$$, '23514',
  't01_hold_resolution a hold cannot have resolved_by without resolved_at');

-- ---- SF8 list links (t01_admin_list_links) -------------------------------------------------------------------------
select t_support.as_user(t_support.uid(1));
select public.admin_retire_staff_link(t_support.id('link4'), 'relinked');
select t_support.eq((select count(*) from public.admin_list_staff_links(t_support.id('staff4'))), 1::bigint, 't01_admin_list_links the admin lists the links of a staff record, retired included');
select t_support.eq((select retired_reason from public.admin_list_staff_links(t_support.id('staff4'))), 'relinked', 't01_admin_list_links with state and reason');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select * from public.admin_list_staff_links(t_support.id('staff4'))$$, '42501', 't01_admin_list_links a programmer cannot list links', 'central admin only');

-- ---- SF10 appointment rows are guarded on update and delete (t01_appointment_row_guards) --------------------------
select t_support.as_owner();
select t_support.denies($$update public.staff_roles set staff_id = t_support.id('staff8') where id = t_support.id('prog2')$$, '42501',
  't01_appointment_row_guards staff_roles identity columns are immutable', 'only the revocation columns');
select t_support.denies($$update public.staff_roles set program_id = gen_random_uuid() where id = t_support.id('prog2')$$, 'any',
  't01_appointment_row_guards staff_roles program is immutable');
select t_support.denies($$delete from public.staff_roles where id = t_support.id('prog2')$$, '42501',
  't01_appointment_row_guards staff_roles are never deleted', 'never deleted');
select t_support.denies($$update public.management_scopes set centre_id = t_support.id('maple') where id = t_support.id('scope2')$$, '42501',
  't01_appointment_row_guards management_scopes place is immutable', 'only the revocation columns');
select t_support.denies($$delete from public.management_scopes where id = t_support.id('scope2')$$, '42501',
  't01_appointment_row_guards management_scopes are never deleted', 'never deleted');
select t_support.succeeds($$update public.management_scopes set revoked_at = now(), revoked_by_account_id = t_support.uid(1) where id = t_support.id('scope2')$$,
  't01_appointment_row_guards a scope can still be revoked');
select t_support.denies($$update public.management_scopes set revoked_at = null, revoked_by_account_id = null where id = t_support.id('scope2')$$, '42501',
  't01_appointment_row_guards a revoked scope cannot be revived', 'final');

-- ---- SF10 Team centres inside the owner's scopes (t01_team_centres_in_scope) ---------------------------------------
select t_support.as_user(t_support.uid(1));
insert into t_support.ids values ('prog9', public.appoint_programmer(t_support.id('staff3'), t_support.id('swimming')));
select public.add_management_scope(t_support.id('prog9'), t_support.id('maple'), null);
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.create_team('Wide', t_support.id('swimming'), array[t_support.id('maple'), t_support.id('cedar')])$$, '42501',
  't01_team_centres_in_scope create_team refuses a centre outside the owner''s scopes', 'active scopes');
select t_support.check(public.create_team('Narrow', t_support.id('swimming'), array[t_support.id('maple')]) is not null,
  't01_team_centres_in_scope a centre inside the scope is accepted');


-- ---- N3 appointment history is never truncated (t01_appointment_no_truncate) -------------------------------------------
select t_support.as_owner();
-- M5-6: the handoff invalidation triggers are deferred constraint triggers; events queued by the setup above would make TRUNCATE fail with 55006, so they run now
set constraints all immediate;
select t_support.denies($$truncate public.staff_roles cascade$$, '42501', 't01_appointment_no_truncate staff_roles cannot be truncated', 'never truncated');
select t_support.denies($$truncate public.management_scopes cascade$$, '42501', 't01_appointment_no_truncate management_scopes cannot be truncated', 'never truncated');
select t_support.denies($$truncate public.supervisor_designations cascade$$, '42501', 't01_appointment_no_truncate supervisor_designations cannot be truncated', 'never truncated');
select t_support.denies($$truncate public.staff cascade$$, '42501', 't01_appointment_no_truncate a cascade from staff cannot wipe appointments', 'never truncated');
select t_support.check((select count(*) from public.staff_roles) >= 2, 't01_appointment_no_truncate the appointments are still there');

rollback;
