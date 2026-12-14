-- t06_30 handoffs (M5-6): prepare, key, content, claim, read, cancel; the clock (minute 14, exactly
-- 15:00, cleanup paused), wrong recipient, uniform denials, sender signed out, audit content,
-- sizes, visibility. Fixture: schedule_world + shortlived_world. Saturday 2040-01-07.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);   -- clock_now() = clock(): boundary assertions cannot drift while the test runs
select t_sched.world();
select t_sched.at('2040-01-07 10:00');

-- ---- the happy path ------------------------------------------------------------------------------------------------
select t_sl.send('h1', 5, 7, array['cA', 'cB']);
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoffs where id = t_support.id('h_h1')), 1::bigint, 't06_flow a handoff exists after prepare, key and content');
select t_support.eq((select extract(epoch from (expires_at - created_at))::bigint from public.handoffs where id = t_support.id('h_h1')), 900::bigint, 't06_flow it lives 15 minutes');
select t_support.eq((select sender_basis_kind || '>' || recipient_basis_kind from public.handoffs where id = t_support.id('h_h1')), 'class_link>supervisor_responsibility', 't06_flow the bases are recorded: the instructor by her link, the supervisor by responsibility');
select t_support.eq((select ref_hash <> t_sl.ref('h1') and length(ref_hash) = 64 and length(t_sl.ref('h1')) = 64 from public.handoffs where id = t_support.id('h_h1')), true, 't06_flow only a hash of the random reference is stored');
select t_support.eq((select count(*) from public.handoffs where ref_hash = t_sl.ref('h1') or ref_hash = encode(sha256(convert_to(t_sl.ref('h1'), 'UTF8')), 'hex')), 1::bigint, 't06_flow the stored value is the SHA-256 of the reference');
select t_support.eq((select count(*) from public.handoff_classes where handoff_id = t_support.id('h_h1')), 2::bigint, 't06_flow two classes are in scope');
select t_support.eq((select count(*) from public.handoff_keys), 1::bigint, 't06_flow the key is held (custodian table, read by the owner here)');
select t_support.eq((select count(*) from public.handoff_content), 1::bigint, 't06_flow and the ciphertext');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.issue_handoff_key(t_support.id('h_h1'))$$, '42501', 't06_flow the sender gets the content key once', 'not allowed');
select t_support.denies($$select public.store_handoff_content(t_support.id('h_h1'), '\x00')$$, '42501', 't06_flow content is stored once', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select * from public.claim_handoff(t_sl.ref('h1') || 'x')$$, '42501', 't06_flow a malformed reference is refused', 'not allowed');
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('h1'))), 1::bigint, 't06_flow the named recipient claims');
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoff_keys), 0::bigint, 't06_flow the key is deleted at claim');
select t_support.eq((select claimed_by_account_id from public.handoffs where id = t_support.id('h_h1')), t_support.uid(7), 't06_flow the claimant is recorded');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select * from public.claim_handoff(t_sl.ref('h1'))$$, '42501', 't06_flow a second claim of the same reference is refused', 'not allowed');
select t_support.eq(length(public.read_handoff_content(t_support.id('h_h1'))), 5, 't06_flow the claimant reads the ciphertext');
select t_support.denies($$select public.read_handoff_content(t_support.id('h_h1'))$$, '42501', 't06_flow once', 'not allowed');
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoff_content), 0::bigint, 't06_flow the ciphertext is deleted at delivery');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.cancel_handoff(t_support.id('h_h1'))$$, '42501', 't06_flow a claimed handoff cannot be cancelled', 'not allowed');

