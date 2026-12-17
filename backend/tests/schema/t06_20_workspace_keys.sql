-- t06_20 workspace keys (M5-6): roster keys (8 h from the import or claim), pending-edit keys (24 h
-- from the ORIGINAL edit), expiry enforced at release by the server clock with the purge never run,
-- sign-out, loss of authority, a known end of coverage, other accounts, and zeroing.
-- Fixture: fixtures/schedule_world.sql + fixtures/shortlived_world.sql. Time: Saturday 2040-01-07.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);   -- clock_now() = clock(): boundary assertions cannot drift while the test runs
select t_sched.world();
select t_sched.at('2040-01-07 10:00');

-- Jo (5) is linked to classes A and B; Casey (7) is the responsible supervisor of S1.
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'k_roster', key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'));
select t_support.check(t_support.id('k_roster') is not null, 't06_keys a linked instructor is issued a roster key for her class');
select t_support.eq((select octet_length(material) from public.release_workspace_key('roster', t_support.id('cA')::text)), 32, 't06_keys the released key is 32 bytes');
select t_support.eq((select extract(epoch from (expires_at - app_private.clock()))::bigint from public.release_workspace_key('roster', t_support.id('cA')::text)),
  28800::bigint, 't06_keys the roster key lasts exactly 8 hours from the import');
select t_support.eq((select key_ref from public.release_workspace_key('roster', t_support.id('cA')::text)), t_support.id('k_roster'), 't06_keys release returns the same key reference each time (no new key)');
insert into t_support.ids select 'k_pending', key_ref from public.issue_workspace_key('pending_edits', t_support.id('S1'), t_support.id('cA'));
select t_support.eq((select extract(epoch from (expires_at - app_private.clock()))::bigint from public.release_workspace_key('pending_edits', t_support.id('cA')::text)),
  86400::bigint, 't06_keys the pending-edit key lasts 24 hours from the original edit');
select t_support.check((select material from public.release_workspace_key('roster', t_support.id('cA')::text))
  <> (select material from public.release_workspace_key('pending_edits', t_support.id('cA')::text)), 't06_keys roster and pending-edit keys are distinct per purpose');
-- a retry of a pending edit keeps the key and the ORIGINAL deadline, even much later
select t_sl.advance(3600);
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.issue_workspace_key('pending_edits', t_support.id('S1'), t_support.id('cA'))), 1::bigint, 't06_keys re-issuing a pending-edit key at +1 h returns a key');
select t_support.eq((select key_ref from public.issue_workspace_key('pending_edits', t_support.id('S1'), t_support.id('cA'))), t_support.id('k_pending'), 't06_keys it is the same key');
select t_support.eq((select extract(epoch from (expires_at - app_private.clock()))::bigint from public.release_workspace_key('pending_edits', t_support.id('cA')::text)),
  82800::bigint, 't06_keys and the deadline did not move (23 h left): refresh, unlock and retries never extend it');
select t_sl.advance(-3600);

-- the original edit time is bounded: not in the future, not older than 24 h, and an old roster is already gone
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.issue_workspace_key('pending_edits', t_support.id('S1'), t_support.id('cB'), app_private.clock() + interval '1 second')$$, '22023', 't06_keys an original time in the future is refused');
select t_support.denies($$select * from public.issue_workspace_key('pending_edits', t_support.id('S1'), t_support.id('cB'), app_private.clock() - interval '25 hours')$$, '22023', 't06_keys an original time older than 24 h is refused');
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cB'), app_private.clock() - interval '8 hours')$$, '42501', 't06_keys a roster imported 8 hours ago would already be expired: refused', 'not allowed');
select t_support.succeeds($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cB'), app_private.clock() - interval '7 hours 59 minutes')$$, 't06_keys a roster imported 7 h 59 min ago gets one minute');
select t_support.eq((select extract(epoch from (expires_at - app_private.clock()))::bigint from public.release_workspace_key('roster', t_support.id('cB')::text)), 60::bigint, 't06_keys its deadline counts from the import, not from the request');

-- ---- t06_roster_8h: the server clock refuses at 8 h + 1 s; the purge is never run in this file --------------------
select t_support.as_owner();
select t_sl.advance(28800 - 1);
select t_support.as_user(t_support.uid(5));
select t_support.succeeds($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, 't06_roster_8h one second before 8 hours the key is released');
select t_sl.advance(1);
select t_support.denies($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, '42501', 't06_roster_8h at exactly 8 hours the key is refused', 'not allowed');
select t_sl.advance(1);
select t_support.denies($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, '42501', 't06_roster_8h at 8 hours and one second the key is refused', 'not allowed');
select t_support.eq((select count(*) from public.release_workspace_key('pending_edits', t_support.id('cA')::text)), 1::bigint, 't06_roster_8h the pending-edit key of the same work is still alive (24 h)');
select t_support.as_owner();
select t_support.check((select revoked_at is null and key_material <> decode(repeat('00', 32), 'hex') from public.workspace_keys where id = t_support.id('k_roster')),
  't06_roster_8h with cleanup paused the row is untouched: expiry is enforced at release, not by a job');

-- ---- t06_pending_24h and another account ----------------------------------------------------------------------------------
select t_sl.advance(86400 - 28801 - 1);
select t_support.as_user(t_support.uid(5));
select t_support.succeeds($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, 't06_pending_24h one second before 24 hours the pending-edit key is released');
select t_support.as_user(t_support.uid(10));
select t_support.denies($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, '42501', 't06_pending_24h another account (Dana) cannot release it', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, '42501', 't06_pending_24h not even the supervisor, who holds the work, can release another account''s key', 'not allowed');
select t_sl.advance(1);
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, '42501', 't06_pending_24h at exactly 24 hours it is refused', 'not allowed');
select t_sl.advance(1);
select t_support.denies($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, '42501', 't06_pending_24h and at 24 hours and one second', 'not allowed');
select t_support.as_owner();
select t_support.check((select revoked_at is null from public.workspace_keys where id = t_support.id('k_pending')), 't06_pending_24h still no cleanup ran: the refusal came from the clock');

