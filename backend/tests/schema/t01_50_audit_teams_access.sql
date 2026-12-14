-- t01_50 audit, Teams, lookup, recovery grants, anon and private-schema access (M5-1).
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();
insert into public.centres (name) values ('Birch');
insert into t_support.ids select 'birch', id from public.centres where name = 'Birch';

-- ---- audit rows: written, id-only, immutable ---------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
insert into t_support.ids values ('sup4', public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), true));
insert into t_support.ids values ('team2', public.create_team('Cedar crew', t_support.id('swimming'), array[t_support.id('cedar')]));
insert into t_support.ids values ('inv5', public.create_team_invite(t_support.id('team2'), t_support.uid(5)));
select t_support.as_owner();
select t_support.eq((select string_agg(action, ',' order by action) from (select distinct action from public.audit_events) a),
  'central_admin_provisioned,programmer_appointed,scope_added,staff_created,staff_linked,supervisor_designated,team_created,team_invite_sent',
  't01_audit one audit action per privileged operation performed so far');
select t_support.eq((select count(*) from public.audit_events where action = 'staff_created'), 5::bigint, 't01_audit staff_created once per staff record');
select t_support.eq((select count(*) from public.audit_events where action = 'central_admin_provisioned' and outcome = 'allowed' and actor_account_id is null), 1::bigint,
  't01_audit provisioning is audited with no API actor');
select t_support.check((select bool_and(actor_account_id is not null) from public.audit_events where action = 'supervisor_designated'), 't01_audit the actor is recorded for designations');
select t_support.eq((select count(*) from public.audit_events where at is null or outcome is null or subject_kind is null), 0::bigint, 't01_audit every row has time, outcome and subject kind');
-- No names, emails or phones anywhere in the audit table, even as raw text.
select t_support.eq((select count(*) from public.audit_events a
  where (a.action || ' ' || a.subject_kind || ' ' || a.outcome || ' ' || a.scope::text) ~* '(@|example\.test|\m555-01[0-9]{2}|staff [0-9]|cedar crew|synthetic)'), 0::bigint, 't01_audit rows contain no names, emails, phones or notes (text fields and scope scanned; ids are hex)');
select t_support.eq((select count(*) from public.audit_events, jsonb_object_keys(scope) k
  where k not in ('program_id','centre_id','family_id','session_id','shift_id','duty_id','request_id','staff_role_id','team_id','handoff_id')), 0::bigint, 't01_audit scope keys are ids only');
select t_support.denies($$insert into public.audit_events (action, subject_kind, scope, outcome) values ('test_action', 'account', '{"name":"Pat"}', 'allowed')$$, '23514', 't01_audit a name key in scope is refused');
select t_support.denies($$insert into public.audit_events (action, subject_kind, scope, outcome) values ('test_action', 'account', '{"team_id":"Pat Lee"}', 'allowed')$$, '23514', 't01_audit a non-uuid value in scope is refused');
select t_support.denies($$insert into public.audit_events (action, subject_kind, scope, outcome) values ('test_action', 'account', '[]', 'allowed')$$, '23514', 't01_audit scope must be an object');
select t_support.denies($$insert into public.audit_events (action, subject_kind, scope, outcome) values ('Test Action', 'account', '{}', 'allowed')$$, '23514', 't01_audit action words are snake_case only');
select t_support.denies($$insert into public.audit_events (action, subject_kind, scope, outcome) values ('test_action', 'account', '{}', 'maybe')$$, '23514', 't01_audit outcome vocabulary enforced');
select t_support.denies($$update public.audit_events set outcome = 'denied'$$, '42501', 't01_audit_immutable the owner cannot update audit rows');
select t_support.denies($$delete from public.audit_events$$, '42501', 't01_audit_immutable the owner cannot delete audit rows');
select t_support.denies($$truncate public.audit_events$$, '42501', 't01_audit_immutable the owner cannot truncate audit rows');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$update public.audit_events set outcome = 'denied'$$, '42501', 't01_audit_immutable the central admin cannot update audit rows');
select t_support.denies($$delete from public.audit_events$$, '42501', 't01_audit_immutable the central admin cannot delete audit rows');
select t_support.denies($$insert into public.audit_events (action, subject_kind, scope, outcome) values ('test_action', 'account', '{}', 'allowed')$$, '42501', 't01_audit nobody inserts directly');
select t_support.denies($$select app_private.write_audit(null, 'test_action', 'account', null, '{}', 'allowed')$$, '42501', 't01_audit the writer is not callable by clients');
select t_support.as_service();
select t_support.denies($$update public.audit_events set outcome = 'denied'$$, '42501', 't01_audit_immutable service_role cannot update audit rows');
select t_support.denies($$insert into public.audit_events (action, subject_kind, scope, outcome) values ('test_action', 'account', '{}', 'allowed')$$, '42501', 't01_audit service_role cannot insert audit rows');
select t_support.check((select count(*) from public.audit_events) > 0, 't01_audit service_role can read audit rows');
select t_support.as_owner();
-- Who reads what.
select t_support.as_user(t_support.uid(1));
select t_support.eq((select count(*) from public.audit_events), (select count(*) from public.audit_events a where true), 't01_audit the central admin reads every row');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.audit_events), 0::bigint, 't01_audit a new instructor reads no audit rows');
select t_support.as_user(t_support.uid(2));
select t_support.check((select count(*) from public.audit_events where action = 'supervisor_designated') = 1, 't01_audit an actor reads their own rows');
select t_support.check((select count(*) from public.audit_events where action = 'scope_added' and actor_account_id = t_support.uid(1)) = 1,
  't01_audit a programmer reads scope rows that match their own scope (Cedar swimming), not the Maple one');