-- ---- t06_minute14 / t06_exact15 / cleanup paused ---------------------------------------------------------------------------
select t_support.as_owner();
select t_sl.send('m14', 5, 7, array['cA']);
select t_sl.send('m15', 5, 7, array['cB']);
select t_sl.send('m16', 5, 7, array['cA', 'cB']);
select t_sl.advance(14 * 60);
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('m14'))), 1::bigint, 't06_minute14 a claim at minute 14 succeeds');
select t_sl.advance(59);
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('m15'))), 1::bigint, 't06_minute14 a claim at 14:59 succeeds (strictly before 15:00)');
select t_sl.advance(1);
select t_support.denies($$select * from public.claim_handoff(t_sl.ref('m16'))$$, '42501', 't06_exact15 a claim at exactly 15:00 fails', 'not allowed');
select t_sl.advance(1);
select t_support.denies($$select * from public.claim_handoff(t_sl.ref('m16'))$$, '42501', 't06_exact15 and at 15:01', 'not allowed');
select t_support.as_owner();
select t_support.check((select claimed_at is null and revoked_at is null from public.handoffs where id = t_support.id('h_m16')), 't06_expiry_paused the expired handoff row is untouched: the refusal came from the clock, no cleanup ran');
select t_support.eq((select count(*) from public.handoff_content where handoff_id = t_support.id('h_m16')), 1::bigint, 't06_expiry_paused its ciphertext still exists in the table');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.read_handoff_content(t_support.id('h_m16'))$$, '42501', 't06_expiry_paused and cannot be read', 'not allowed');
-- a claimant of m15 who reads after 15:00 gets nothing (a failed delivery needs a fresh handoff)
select t_support.denies($$select public.read_handoff_content(t_support.id('h_m15'))$$, '42501', 't06_expiry_paused delivery after expiry is refused too', 'not allowed');
select t_support.as_owner();

-- ---- uniform denials: wrong recipient, unknown, expired, claimed, revoked -------------------------------------------------------
select t_sched.at('2040-01-07 10:00');
select t_sl.send('u1', 5, 7, array['cA']);
select t_sl.send('u2', 5, 7, array['cA']);
select t_sl.send('u3', 5, 7, array['cA']);
select t_support.as_user(t_support.uid(5));
select public.cancel_handoff(t_support.id('h_u3'));
select t_support.as_user(t_support.uid(10));
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff(t_sl.ref('u1'))$$), '42501:not allowed', 't06_wrong_recipient a third account (Dana) is refused');
select t_support.as_user(t_support.uid(5));
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff(t_sl.ref('u1'))$$), '42501:not allowed', 't06_wrong_recipient the sender cannot claim her own handoff');
select t_support.as_user(t_support.uid(1));
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff(t_sl.ref('u1'))$$), '42501:not allowed', 't06_wrong_recipient a central admin is refused');
select t_support.as_user(t_support.uid(7));
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff(t_sl.ref('u3'))$$), '42501:not allowed', 't06_uniform a cancelled (revoked) reference');
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff(t_sl.ref('m14'))$$), '42501:not allowed', 't06_uniform a claimed reference');
select t_sl.advance(900);
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff(t_sl.ref('m16'))$$), '42501:not allowed', 't06_uniform an expired reference');
select t_sl.advance(-900);
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff(encode(sha256('nothing'), 'hex'))$$), '42501:not allowed', 't06_uniform an unknown reference');
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff('')$$), '42501:not allowed', 't06_uniform an empty reference');
select t_support.eq(t_sched.deny_msg($$select * from public.claim_handoff(null)$$), '42501:not allowed', 't06_uniform a null reference');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('u1'))), 1::bigint, 't06_wrong_recipient the named recipient still claims after the others failed (no state was burnt)');
-- the claim secret for one handoff is not valid for another recipient's: a reference is bound to its recipient
select t_support.as_user(t_support.uid(5));
select t_sl.send('u4', 5, 7, array['cB']);
select t_support.as_user(t_support.uid(10));
select t_support.denies($$select * from public.claim_handoff(t_sl.ref('u4'))$$, '42501', 't06_wrong_recipient a forwarded reference is useless to another account', 'not allowed');
select t_support.as_owner();
select t_support.eq((select count(*) from public.handoffs where id = t_support.id('h_u4') and claimed_at is null and revoked_at is null), 1::bigint, 't06_wrong_recipient the forwarded attempt left the handoff intact');