-- uniform denial for unknown, wrong kind, malformed
select t_support.as_user(t_support.uid(5));
select t_support.eq(t_sched.deny_msg($$select * from public.release_workspace_key('roster', gen_random_uuid()::text)$$), '42501:not allowed', 't06_keys an unknown work id reads "not allowed"');
select t_support.eq(t_sched.deny_msg($$select * from public.release_workspace_key('roster', 'zz')$$), '42501:not allowed', 't06_keys a malformed work id reads the same');
select t_support.eq(t_sched.deny_msg($$select * from public.release_workspace_key('names', t_support.id('cA')::text)$$), '42501:not allowed', 't06_keys an unknown kind reads the same');
select t_support.as_anon();
select t_support.denies($$select * from public.release_workspace_key('roster', gen_random_uuid()::text)$$, '42501', 't06_keys anon cannot call it', 'permission denied');
select t_support.as_owner();

-- ---- t06_roster_revoked: sign-out, loss of authority ------------------------------------------------------------------------------
select t_sched.at('2040-01-07 10:00');
delete from t_support.ids where k in ('k_roster', 'k_pending');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'k_r2', key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'));
insert into t_support.ids select 'k_p2', key_ref from public.issue_workspace_key('pending_edits', t_support.id('S1'), t_support.id('cA'));
insert into t_support.ids select 'k_r3', key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cB'));
select t_support.eq(public.revoke_workspace_keys('sign_out'), 2, 't06_roster_signout sign-out revokes the roster keys of the caller (two)');
select t_support.denies($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, '42501', 't06_roster_signout the roster key is refused after sign-out', 'not allowed');
select t_support.succeeds($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, 't06_roster_signout the pending-edit key survives sign-out for the same person (D30)');
select t_support.as_owner();
select t_support.eq((select count(*) from public.workspace_keys where id in (t_support.id('k_r2'), t_support.id('k_r3'))
  and key_material = decode(repeat('00', 32), 'hex') and revoke_reason = 'sign_out'), 2::bigint, 't06_roster_signout the revoked key bytes are zeroed');
select t_support.as_user(t_support.uid(5));
select t_support.eq(public.revoke_workspace_keys('sign_out', 'pending_edits', t_support.id('cA')::text), 1, 't06_roster_signout discarding a pending-edit key names its kind');
select t_support.denies($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, '42501', 't06_roster_signout and it is gone', 'not allowed');
select t_support.denies($$select public.revoke_workspace_keys('expired')$$, '22023', 't06_roster_signout a caller cannot give a purge reason');
select t_support.as_owner();

-- loss of authority: Jo is unlinked from her entry; the key she holds is refused, and not revived by relinking the key
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'k_r4', key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'));
insert into t_support.ids select 'k_p4', key_ref from public.issue_workspace_key('pending_edits', t_support.id('S1'), t_support.id('cA'));
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, '42501', 't06_roster_revoked a roster key is refused after access is revoked (unlinked)', 'not allowed');
select t_support.denies($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, '42501', 't06_roster_revoked and so is the pending-edit key until access is regained', 'not allowed');
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))$$, '42501', 't06_roster_revoked a new key cannot be issued without access', 'not allowed');
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select t_support.as_user(t_support.uid(5));
select t_support.succeeds($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, 't06_pending_regain regained access to the same work lets her recover the pending edits (D30)');
-- a ban is loss of authority
select t_support.as_owner();
update auth.users set banned_until = '2041-01-01' where id = t_support.uid(5);
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, '42501', 't06_roster_revoked a banned account is refused', 'not allowed');
select t_support.as_owner();
update auth.users set banned_until = null where id = t_support.uid(5);

