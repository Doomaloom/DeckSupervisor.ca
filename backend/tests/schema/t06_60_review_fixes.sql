-- t06_60 review fixes (M5-6): the roster key is idempotent while it lives (S4), a roster key is revoked
-- for good when its holder loses the work (S5), the guards that earlier only a table constraint or
-- nothing at all covered (S6), the clock read after the row lock (S3, unit side; the real race is in
-- t06_concurrency.sh), and the nits of the review.
-- Fixture: fixtures/schedule_world.sql + fixtures/shortlived_world.sql. Time: Saturday 2040-01-07.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);   -- clock_now() = clock(): boundary assertions cannot drift while the test runs
select t_sched.world();
select t_sched.at('2040-01-07 10:00');
-- the invalidation triggers are deferred to commit; this file runs in one transaction (t06_40 tests
-- the deferral itself)
set constraints all immediate;

create function t_sl.state(p_key text) returns text language sql security definer set search_path = pg_catalog as
$$ select coalesce(revoke_reason, case when claimed_at is not null then 'claimed' else 'open' end)
   || ' keys=' || (select count(*) from public.handoff_keys k where k.handoff_id = h.id)
   || ' blobs=' || (select count(*) from public.handoff_content c where c.handoff_id = h.id)
   from public.handoffs h where h.id = (select v from t_support.ids where k = 'h_' || p_key) $$;

-- state of an account's keys for a work: kind:live|reason[:zero], oldest first
create function t_sl.kstate(p_acct integer, p_work text) returns text language sql security definer set search_path = pg_catalog as
$$ select coalesce(string_agg(k.kind || ':' || coalesce(k.revoke_reason, 'live')
         || case when k.key_material = decode(repeat('00', 32), 'hex') then ':zero' else '' end, ',' order by k.kind, k.created_at), 'none')
   from public.workspace_keys k where k.account_id = t_support.uid(p_acct) and k.work_id = t_support.id(p_work)::text $$;
create function t_sl.wipe_keys() returns void language sql security definer set search_path = pg_catalog as $$ delete from public.workspace_keys $$;
-- a roster key and a pending-edit key for the account on the work (as that account)
create function t_sl.both_keys(p_acct integer, p_session text, p_class text default null) returns void language plpgsql as $$
begin
  perform t_support.as_user(t_support.uid(p_acct));
  perform * from public.issue_workspace_key('roster', t_support.id(p_session), case when p_class is null then null else t_support.id(p_class) end);
  perform * from public.issue_workspace_key('pending_edits', t_support.id(p_session), case when p_class is null then null else t_support.id(p_class) end);
  perform t_support.as_owner();
end $$;
create function t_sl.rel(p_acct integer, p_kind text, p_work text) returns text language plpgsql as $$
begin
  perform t_support.as_user(t_support.uid(p_acct));
  return t_sched.deny_msg(format('select * from public.release_workspace_key(%L, %L)', p_kind, t_support.id(p_work)::text));
end $$;

create function t_sl.claim_msg(p_who integer, p_key text) returns text language plpgsql as $$
begin
  perform t_support.as_user(t_support.uid(p_who));
  return t_sched.deny_msg(format('select * from public.claim_handoff(%L)', t_sl.ref(p_key)));
end $$;

-- a session archived revokes its open handoffs (archived_at is watched by the sessions trigger)
select t_sl.send('ar', 5, 7, array['cA']);
select t_support.as_owner();
update public.sessions set archived_at = app_private.clock() where id = t_support.id('S1');
select t_support.eq(t_sl.state('ar'), 'sender_authority_ended keys=0 blobs=0', 't06_archived archiving the session revokes its open handoffs through the trigger');
update public.sessions set archived_at = null where id = t_support.id('S1');