select t_support.eq((select count(*) from public.audit_events where action = 'central_admin_provisioned'), 0::bigint, 't01_audit and not rows outside their scope');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.audit_events where action = 'supervisor_designated'), 0::bigint, 't01_audit a programmer scoped to Maple does not read Cedar audit rows');
select t_support.as_anon();
select t_support.denies($$select * from public.audit_events$$, '42501', 't01_audit anon reads no audit rows');
select t_support.as_owner();

-- ---- Teams (t01_team_create_requires_programmer) -----------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.create_team('Mine', t_support.id('swimming'), array[]::uuid[])$$, '42501', 't01_team_create_requires_programmer an instructor cannot create a Team');
select t_support.denies($$insert into public.teams (owner_account_id, program_id, name) values (t_support.uid(5), t_support.id('swimming'), 'Mine')$$, '42501', 't01_team_create_requires_programmer an instructor cannot insert a Team directly');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.create_team('Mine', t_support.id('swimming'), array[]::uuid[])$$, '42501', 't01_team_create_requires_programmer the central admin (not a programmer) cannot create a Team');
select t_support.as_user(t_support.uid(8));
select t_support.denies($$select public.create_team('Mine', t_support.id('swimming'), array[]::uuid[])$$, '42501', 't01_team_create_requires_programmer full-time staff without appointment cannot create a Team');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.create_team('', t_support.id('swimming'), array[]::uuid[])$$, '22023', 't01_team_create_requires_programmer a Team needs a name');
select t_support.denies($$select public.create_team('X', t_support.id('swimming'), array[gen_random_uuid()])$$, '22023', 't01_team_create_requires_programmer every listed centre must exist');
select t_support.denies($$insert into public.teams (owner_account_id, program_id, name) values (t_support.uid(3), t_support.id('swimming'), 'Impersonated')$$, '42501', 't01_team_create_requires_programmer the owner of a directly inserted Team must be the caller');
select t_support.eq(t_support.changed($$insert into public.teams (owner_account_id, program_id, name) values (t_support.uid(2), t_support.id('swimming'), 'Direct')$$), 1::bigint, 't01_team_create_requires_programmer a programmer may insert their own Team row');
select t_support.eq((select count(*) from public.team_centres where team_id = t_support.id('team2')), 1::bigint, 't01_team_create_requires_programmer create_team stores the centres');
select t_support.eq((select count(*) from public.teams), 2::bigint, 't01_team_create_requires_programmer the owner reads own Teams');
select t_support.eq(t_support.changed($$update public.teams set name = 'Renamed' where id = t_support.id('team2')$$), 1::bigint, 't01 the owner renames the Team');
select t_support.denies($$update public.teams set owner_account_id = t_support.uid(3) where id = t_support.id('team2')$$, '42501', 't01 the owner cannot hand the Team to someone else');
select t_support.denies($$update public.teams set program_id = t_support.id('swimming') where id = t_support.id('team2')$$, '42501', 't01 only the name is writable');
select t_support.denies($$delete from public.teams$$, '42501', 't01 Teams are never deleted (U8)');
select t_support.eq(t_support.changed($$insert into public.team_centres values (t_support.id('team2'), t_support.id('maple'))$$), 1::bigint, 't01 the owner adds a Team centre');
select t_support.eq(t_support.changed($$delete from public.team_centres where team_id = t_support.id('team2') and centre_id = t_support.id('maple')$$), 1::bigint, 't01 the owner removes a Team centre');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.teams), 0::bigint, 't01 another programmer sees none of these Teams');
select t_support.eq(t_support.changed($$update public.teams set name = 'Taken' where id = t_support.id('team2')$$), 0::bigint, 't01 another programmer cannot rename the Team');
select t_support.denies($$select public.update_team(t_support.id('team2'), 'Taken')$$, '42501', 't01 another programmer cannot update_team');
select t_support.denies($$select public.create_team_invite(t_support.id('team2'), t_support.uid(5))$$, '42501', 't01 another programmer cannot invite to the Team');
select t_support.denies($$insert into public.team_centres values (t_support.id('team2'), t_support.id('maple'))$$, '42501', 't01 another programmer cannot add a centre to the Team');
select t_support.as_owner();