-- ---- t06_sender_signed_out: a completed send survives the sender's sign-out --------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select public.revoke_workspace_keys('sign_out');
select t_support.as_owner();
select t_support.check(not exists (select 1 from public.handoffs where id = t_support.id('h_u4') and revoked_at is not null), 't06_sender_signed_out sign-out of the sender does not touch the handoff');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('u2'))), 1::bigint, 't06_sender_signed_out a completed send is still claimable after the sender signed out (D31)');
select t_support.eq(length(public.read_handoff_content(t_support.id('h_u2'))), 5, 't06_sender_signed_out and its content is delivered');

-- ---- unfinished draft: no content, no key -> not claimable ---------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select h.handoff_id as hid, h.ref as hr from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(7)) h \gset
select t_support.as_user(t_support.uid(7));
select t_support.denies(format($$select * from public.claim_handoff(%L)$$, :'hr'), '42501', 't06_draft a prepared handoff without content cannot be claimed', 'not allowed');
select t_support.as_user(t_support.uid(5));
select public.issue_handoff_key(:'hid');
select t_support.as_user(t_support.uid(7));
select t_support.denies(format($$select * from public.claim_handoff(%L)$$, :'hr'), '42501', 't06_draft nor with a key but no content', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.denies(format($$select public.issue_handoff_key(%L)$$, :'hid'), '42501', 't06_draft the recipient cannot issue the key', 'not allowed');
select t_support.denies(format($$select public.store_handoff_content(%L, '\x01')$$, :'hid'), '42501', 't06_draft the recipient cannot store content', 'not allowed');

-- ---- prepare refusals ---------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(9))$$, '42501', 't06_prepare a recipient with no work (Sam) is refused', 'not allowed');
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(2))$$, '42501', 't06_prepare a programmer is not a recipient (no names there)', 'not allowed');
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(1))$$, '42501', 't06_prepare nor a central admin', 'not allowed');
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(10))$$, '42501', 't06_prepare nor an instructor of another class (Dana has C only)', 'not allowed');
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA'), t_support.id('cC')], t_support.uid(7))$$, '42501', 't06_prepare an instructor cannot hand off a class she does not hold', 'not allowed');
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(5))$$, '42501', 't06_prepare not to oneself', 'not allowed');
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cX')], t_support.uid(7))$$, '42501', 't06_prepare a class of another session is refused', 'not allowed');
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), '{}', t_support.uid(7))$$, '42501', 't06_prepare no classes', 'not allowed');
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], gen_random_uuid())$$, '42501', 't06_prepare an unknown recipient reads the same', 'not allowed');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(7))$$, '42501', 't06_prepare a sender with no work is refused', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(7))$$, '42501', 't06_prepare a programmer cannot send', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA'), t_support.id('cC')], t_support.uid(10))$$, '42501', 't06_prepare the recipient must hold every class named (Dana holds C only)', 'not allowed');
select t_support.succeeds($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cC')], t_support.uid(10))$$, 't06_prepare the supervisor hands class C to Dana');
select t_support.succeeds($$select * from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cA')], t_support.uid(5))$$, 't06_prepare and class A back to Jo');

-- ---- sizes -------------------------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select h.handoff_id as sid from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cB')], t_support.uid(7)) h \gset
select t_support.denies(format($$select public.store_handoff_content(%L, ''::bytea)$$, :'sid'), '22023', 't06_size empty ciphertext is refused');
select t_support.denies(format($$select public.store_handoff_content(%L, decode(repeat('00', 1048577), 'hex'))$$, :'sid'), '22023', 't06_size ciphertext of 1 MiB + 1 byte is refused');
select t_support.succeeds(format($$select public.store_handoff_content(%L, decode(repeat('ab', 1048576), 'hex'))$$, :'sid'), 't06_size exactly 1 MiB is accepted');
select t_support.as_owner();
select t_support.denies($$insert into public.handoff_content (handoff_id, ciphertext, purge_after) values (gen_random_uuid(), decode(repeat('00', 1048577), 'hex'), now() + interval '1 minute')$$, '23514', 't06_size the table itself bounds ciphertext at 1 MiB');

-- ---- visibility and audit ----------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.handoffs where id = t_support.id('h_u4')), 1::bigint, 't06_visible the sender sees her handoff');
select t_support.denies($$select ref_hash from public.handoffs$$, '42501', 't06_visible but not its reference hash', 'permission denied');
select t_support.denies($$select sender_basis_id from public.handoffs$$, '42501', 't06_visible nor the basis ids', 'permission denied');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.handoffs where id = t_support.id('h_u4')), 1::bigint, 't06_visible the recipient sees it');
select t_support.as_user(t_support.uid(15));
select t_support.eq((select count(*) from public.handoffs), 0::bigint, 't06_visible a third account sees no handoff');
select t_support.eq((select count(*) from public.handoff_classes), 0::bigint, 't06_visible nor its classes');
select t_support.eq((select count(*) from public.handoff_events), 0::bigint, 't06_visible nor events');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.handoffs), 0::bigint, 't06_visible a programmer sees none');
select t_support.as_user(t_support.uid(5));
select t_support.check((select count(*) from public.handoff_events) > 0, 't06_visible the sender reads the events of its own handoffs');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.handoff_events where handoff_id = t_support.id('h_u4') and action = 'prepared'), 1::bigint, 't06_visible the recipient reads the events of a handoff addressed to it, including the sender''s');
select t_support.eq((select count(*) from public.handoff_events where handoff_id not in (select id from public.handoffs)), 0::bigint, 't06_visible and none of a handoff the caller is not a party to');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$update public.handoff_events set outcome = 'denied'$$, '42501', 't06_events no update path for the caller', 'permission denied');
select t_support.as_owner();
select t_support.denies($$update public.handoff_events set outcome = 'denied'$$, '42501', 't06_events append-only even for the owner', 'append-only');
select t_support.denies($$delete from public.handoff_events$$, '42501', 't06_events nor delete', 'append-only');
select t_support.denies($$truncate public.handoff_events$$, '42501', 't06_events nor truncate', 'append-only');
select t_support.denies($$truncate public.handoffs cascade$$, '42501', 't06_events nor truncate of handoffs', 'truncated');

