-- t03_20 direct instructor links, class access without a Team, supervisor responsibility and the
-- session_link lookup (M5-3). Personas and sessions: fixtures/schedule_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- ---- t03_direct_link: an instructor with a direct link and no Team sees exactly the linked classes ----
select t_support.as_user(t_support.uid(5));
select t_support.eq((select string_agg(code, ',' order by code) from public.classes), 'A,B', 't03_direct_link Jo sees exactly the classes of the entry linked to her (A and B)');
select t_support.eq((select count(*) from public.team_members) + (select count(*) from public.teams), 0::bigint, 't03_direct_link Jo has no Team and no membership');
select t_support.eq((select count(*) from public.staff), 0::bigint, 't03_direct_link Jo has no staff record and sees no staff');
select t_support.eq((select count(*) from public.session_instructors), 1::bigint, 't03_direct_link Jo sees her own schedule entry only');
select t_support.eq((select display_name::text from public.session_instructors), 'Jo', 't03_direct_link and it is hers');
select t_support.eq((select count(*) from public.sessions), 0::bigint, 't03_direct_link the sessions table shows Jo nothing (no supervisor id leaks)');
select t_support.eq((select count(*) from public.session_public_fields), 1::bigint, 't03_direct_link the public view shows her one session');
select t_support.eq((select id from public.session_public_fields), t_support.id('S1'), 't03_direct_link and it is S1');
select t_support.denies($$select supervisor_designation_id from public.session_public_fields$$, '42703', 't03_direct_link the public view has no supervisor column');
select t_support.denies($$select created_by_account_id from public.session_public_fields$$, '42703', 't03_direct_link the public view has no author column');
select t_support.eq((select count(*) from public.shifts), 1::bigint, 't03_direct_link Jo sees the shift of her own duty');
select t_support.eq((select count(*) from public.duties), 1::bigint, 't03_direct_link and her own duty only');
select t_support.eq((select count(*) from public.meetings), 2::bigint, 't03_direct_link and the two meetings of her classes');
select t_support.check(app_private.me_can_open_class(t_support.id('cA')) and app_private.me_can_open_class(t_support.id('cB')), 't03_direct_link she can open A and B');
select t_support.check(not app_private.me_can_open_class(t_support.id('cC')), 't03_direct_link she cannot open C (Dana''s class at the same hour)');
select t_support.check(not app_private.me_can_open_class(t_support.id('cX')) and not app_private.me_can_open_class(t_support.id('cL1')), 't03_direct_link nor a class of another session or centre');
select t_support.check(not app_private.me_can_open('session_supervisor', t_support.id('S1')) and not app_private.me_can_open('session_manage', t_support.id('S1')), 't03_direct_link and no supervisor tools or management');
select t_support.denies($$select app_private.class_assigned(auth.uid(), t_support.id('cA'))$$, '42501', 't03_direct_link the parameterised predicate is closed to an authenticated caller', 'permission denied');
select t_support.denies($$select app_private.can_open(auth.uid(), 'class', t_support.id('cA'))$$, '42501', 't03_direct_link can_open(account, ...) is closed to an authenticated caller', 'permission denied');
select t_support.as_user(t_support.uid(10));
select t_support.eq((select string_agg(code, ',' order by code) from public.classes), 'C', 't03_direct_link Dana sees class C only');
select t_support.as_user(t_support.uid(15));
select t_support.eq((select string_agg(code, ',' order by code) from public.classes), 'X', 't03_direct_link Kim sees class X of the second session only');
select t_support.as_user(t_support.uid(9));
select t_support.eq((select count(*) from public.classes), 0::bigint, 't03_direct_link Sam, linked to nothing, sees no class');
select t_support.eq((select count(*) from public.session_public_fields), 0::bigint, 't03_direct_link nor any session');
select t_support.as_service();
select t_support.check(app_private.can_open(t_support.uid(5), 'class', t_support.id('cA')), 't03_direct_link can_open(class) for Jo and A (service_role entry point)');
select t_support.check(app_private.can_open(t_support.uid(5), 'meeting', t_support.id('mB')), 't03_direct_link can_open(meeting) for Jo and B');
select t_support.check(not app_private.can_open(t_support.uid(5), 'meeting', t_support.id('mC')), 't03_direct_link can_open(meeting) is false for the neighbouring class');
select t_support.check(not app_private.can_open(t_support.uid(5), 'bogus', t_support.id('cA')) and not app_private.can_open(t_support.uid(5), null, t_support.id('cA')), 't03_direct_link an unknown or null kind is false');
select t_support.check(not app_private.can_open(null, 'class', t_support.id('cA')) and not app_private.can_open(t_support.uid(5), 'class', null), 't03_direct_link null arguments are false');
select t_support.as_owner();