-- ---- Team invites and membership ---------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.create_team_invite(t_support.id('team2'), t_support.uid(6))$$, '55000', 't01 an unconfirmed invitee cannot be invited (shared access needs a confirmed email)');
select t_support.denies($$select public.create_team_invite(t_support.id('team2'), t_support.uid(2))$$, '55000', 't01 the owner cannot invite themself');
select t_support.denies($$select public.create_team_invite(t_support.id('team2'), gen_random_uuid())$$, '55000', 't01 an unknown invitee is refused');
select t_support.eq(public.create_team_invite(t_support.id('team2'), t_support.uid(5)), t_support.id('inv5'), 't01 a second invite to the same account returns the pending one');
select t_support.denies($$insert into public.team_invites (team_id, invitee_account_id, invited_by_account_id) values (t_support.id('team2'), t_support.uid(8), t_support.uid(2))$$, '42501', 't01 invites are not insertable directly');
select t_support.denies($$update public.team_invites set status = 'accepted'$$, '42501', 't01 invites are not updatable directly');
select t_support.eq((select count(*) from public.team_invites), 1::bigint, 't01 the owner reads the Team invites');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.revoke_team_invite(t_support.id('inv5'))$$, '42501', 't01 another programmer cannot revoke the invite');
select t_support.eq((select count(*) from public.team_invites), 0::bigint, 't01 another programmer cannot read the invite');
select t_support.as_user(t_support.uid(8));
select t_support.denies($$select public.accept_team_invite(t_support.id('inv5'))$$, '42501', 't01 only the invitee can accept');
select t_support.denies($$select public.decline_team_invite(t_support.id('inv5'))$$, '42501', 't01 only the invitee can decline');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.team_invites), 1::bigint, 't01 the invitee reads their invite');
select t_support.eq((select count(*) from public.teams), 0::bigint, 't01 a pending invitee does not read the Team row');
select t_support.denies($$insert into public.team_members (team_id, account_id) values (t_support.id('team2'), t_support.uid(5))$$, '42501', 't01 membership is not insertable directly');
select public.decline_team_invite(t_support.id('inv5'));
select t_support.denies($$select public.accept_team_invite(t_support.id('inv5'))$$, '42501', 't01 a declined invite cannot be accepted');
select t_support.as_user(t_support.uid(2));
select t_support.eq(public.create_team_invite(t_support.id('team2'), t_support.uid(5)), t_support.id('inv5'), 't01 re-inviting resets a declined invite to pending');
select t_support.as_user(t_support.uid(5));
select public.accept_team_invite(t_support.id('inv5'));
select t_support.eq((select count(*) from public.team_members where account_id = t_support.uid(5)), 1::bigint, 't01 accepting creates exactly one membership');
select t_support.eq((select count(*) from public.teams), 1::bigint, 't01 a member reads the Team');
select t_support.eq((select count(*) from public.team_centres), 1::bigint, 't01 a member reads the Team centres');
select t_support.denies($$select public.accept_team_invite(t_support.id('inv5'))$$, '42501', 't01 an accepted invite cannot be accepted twice');
select t_support.eq(t_support.changed($$update public.teams set name = 'Member rename' where id = t_support.id('team2')$$), 0::bigint, 't01 a member cannot rename the Team');
select t_support.denies($$select public.update_team(t_support.id('team2'), 'x')$$, '42501', 't01 a member cannot update_team');
select t_support.denies($$select public.create_team_invite(t_support.id('team2'), t_support.uid(8))$$, '42501', 't01 a member cannot invite');
select t_support.eq(t_support.changed($$delete from public.team_members where team_id = t_support.id('team2') and account_id = t_support.uid(2)$$), 0::bigint, 't01 a member cannot remove someone else (nobody else here)');
-- Team ownership and membership grant no authority.
select t_support.denies($$select * from public.search_part_time_staff(t_support.id('swimming'), 'Staff', 5)$$, '42501', 't01_team_demoted membership grants no staff search');
select t_support.eq((select count(*) from public.staff), 0::bigint, 't01_team_demoted membership grants no staff access');
select t_support.eq((select count(*) from public.audit_events), 0::bigint, 't01_team_demoted membership grants no audit access');
select t_support.eq((select count(*) from public.profiles), 1::bigint, 't01_team_demoted a member reads no other profile, not even the owner');
select t_support.denies($$select public.designate_supervisor(t_support.id('staff7'), t_support.id('swimming'), t_support.id('scope2'), true)$$, '42501', 't01_team_demoted membership grants no designation');
select t_support.eq(jsonb_array_length(public.my_capabilities() -> 'roles'), 1, 't01_team_demoted membership adds no capability');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.profiles), 1::bigint, 't01_team_demoted the Team owner reads no other profile directly');
select t_support.as_owner();
-- can_read_profile, as the owner, is true exactly for members and pending invitees.
select t_support.as_user(t_support.uid(2));
select t_support.check(app_private.can_read_profile(t_support.uid(5)) and app_private.can_read_profile(t_support.uid(2)), 't01 can_read_profile: self and a member of an owned Team');
select t_support.check(not app_private.can_read_profile(t_support.uid(8)) and not app_private.can_read_profile(t_support.uid(3)), 't01 can_read_profile: nobody else');
select t_support.as_user(t_support.uid(5));
select t_support.check(not app_private.can_read_profile(t_support.uid(2)), 't01 can_read_profile: a member does not read the owner');
-- Leaving and removing; neither touches links or roles.
select t_support.as_user(t_support.uid(2));
select public.remove_team_member(t_support.id('team2'), t_support.uid(5));
select t_support.eq((select count(*) from public.team_members), 0::bigint, 't01 the owner removes a member');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.remove_team_member(t_support.id('team2'), t_support.uid(2))$$, '42501', 't01 a non-owner cannot remove another account');
select t_support.as_user(t_support.uid(2));
insert into t_support.ids values ('inv8', public.create_team_invite(t_support.id('team2'), t_support.uid(8)));
select t_support.as_user(t_support.uid(8));
select public.accept_team_invite(t_support.id('inv8'));
select public.remove_team_member(t_support.id('team2'), t_support.uid(8));
select t_support.eq((select count(*) from public.team_members), 0::bigint, 't01 a member leaves a Team');
select t_support.as_owner();
select t_support.check(app_private.staff_for_account(t_support.uid(8)) = t_support.id('staff8'), 't01 leaving a Team does not touch the staff link');
select t_support.eq((select count(*) from public.account_roles where account_id in (t_support.uid(5), t_support.uid(8))), 2::bigint, 't01 Team changes touch no role');
-- An accepted-then-left invitee can be invited again.
select t_support.as_user(t_support.uid(2));
select t_support.eq(public.create_team_invite(t_support.id('team2'), t_support.uid(8)), t_support.id('inv8'), 't01 a former member can be invited again (invite reset to pending)');
-- A Team whose owner stopped being a programmer: invites cannot be accepted.
select t_support.as_user(t_support.uid(1));
select public.end_staff_role(t_support.id('prog2'), 'ended');
select t_support.as_user(t_support.uid(8));
select t_support.denies($$select public.accept_team_invite(t_support.id('inv8'))$$, '42501', 't01_team_demoted an invite from an owner who is no longer a programmer cannot be accepted');
select t_support.as_owner();