-- t06_audit_clean: no names, no refs, no payloads in any audit or event row of a handoff
select t_support.check((select count(*) from public.handoff_events) > 15, 't06_audit_clean (setup) events exist');
select t_support.eq((select count(*) from public.handoff_events e
  where row_to_json(e)::text ~* '(jo|dana|casey|kim|sam|priya|pat)[^0-9a-f]|example\.test|@'
     or row_to_json(e)::text like '%' || t_sl.ref('u1') || '%' or row_to_json(e)::text like '%' || t_sl.ref('h1') || '%'), 0::bigint,
  't06_audit_clean handoff_events rows hold no names, emails or references');
select t_support.eq((select count(*) from public.audit_events a where a.subject_kind = 'handoff'
  and (row_to_json(a)::text ~* '(jo|dana|casey|kim|sam|priya|pat)[^0-9a-f]|example\.test|@'
       or row_to_json(a)::text like '%' || t_sl.ref('u1') || '%' or row_to_json(a)::text like '%' || t_sl.ref('h1') || '%')), 0::bigint,
  't06_audit_clean nor do the audit_events rows of handoffs');
select t_support.eq((select string_agg(distinct k, ',' order by k) from public.handoff_events e, jsonb_object_keys(e.scope) k), 'handoff_id,session_id', 't06_audit_clean event scopes hold only handoff_id and session_id (no class or enrolment ids)');
select t_support.eq((select string_agg(distinct action, ',' order by action) from public.audit_events where subject_kind = 'handoff'), 'handoff_cancelled,handoff_claimed,handoff_prepared', 't06_audit_clean audit actions are the contract''s three');
select t_support.eq((select count(*) from public.handoff_events where action = 'claimed'), 5::bigint, 't06_audit_clean (count) five claims were recorded');
select t_support.check(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'handoff_events'
  and column_name ~ '(name|email|phone|payload|secret|ref|token)'), 't06_audit_clean no column of handoff_events can hold a name, secret or payload');
rollback;
