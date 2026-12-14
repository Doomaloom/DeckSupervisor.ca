-- t01_40 appointments (M5-1): programmer appointment, management scopes, supervisor
-- designation, the D22 revocation matrix, scope isolation and capabilities.
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();
-- Fixtures (inside this transaction only): a second program and a family of two centres.
insert into public.programs (id, code, name) values ('00000000-0000-0000-0000-000000005002', 'camps', 'Camps');
insert into public.program_roles values ('00000000-0000-0000-0000-000000005002', 'instructor'),
  ('00000000-0000-0000-0000-000000005002', 'programmer');
insert into t_support.ids values ('camps', '00000000-0000-0000-0000-000000005002');
insert into public.programs (id, code, name) values ('00000000-0000-0000-0000-000000005003', 'pottery', 'Pottery');
insert into public.program_roles values ('00000000-0000-0000-0000-000000005003', 'instructor');
insert into t_support.ids values ('pottery', '00000000-0000-0000-0000-000000005003');
insert into public.families (name) values ('North');
insert into t_support.ids select 'north', id from public.families where name = 'North';
insert into public.family_centres (family_id, centre_id) values (t_support.id('north'), t_support.id('cedar')), (t_support.id('north'), t_support.id('maple'));
insert into public.centres (name) values ('Birch');
insert into t_support.ids select 'birch', id from public.centres where name = 'Birch';

-- ---- t01_appoint_programmer_matrix -------------------------------------------------------------------
select t_support.as_user(t_support.uid(1));
insert into t_support.ids values ('prog8', public.appoint_programmer(t_support.id('staff8'), t_support.id('swimming')));
select t_support.eq(public.appoint_programmer(t_support.id('staff8'), t_support.id('swimming')), t_support.id('prog8'), 't01_appoint_programmer_matrix appointing again is idempotent');
select t_support.denies($$select public.appoint_programmer(t_support.id('staff4'), t_support.id('swimming'))$$, '55000', 't01_appoint_programmer_matrix a part-time target is refused');
select t_support.denies($$select public.appoint_programmer(t_support.id('staff8'), t_support.id('pottery'))$$, '22023', 't01_appoint_programmer_matrix a program without the programmer role is refused');
select t_support.denies($$select public.appoint_programmer(gen_random_uuid(), t_support.id('swimming'))$$, 'P0002', 't01_appoint_programmer_matrix unknown staff is refused');
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'programmer_appointed'), 3::bigint, 't01_appoint_programmer_matrix three appointments audited once each (2, 3, 8)');
-- the administrator cannot appoint their own staff record
insert into public.staff (staff_ref, display_name, employment_status, source) values ('S-ADM', 'Admin Staff', 'full_time', 'admin_tool');
insert into t_support.ids select 'staff_adm', id from public.staff where staff_ref = 'S-ADM';
select t_support.as_user(t_support.uid(1));
select public.admin_link_staff_account(t_support.id('staff_adm'), t_support.uid(1));
select t_support.denies($$select public.appoint_programmer(t_support.id('staff_adm'), t_support.id('swimming'))$$, '42501', 't01_appoint_programmer_matrix an administrator cannot appoint themself');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.appoint_programmer(t_support.id('staff8'), t_support.id('swimming'))$$, '42501', 't01_appoint_programmer_matrix a programmer cannot appoint a programmer');
select t_support.denies($$select public.appoint_programmer(t_support.id('staff2'), t_support.id('swimming'))$$, '42501', 't01_appoint_programmer_matrix a programmer cannot appoint themself');
select t_support.denies($$select public.appoint_programmer(t_support.id('staff4'), t_support.id('swimming'))$$, '42501', 't01_appoint_programmer_matrix a programmer cannot appoint a part-timer');
select t_support.denies($$insert into public.staff_roles (staff_id, role_code, program_id, grantor_account_id) values (t_support.id('staff8'), 'programmer', t_support.id('swimming'), t_support.uid(2))$$, '42501', 't01_appoint_programmer_matrix a programmer cannot insert appointments directly');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.appoint_programmer(t_support.id('staff8'), t_support.id('swimming'))$$, '42501', 't01_appoint_programmer_matrix an instructor cannot appoint');
select t_support.as_anon();
select t_support.denies($$select public.appoint_programmer(t_support.id('staff8'), t_support.id('swimming'))$$, '42501', 't01_appoint_programmer_matrix anon cannot appoint');
select t_support.as_owner();
select t_support.denies($$insert into public.staff_roles (staff_id, role_code, program_id, grantor_account_id) values (t_support.id('staff4'), 'programmer', t_support.id('swimming'), t_support.uid(1))$$, '23514', 't01_appoint_programmer_matrix staff_roles_guard: programmer needs full-time staff, even for the owner');
select t_support.denies($$insert into public.staff_roles (staff_id, role_code, program_id, grantor_account_id) values (t_support.id('staff8'), 'supervisor', t_support.id('swimming'), t_support.uid(1))$$, '23514', 't01_appoint_programmer_matrix staff_roles_guard: supervisor needs part-time staff');
select t_support.denies($$insert into public.staff_roles (staff_id, role_code, program_id, grantor_account_id) values (t_support.id('staff3'), 'programmer', t_support.id('camps'), t_support.uid(3))$$, '42501', 't01_appoint_programmer_matrix staff_roles_guard: no self-appointment');
select t_support.denies($$insert into public.staff_roles (staff_id, role_code, program_id, grantor_account_id) values (t_support.id('staff4'), 'supervisor', t_support.id('camps'), t_support.uid(1))$$, '23503', 't01_appoint_programmer_matrix a (program, role) pair must be listed in program_roles');