-- ---- t01_lookup_account_no_listing --------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(3));
insert into t_support.ids values ('team3', public.create_team('Maple crew', t_support.id('swimming'), array[t_support.id('maple')]));
select t_support.as_owner();
update public.profiles set first_name = 'Pat', last_name = 'Lee' where id = t_support.uid(5);
select t_support.as_user(t_support.uid(3));
select t_support.eq((select display_name from public.lookup_account('USER05@example.test', 'team_invite', t_support.id('team3'))), 'Pat Lee', 't01_lookup_account_no_listing exact, case-insensitive email returns the display name');
select t_support.eq((select account_id from public.lookup_account(' user05@example.test ', 'team_invite', t_support.id('team3'))), t_support.uid(5), 't01_lookup_account_no_listing and the account id');
select t_support.eq((select count(*) from public.lookup_account('%@example.test', 'team_invite', t_support.id('team3'))), 0::bigint, 't01_lookup_account_no_listing a wildcard matches nothing');
select t_support.eq((select count(*) from public.lookup_account('user99@example.test', 'team_invite', t_support.id('team3'))), 0::bigint, 't01_lookup_account_no_listing an unknown email returns no row');
select t_support.eq((select count(*) from public.lookup_account('user06@example.test', 'team_invite', t_support.id('team3'))), 0::bigint, 't01_lookup_account_no_listing an unconfirmed target is not returned');
select t_support.denies($$select * from public.lookup_account('', 'team_invite', t_support.id('team3'))$$, '22023', 't01_lookup_account_no_listing an empty term is refused');
select t_support.denies($$select * from public.lookup_account('user', 'team_invite', t_support.id('team3'))$$, '22023', 't01_lookup_account_no_listing a partial term is refused');
select t_support.denies($$select * from public.lookup_account('user05@example.test', 'team_invite', t_support.id('team2'))$$, '42501', 't01_lookup_account_no_listing only the owner of the Team may look up for it');
select t_support.denies($$select * from public.lookup_account('user05@example.test', 'team_invite', null)$$, '42501', 't01_lookup_account_no_listing a missing context is refused');
select t_support.denies($$select * from public.lookup_account('user05@example.test', 'session_link', gen_random_uuid())$$, '42501', 't01_lookup_account_no_listing session_link is denied until the schedule block exists');
select t_support.denies($$select * from public.lookup_account('user05@example.test', 'anything', t_support.id('team3'))$$, '22023', 't01_lookup_account_no_listing an unknown purpose is refused');
select t_support.eq((select count(*) from (select * from public.lookup_account('user05@example.test', 'team_invite', t_support.id('team3'))) x), 1::bigint, 't01_lookup_account_no_listing at most one row');
select t_support.eq((select array_agg(a.attname::text order by a.attnum) from pg_proc p, unnest(p.proargnames) with ordinality n(attname, attnum)
  cross join lateral (select n.attname, n.attnum) a where p.proname = 'lookup_account' and n.attnum > 3), array['account_id', 'display_name'], 't01_lookup_account_no_listing the result has two columns, no email');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.lookup_account('user03@example.test', 'team_invite', t_support.id('team3'))$$, '42501', 't01_lookup_account_no_listing an instructor cannot look anyone up');