-- ---- S4: a roster key is idempotent while it lives ------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'k1', key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'));
create temp table t_k1 as select material, expires_at from public.release_workspace_key('roster', t_support.id('cA')::text);
select t_sl.advance(7 * 3600 + 59 * 60);
select t_support.as_user(t_support.uid(5));
select t_support.eq((select key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))), t_support.id('k1'),
  't06_idempotent a roster re-issue at 7 h 59 min returns the same key');
select t_support.eq((select expires_at from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))), (select expires_at from t_k1),
  't06_idempotent and the same deadline: nothing was extended');
select t_support.check((select material from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))) = (select material from t_k1),
  't06_idempotent and the same key bytes');
select t_support.eq((select count(*) from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'), app_private.clock() - interval '1 hour')), 1::bigint,
  't06_idempotent even an earlier supplied original time does not move a live key');
select t_support.eq((select count(*) from public.release_workspace_key('roster', t_support.id('cA')::text)), 1::bigint,
  't06_idempotent the first tab''s key still releases after a second tab issued: nothing was destroyed');
select t_support.as_owner();
select t_support.eq((select count(*) from public.workspace_keys where work_id = t_support.id('cA')::text and kind = 'roster'), 1::bigint,
  't06_idempotent one roster row for the work, no replaced row');
select t_sl.advance(61);
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from public.release_workspace_key('roster', t_support.id('cA')::text)$$, '42501',
  't06_idempotent release at 8 h + 1 s is refused: re-issuing never extended the key', 'not allowed');
select t_support.check((select key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))) <> t_support.id('k1'),
  't06_idempotent after expiry a new issue starts a new period with a new key');
select t_support.eq((select extract(epoch from (expires_at - app_private.clock()))::bigint from public.release_workspace_key('roster', t_support.id('cA')::text)), 28800::bigint,
  't06_idempotent and a full 8 hours');
-- an explicit revoke starts a new period
create temp table t_k2 as select key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'));
select public.revoke_workspace_keys('sign_out', 'roster', t_support.id('cA')::text);
select t_support.check((select key_ref from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))) <> (select key_ref from t_k2),
  't06_idempotent after an explicit revoke a new issue gives a new key');
-- the supplied original time only shortens
select t_support.succeeds($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cB'), app_private.clock() + interval '3 hours')$$,
  't06_original a future original time for a roster is ignored, not an error');
select t_support.eq((select extract(epoch from (expires_at - app_private.clock()))::bigint from public.release_workspace_key('roster', t_support.id('cB')::text)), 28800::bigint,
  't06_original and gives no more than the 8 hours');
select t_support.as_user(t_support.uid(7));
select t_support.succeeds($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cC'), app_private.clock() - interval '2 hours')$$, 't06_original an earlier original time is accepted');
select t_support.eq((select extract(epoch from (expires_at - app_private.clock()))::bigint from public.release_workspace_key('roster', t_support.id('cC')::text)), 21600::bigint,
  't06_original and shortens the period: 6 hours left');

-- ---- S5: a roster key is revoked for good when the holder loses the work -----------------------------------------------------------
-- (the pending-edit key of the same work is left alone: refused while the authority is absent, usable again if it returns)
select t_sl.advance(-(7 * 3600 + 59 * 60 + 61));
select t_sl.wipe_keys();

-- unlink (Jo from her roster line), relink
select t_sl.both_keys(5, 'S1', 'cA');
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:live', 't06_loss (setup) both keys live');
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_owner();
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:authority_ended:zero', 't06_loss_unlink unlinking the instructor revokes and zeroes her roster key and leaves the pending-edit key');
select t_support.eq(t_sl.rel(5, 'roster', 'cA'), '42501:not allowed', 't06_loss_unlink the revoked roster key is refused');
select t_support.eq(t_sl.rel(5, 'pending_edits', 'cA'), '42501:not allowed', 't06_loss_unlink and the pending-edit key is refused while she has no authority');
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select t_support.as_owner();
select t_support.eq(t_sl.rel(5, 'roster', 'cA'), '42501:not allowed', 't06_loss_unlink relinking does not revive the roster key');
select t_support.as_user(t_support.uid(5));
select t_support.succeeds($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, 't06_loss_unlink the pending-edit key is usable again once she is relinked, within its 24 hours');
select t_support.succeeds($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))$$, 't06_loss_unlink a new roster issue (a new import) works again');
select t_support.as_owner();
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:authority_ended:zero,roster:live', 't06_loss_unlink the revoked row stays revoked beside the new key');