-- ---- management scopes (U3) -------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.add_management_scope(t_support.id('prog2'), t_support.id('maple'), null)$$, '42501', 't01_scope_swimming_cedar_denies_camps_cedar a programmer cannot widen their own scope');
select t_support.denies($$insert into public.management_scopes (staff_role_id, program_id, centre_id, created_by_account_id) values (t_support.id('prog2'), t_support.id('swimming'), t_support.id('maple'), t_support.uid(2))$$, '42501', 't01_scope_swimming_cedar_denies_camps_cedar a programmer cannot insert a scope directly');
select t_support.denies($$update public.management_scopes set centre_id = t_support.id('maple')$$, '42501', 't01_scope_swimming_cedar_denies_camps_cedar a programmer cannot rewrite a scope');
select t_support.denies($$select public.end_management_scope(t_support.id('scope2'), 'ended')$$, '42501', 't01 a programmer cannot end a scope');
select t_support.denies($$select public.end_staff_role(t_support.id('prog3'), 'ended')$$, '42501', 't01 a programmer cannot end a programmer appointment');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.add_management_scope(t_support.id('prog2'), null, null)$$, '22023', 't01 a scope needs exactly one of centre or family');
select t_support.denies($$select public.add_management_scope(t_support.id('prog2'), t_support.id('maple'), t_support.id('north'))$$, '22023', 't01 a scope cannot name both centre and family');
select t_support.denies($$select public.add_management_scope(t_support.id('prog2'), t_support.id('maple'), null, now() - interval '1 day')$$, '22023', 't01 a scope must end in the future');
select t_support.denies($$select public.add_management_scope(gen_random_uuid(), t_support.id('maple'), null)$$, '55000', 't01 a scope needs an active programmer appointment');
select t_support.eq(public.add_management_scope(t_support.id('prog2'), t_support.id('cedar'), null), t_support.id('scope2'), 't01 adding an existing active scope is idempotent');
-- Programmer 2: Cedar for swimming. Camps: appoint staff2 in camps with a Maple scope.
insert into t_support.ids values ('prog2c', public.appoint_programmer(t_support.id('staff2'), t_support.id('camps')));
insert into t_support.ids values ('scope2c', public.add_management_scope(t_support.id('prog2c'), t_support.id('maple'), null));
-- Programmer 3: Maple for swimming plus the family North (Cedar and Maple).
insert into t_support.ids values ('scope3n', public.add_management_scope(t_support.id('prog3'), null, t_support.id('north')));
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'scope_added'), 4::bigint, 't01 scope additions audited (2, 3, 2 camps, 3 family)');

