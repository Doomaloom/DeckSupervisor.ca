-- t06_50 bounds and purge (M5-6): outstanding handoffs per sender and per recipient, ciphertext
-- already bounded in t06_30; the purge removes expired ciphertext and keys independent of claims.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);   -- clock_now() = clock(): boundary assertions cannot drift while the test runs
select t_sched.world();
select t_sched.at('2040-01-07 10:00');

-- ---- bounds ------------------------------------------------------------------------------------------------------------------------------------------
select t_sl.send('b1', 5, 7, array['cA']);
select t_sl.send('b2', 5, 7, array['cA']);
select t_sl.send('b3', 5, 7, array['cA']);
select t_sl.send('b4', 5, 7, array['cA']);
select t_sl.send('b5', 5, 7, array['cA']);
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(7))$$, '54000', 't06_bound_sender a sixth outstanding handoff of one sender is refused', 'limit');
select t_support.as_user(t_support.uid(7));
select * from public.claim_handoff(t_sl.ref('b1'));
select t_support.as_user(t_support.uid(5));
select t_support.succeeds($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(7))$$, 't06_bound_sender a claim frees a slot');
select t_support.as_user(t_support.uid(5));
select public.cancel_handoff(t_support.id('h_b2'));
select t_support.succeeds($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(7))$$, 't06_bound_sender and so does a cancel');
select t_sl.advance(15 * 60);
select t_support.succeeds($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(7))$$, 't06_bound_sender and so does expiry (expired handoffs do not count)');
select t_sl.advance(-15 * 60);
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoffs where sender_account_id = t_support.uid(5)), 8::bigint, 't06_bound_sender (count) eight rows exist for the sender');
-- per recipient: ten outstanding for one recipient
select t_support.as_owner();
delete from t_support.ids where k like 'h\_b%';
update public.handoffs set revoked_at = app_private.clock(), revoke_reason = 'cancelled_by_sender' where claimed_at is null and revoked_at is null;
select t_sl.send('r1', 5, 7, array['cA']); select t_sl.send('r2', 5, 7, array['cA']); select t_sl.send('r3', 5, 7, array['cA']);
select t_sl.send('r4', 5, 7, array['cA']); select t_sl.send('r5', 5, 7, array['cA']);
select t_sl.send('r6', 10, 7, array['cC']); select t_sl.send('r7', 10, 7, array['cC']); select t_sl.send('r8', 10, 7, array['cC']);
select t_sl.send('r9', 10, 7, array['cC']); select t_sl.send('r10', 10, 7, array['cC']);
select t_support.as_user(t_support.uid(15));
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S3'), array[t_support.id('cX')], t_support.uid(7))$$, '42501', 't06_bound_recipient an eleventh outstanding handoff for one recipient is refused with the uniform denial', 'not allowed');
select t_support.eq(t_sched.deny_msg($$select * from public.prepare_handoff(t_support.id('S3'), array[t_support.id('cX')], t_support.uid(7))$$),
  t_sched.deny_msg($$select * from public.prepare_handoff(t_support.id('S3'), array[t_support.id('cX')], t_support.uid(9))$$),
  't06_bound_recipient the full-recipient answer is identical to the answer for an ineligible recipient (no count is revealed)');
select t_support.as_owner();
update public.handoffs set revoked_at = app_private.clock(), revoke_reason = 'cancelled_by_sender' where id = t_support.id('h_r1');
select t_support.as_user(t_support.uid(15));
select t_support.succeeds($$select * from public.prepare_handoff(t_support.id('S3'), array[t_support.id('cX')], t_support.uid(7))$$, 't06_bound_recipient it was the bound: one freed slot and the same call succeeds');
select t_support.as_owner();
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array(select gen_random_uuid() from generate_series(1, 51)), t_support.uid(7))$$, '42501', 't06_bound_classes more than 50 classes in one handoff is refused', 'not allowed');