-- sign-out keeps the pending-edit key, revokes the roster key
select t_support.as_user(t_support.uid(5));
select public.revoke_workspace_keys('sign_out');
select t_support.as_owner();
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:authority_ended:zero,roster:sign_out:zero', 't06_loss_signout sign-out revokes the roster key and keeps the pending-edit key');

-- ban and unconfirmed email
select t_sl.wipe_keys(); select t_sl.both_keys(5, 'S1', 'cA');
update auth.users set banned_until = '2041-01-01' where id = t_support.uid(5);
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:authority_ended:zero', 't06_loss_ban banning the account revokes its roster key');
update auth.users set banned_until = null where id = t_support.uid(5);
select t_support.eq(t_sl.rel(5, 'roster', 'cA'), '42501:not allowed', 't06_loss_ban lifting the ban does not revive it');
select t_sl.wipe_keys(); select t_sl.both_keys(5, 'S1', 'cA');
update auth.users set email_confirmed_at = null where id = t_support.uid(5);
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:authority_ended:zero', 't06_loss_unconfirmed an unconfirmed email revokes its roster key');
update auth.users set email_confirmed_at = now() where id = t_support.uid(5);

-- class made inactive / reassigned to another instructor
select t_sl.wipe_keys(); select t_sl.both_keys(5, 'S1', 'cA');
update public.classes set active = false where id = t_support.id('cA');
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:authority_ended:zero', 't06_loss_class a class that ends revokes the roster key for it');
update public.classes set active = true where id = t_support.id('cA');
select t_sl.wipe_keys(); select t_sl.both_keys(5, 'S1', 'cA');
update public.classes set session_instructor_id = t_support.id('si_dana') where id = t_support.id('cA');
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:authority_ended:zero', 't06_loss_reassign a class handed to another instructor revokes the old instructor''s roster key (the reassignment itself fires the trigger)');
update public.classes set session_instructor_id = t_support.id('si_jo') where id = t_support.id('cA');
select t_support.eq(t_sl.rel(5, 'roster', 'cA'), '42501:not allowed', 't06_loss_reassign reassigning back does not revive it');

-- session archived
select t_sl.wipe_keys(); select t_sl.both_keys(5, 'S1', 'cA'); select t_sl.both_keys(7, 'S1');
update public.sessions set archived_at = app_private.clock() where id = t_support.id('S1');
select t_support.eq(t_sl.kstate(5, 'cA') || ' ' || t_sl.kstate(7, 'S1'), 'pending_edits:live,roster:authority_ended:zero pending_edits:live,roster:authority_ended:zero',
  't06_loss_archived archiving the session revokes every roster key of it');
update public.sessions set archived_at = null where id = t_support.id('S1');

-- designation revoked: the supervisor's session key
savepoint sp_des;
select t_sl.wipe_keys(); select t_sl.both_keys(7, 'S1');
select t_support.as_user(t_support.uid(12));
select public.revoke_designation(t_support.id('des7'), 'citywide_revocation');
select t_support.as_owner();
select t_support.eq(t_sl.kstate(7, 'S1'), 'pending_edits:live,roster:authority_ended:zero', 't06_loss_designation a revoked designation revokes the supervisor''s roster key');
select t_support.eq(t_sl.rel(7, 'pending_edits', 'S1'), '42501:not allowed', 't06_loss_designation and the pending-edit key is refused');
rollback to savepoint sp_des;
select t_support.as_owner();