select t_support.check(app_private.manages(t_support.uid(2), t_support.id('swimming'), t_support.id('cedar')), 't01_scope_swimming_cedar_denies_camps_cedar Cedar Swimming scope manages Cedar Swimming');
select t_support.check(not app_private.manages(t_support.uid(2), t_support.id('camps'), t_support.id('cedar')), 't01_scope_swimming_cedar_denies_camps_cedar ... but not Cedar Camps (place and program match on the same scope row)');
select t_support.check(not app_private.manages(t_support.uid(2), t_support.id('swimming'), t_support.id('maple')), 't01_scope_swimming_cedar_denies_camps_cedar ... and not Maple Swimming');
select t_support.check(app_private.manages(t_support.uid(2), t_support.id('camps'), t_support.id('maple')), 't01_scope_swimming_cedar_denies_camps_cedar the camps scope manages Maple Camps');
select t_support.check(not app_private.manages(t_support.uid(2), t_support.id('swimming'), t_support.id('birch')), 't01_scope_swimming_cedar_denies_camps_cedar an unrelated centre is denied');
select t_support.check(not app_private.manages(t_support.uid(5), t_support.id('swimming'), t_support.id('cedar')), 't01_scope_swimming_cedar_denies_camps_cedar a plain instructor manages nothing');
select t_support.check(not app_private.manages(t_support.uid(8), t_support.id('swimming'), t_support.id('cedar')), 't01_scope_swimming_cedar_denies_camps_cedar unscoped full-time staff manages nothing');
select t_support.check(app_private.manages(t_support.uid(8), t_support.id('swimming'), t_support.id('cedar')) is false, 't01_scope_swimming_cedar_denies_camps_cedar the answer is false, not null');
select t_support.check(app_private.manages(t_support.uid(3), t_support.id('swimming'), t_support.id('cedar')) and app_private.manages(t_support.uid(3), t_support.id('swimming'), t_support.id('maple')),
  't01_scope_swimming_cedar_denies_camps_cedar a family scope covers every centre of the family');
select t_support.check(not app_private.manages(t_support.uid(3), t_support.id('camps'), t_support.id('cedar')), 't01_scope_swimming_cedar_denies_camps_cedar a swimming family scope does not manage camps');
select t_support.check(app_private.manages_family(t_support.uid(3), t_support.id('swimming'), t_support.id('north')), 't01_scope_swimming_cedar_denies_camps_cedar manages_family true for the family scope');
select t_support.check(not app_private.manages_family(t_support.uid(2), t_support.id('swimming'), t_support.id('north')), 't01_scope_swimming_cedar_denies_camps_cedar a single-centre scope never manages the family');
select t_support.check(not app_private.manages_family(t_support.uid(3), t_support.id('camps'), t_support.id('north')), 't01_scope_swimming_cedar_denies_camps_cedar the family scope is program-bound');
-- Family membership is dated.
update public.family_centres set effective_from = now() - interval '1 day', effective_to = now() - interval '1 second' where centre_id = t_support.id('cedar');
select t_support.check(not app_private.manages(t_support.uid(3), t_support.id('swimming'), t_support.id('cedar')), 't01_scope_swimming_cedar_denies_camps_cedar a centre that left the family is no longer covered by it');
update public.family_centres set effective_to = null where centre_id = t_support.id('cedar');
-- Visibility of scope rows.
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.management_scopes), 2::bigint, 't01 a programmer reads only their own scopes');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.management_scopes), 0::bigint, 't01 an instructor reads no scopes');
select t_support.as_user(t_support.uid(1));
select t_support.eq((select count(*) from public.management_scopes), 4::bigint, 't01 the central admin reads all scopes');
select t_support.as_owner();