-- ---- t03_team_irrelevant: a declined Team invitation leaves the link; joining a Team gives nothing ----
select t_support.as_user(t_support.uid(12));
insert into t_support.ids values ('team12', public.create_team('Cedar crew', t_support.id('swimming'), array[t_support.id('cedar')]));
insert into t_support.ids values ('inv5', public.create_team_invite(t_support.id('team12'), t_support.uid(5)));
insert into t_support.ids values ('inv9', public.create_team_invite(t_support.id('team12'), t_support.uid(9)));
select t_support.as_user(t_support.uid(5));
select public.decline_team_invite(t_support.id('inv5'));
select t_support.eq((select string_agg(code, ',' order by code) from public.classes), 'A,B', 't03_team_irrelevant declining a Team invitation leaves the direct link');
select t_support.as_user(t_support.uid(9));
select public.accept_team_invite(t_support.id('inv9'));
select t_support.eq((select count(*) from public.team_members), 1::bigint, 't03_team_irrelevant Sam is now a Team member');
select t_support.eq((select count(*) from public.classes), 0::bigint, 't03_team_irrelevant a Team membership opens no class');
select t_support.as_service();
select t_support.check(not app_private.can_open(t_support.uid(9), 'class', t_support.id('cA')), 't03_team_irrelevant a Team member cannot open the class either');
select t_support.as_owner();
-- a session may name a Team without giving the Team any authority over it
select t_support.as_user(t_support.uid(12));
select t_support.succeeds($$select public.update_session(t_support.id('S3'), jsonb_build_object('team_id', t_support.id('team12')), t_sched.rev(t_support.id('S3')))$$, 't03_team_irrelevant a programmer can attach their own Team to a session');
select t_support.as_user(t_support.uid(9));
select t_support.eq((select count(*) from public.sessions) + (select count(*) from public.classes), 0::bigint, 't03_team_irrelevant a member of the session''s Team still sees nothing of it');
select t_support.as_owner();

-- ---- t03_unlink_ends_access --------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.classes), 0::bigint, 't03_unlink_ends_access after the unlink Jo sees no class');
select t_support.eq((select count(*) from public.session_instructors) + (select count(*) from public.session_public_fields) + (select count(*) from public.duties), 0::bigint, 't03_unlink_ends_access nor her entry, session or duty');
select t_support.check(not app_private.me_can_open_class(t_support.id('cA')), 't03_unlink_ends_access she can no longer open A');
select t_support.as_owner();
select t_support.check(not app_private.can_open_class(t_support.uid(5), t_support.id('cA')), 't03_unlink_ends_access the predicate agrees');
select t_support.eq((select account_id from public.session_instructors where id = t_support.id('si_jo')), null::uuid, 't03_unlink_ends_access the entry keeps its place and loses only the account');
select t_support.eq((select linked_at from public.session_instructors where id = t_support.id('si_jo')), null::timestamptz, 't03_unlink_ends_access and the link time');
select t_support.eq((select count(*) from public.audit_events where action = 'instructor_unlinked' and subject_id = t_support.id('si_jo')), 1::bigint, 't03_unlink_ends_access the unlink is audited once');
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'instructor_unlinked' and subject_id = t_support.id('si_jo')), 1::bigint, 't03_unlink_ends_access unlinking twice changes and audits nothing more');
-- relinking restores the access: it is the link, nothing else
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select t_support.as_user(t_support.uid(5));
select t_support.eq((select string_agg(code, ',' order by code) from public.classes), 'A,B', 't03_unlink_ends_access relinking restores the classes');
select t_support.as_owner();
select t_support.eq((select linked_by_account_id from public.session_instructors where id = t_support.id('si_jo')), t_support.uid(7), 't03_unlink_ends_access the link records who made it');
select t_support.eq((select count(*) from public.audit_events where action = 'instructor_linked' and subject_id = t_support.id('si_jo')), 2::bigint, 't03_unlink_ends_access the original link and the relink are audited');
select t_support.check(not exists (select 1 from public.audit_events where scope::text ~* '(@|example|Jo|Dana)'), 't03_audit_ids_only no audit row carries a name or an email');