-- coverage ended (the substitute)
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rq1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rq1'), 1);
select t_sched.at('2040-01-07 10:00');
select t_sl.wipe_keys(); select t_sl.both_keys(9, 'S1', 'cA');
select t_support.eq(t_sl.kstate(9, 'cA'), 'pending_edits:live,roster:live', 't06_loss_coverage (setup) the substitute holds both keys under coverage');
select t_support.as_user(t_support.uid(7));
select public.revoke_coverage(t_support.id('rq1'), t_sched.ver('rq1'));
select t_support.as_owner();
select t_support.eq(t_sl.kstate(9, 'cA'), 'pending_edits:live,roster:authority_ended:zero', 't06_loss_coverage ending the coverage revokes the substitute''s roster key');
select t_support.eq(t_sl.rel(9, 'pending_edits', 'cA'), '42501:not allowed', 't06_loss_coverage and the pending-edit key is refused while there is no coverage');
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rq2', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rq2'), 1);
select t_sched.at('2040-01-07 10:00');
select t_support.eq(t_sl.rel(9, 'roster', 'cA'), '42501:not allowed', 't06_loss_coverage new coverage does not revive the roster key (a new issue is needed)');
select t_support.as_user(t_support.uid(9));
select t_support.succeeds($$select * from public.release_workspace_key('pending_edits', t_support.id('cA')::text)$$, 't06_loss_coverage the pending-edit key works again under the new coverage');
select t_support.as_user(t_support.uid(7));
select public.revoke_coverage(t_support.id('rq2'), t_sched.ver('rq2'));