-- ---- t01_designate_supervisor_matrix -----------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), false)$$, '22023', 't01_designate_supervisor_matrix designation without the part-time confirmation is refused');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), null)$$, '22023', 't01_designate_supervisor_matrix a missing confirmation is refused');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff8'), t_support.id('swimming'), t_support.id('scope2'), true)$$, '55000', 't01_designate_supervisor_matrix a full-time target is refused');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff2'), t_support.id('swimming'), t_support.id('scope2'), true)$$, '42501', 't01_designate_supervisor_matrix a programmer cannot designate themself');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope3'), true)$$, '42501', 't01_designate_supervisor_matrix another programmer''s scope cannot be used');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff4'), t_support.id('camps'), t_support.id('scope2c'), true)$$, '22023', 't01_designate_supervisor_matrix other programs: the camps program has no supervisor role (Q13)');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2c'), true)$$, '42501', 't01_designate_supervisor_matrix the scope must belong to the program');
select t_support.denies($$select public.designate_supervisor(gen_random_uuid(), t_support.id('swimming'), t_support.id('scope2'), true)$$, '55000', 't01_designate_supervisor_matrix unknown staff refused');
select t_support.eq((select count(*) from public.staff_roles where role_code = 'supervisor'), 0::bigint, 't01_designate_supervisor_matrix refused calls created no supervisor row');
insert into t_support.ids values ('sup4', public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), true));
select t_support.eq(public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), true), t_support.id('sup4'), 't01_designate_supervisor_matrix a retry returns the existing designation');
select t_support.as_owner();
select t_support.eq((select part_time_confirmed_by_account_id from public.supervisor_designations where staff_role_id = t_support.id('sup4')), t_support.uid(2), 't01_designate_supervisor_matrix the confirmer is recorded');
select t_support.check((select part_time_confirmed_at is not null and appointing_scope_id = t_support.id('scope2') and appointed_by_staff_id = t_support.id('staff2')
  from public.supervisor_designations where staff_role_id = t_support.id('sup4')), 't01_designate_supervisor_matrix confirmation time, scope and appointing staff are recorded');
select t_support.eq((select count(*) from public.audit_events where action = 'supervisor_designated'), 1::bigint, 't01_designate_supervisor_matrix one audit row, none for the retry');
select t_support.check(app_private.is_designated_supervisor(t_support.uid(4), t_support.id('swimming')) = t_support.id('sup4'), 't01_designate_supervisor_matrix the supervisor is designated, citywide (no centre argument)');
select t_support.check(app_private.is_designated_supervisor(t_support.uid(4), t_support.id('camps')) is null, 't01_designate_supervisor_matrix designation is program-bound');
select t_support.check(app_private.is_designated_supervisor(t_support.uid(7), t_support.id('swimming')) is null, 't01_designate_supervisor_matrix an undesignated part-timer is not a supervisor');
select t_support.denies($$insert into public.supervisor_designations (staff_role_id, appointed_by_staff_id, appointing_scope_id, part_time_confirmed_by_account_id, part_time_confirmed_at)
  values (t_support.id('prog8'), t_support.id('staff2'), t_support.id('scope2'), t_support.uid(2), now())$$, '23503', 't01_designate_supervisor_matrix a designation can only extend a supervisor row');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope3'), true)$$, '55000', 't01_designate_supervisor_matrix a second programmer cannot designate an already designated person');
insert into t_support.ids values ('sup7', public.designate_supervisor(t_support.id('staff7'), t_support.id('swimming'), t_support.id('scope3n'), true));
select t_support.as_user(t_support.uid(4));    -- a supervisor
select t_support.denies($$select public.designate_supervisor(t_support.id('staff7'), t_support.id('swimming'), t_support.id('scope2'), true)$$, '42501', 't01_designate_supervisor_matrix a supervisor cannot designate a peer');
select t_support.denies($$select public.appoint_programmer(t_support.id('staff8'), t_support.id('swimming'))$$, '42501', 't01_designate_supervisor_matrix a supervisor cannot appoint a programmer');
select t_support.denies($$select public.add_management_scope(t_support.id('prog2'), t_support.id('birch'), null)$$, '42501', 't01_designate_supervisor_matrix a supervisor cannot add a scope');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.designate_supervisor(t_support.id('staff_new'), t_support.id('swimming'), t_support.id('scope2'), true)$$, '42501', 't01_designate_supervisor_matrix the central admin is not a programmer and cannot designate');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.designate_supervisor(t_support.id('staff7'), t_support.id('swimming'), t_support.id('scope2'), true)$$, '42501', 't01_designate_supervisor_matrix an instructor cannot designate');
select t_support.as_owner();

