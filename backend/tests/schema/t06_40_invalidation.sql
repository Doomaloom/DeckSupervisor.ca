-- t06_40 invalidation (M5-6): revoking either party's access invalidates outstanding handoffs
-- (unlink, supervisor replacement, designation revoked or expired, coverage ended, shift
-- cancelled, ban); reinstatement never revives them; because the expiry of a designation fires
-- nothing, validity is also tested live at claim (the triggers are an additional layer).
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);   -- clock_now() = clock(): boundary assertions cannot drift while the test runs
select t_sched.world();
-- the triggers are deferred to commit; these tests run in one transaction, so ask for them at once
-- (the deferred behaviour itself is tested at the end of this file and in t06_concurrency.sh)
set constraints all immediate;

create function t_sl.state(p_key text) returns text language sql security definer set search_path = pg_catalog as
$$ select coalesce(revoke_reason, case when claimed_at is not null then 'claimed' else 'open' end)
   || ' keys=' || (select count(*) from public.handoff_keys k where k.handoff_id = h.id)
   || ' blobs=' || (select count(*) from public.handoff_content c where c.handoff_id = h.id)
   from public.handoffs h where h.id = (select v from t_support.ids where k = 'h_' || p_key) $$;
create function t_sl.claim_msg(p_who integer, p_key text) returns text language plpgsql as $$
begin
  perform t_support.as_user(t_support.uid(p_who));
  return t_sched.deny_msg(format('select * from public.claim_handoff(%L)', t_sl.ref(p_key)));
end $$;

select t_sched.at('2040-01-07 10:00');

-- ---- t06_unlink: the sender's link ends; relinking does not revive ------------------------------------------------------------
select t_sl.send('un', 5, 7, array['cA']);
select t_support.as_owner();
select t_support.eq(t_sl.state('un'), 'open keys=1 blobs=1', 't06_unlink (setup) an open handoff holds a key and ciphertext');
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_owner();
select t_support.eq(t_sl.state('un'), 'sender_authority_ended keys=0 blobs=0', 't06_unlink unlinking the sender revokes the handoff and deletes its key and ciphertext');
select t_support.eq(t_sl.claim_msg(7, 'un'), '42501:not allowed', 't06_unlink the recipient''s claim is refused');
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select t_support.as_owner();
select t_support.eq(t_sl.claim_msg(7, 'un'), '42501:not allowed', 't06_reinstate relinking the sender does not revive the handoff');
select t_support.eq(t_sl.state('un'), 'sender_authority_ended keys=0 blobs=0', 't06_reinstate it stays revoked with no key or ciphertext');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.store_handoff_content(t_support.id('h_un'), '\x01')$$, '42501', 't06_reinstate nor can content be stored into it', 'not allowed');
select t_support.denies($$select public.issue_handoff_key(t_support.id('h_un'))$$, '42501', 't06_reinstate nor a key issued', 'not allowed');
select t_support.as_owner();
select t_support.denies($$update public.handoffs set revoked_at = null, revoke_reason = null where id = t_support.id('h_un')$$, '55000', 't06_reinstate the table refuses to un-revoke a row', 'never goes back');
select t_support.eq((select count(*) from public.handoff_events where handoff_id = t_support.id('h_un') and action = 'revoked'), 1::bigint, 't06_unlink one revoked event was recorded');

-- recipient side: the recipient (an instructor) is unlinked
select t_sl.send('un2', 7, 5, array['cA']);
select t_support.as_owner();
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_owner();
select t_support.eq(t_sl.state('un2'), 'recipient_authority_ended keys=0 blobs=0', 't06_unlink unlinking the recipient revokes it too');
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));