-- retired staff link (Casey's supervisor key on S3, through the designation)
savepoint sp_link;
select t_sl.wipe_keys(); select t_sl.both_keys(7, 'S3');
select t_support.as_user(t_support.uid(1));
select public.admin_retire_staff_link(t_support.id('link7'), 'employment_ended');
select t_support.as_owner();
select t_support.eq(t_sl.kstate(7, 'S3'), 'pending_edits:live,roster:authority_ended:zero', 't06_loss_link retiring the staff link revokes the roster key it carried');
rollback to savepoint sp_link;
select t_support.as_owner();

-- shift cancelled alone ends no standing of a session's supervisor: nothing is revoked that still has the work
savepoint sp_shift;
select t_sl.wipe_keys(); select t_sl.both_keys(10, 'S1', 'cC');
select t_support.as_user(t_support.uid(12));
select public.cancel_shift(t_support.id('sh1'));
select t_support.as_owner();
select t_support.eq(t_sl.kstate(10, 'cC'), 'pending_edits:live,roster:live', 't06_loss_scope (control) a change that leaves the holder her work leaves her keys alone');
rollback to savepoint sp_shift;
select t_support.as_owner();

-- an ORM update of every column of auth.users does nothing, and a failure inside the trigger never fails the update
select t_sl.wipe_keys(); select t_sl.both_keys(10, 'S1', 'cC');
update auth.users set email = email, banned_until = banned_until, email_confirmed_at = email_confirmed_at where id = t_support.uid(10);
select t_support.eq(t_sl.kstate(10, 'cC'), 'pending_edits:live,roster:live', 't06_authusers an update that changes neither watched column does nothing');
alter table public.workspace_keys rename to wk_renamed;   -- every revalidation reads it first: the trigger function fails
select t_support.succeeds($$update auth.users set banned_until = '2041-01-01' where id = t_support.uid(10)$$, 't06_authusers a failure inside the trigger does not fail the auth update');
alter table public.wk_renamed rename to workspace_keys;
update auth.users set banned_until = null where id = t_support.uid(10);
select t_support.eq((select count(*) from public.audit_events where action = 'handoff_invalidation_failed' and outcome = 'failed'
  and subject_kind = 'account' and subject_id = t_support.uid(10) and scope = '{}'::jsonb and actor_account_id is null), 1::bigint,
  't06_authusers the swallowed failure is recorded: one audit row, fixed action, outcome failed, the account id only (no error text)');
alter table public.workspace_keys rename to wk_renamed; alter table public.audit_events rename to ae_renamed;
select t_support.succeeds($$update auth.users set banned_until = '2042-01-01' where id = t_support.uid(10)$$, 't06_authusers if the audit row cannot be written either, the auth update still succeeds');
alter table public.wk_renamed rename to workspace_keys; alter table public.ae_renamed rename to audit_events;
update auth.users set banned_until = null where id = t_support.uid(10);

-- ---- S5: designation expiry by time: nothing fires; the live check refuses; the scheduled run revokes ---------------------------
select t_sl.wipe_keys();
select t_sl.both_keys(7, 'S3');
select t_support.as_owner();
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = '2040-01-07 10:05:00-05' where id = t_support.id('des7');
alter table public.staff_roles enable trigger user;
select t_sl.advance(300);
select t_support.eq(t_sl.kstate(7, 'S3'), 'pending_edits:live,roster:live', 't06_expiry (setup) the end date fired nothing: both rows still read live');
select t_support.eq(t_sl.rel(7, 'roster', 'S3'), '42501:not allowed', 't06_expiry the live check refuses the roster key at the end date');
select t_support.eq(t_sl.rel(7, 'pending_edits', 'S3'), '42501:not allowed', 't06_expiry and the pending-edit key');
select t_support.as_owner();
select t_support.eq(t_sl.kstate(7, 'S3'), 'pending_edits:live,roster:live', 't06_expiry the roster row is still not revoked: it is revoked at the next scheduled run');
select t_support.as_service();
select public.revoke_invalid_handoffs();
select t_support.as_owner();
select t_support.eq(t_sl.kstate(7, 'S3'), 'pending_edits:live,roster:authority_ended:zero', 't06_expiry revoke_invalid_handoffs revokes and zeroes the roster key');
select t_sl.advance(-300);
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = null where id = t_support.id('des7');
alter table public.staff_roles enable trigger user;

select t_sl.wipe_keys(); select t_sl.both_keys(7, 'S3');
select t_support.as_owner();
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = '2040-01-07 10:05:00-05' where id = t_support.id('des7');
alter table public.staff_roles enable trigger user;
select t_sl.advance(300);
select t_support.as_service();
select * from public.purge_short_lived();
select t_support.as_owner();
select t_support.eq(t_sl.kstate(7, 'S3'), 'pending_edits:live,roster:authority_ended:zero', 't06_expiry purge_short_lived revokes the roster key too');
select t_sl.advance(-300);
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = null where id = t_support.id('des7');
alter table public.staff_roles enable trigger user;

-- ---- S6: the guards a reviewer could remove unnoticed ---------------------------------------------------------------------------
select t_support.as_owner();
select t_sl.wipe_keys();
select t_sl.both_keys(5, 'S1', 'cA'); select t_sl.both_keys(10, 'S1', 'cC');
select t_support.as_user(t_support.uid(10));
select t_support.eq(public.revoke_workspace_keys('sign_out'), 1::integer, 't06_revoke_filter a sign-out revokes exactly the caller''s own roster key');
select t_support.as_owner();
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:live', 't06_revoke_filter and another account''s keys are untouched (the account filter)');
select t_support.as_user(t_support.uid(10));
select t_support.eq(public.revoke_workspace_keys('sign_out', 'pending_edits', t_support.id('cA')::text), 0::integer, 't06_revoke_filter nor can she name another account''s work and kind');
select t_support.as_owner();
select t_support.eq(t_sl.kstate(5, 'cA'), 'pending_edits:live,roster:live', 't06_revoke_filter still untouched');

-- the 100-key cap (99 live rows from the owner, then the 100th is allowed and the 101st refused)
select t_sl.wipe_keys();
alter table public.workspace_keys drop constraint workspace_keys_class_id_fkey;   -- (filler rows have no real class; rolled back with the file)
insert into public.workspace_keys (account_id, kind, work_id, session_id, class_id, key_material, original_at, created_at, expires_at)
  select t_support.uid(5), 'roster', g.id::text, t_support.id('S1'), g.id, decode(repeat('11', 32), 'hex'), app_private.clock(), app_private.clock(), app_private.clock() + interval '8 hours'
  from (select gen_random_uuid() as id from generate_series(1, 99)) g;
select t_support.as_user(t_support.uid(5));
select t_support.succeeds($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cA'))$$, 't06_cap the 100th live key of an account is issued');
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cB'))$$, '54000', 't06_cap the 101st live key is refused', 'limit');
select t_support.as_owner();
select t_sl.wipe_keys();

-- third party in cancel_handoff
select t_sl.send('tp', 5, 7, array['cA']);
select t_support.as_user(t_support.uid(15));
select t_support.denies($$select public.cancel_handoff(t_support.id('h_tp'))$$, '42501', 't06_cancel_party an account that is neither sender nor recipient cannot cancel', 'not allowed');
select t_support.as_user(t_support.uid(10));
select t_support.denies($$select public.cancel_handoff(t_support.id('h_tp'))$$, '42501', 't06_cancel_party not even another instructor of the same session', 'not allowed');
select t_support.as_owner();
select t_support.eq(t_sl.state('tp'), 'open keys=1 blobs=1', 't06_cancel_party the handoff is still open, with its key and ciphertext');
select t_support.as_user(t_support.uid(7));
select t_support.succeeds($$select public.cancel_handoff(t_support.id('h_tp'))$$, 't06_cancel_party (control) its recipient can');

-- live authority at each step, with the triggers switched off so that only the RPC's own check can refuse
-- sender at claim
select t_sl.send('sc', 5, 7, array['cA']);
-- sender at store (key issued, content not yet stored) and at issue (prepared only)
select t_support.as_user(t_support.uid(5));
select h.handoff_id as hs, h.ref as rs from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cB')], t_support.uid(7)) h \gset
select public.issue_handoff_key(:'hs');
select h.handoff_id as hi from public.prepare_handoff(t_support.id('S1'), array[t_support.id('cB')], t_support.uid(7)) h \gset
select t_support.as_owner();
alter table public.session_instructors disable trigger handoffs_invalidate;
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_owner();
alter table public.session_instructors enable trigger handoffs_invalidate;
select t_support.eq(t_sl.state('sc'), 'open keys=1 blobs=1', 't06_sender_live (setup) no trigger ran: the sender is unlinked and the handoffs still read open');
select t_support.eq(t_sl.claim_msg(7, 'sc'), '42501:not allowed', 't06_sender_live claim: the sender''s lost authority refuses the claim');
select t_support.as_user(t_support.uid(5));
select t_support.denies(format('select public.store_handoff_content(%L, ''\x0102'')', :'hs'), '42501', 't06_sender_live store: the sender''s lost authority refuses the content', 'not allowed');
select t_support.denies(format('select public.issue_handoff_key(%L)', :'hi'), '42501', 't06_sender_live issue: the sender''s lost authority refuses the key', 'not allowed');
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select t_support.as_user(t_support.uid(5));
select t_support.succeeds(format('select public.issue_handoff_key(%L)', :'hi'), 't06_sender_live issue (control): with the link back the same call succeeds');
select t_support.succeeds(format('select public.store_handoff_content(%L, ''\x0102'')', :'hs'), 't06_sender_live store (control): and so does the store');
select t_support.as_owner();
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('sc')) where false), 0::bigint, 't06_sender_live (control) the function is callable');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('sc'))), 1::bigint, 't06_sender_live claim (control): with the link back the claim succeeds');