-- a session archive and a disabled account end it too
select t_support.as_user(t_support.uid(10));
select t_support.eq((select count(*) from public.classes), 1::bigint, 't03_unlink_ends_access Dana still has class C');
select t_support.as_owner();
update auth.users set banned_until = now() + interval '1 day' where id = t_support.uid(10);
select t_support.check(not app_private.class_assigned(t_support.uid(10), t_support.id('cC')), 't03_unlink_ends_access a disabled account loses the class');
update auth.users set banned_until = null where id = t_support.uid(10);
select t_support.as_user(t_support.uid(2));
select public.archive_session(t_support.id('S1'));
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.classes), 0::bigint, 't03_unlink_ends_access an archived session closes the links');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.sessions where archived_at is not null), 1::bigint, 't03_unlink_ends_access the archived session stays visible to its programmer');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.sessions where archived_at is not null), 1::bigint, 't03_unlink_ends_access and to its supervisor');
select t_support.as_owner();

-- ---- t03_link_authority --------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(6))$$, '22023', 't03_link_authority an unconfirmed account cannot be linked (U18)', 'cannot be linked');
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), gen_random_uuid())$$, '22023', 't03_link_authority an unknown account looks the same', 'cannot be linked');
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(5))$$, '23505', 't03_link_authority an account is linked once per session', 'already linked');
select t_support.succeeds($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(10))$$, 't03_link_authority re-linking the same account is a no-op');
select t_support.succeeds($$select public.link_session_instructor(t_support.id('S3'), t_support.id('si_kim'), t_support.uid(8))$$, 't03_link_authority a full-time employee with no appointment can be linked (no part-time rule)');
select t_support.denies($$select public.link_session_instructor(t_support.id('S2'), t_support.id('si_pat'), t_support.uid(9))$$, '42501', 't03_link_authority Casey cannot link in Priya''s session', 'not allowed');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9))$$, '42501', 't03_link_authority Priya cannot link in Casey''s session', 'not allowed');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9))$$, '42501', 't03_link_authority a designated supervisor who is not responsible cannot link', 'not allowed');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9))$$, '42501', 't03_link_authority the Maple programmer cannot link at Cedar', 'not allowed');
select t_support.as_user(t_support.uid(13));
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9))$$, '42501', 't03_link_authority the North Camps programmer cannot link a Swimming session', 'not allowed');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9))$$, '42501', 't03_link_authority the central admin has no operational access', 'not allowed');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9))$$, '42501', 't03_link_authority a linked instructor cannot link', 'not allowed');
select t_support.denies($$select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_dana'))$$, '42501', 't03_link_authority nor unlink', 'not allowed');
select t_support.denies($$update public.session_instructors set account_id = null$$, '42501', 't03_link_authority the table has no update grant', 'permission denied');
select t_support.as_anon();
select t_support.denies($$select public.link_session_instructor(t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9))$$, '42501', 't03_link_authority anon cannot link', 'permission denied');
select t_support.as_owner();
select t_support.denies($$update public.session_instructors set account_id = t_support.uid(9), linked_at = now() where id = t_support.id('si_dana')$$, '42501', 't03_link_guard even the owner cannot link without being the session''s manager (guard on the table)', 'not allowed');
-- the three denials of a link look identical whether the entry exists or not
select t_support.as_user(t_support.uid(11));
select t_support.eq(t_sched.deny_msg(format('select public.link_session_instructor(%L, %L, %L)', t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9))),
  t_sched.deny_msg(format('select public.link_session_instructor(%L, %L, %L)', gen_random_uuid(), gen_random_uuid(), t_support.uid(9))), 't03_link_authority no existence oracle: a real entry and a random id are refused identically');