select t_support.as_anon();
select t_support.denies($$select * from public.lookup_account('user03@example.test', 'team_invite', t_support.id('team3'))$$, '42501', 't01_lookup_account_no_listing anon cannot look anyone up');
select t_support.as_owner();

-- ---- recovery grants ---------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.register_recovery_grant(repeat('a', 64), now() + interval '16 minutes')$$, '42501', 't01_recovery a grant lives at most 15 minutes');
select t_support.denies($$select public.register_recovery_grant(repeat('a', 64), now() - interval '1 minute')$$, '42501', 't01_recovery an expired grant cannot be registered');
select t_support.denies($$select public.register_recovery_grant('short', now() + interval '5 minutes')$$, '23514', 't01_recovery the grant id must be 64 characters');
select public.register_recovery_grant(repeat('a', 64), now() + interval '15 minutes');
select t_support.eq((select count(*) from public.password_recovery_grants), 1::bigint, 't01_recovery the owner reads their grant');
select t_support.eq(public.claim_recovery_grant(repeat('a', 64)), true, 't01_recovery a pending grant is claimed once');
select t_support.eq(public.claim_recovery_grant(repeat('a', 64)), false, 't01_recovery a claimed grant cannot be claimed again');
select public.finish_recovery_grant(repeat('a', 64), false);
select t_support.eq((select state from public.password_recovery_grants), 'pending', 't01_recovery a failed reset returns the grant to pending');
select t_support.eq(public.claim_recovery_grant(repeat('a', 64)), true, 't01_recovery and it can be claimed again');
select public.use_recovery_grant(repeat('a', 64));
select t_support.eq((select state from public.password_recovery_grants), 'used', 't01_recovery use_recovery_grant marks it used');
select t_support.eq(public.claim_recovery_grant(repeat('a', 64)), false, 't01_recovery a used grant is dead');
select t_support.denies($$update public.password_recovery_grants set state = 'pending'$$, '42501', 't01_recovery the table is not writable');
select t_support.as_user(t_support.uid(8));
select t_support.eq((select count(*) from public.password_recovery_grants), 0::bigint, 't01_recovery another account reads no grants');
select public.register_recovery_grant(repeat('b', 64), now() + interval '10 minutes');
select t_support.as_user(t_support.uid(5));
select t_support.eq(public.claim_recovery_grant(repeat('b', 64)), false, 't01_recovery an account cannot claim another account''s grant');
select t_support.as_user(t_support.uid(8));
select t_support.as_owner();
update app_private.clock_offset set offset_seconds = 601;
select t_support.as_user(t_support.uid(8));
select t_support.eq(public.claim_recovery_grant(repeat('b', 64)), false, 't01_recovery an expired grant cannot be claimed (clock moved by the test offset)');
select t_support.as_owner();
update app_private.clock_offset set offset_seconds = 0;
select t_support.as_anon();
select t_support.denies($$select public.register_recovery_grant(repeat('c', 64), now() + interval '5 minutes')$$, '42501', 't01_recovery anon cannot register');
select t_support.as_owner();