-- ---- t01_revocation_matrix_d22 ---------------------------------------------------------------------------------
-- sup4: designated by programmer 2 (scope2). sup7: designated by programmer 3 (scope3n).
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.revoke_designation(t_support.id('sup4'), null)$$, '42501', 't01_revocation_matrix_d22 another programmer cannot revoke');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.revoke_designation(t_support.id('sup4'), null)$$, '42501', 't01_revocation_matrix_d22 the supervisor cannot revoke their own designation (U13)');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.revoke_designation(t_support.id('sup4'), null)$$, '42501', 't01_revocation_matrix_d22 an instructor cannot revoke');
select t_support.as_anon();
select t_support.denies($$select public.revoke_designation(t_support.id('sup4'), null)$$, '42501', 't01_revocation_matrix_d22 anon cannot revoke');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.revoke_designation(t_support.id('sup7'), null)$$, '42501', 't01_revocation_matrix_d22 a programmer cannot revoke another programmer''s designation');
select t_support.denies($$select public.revoke_designation(gen_random_uuid(), null)$$, '42501', 't01_revocation_matrix_d22 an unknown designation looks the same as a forbidden one');
select t_support.denies($$select public.revoke_designation(t_support.id('sup4'), 'because')$$, '22023', 't01_revocation_matrix_d22 an unknown reason is refused');
select t_support.as_owner();
select t_support.check(app_private.can_revoke_designation(t_support.uid(2), t_support.id('sup4')), 't01_revocation_matrix_d22 the appointing programmer, scope and appointment active: allowed');
select t_support.as_owner();
-- Teams, links and history are untouched by revocation: make a team with the supervisor as member.
select t_support.as_user(t_support.uid(2));
insert into t_support.ids values ('team2', public.create_team('Cedar crew', t_support.id('swimming'), array[t_support.id('cedar')]));
insert into t_support.ids values ('inv4', public.create_team_invite(t_support.id('team2'), t_support.uid(4)));
select t_support.as_user(t_support.uid(4));
select public.accept_team_invite(t_support.id('inv4'));
select t_support.as_user(t_support.uid(2));
select public.revoke_designation(t_support.id('sup4'), null);
select t_support.as_owner();
select t_support.check((select revoked_at is not null and revoke_reason = 'citywide_revocation' and revoked_by_account_id = t_support.uid(2) from public.staff_roles where id = t_support.id('sup4')),
  't01_revocation_matrix_d22 the appointing programmer revokes while responsible: revoked_at, reason, who recorded');
select t_support.check(app_private.is_designated_supervisor(t_support.uid(4), t_support.id('swimming')) is null, 't01_revocation_matrix_d22 the revoked supervisor holds no designation');
select t_support.eq((select count(*) from public.staff_roles where id = t_support.id('sup4')), 1::bigint, 't01_revocation_matrix_d22 the row is kept as history');
select t_support.eq((select count(*) from public.team_members where team_id = t_support.id('team2') and account_id = t_support.uid(4)), 1::bigint, 't01_revocation_matrix_d22 revocation does not touch Team membership');
select t_support.check(app_private.staff_for_account(t_support.uid(4)) = t_support.id('staff4'), 't01_revocation_matrix_d22 revocation does not touch the staff link');
select t_support.eq((select count(*) from public.audit_events where action = 'designation_revoked'), 1::bigint, 't01_revocation_matrix_d22 revocation audited once');
select t_support.as_user(t_support.uid(2));
select public.revoke_designation(t_support.id('sup4'), null);
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'designation_revoked'), 1::bigint, 't01_revocation_matrix_d22 revoking again audits nothing more');
-- Re-designation after revocation creates a new row (history kept).
select t_support.as_user(t_support.uid(2));
insert into t_support.ids values ('sup4b', public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), true));
select t_support.check(t_support.id('sup4b') <> t_support.id('sup4'), 't01_revocation_matrix_d22 a fresh designation after revocation is a new row');
-- Scope ended: the appointing programmer loses the local right; the central admin keeps it.
select t_support.as_user(t_support.uid(1));
select public.end_management_scope(t_support.id('scope2'), 'ended');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.revoke_designation(t_support.id('sup4b'), null)$$, '42501', 't01_revoke_designation_after_scope_ended_denied the appointing programmer is denied once the scope ended');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff_new'), t_support.id('swimming'), t_support.id('scope2'), true)$$, '42501', 't01_revoke_designation_after_scope_ended_denied an ended scope cannot designate');
select t_support.as_owner();
select t_support.check((select revoked_at is null from public.staff_roles where id = t_support.id('sup4b')), 't01_revoke_designation_after_scope_ended_denied the designation itself stays valid (citywide eligibility)');
select t_support.check(app_private.is_designated_supervisor(t_support.uid(4), t_support.id('swimming')) = t_support.id('sup4b'), 't01_revoke_designation_after_scope_ended_denied the supervisor still holds the designation');
select t_support.as_user(t_support.uid(1));
select public.revoke_designation(t_support.id('sup4b'), null);
select t_support.as_owner();
select t_support.check(app_private.is_designated_supervisor(t_support.uid(4), t_support.id('swimming')) is null, 't01_revocation_matrix_d22 the central admin revokes at any time');
select t_support.eq((select count(*) from public.audit_events where action = 'designation_revoked' and actor_account_id = t_support.uid(1)), 1::bigint, 't01_revocation_matrix_d22 the admin revocation is audited with the admin as actor');
select t_support.check((select appointing_scope_id from public.supervisor_designations where staff_role_id = t_support.id('sup4b')) = t_support.id('scope2'),
  't01_revocation_matrix_d22 the original appointing scope is kept on the designation');