select t_support.as_owner();

-- ---- t03_session_responsible and the session_link lookup (M5-1's lookup_account) -------------------------------------
select t_support.as_service();
select t_support.check(app_private.session_responsible(t_support.uid(7), t_support.id('S1'), app_private.clock()), 't03_session_responsible Casey is responsible for S1');
select t_support.check(app_private.session_responsible(t_support.uid(7), t_support.id('S3'), app_private.clock()), 't03_session_responsible and for S3 (assigned by the programmer)');
select t_support.check(app_private.session_responsible(t_support.uid(11), t_support.id('S2'), app_private.clock()), 't03_session_responsible Priya is responsible for S2');
select t_support.check(not app_private.session_responsible(t_support.uid(7), t_support.id('S2'), app_private.clock()), 't03_session_responsible Casey is not responsible for Priya''s session');
select t_support.check(not app_private.session_responsible(t_support.uid(4), t_support.id('S1'), app_private.clock()), 't03_session_responsible a designated supervisor of another session is not responsible');
select t_support.check(not app_private.session_responsible(t_support.uid(12), t_support.id('S1'), app_private.clock()) and not app_private.session_responsible(t_support.uid(1), t_support.id('S1'), app_private.clock())
  and not app_private.session_responsible(t_support.uid(5), t_support.id('S1'), app_private.clock()), 't03_session_responsible a programmer, the admin and an instructor are not responsible');
select t_support.check(not app_private.session_responsible(t_support.uid(7), gen_random_uuid(), app_private.clock()) and not app_private.session_responsible(null, t_support.id('S1'), app_private.clock()), 't03_session_responsible unknown session or null account: false');
select t_support.as_owner();
update auth.users set email_confirmed_at = null where id = t_support.uid(7);
select t_support.check(not app_private.session_responsible(t_support.uid(7), t_support.id('S1'), app_private.clock()), 't03_session_responsible an unconfirmed email is not responsible');
update auth.users set email_confirmed_at = now() where id = t_support.uid(7);

select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.lookup_account('user09@example.test', 'session_link', t_support.id('S1'))), 1::bigint, 't03_session_link the responsible supervisor finds an exact email for their session');
select t_support.eq((select account_id from public.lookup_account('USER09@example.test', 'session_link', t_support.id('S1'))), t_support.uid(9), 't03_session_link case-insensitively, and it is the right account');
select t_support.eq((select count(*) from public.lookup_account('user06@example.test', 'session_link', t_support.id('S1'))), 0::bigint, 't03_session_link an unconfirmed account is not returned');
select t_support.eq((select count(*) from public.lookup_account('nobody@example.test', 'session_link', t_support.id('S1'))), 0::bigint, 't03_session_link an unknown email returns nothing');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.lookup_account('user09@example.test', 'session_link', t_support.id('S1'))), 1::bigint, 't03_session_link the overseeing Cedar programmer finds it too');
select t_support.as_user(t_support.uid(12));
select t_support.eq((select count(*) from public.lookup_account('user09@example.test', 'session_link', t_support.id('S1'))), 1::bigint, 't03_session_link and the North programmer (family scope)');
-- everyone else is denied, and every denial reads the same as for a random session
select t_support.as_user(t_support.uid(4));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S1'))), '42501:not allowed', 't03_session_link a designated supervisor who is not responsible is denied');
select t_support.as_user(t_support.uid(11));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S1'))), '42501:not allowed', 't03_session_link Priya is denied for Casey''s session');
select t_support.as_user(t_support.uid(7));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S2'))), '42501:not allowed', 't03_session_link Casey is denied for Priya''s session');
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', gen_random_uuid())), '42501:not allowed', 't03_session_link a random session id is denied the same way');
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', null::uuid)), '42501:not allowed', 't03_session_link a null session id too');
select t_support.as_user(t_support.uid(3));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S1'))), '42501:not allowed', 't03_session_link the Maple programmer is denied at Cedar');
select t_support.as_user(t_support.uid(13));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S1'))), '42501:not allowed', 't03_session_link the North Camps programmer is denied for a Swimming session');
select t_support.as_user(t_support.uid(1));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S1'))), '42501:not allowed', 't03_session_link the central admin is denied');
select t_support.as_user(t_support.uid(5));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S1'))), '42501:not allowed', 't03_session_link a linked instructor is denied');
select t_support.as_user(t_support.uid(14));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S1'))), '42501:not allowed', 't03_session_link the Lake programmer is denied for a Cedar session');
select t_support.as_anon();
select t_support.denies($$select * from public.lookup_account('user09@example.test', 'session_link', t_support.id('S1'))$$, '42501', 't03_session_link anon has no execute right', 'permission denied');
-- ending the designation ends the lookup
select t_support.as_user(t_support.uid(12));
select public.revoke_designation(t_support.id('des7'), 'citywide_revocation');
select t_support.as_user(t_support.uid(7));
select t_support.eq(t_sched.deny_msg(format('select * from public.lookup_account(%L, %L, %L)', 'user09@example.test', 'session_link', t_support.id('S1'))), '42501:not allowed', 't03_session_link a revoked designation is no longer responsible');
select t_support.as_owner();
select t_support.check(not app_private.session_responsible(t_support.uid(7), t_support.id('S1'), app_private.clock()), 't03_session_responsible and the predicate agrees');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.sessions), 0::bigint, 't03_session_responsible the former supervisor no longer sees the session');
select t_support.denies($$select public.archive_session(t_support.id('S1'))$$, '42501', 't03_session_responsible nor can she act on it', 'not allowed');
select t_support.as_owner();