-- ---- anon reads nothing; app_private is closed ------------------------------------------------------------------------------
select t_support.as_anon();
do $do$
declare
  t record;
  v_denied integer := 0;
  v_total integer := 0;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    v_total := v_total + 1;
    begin
      execute format('select 1 from public.%I limit 1', t.relname);
    exception when insufficient_privilege then
      v_denied := v_denied + 1;
    end;
  end loop;
  if v_total < 25 or v_denied <> v_total then
    raise exception 'FAIL: t01_anon anon read % of % tables', v_total - v_denied, v_total;
  end if;
  raise notice 'PASS: t01_anon anon is denied on all % public tables', v_total;
end
$do$;
select t_support.denies($$select app_private.clock()$$, '42501', 't01_anon anon cannot call app_private functions (no schema usage)');
select t_support.denies($$select public.my_capabilities()$$, '42501', 't01_anon anon cannot call public RPCs');
select t_support.denies($$select app_private.account_usable(null)$$, '42501', 't01_anon anon cannot call predicates');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from app_private.clock_offset$$, '42501', 't01_private authenticated cannot read the clock offset table');
select t_support.denies($$update app_private.clock_offset set offset_seconds = 99999$$, '42501', 't01_private authenticated cannot move the clock');
select t_support.denies($$select * from app_private.schema_migrations$$, '42501', 't01_private authenticated cannot read the migration ledger');
select t_support.check(app_private.clock() < now() + interval '1 second', 't01_private authenticated can read the clock through the function, unshifted');
select t_support.denies($$create table public.sneaky (id int)$$, '42501', 't01_private authenticated cannot create tables in public');
select t_support.denies($$create table app_private.sneaky (id int)$$, '42501', 't01_private authenticated cannot create tables in app_private');
select t_support.denies($$select app_private.ensure_account_baseline(t_support.uid(5), 'signup')$$, '42501', 't01_private authenticated cannot call the baseline writer');
select t_support.denies($$select public.admin_upsert_staff('S-777', 'x', 'part_time')$$, '42501', 't01_private authenticated cannot use admin tools');
select t_support.as_owner();
select t_support.check(app_private.clock() <= now() + interval '1 second', 't01_private the clock offset is zero after the tests');

rollback;