-- ---- purge: independent of claims ------------------------------------------------------------------------------------------------------------------------
select t_support.as_owner();
update public.handoffs set revoked_at = app_private.clock(), revoke_reason = 'cancelled_by_sender' where claimed_at is null and revoked_at is null;
select app_private.key_hk_delete(array(select id from public.handoffs));
select app_private.blob_delete(array(select id from public.handoffs));
select t_sl.send('p_open', 5, 7, array['cA']);       -- stays open: purge must not touch it
select t_sl.send('p_exp', 5, 7, array['cB']);        -- expires unclaimed
select t_sl.send('p_claimed', 5, 7, array['cA']);    -- claimed, never read
select t_support.as_user(t_support.uid(7));
select * from public.claim_handoff(t_sl.ref('p_claimed'));
select t_support.as_owner();
select t_sl.advance(60);
select t_support.as_user(t_support.uid(5));
select h.handoff_id as did from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cB')], t_support.uid(7)) h \gset
select public.issue_handoff_key(:'did');
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoff_keys), 3::bigint, 't06_purge (setup) three keys: open, expiring, draft (the claimed one is gone)');
select t_support.as_service();
select t_support.eq((select handoffs from public.purge_short_lived())::bigint, 0::bigint, 't06_purge at minute 1 nothing is removed');
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoff_keys), 3::bigint, 't06_purge (control) keys of live handoffs and a young draft are kept');
select t_support.eq((select count(*) from public.handoff_content), 3::bigint, 't06_purge (control) and their ciphertext (open, expiring, claimed-unread)');
select t_sl.advance(5 * 60);
select t_support.as_service();
select * from public.purge_short_lived();
select t_support.as_owner();
select t_support.eq((select revoke_reason from public.handoffs where id = :'did'), 'draft_cleared', 't06_purge a draft with no content after 5 minutes is cleared');
select t_support.eq((select count(*) from public.handoff_keys where handoff_id = :'did'), 0::bigint, 't06_purge and its key is deleted');
select t_support.eq((select count(*) from public.handoff_keys), 2::bigint, 't06_purge (control) the other two live keys remain');
select t_sl.advance(15 * 60);
select t_support.as_service();
select t_support.eq((select ciphertexts from public.purge_short_lived()) >= 2, true, 't06_purge after expiry the purge removes ciphertext, whether or not a claim happened');
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoff_content), 0::bigint, 't06_purge no ciphertext remains (open and claimed-unread expired)');
select t_support.eq((select count(*) from public.handoff_keys), 0::bigint, 't06_purge no handoff key remains');
select t_support.eq((select revoke_reason from public.handoffs where id = t_support.id('h_p_exp')), 'expired', 't06_purge an unclaimed expired handoff is marked expired');
select t_support.check((select claimed_at is not null and revoked_at is null from public.handoffs where id = t_support.id('h_p_claimed')), 't06_purge a claimed handoff stays claimed');
select t_support.eq((select count(*) from public.handoff_events where handoff_id = t_support.id('h_p_exp') and action = 'expired'), 1::bigint, 't06_purge an expired event is recorded once');
select t_support.as_service();
select * from public.purge_short_lived();
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoff_events where handoff_id = t_support.id('h_p_exp') and action = 'expired'), 1::bigint, 't06_purge it is idempotent: a second run adds nothing');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.read_handoff_content(t_support.id('h_p_claimed'))$$, '42501', 't06_purge a claim whose content expired before delivery gets nothing (a fresh handoff is needed)', 'not allowed');
-- rows go 24 h after the earlier of expiry, claim and revocation; events stay
select t_support.as_owner();
select t_sl.advance(24 * 3600);
select t_support.as_service();
select t_support.check((select handoffs from public.purge_short_lived()) >= 3, 't06_purge handoff rows are deleted 24 hours after their end');
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoffs), 0::bigint, 't06_purge no handoff row remains (classes, keys, content cascaded)');
select t_support.eq((select count(*) from public.handoff_classes), 0::bigint, 't06_purge nor its classes');
select t_support.check((select count(*) from public.handoff_events where action = 'purged') >= 3 and (select count(*) from public.handoff_events where action = 'prepared') > 10, 't06_purge the events stay (and record the purge)');
rollback;