-- ---- t06_coverage_end: a known end of coverage wins over the 8 hours ------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rq', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rq'), 1);
select t_sched.at('2040-01-07 10:00');
select t_support.eq((select expires_at from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))),
  '2040-01-07 12:30:00-05'::timestamptz, 't06_coverage_end issue reports the earlier deadline');
insert into t_support.ids select 'k_sam', key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'));
select t_support.eq((select expires_at from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))),
  '2040-01-07 12:30:00-05'::timestamptz, 't06_coverage_end reuse reports the earlier deadline');
select t_support.eq((select expires_at from public.release_workspace_key('roster', t_support.id('cA')::text)),
  '2040-01-07 12:30:00-05'::timestamptz, 't06_coverage_end release reports the earlier deadline');
select t_support.as_owner();
select t_support.eq((select not_after from public.workspace_keys where id = t_support.id('k_sam')), '2040-01-07 12:30:00-05'::timestamptz, 't06_coverage_end the substitute''s key is capped at the coverage end (shift end + 30 min)');
select t_sched.at('2040-01-07 12:29:59');
select t_support.as_user(t_support.uid(9));
select t_support.succeeds($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, 't06_coverage_end one second before the coverage end the key is released');
select t_sched.at('2040-01-07 12:30:00');
select t_support.as_owner();
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, '42501', 't06_coverage_end at the coverage end the key is refused with 7 h 30 min of roster time left', 'not allowed');
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))$$, '42501', 't06_coverage_end and no new key can be issued', 'not allowed');
-- an access that ends early (coverage revoked by the supervisor) refuses the key at once
select t_sched.at('2040-01-07 10:30');
select t_support.as_user(t_support.uid(9));
select t_support.eq((select count(*) from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))), 1::bigint, 't06_coverage_end (setup) the substitute has a key again at 10:30');
select t_support.as_user(t_support.uid(7));
select public.revoke_coverage(t_support.id('rq'), t_sched.ver('rq'));
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, '42501', 't06_coverage_end a coverage revoked by the supervisor refuses the key at once', 'not allowed');

-- ---- authority gates issue ----------------------------------------------------------------------------------------------------------------------
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(10));
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))$$, '42501', 't06_keys Dana holds class C, not class A: no key for A', 'not allowed');
select t_support.succeeds($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cC'))$$, 't06_keys but one for C');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))$$, '42501', 't06_keys a programmer holds no names: no key', 'not allowed');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S1'))$$, '42501', 't06_keys a central admin neither', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.succeeds($$select * from public.issue_workspace_key('roster', t_support.id('S1'))$$, 't06_keys the supervisor gets a session-level roster key');
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S2'))$$, '42501', 't06_keys but not for another supervisor''s session', 'not allowed');
select t_support.eq(t_sched.deny_msg($$select * from public.issue_workspace_key('roster', t_support.id('S2'))$$), t_sched.deny_msg($$select * from public.issue_workspace_key('roster', gen_random_uuid())$$), 't06_keys a real session and a random id are refused identically');

-- ---- purge: zeroes and then deletes (the purge is the only thing that touches rows) ---------------------------------------------------------------------
select t_support.as_owner();
select t_sched.at('2040-01-07 10:00');
select t_support.as_service();
select t_support.succeeds($$select * from public.purge_short_lived()$$, 't06_purge service_role may purge');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.purge_short_lived()$$, '42501', 't06_purge authenticated may not', 'permission denied');
select t_support.as_owner();
select t_sl.advance(9 * 3600);
select t_support.as_service();
select * from public.purge_short_lived();
select t_support.as_owner();
select t_support.eq((select count(*) from public.workspace_keys where revoked_at is null and expires_at <= app_private.clock()), 0::bigint, 't06_purge expired keys are revoked as expired by the purge');
select t_support.eq((select count(*) from public.workspace_keys where key_material <> decode(repeat('00', 32), 'hex') and revoked_at is not null), 0::bigint, 't06_purge every revoked key has its bytes zeroed');
select t_sl.advance(2 * 3600);
select t_support.as_service();
select * from public.purge_short_lived();
select t_support.as_owner();
select t_support.eq((select count(*) from public.workspace_keys where kind = 'roster'), 0::bigint, 't06_purge rows of ended roster keys are deleted an hour after their end');
rollback;