-- Former programmer (appointment ended) loses oversight; sup7 was designated under scope3n.
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.staff_roles where role_code = 'supervisor'), 1::bigint, 't01_former_programmer_loses_oversight the programmer reads the supervisor row they appointed');
select t_support.eq((select count(*) from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'Staff', 5)), 2::bigint, 't01_former_programmer_loses_oversight while appointed, the search works');
insert into t_support.ids values ('team3', public.create_team('Maple crew', t_support.id('swimming'), array[t_support.id('maple')]));
select t_support.check(app_private.is_team_owner(t_support.id('team3')), 't01_former_programmer_loses_oversight the owner of a Team is a programmer');
select t_support.as_user(t_support.uid(1));
select public.end_staff_role(t_support.id('prog3'), 'ended');
select public.end_staff_role(t_support.id('prog3'), 'ended');
select t_support.denies($$select public.end_staff_role(t_support.id('sup7'), 'ended')$$, '22023', 't01_former_programmer_loses_oversight a supervisor row is not ended through end_staff_role');
select t_support.as_owner();
select t_support.check(not app_private.manages(t_support.uid(3), t_support.id('swimming'), t_support.id('maple')), 't01_former_programmer_loses_oversight a former programmer manages nothing');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.staff_roles where role_code = 'supervisor'), 0::bigint, 't01_former_programmer_loses_oversight and no longer reads the supervisor row');
select t_support.denies($$select * from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'Staff', 5)$$, '42501', 't01_former_programmer_loses_oversight cannot search the directory');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff_new'), t_support.id('swimming'), t_support.id('scope3n'), true)$$, '42501', 't01_former_programmer_loses_oversight cannot designate');
select t_support.denies($$select public.revoke_designation(t_support.id('sup7'), null)$$, '42501', 't01_former_programmer_loses_oversight cannot revoke the designation they made');
select t_support.denies($$select public.create_team('Another', t_support.id('swimming'), array[]::uuid[])$$, '42501', 't01_former_programmer_loses_oversight cannot create a Team');
select t_support.check(not app_private.is_team_owner(t_support.id('team3')), 't01_former_programmer_loses_oversight owning a Team grants nothing once the role ended');
select t_support.eq((select count(*) from public.teams), 0::bigint, 't01_former_programmer_loses_oversight the former owner cannot even read the Team');
select t_support.as_user(t_support.uid(1));
select public.revoke_designation(t_support.id('sup7'), 'ended');
select t_support.as_owner();
select t_support.check((select revoke_reason from public.staff_roles where id = t_support.id('sup7')) = 'citywide_revocation', 't01_revocation_matrix_d22 the admin can still revoke a designation of a former programmer');