-- recipient at read: claimed handoffs are not revalidated by the triggers, so this check stands alone
select t_sl.send('rd', 7, 5, array['cA']);
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.claim_handoff(t_sl.ref('rd'))), 1::bigint, 't06_recipient_live (setup) the recipient claimed it');
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'));
select t_support.as_user(t_support.uid(5));
select t_support.denies(format('select public.read_handoff_content(%L)', t_support.id('h_rd')), '42501', 't06_recipient_live read: the recipient whose authority ended cannot read the content', 'not allowed');
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(5));
select t_support.as_user(t_support.uid(5));
select t_support.succeeds(format('select public.read_handoff_content(%L)', t_support.id('h_rd')), 't06_recipient_live read (control): with the link back the same read succeeds');

-- the RPC refuses a second store and a second key by itself (not by a unique violation)
select t_sl.send('two', 5, 7, array['cA']);
select t_support.as_user(t_support.uid(5));
select t_support.denies(format('select public.store_handoff_content(%L, ''\x0102'')', t_support.id('h_two')), '42501', 't06_second_store a second store is refused with the uniform denial, not a constraint error', 'not allowed');
select t_support.denies(format('select public.issue_handoff_key(%L)', t_support.id('h_two')), '42501', 't06_second_key a second key is refused with the uniform denial, not a constraint error', 'not allowed');
select t_support.eq(t_sched.deny_msg(format('select public.issue_handoff_key(%L)', t_support.id('h_two'))), '42501:not allowed', 't06_second_key and reads exactly like every other denial');