-- ---- t03_oversee: place AND program on the same scope row ---------------------------------------------------------------
select t_support.as_service();
select t_support.check(app_private.can_oversee_session(t_support.uid(2), t_support.id('S1'), null) and app_private.can_oversee_session(t_support.uid(12), t_support.id('S1'), null)
  and app_private.can_oversee_session(t_support.uid(12), t_support.id('S3'), null), 't03_oversee the Cedar programmer and the North programmer oversee Cedar sessions');
select t_support.check(not app_private.can_oversee_session(t_support.uid(12), t_support.id('S2'), null), 't03_oversee the North programmer does not oversee Lake');
select t_support.check(app_private.can_oversee_session(t_support.uid(14), t_support.id('S2'), null) and not app_private.can_oversee_session(t_support.uid(14), t_support.id('S1'), null), 't03_oversee the Lake programmer oversees Lake only');
select t_support.check(not app_private.can_oversee_session(t_support.uid(13), t_support.id('S1'), null), 't03_oversee the North Camps programmer does not oversee a Swimming session at a North centre');
select t_support.check(not app_private.can_oversee_session(t_support.uid(3), t_support.id('S1'), null) and not app_private.can_oversee_session(t_support.uid(1), t_support.id('S1'), null), 't03_oversee the Maple programmer and the admin do not');
select t_support.check(not app_private.can_manage_session(t_support.uid(4), t_support.id('S1'), null) and app_private.can_manage_session(t_support.uid(2), t_support.id('S1'), null), 't03_oversee can_manage_session is responsibility or oversight');
select t_support.as_owner();
rollback;