-- ---- t06_ban: a ban revokes; lifting it does not revive ---------------------------------------------------------------------
select t_sl.send('bn', 5, 7, array['cA']);
select t_sl.send('bn2', 7, 5, array['cB']);
select t_support.as_owner();
update auth.users set banned_until = '2041-01-01' where id = t_support.uid(5);
select t_support.eq(t_sl.state('bn'), 'account_disabled keys=0 blobs=0', 't06_ban banning the sender revokes her handoff');
select t_support.eq(t_sl.state('bn2'), 'account_disabled keys=0 blobs=0', 't06_ban and the one addressed to her');
update auth.users set banned_until = null where id = t_support.uid(5);
select t_support.eq(t_sl.claim_msg(7, 'bn'), '42501:not allowed', 't06_reinstate lifting the ban does not revive the handoff');
select t_support.eq(t_sl.claim_msg(5, 'bn2'), '42501:not allowed', 't06_reinstate nor the one addressed to her');
select t_sl.send('em', 5, 7, array['cA']);
select t_support.as_owner();
update auth.users set email_confirmed_at = null where id = t_support.uid(7);
select t_support.eq(t_sl.state('em'), 'account_disabled keys=0 blobs=0', 't06_ban an unconfirmed recipient revokes it');
update auth.users set email_confirmed_at = now() where id = t_support.uid(7);
select t_support.eq(t_sl.claim_msg(7, 'em'), '42501:not allowed', 't06_reinstate re-confirming does not revive it');

-- ---- t06_coverage_cancelled: substitute sender; coverage revoked; a new acceptance does not revive the old handoff -----------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rq1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rq1'), 1);
select t_sched.at('2040-01-07 10:00');
select t_sl.send('cv', 9, 7, array['cA']);
select t_sl.send('cv2', 7, 9, array['cB']);
select t_support.as_owner();
select t_support.eq((select sender_basis_kind || '>' || recipient_basis_kind from public.handoffs where id = t_support.id('h_cv')), 'coverage>supervisor_responsibility', 't06_coverage_cancelled the substitute''s basis is coverage');
select t_support.eq((select permission_deadline from public.handoffs where id = t_support.id('h_cv')), '2040-01-07 12:30:00-05'::timestamptz, 't06_coverage_cancelled the known end of coverage is recorded as the permission deadline');
select t_support.eq(t_sl.state('cv'), 'open keys=1 blobs=1', 't06_coverage_cancelled (setup) open');
select t_support.as_user(t_support.uid(7));
select public.revoke_coverage(t_support.id('rq1'), t_sched.ver('rq1'));
select t_support.as_owner();
select t_support.eq(t_sl.state('cv'), 'coverage_cancelled keys=0 blobs=0', 't06_coverage_cancelled ending the substitute''s coverage revokes the handoff she sent');
select t_support.eq(t_sl.state('cv2'), 'coverage_cancelled keys=0 blobs=0', 't06_coverage_cancelled and the one addressed to her');
select t_support.eq(t_sl.claim_msg(7, 'cv'), '42501:not allowed', 't06_coverage_cancelled the claim is refused');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rq2', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rq2'), 1);
select t_support.eq(t_sl.claim_msg(7, 'cv'), '42501:not allowed', 't06_reinstate a new coverage does not revive the old handoff');
select t_sl.send('cv3', 9, 7, array['cA']);
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('cv3'))), 1::bigint, 't06_reinstate a fresh handoff under the new coverage can be claimed');
-- the coverage end is a known permission deadline: it wins over the 15 minutes
select t_sched.at('2040-01-07 12:20');
select t_sl.send('late', 9, 7, array['cA']);
select t_sl.send('late2', 9, 7, array['cB']);
select t_support.as_owner();
select t_support.eq((select expires_at from public.handoffs where id = t_support.id('h_late')), '2040-01-07 12:30:00-05'::timestamptz, 't06_deadline a handoff prepared at 12:20 expires at the coverage end 12:30, not at 12:35');
select t_sl.advance(9 * 60);
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('late'))), 1::bigint, 't06_deadline a claim at 12:29 (before the coverage end) succeeds');
select t_sl.advance(70);
select t_support.eq(t_sl.claim_msg(7, 'late2'), '42501:not allowed', 't06_deadline a claim at 12:30:10 fails although 15 minutes have not passed');

-- ---- t06_live_shift: the cancelled-shift check at claim does not depend on the trigger -------------------------------------------------------------
select t_sched.at('2040-01-07 10:00');
select t_sl.send('lv', 5, 7, array['cA']);
select t_support.as_owner();
alter table public.shifts disable trigger user;
update public.shifts set cancelled_at = '2040-01-07 09:00:00-05', cancelled_by_account_id = t_support.uid(12) where id = t_support.id('sh1');
alter table public.shifts enable trigger user;
select t_support.eq(t_sl.state('lv'), 'open keys=1 blobs=1', 't06_live_shift (setup) no trigger ran: the handoff still reads open');
select t_support.eq(t_sl.claim_msg(7, 'lv'), '42501:not allowed', 't06_live_shift the claim is still refused: the cancelled shift is tested live');
select t_support.as_owner();
alter table public.shifts disable trigger user;
update public.shifts set cancelled_at = null, cancelled_by_account_id = null where id = t_support.id('sh1');
alter table public.shifts enable trigger user;
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('lv'))), 1::bigint, 't06_live_shift (control) with the shift open again the same handoff claims');