-- ---- time and state: scope window, ended appointment, confirmation, disabled ------------------------------------------------
select t_support.check(app_private.manages(t_support.uid(2), t_support.id('camps'), t_support.id('maple')), 't01 baseline: programmer 2 manages Maple Camps');
select t_support.as_user(t_support.uid(1));
insert into t_support.ids values ('scope2d', public.add_management_scope(t_support.id('prog2'), t_support.id('birch'), null, now() + interval '1 hour'));
select t_support.as_owner();
select t_support.check(app_private.manages(t_support.uid(2), t_support.id('swimming'), t_support.id('birch')), 't01 a dated scope manages inside its window');
update app_private.clock_offset set offset_seconds = 3601;
select t_support.check(not app_private.manages(t_support.uid(2), t_support.id('swimming'), t_support.id('birch')), 't01 the dated scope stops at its end (clock moved by the test offset)');
select t_support.check(app_private.manages(t_support.uid(2), t_support.id('camps'), t_support.id('maple')), 't01 undated scopes continue');
update app_private.clock_offset set offset_seconds = 0;
update auth.users set email_confirmed_at = null where id = t_support.uid(2);
select t_support.check(not app_private.manages(t_support.uid(2), t_support.id('camps'), t_support.id('maple')) and app_private.has_staff_role(t_support.uid(2), 'programmer', t_support.id('camps')) is null,
  't01 an unconfirmed email removes shared access even for an appointed programmer');
select t_support.as_user(t_support.uid(2));
select t_support.eq(jsonb_array_length(public.my_capabilities() -> 'roles'), 1, 't01_my_capabilities an unconfirmed programmer lists no staff roles');
select t_support.as_owner();
update auth.users set email_confirmed_at = now() where id = t_support.uid(2);
update auth.users set banned_until = now() + interval '1 year' where id = t_support.uid(2);
select t_support.check(not app_private.manages(t_support.uid(2), t_support.id('camps'), t_support.id('maple')) and app_private.staff_for_account(t_support.uid(2)) is null,
  't01 a disabled account loses its staff link authority');
update auth.users set banned_until = null where id = t_support.uid(2);
select t_support.check(app_private.manages(t_support.uid(2), t_support.id('camps'), t_support.id('maple')), 't01 enabling the account restores it (nothing was deleted)');
select t_support.as_user(t_support.uid(1));
select public.end_staff_role(t_support.id('prog2c'), 'local_change');
select t_support.as_owner();
select t_support.check(not app_private.manages(t_support.uid(2), t_support.id('camps'), t_support.id('maple')) and app_private.manages(t_support.uid(2), t_support.id('swimming'), t_support.id('birch')),
  't01 ending the camps appointment ends camps scopes only, swimming stays');
select t_support.eq((select revoke_reason from public.staff_roles where id = t_support.id('prog2c')), 'local_change', 't01 end_staff_role records the reason');

-- ---- t01_my_capabilities ----------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.eq(public.my_capabilities(), jsonb_build_object('accountId', t_support.uid(5), 'emailConfirmed', true,
  'roles', jsonb_build_array(jsonb_build_object('role', 'instructor', 'programId', null, 'scopes', '[]'::jsonb)),
  'designations', '[]'::jsonb, 'staffLinked', false), 't01_my_capabilities a new instructor: instructor only, no link, no designations');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from jsonb_array_elements(public.my_capabilities() -> 'roles') r where r ->> 'role' = 'programmer'), 1::bigint, 't01_my_capabilities a programmer lists one programmer role (camps ended)');
select t_support.eq((select r -> 'scopes' from jsonb_array_elements(public.my_capabilities() -> 'roles') r where r ->> 'role' = 'programmer')::text,
  jsonb_build_array(jsonb_build_object('centreId', t_support.id('birch')))::text, 't01_my_capabilities the programmer role carries its active scopes only (Cedar ended)');
select t_support.eq((public.my_capabilities() ->> 'staffLinked')::boolean, true, 't01_my_capabilities staffLinked is true with a link');
select t_support.as_user(t_support.uid(1));
select t_support.check(exists (select 1 from jsonb_array_elements(public.my_capabilities() -> 'roles') r where r ->> 'role' = 'central_admin'), 't01_my_capabilities the central admin lists central_admin');
select t_support.as_user(t_support.uid(7));
select t_support.eq(public.my_capabilities() -> 'designations', '[]'::jsonb, 't01_my_capabilities a revoked designation is not listed');
select t_support.as_anon();
select t_support.denies($$select public.my_capabilities()$$, '42501', 't01_my_capabilities anon is refused');
select t_support.as_owner();

rollback;