-- the handoff expiry is capped by the known permission deadline in the RPC itself
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rq3', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rq3'), 1);
select t_sched.at('2040-01-07 12:20');
select t_sl.send('dl', 9, 7, array['cA']);
select t_support.as_owner();
select t_support.eq((select expires_at from public.handoffs where id = t_support.id('h_dl')), (select permission_deadline from public.handoffs where id = t_support.id('h_dl')),
  't06_deadline_rpc prepare caps the expiry at the permission deadline itself (not only the table check)');
select t_support.check((select expires_at < created_at + interval '15 minutes' from public.handoffs where id = t_support.id('h_dl')), 't06_deadline_rpc and that is earlier than 15 minutes');

-- ---- S3, unit side: clock_now moves inside a transaction, clock() does not --------------------------------------------------------
select t_sched.at('2040-01-07 10:00');
select t_support.as_owner();
-- frozen: clock_now() is clock(), a fixed instant; the freeze is owner-only
create temp table t_f as select app_private.clock() as c0;
select pg_sleep(0.05);
select t_support.check(app_private.clock_now() = (select c0 from t_f), 't06_freeze while frozen clock_now() is a fixed instant equal to clock()');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$update app_private.clock_freeze set frozen = false$$, '42501', 't06_freeze a signed-in account cannot lift the freeze', 'permission denied');
select t_support.as_service();
select t_support.denies($$update app_private.clock_freeze set frozen = false$$, '42501', 't06_freeze nor the service role', 'permission denied');
select t_support.as_owner();
select t_support.eq((select count(*) from pg_class c where c.oid = 'app_private.clock_freeze'::regclass and c.relrowsecurity and c.relforcerowsecurity and not exists (select 1 from aclexplode(coalesce(c.relacl, '{}')) a where a.grantee <> c.relowner)), 1::bigint, 't06_freeze the freeze table has forced RLS and no grant to anyone');
select t_sl.freeze(false);
create temp table t_c as select app_private.clock() as c0, app_private.clock_now() as n0;
select pg_sleep(0.05);
select t_support.check(app_private.clock() = (select c0 from t_c) and app_private.clock_now() > (select n0 from t_c) + interval '40 milliseconds',
  't06_clock_now clock_now() moves while a transaction runs, clock() stays at the transaction start');
select t_sl.advance(1000);
select t_support.check(app_private.clock_now() > clock_timestamp() + interval '1 year' and app_private.clock_now() - app_private.clock() < interval '5 seconds',
  't06_clock_now clock_now() carries the same test offset as clock() (it differs from it only by the time the transaction has run)');
select t_sl.advance(-1000);
select t_sl.freeze(true);
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select app_private.clock_now()$$, '42501', 't06_clock_now a signed-in account cannot call it', 'permission denied');
select t_support.as_owner();

\o
select 't06_60 done';
rollback;