-- ---- t06_shift_cancelled -----------------------------------------------------------------------------------------------------------------------------
-- (the substitute's coverage is ended first so that cancelling the shift touches no coverage row: only the shift and duty triggers can revoke)
select t_support.as_user(t_support.uid(7));
select public.revoke_coverage(t_support.id('rq2'), t_sched.ver('rq2'));
select t_sl.send('sh', 5, 7, array['cA']);
select t_sl.send('sh2', 15, 7, array['cX']);
select t_support.as_user(t_support.uid(12));
select public.cancel_shift(t_support.id('sh1'));
select t_support.as_owner();
select t_support.eq(t_sl.state('sh'), 'shift_cancelled keys=0 blobs=0', 't06_shift_cancelled cancelling the shift revokes the handoff of its class');
select t_support.eq(t_sl.state('sh2'), 'shift_cancelled keys=0 blobs=0', 't06_shift_cancelled and the one of the session that shares the shift');
select t_support.eq(t_sl.claim_msg(7, 'sh'), '42501:not allowed', 't06_shift_cancelled the claim is refused');

-- ---- t06_live_designation: the expiry of a designation fires nothing, so validity is live at claim ---------------------------------------------------
select t_sl.send('ex', 15, 7, array['cX']);
select t_support.as_owner();
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = '2040-01-07 10:05:00-05' where id = t_support.id('des7');
alter table public.staff_roles enable trigger user;
select t_support.eq(t_sl.state('ex'), 'open keys=1 blobs=1', 't06_live_designation (setup) the end date fired nothing: the handoff still reads open');
select t_sl.advance(300);
select t_support.eq(t_sl.claim_msg(7, 'ex'), '42501:not allowed', 't06_live_designation at the end date the recipient supervisor''s claim is refused by the live predicate');
select t_support.as_owner();
select t_support.eq(t_sl.state('ex'), 'open keys=1 blobs=1', 't06_live_designation (the row is still open: only the live check refused it)');
-- the end date is known at prepare: the handoff expires then
select t_sched.at('2040-01-07 10:00');
select t_sl.send('ex2', 15, 7, array['cX']);
select t_support.as_owner();
select t_support.eq((select expires_at from public.handoffs where id = t_support.id('h_ex2')), '2040-01-07 10:05:00-05'::timestamptz, 't06_deadline a known designation end caps the handoff (10:05, not 10:15)');
select t_support.eq((select permission_deadline from public.handoffs where id = t_support.id('h_ex2')), '2040-01-07 10:05:00-05'::timestamptz, 't06_deadline and is recorded');
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = null where id = t_support.id('des7');
alter table public.staff_roles enable trigger user;

-- ---- t06_replaced: supervisor replacement (the session names another designation) --------------------------------------------------------------------
select t_sl.send('rp', 15, 7, array['cX']);
select t_support.as_owner();
update public.sessions set supervisor_designation_id = t_support.id('des4') where id = t_support.id('S3');
select t_support.eq(t_sl.state('rp'), 'recipient_authority_ended keys=0 blobs=0', 't06_replaced replacing the session''s supervisor revokes a handoff addressed to the old one');
update public.sessions set supervisor_designation_id = t_support.id('des7') where id = t_support.id('S3');
select t_support.eq(t_sl.claim_msg(7, 'rp'), '42501:not allowed', 't06_reinstate restoring the supervisor does not revive it');

-- ---- t06_reassign: handing a class to another instructor ends the old instructor's handoff (the reassignment itself fires the trigger) ----------
select t_sl.send('rs', 5, 7, array['cA']);
select t_support.as_owner();
update public.classes set session_instructor_id = t_support.id('si_dana') where id = t_support.id('cA');
select t_support.eq(t_sl.state('rs'), 'sender_authority_ended keys=0 blobs=0', 't06_reassign reassigning the class to another instructor revokes the old instructor''s handoff');
update public.classes set session_instructor_id = t_support.id('si_jo') where id = t_support.id('cA');
select t_support.eq(t_sl.claim_msg(7, 'rs'), '42501:not allowed', 't06_reassign reassigning back does not revive it');

-- ---- t06_deferred: the triggers fire at commit; until then nothing is locked and the live check stands ---------------------------------------------------
select t_sl.send('df', 5, 7, array['cA']);
select t_support.as_owner();
set constraints all deferred;
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_owner();
select t_support.eq(t_sl.state('df'), 'open keys=1 blobs=1', 't06_deferred before commit the trigger has not run: the handoff still reads open');
select t_support.eq(t_sl.claim_msg(7, 'df'), '42501:not allowed', 't06_deferred and the live check already refuses the claim');
select t_support.as_owner();
set constraints all immediate;
select t_support.eq(t_sl.state('df'), 'sender_authority_ended keys=0 blobs=0', 't06_deferred at commit (here: SET CONSTRAINTS IMMEDIATE) the trigger revokes it');
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select t_support.as_owner();

-- ---- t06_scope: a change revalidates only the handoffs it can affect --------------------------------------------------------------------------------------------
-- A handoff of session S1 is made stale without any trigger running (the sender is unlinked with the trigger switched off). The archiving of the OTHER
-- session S3 must re-test only S3's handoffs, so the stale one stays as it is (its live check still refuses it); S1's own change then revokes it.
select t_sl.send('sc1', 5, 7, array['cA']);
select t_sl.send('sc2', 15, 7, array['cX']);
select t_support.as_owner();
alter table public.session_instructors disable trigger handoffs_invalidate;
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_owner();
alter table public.session_instructors enable trigger handoffs_invalidate;
update public.sessions set archived_at = app_private.clock() where id = t_support.id('S3');
select t_support.eq(t_sl.state('sc2'), 'sender_authority_ended keys=0 blobs=0', 't06_scope archiving one session revokes its handoff');
select t_support.eq(t_sl.state('sc1'), 'open keys=1 blobs=1', 't06_scope and does not even look at the handoffs of another session (the stale one is untouched)');
update public.sessions set archived_at = null where id = t_support.id('S3');
update public.sessions set archived_at = app_private.clock() where id = t_support.id('S1');
select t_support.eq(t_sl.state('sc1'), 'sender_authority_ended keys=0 blobs=0', 't06_scope (control) a change in its own session does revoke it');
update public.sessions set archived_at = null where id = t_support.id('S1');
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select t_support.as_owner();

-- ---- t06_designation: revoked designation (recipient is the supervisor, then sender) -------------------------------------------------------------------
select t_sl.send('ds', 5, 7, array['cA']);
select t_sl.send('ds2', 7, 5, array['cB']);
select t_support.as_user(t_support.uid(12));
select public.revoke_designation(t_support.id('des7'), 'citywide_revocation');
select t_support.as_owner();
select t_support.eq(t_sl.state('ds'), 'recipient_authority_ended keys=0 blobs=0', 't06_designation a revoked designation ends a handoff addressed to the supervisor');
select t_support.eq(t_sl.state('ds2'), 'sender_authority_ended keys=0 blobs=0', 't06_designation and one sent by the supervisor');
select t_support.eq(t_sl.claim_msg(7, 'ds'), '42501:not allowed', 't06_designation the revoked supervisor cannot claim');
select t_support.eq(t_sl.claim_msg(5, 'ds2'), '42501:not allowed', 't06_designation nor can the instructor claim what the revoked supervisor sent');
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoff_keys k join public.handoffs h on h.id = k.handoff_id where h.revoked_at is not null)
  + (select count(*) from public.handoff_content c join public.handoffs h on h.id = c.handoff_id where h.revoked_at is not null), 0::bigint, 't06_designation no key or ciphertext of any revoked handoff remains');
select t_support.check((select count(*) from public.handoff_events where action = 'revoked') > 5
  and (select count(*) from public.handoff_events where action = 'revoked' and actor_account_id is not null) = 0,
  't06_actor every event a trigger wrote carries no actor (nobody did it: a rule did), not whoever fired the trigger');
rollback;
