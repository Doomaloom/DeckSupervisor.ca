-- t05_50 live authority (M5-5): the stricter rules of the new system. A grant is honoured only while
-- unexpired, unrevoked AND its holder currently holds the work through the schedule predicates,
-- checked at every use: coverage ended, unlink, reassignment, session archived, account banned or
-- unconfirmed, creator without authority. Reinstating never revives what was invalidated. A token
-- alone opens nothing. Uniform denials. Tokens are stored hashed and never reach audit rows.
-- Fixture: fixtures/schedule_world.sql and fixtures/results_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();

-- Sam covers Jo's duty on Saturday 2040-01-07 (offered by Jo the evening before, accepted by Sam).
select t_sched.at('2040-01-06 20:00');
select t_res.act('7');
insert into t_support.ids select 'cov1', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_res.act('9');
select public.accept_coverage(t_support.id('cov1'), 1);
-- Registry (supervisor Casey), one grant for Jo (A1: class A, swimmers 1 and 2) and one for Dana (B1).
select t_res.act('postgres');
select t_sched.at('2040-01-07 09:30');
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_res.act('service');
select t_res.mint(1,'A1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_res.mint(2,'B1',jsonb_build_array(t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_support.check(t_res.st(t_res.op(1),'audit-upload-A1')='accepted' and t_res.read('A1') is not null,'t05_live the grant of a linked holder works');

-- ---- unlink, then relink the very same account: the grant does not come back -----------------------
select t_res.act('postgres');
savepoint s_unlink;
select t_res.act('2');
select public.unlink_session_instructor(t_res.sid(), t_res.ins(1));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_unlink after unlinking Jo the upload is refused');
select t_res.refused($q$select t_res.read('A1')$q$,'t05_unlink and the snapshot is refused');
select t_res.act('2');
select public.link_session_instructor(t_res.sid(), t_res.ins(1), t_support.uid(5));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_unlink relinking the same account does not revive the grant');
select t_res.refused($q$select t_res.read('A1')$q$,'t05_unlink nor the read side');
select t_res.act('postgres');
select t_support.eq((select revoke_reason from public.result_grants where id = t_res.grant_of('A1')), 'instructor_changed', 't05_unlink the grant is marked revoked for good');
select t_support.eq((select revoke_reason from public.result_grants where id = t_res.grant_of('B1')) is null, true, 't05_unlink and Dana''s grant is untouched');
rollback to savepoint s_unlink;

-- ---- class reassigned away and back -------------------------------------------------------------------
select t_res.act('postgres');
savepoint s_move;
select t_res.act('2');
select count(*) from public.replace_classes(t_res.sid(), t_res.classes_json('{}', 'A', t_res.ins(2)), t_sched.rev(t_res.sid()));
select count(*) from public.replace_classes(t_res.sid(), t_res.classes_json('{}', 'A', t_res.ins(1)), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_move putting the class back to Jo does not revive the grant');
select t_res.act('postgres');
select t_support.eq((select revoke_reason from public.result_grants where id = t_res.grant_of('A1')), 'class_changed', 't05_move reason class_changed');
rollback to savepoint s_move;

-- ---- archived session ---------------------------------------------------------------------------------
select t_res.act('postgres');
savepoint s_archive;
select t_res.act('2');
select public.archive_session(t_res.sid());
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_archive an archived session refuses the device upload (even a duplicate receipt)');
select t_res.refused($q$select t_res.read('A1')$q$,'t05_archive and the device snapshot');
select t_res.fails($q$select t_res.mint(1,'A9',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))$q$,'t05_archive no grant is minted on an archived session','55000');
select t_res.act('7');
select t_res.refused($q$select t_res.snap()$q$,'t05_archive the linked instructor no longer reads the session');
select t_res.refused($q$select t_res.ap(t_res.op(1))$q$,'t05_archive nor writes it');
select t_res.act('2');
select t_support.check(jsonb_array_length(t_res.snap()->'records') >= 1,'t05_archive the supervisor can still read the results');
select t_res.fails($q$select t_res.ap(t_res.op(300,1))$q$,'t05_archive but not write them','55000');
select t_res.fails($q$select t_res.put('[]')$q$,'t05_archive nor change the registry','55000');
rollback to savepoint s_archive;

-- ---- banned and unconfirmed accounts (a suspension: the live check follows the account) ---------------
select t_res.act('postgres');
update auth.users set banned_until = '2099-01-01' where id = t_support.uid(5);
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_ban a banned holder: the device upload is refused');
select t_res.refused($q$select t_res.read('A1')$q$,'t05_ban and the snapshot');
select t_res.act('7');
select t_res.refused($q$select t_res.snap()$q$,'t05_ban and the website');
select t_res.act('postgres');
update auth.users set banned_until = null where id = t_support.uid(5);
select t_res.act('service');
select t_support.check(t_res.st(t_res.op(1),'audit-upload-A1')='already_accepted','t05_ban a lifted ban ends the suspension (an unlink would not have): the grant works again');
select t_res.act('postgres');
update auth.users set email_confirmed_at = null where id = t_support.uid(5);
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_unconfirmed an unconfirmed holder is refused');
select t_res.refused($q$select t_res.read('A1')$q$,'t05_unconfirmed and cannot read');
select t_res.act('postgres');
update auth.users set email_confirmed_at = now() where id = t_support.uid(5);
-- the creator (Casey) banned: the grant minted by him is refused too
update auth.users set banned_until = '2099-01-01' where id = t_support.uid(7);
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_ban a grant whose supervisor-creator is banned is refused');
select t_res.act('postgres');
update auth.users set banned_until = null where id = t_support.uid(7);

-- ---- expiry at the exact instant, and the clock ----------------------------------------------------------
select t_support.check((select app_private.result_grant_live(g, g.expires_at - interval '1 microsecond') from public.result_grants g where g.id = t_res.grant_of('A1')),'t05_expiry one microsecond before the expiry the grant is live');
select t_support.check(not (select app_private.result_grant_live(g, g.expires_at) from public.result_grants g where g.id = t_res.grant_of('A1')),'t05_expiry at the expiry instant it is not (exclusive)');
select t_support.check((select g.expires_at - g.created_at = interval '30 days' and g.read_expires_at - g.created_at = interval '12 hours' from public.result_grants g where g.id = t_res.grant_of('A1')),'t05_expiry upload 30 days and read 12 hours from the minting instant (clock())');
select t_res.act('postgres');
select t_sched.at('2040-01-07 21:31');
select t_res.act('service');
select t_res.refused($q$select t_res.read('A1')$q$,'t05_expiry the read token is dead exactly 12 hours after minting');
select t_support.check(t_res.st(t_res.op(1),'audit-upload-A1')='already_accepted','t05_expiry while the upload token lives on');
select t_res.act('postgres');
select t_sched.at('2040-01-07 09:30');

-- ---- rows of a grant are immutable; a revoked grant is final ------------------------------------------
select t_res.act('postgres');
select t_support.denies($q$update public.result_grants set expires_at = expires_at + interval '1 day'$q$,'42501','t05_immutable an expiry cannot be extended','never changes');
select t_support.denies($q$update public.result_grants set class_ids = class_ids || t_support.id('cB')$q$,'42501','t05_immutable nor the classes widened','never changes');
select t_res.act('2');
select public.result_admin(t_res.sid(),'revoke',jsonb_build_object('id',t_res.grant_of('A1')));
select t_res.act('postgres');
select t_support.denies($q$update public.result_grants set revoked = false, revoked_at = null, revoke_reason = null$q$,'42501','t05_immutable a revoked grant is never reinstated','never reinstated');
select t_support.check((select revoke_reason from public.result_grants where id = t_res.grant_of('A1')) = 'supervisor','t05_immutable the revocation names its reason');
select t_support.eq((select count(*) from public.audit_events where action = 'result_grant_revoked' and subject_id = t_res.grant_of('A1')), 1::bigint, 't05_immutable and is audited once');
select t_res.act('2');
select public.result_admin(t_res.sid(),'revoke',jsonb_build_object('id',t_res.grant_of('A1')));
select t_res.act('postgres');
select t_support.eq((select count(*) from public.audit_events where action = 'result_grant_revoked' and subject_id = t_res.grant_of('A1')), 1::bigint, 't05_immutable revoking twice is a no-op, not a second audit row');
select t_support.denies($q$delete from public.result_grants$q$,'42501','t05_immutable grants are never deleted','never deleted');
select t_support.denies($q$truncate public.result_operations$q$,'42501','t05_immutable receipts cannot be truncated','truncated');
select t_support.denies($q$update public.result_operations set receipt = '{}'$q$,'42501','t05_immutable receipts are append-only','append-only');
select t_support.denies($q$update public.result_history set record = '{}'$q$,'42501','t05_immutable history is append-only','append-only');

-- ---- coverage: a grant that rests on accepted coverage ----------------------------------------------------
-- Sam's coverage of Jo's duty (cov1) is in force on Saturday 2040-01-07 from 08:30 to 12:30. The
-- coverage-based grant works inside that window; when the coverage ends it stops; a second coverage
-- does not bring it back. (Mint is by the supervisor, naming Sam as the holder.)
select t_res.act('postgres');
select t_sched.at('2040-01-06 21:00');
select t_res.act('service');
select t_res.fails($q$select t_res.mint(1,'C0',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),jsonb_build_object('holderId',t_support.uid(9)))$q$,'t05_cover coverage whose window has not started cannot carry a grant','Invalid class binding');
select t_res.act('postgres');
select t_sched.at('2040-01-07 09:30');
select t_res.act('service');
select t_res.mint(1,'C1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),jsonb_build_object('holderId',t_support.uid(9)));
select t_support.check(t_res.st(t_res.op(400,1),'audit-upload-C1')='accepted' and t_res.read('C1') is not null,'t05_cover inside the window the coverage-based grant works');
select t_res.refused($q$select t_res.ap(t_res.op(401,0,1,2),'audit-upload-C1')$q$,'t05_cover and only for the swimmers it names (swimmer 2 was not in this grant)');
select t_res.act('postgres');
select t_support.check((select coverage_request_id = t_support.id('cov1') and holder_account_id = t_support.uid(9) from public.result_grants where id = t_res.grant_of('C1')),'t05_cover the grant records the holder and the coverage request it rests on');
select t_res.act('9');
select t_support.check(t_res.st(t_res.op(402,2))='accepted','t05_cover Sam also writes through the website while covering');
select t_res.act('12');
select t_res.refused($q$select t_res.snap()$q$,'t05_cover an overseeing programmer has no results access (supervisor tools only)');
select t_res.act('postgres');

savepoint s_cov_revoked;
select t_res.act('2');
select public.revoke_coverage(t_support.id('cov1'), 2);
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(400,1),'audit-upload-C1')$q$,'t05_cover coverage ended (revoked): the device upload is refused');
select t_res.refused($q$select t_res.read('C1')$q$,'t05_cover and the snapshot');
select t_res.act('9');
select t_res.refused($q$select t_res.ap(t_res.op(403,2))$q$,'t05_cover and Sam''s website write');
select t_res.act('2');
insert into t_support.ids select 'cov2', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_res.act('9');
select public.accept_coverage(t_support.id('cov2'), 1);
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(400,1),'audit-upload-C1')$q$,'t05_cover a second coverage of the same work does not revive the old grant');
select t_res.mint(1,'C2',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),jsonb_build_object('holderId',t_support.uid(9)));
select t_support.check(t_res.st(t_res.op(400,1),'audit-upload-C2')='already_accepted','t05_cover a new grant under the new coverage does work');
select t_res.act('postgres');
select t_support.eq((select revoke_reason from public.result_grants where id = t_res.grant_of('C1')), 'coverage_ended', 't05_cover the old grant is revoked for good, reason coverage_ended');
rollback to savepoint s_cov_revoked;

savepoint s_cov_window;
select t_res.act('postgres');
select t_sched.at('2040-01-07 12:29');
select t_res.act('service');
select t_support.check(t_res.st(t_res.op(400,1),'audit-upload-C1')='already_accepted','t05_cover a minute before the window closes (shift end + 30 minutes) it still works');
select t_res.act('postgres');
select t_sched.at('2040-01-07 12:31');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(400,1),'audit-upload-C1')$q$,'t05_cover after the window the device upload is refused with no row changed');
select t_res.refused($q$select t_res.read('C1')$q$,'t05_cover and the snapshot');
select t_res.act('postgres');
select t_support.eq((select status from public.coverage_requests where id = t_support.id('cov1')), 'accepted', 't05_cover the request row still reads accepted: only the predicates are authoritative');
rollback to savepoint s_cov_window;

savepoint s_cov_unlink;
select t_res.act('2');
select public.unlink_session_instructor(t_res.sid(), t_res.ins(1));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(400,1),'audit-upload-C1')$q$,'t05_cover the duty''s holder unlinked: the substitute''s grant ends with the coverage');
rollback to savepoint s_cov_unlink;

-- ---- creator authority ---------------------------------------------------------------------------------------------
-- A1 was minted by Casey, who is not its holder. When the programmer replaces the session's
-- supervisor the grant is refused (live check and trigger), and putting Casey back does not revive it.
select t_res.act('postgres');
savepoint s_creator;
select t_res.act('12');
select public.assign_session_supervisor(t_res.sid(), t_support.id('des4'), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_creator the creator lost the session: the grant he minted is refused');
select t_res.act('12');
select public.assign_session_supervisor(t_res.sid(), t_support.id('des7'), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'t05_creator putting him back does not revive it');
select t_res.refused($q$select t_res.ap(t_res.op(4,0,2,3),'audit-upload-B1')$q$,'t05_creator and every other grant the replaced supervisor minted ends the same way');
rollback to savepoint s_creator;

-- ---- a token alone opens nothing ------------------------------------------------------------------------------------
select t_res.act('service');
select t_res.refused($q$select public.result_snapshot(null,null,null)$q$,'t05_token the server client without a token has no ambient read');
select t_res.refused($q$select public.result_apply(t_res.sid(),t_res.op(1),null)$q$,'t05_token nor write');
select t_res.refused($q$select public.result_apply(null,t_res.op(1),'audit-upload-A1')$q$,'t05_token a device call must name the session of the grant (null is refused)');
select t_res.refused($q$select public.result_apply(t_res.other_sid(),t_res.op(1),'audit-upload-A1')$q$,'t05_token and the right one');
select t_res.act('service');
select t_res.mint(1,'T1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_res.refused($q$select public.result_apply(t_res.sid(),t_res.op(212,0,2,1),'audit-upload-T1')$q$,'t05_token a class outside the grant is refused even with an enrollment inside it');
select t_res.act('7');
select t_res.refused($q$select public.result_apply(t_res.sid(),t_res.op(1,2),'audit-upload-T1')$q$,'t05_token a signed-in holder presenting his own valid token is refused: tokens are for the server client only');
select t_res.act('anon');
select t_res.denied($q$select public.result_apply(t_res.sid(),t_res.op(1),'audit-upload-A1')$q$,'t05_token anonymous has no EXECUTE');
select t_res.act('service');
select t_res.refused($q$select public.result_apply(t_res.sid(),t_res.op(1,0,1,1,'2026-10-05','{"kind":"outcome","recordId":"outcome:90000000-0000-0000-0000-0000000000a1","payload":{"pass":true}}'),'audit-upload-A1')$q$,'t05_token a valid token cannot write an outcome');

-- ---- uniform denials: unknown and forbidden read alike ------------------------------------------------------------------
select t_res.act('service');
create temp table t05_deny(label text, msg text);
grant all on t05_deny to public;
insert into t05_deny values
 ('unknown token', t_sched.deny_msg($q$select public.result_apply(t_res.sid(),t_res.op(1),'no-such-token')$q$)),
 ('token of A1 on the wrong session', t_sched.deny_msg($q$select public.result_apply(t_res.other_sid(),t_res.op(1),'audit-upload-A1')$q$)),
 ('read token used to write', t_sched.deny_msg($q$select public.result_apply(t_res.sid(),t_res.op(1),'audit-read-A1')$q$)),
 ('upload token used to read', t_sched.deny_msg($q$select public.result_snapshot(null,null,'audit-upload-A1')$q$)),
 ('class outside the grant', t_sched.deny_msg($q$select public.result_apply(t_res.sid(),t_res.op(4,0,2,3),'audit-upload-A1')$q$)),
 ('random class id', t_sched.deny_msg($q$select public.result_apply(t_res.sid(),t_res.op(1)||'{"classId":"99999999-9999-9999-9999-999999999999"}','audit-upload-A1')$q$)),
 ('garbage class id', t_sched.deny_msg($q$select public.result_apply(t_res.sid(),t_res.op(1)||'{"classId":"DO-NOT-PERSIST"}','audit-upload-A1')$q$)),
 ('mint: unknown session', t_sched.deny_msg($q$select public.result_mint('99999999-9999-9999-9999-999999999999',t_support.uid(7),'{}')$q$)),
 ('mint: a session the creator has no authority in', t_sched.deny_msg($q$select public.result_mint(t_res.other_sid(),t_support.uid(7),'{}')$q$)),
 ('mint: an instructor that is not the holder', t_sched.deny_msg($q$select t_res.mint(1,'Z1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{}','8')$q$));
select t_res.act('7');
insert into t05_deny values
 ('website: unknown session snapshot', t_sched.deny_msg($q$select public.result_snapshot('99999999-9999-9999-9999-999999999999')$q$)),
 ('website: forbidden session snapshot', t_sched.deny_msg($q$select public.result_snapshot(t_res.other_sid())$q$)),
 ('website: unknown session registry', t_sched.deny_msg($q$select public.result_registry('99999999-9999-9999-9999-999999999999')$q$)),
 ('website: forbidden session registry', t_sched.deny_msg($q$select public.result_registry(t_res.sibling_sid())$q$)),
 ('website: unknown session apply', t_sched.deny_msg($q$select public.result_apply('99999999-9999-9999-9999-999999999999',t_res.op(1))$q$)),
 ('website: class of another instructor', t_sched.deny_msg($q$select public.result_apply(t_res.sid(),t_res.op(4,0,2,3))$q$)),
 ('website: unknown session admin', t_sched.deny_msg($q$select public.result_admin('99999999-9999-9999-9999-999999999999','grants')$q$)),
 ('website: forbidden admin (instructor)', t_sched.deny_msg($q$select public.result_admin(t_res.sid(),'grants')$q$)),
 ('website: unknown admin action as instructor', t_sched.deny_msg($q$select public.result_admin(t_res.sid(),'purge')$q$));
select t_res.act('postgres');
select t_support.eq((select count(distinct msg) from t05_deny), 1::bigint, 't05_uniform every one of ' || (select count(*) from t05_deny) || ' refusals of authority is identical (no existence oracle)');
select t_support.eq((select min(msg) from t05_deny), '42501:not allowed', 't05_uniform and reads 42501 not allowed');

-- ---- who may mint ----------------------------------------------------------------------------------------------------------
select t_res.act('service');
select t_support.check((select array_agg(k order by k) = array['expiresAt','id'] from jsonb_object_keys(t_res.mint(1,'J1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{}','7')) k),'t05_mint the holder mints for his own entry (an instructor may share his own classes)');
select t_res.fails($q$select t_res.mint(1,'J2',jsonb_build_array(t_res.course(1,1,'[]'::jsonb)),'{"surprise":1}')$q$,'t05_mint a body key outside the allow-list is refused','Invalid binding');
select t_res.fails($q$select t_res.mint(1,'J2',(select jsonb_agg(t_res.course(1,1,'[]'::jsonb)) from generate_series(1,51)))$q$,'t05_mint at most 50 courses','Invalid binding');
select t_res.fails($q$select public.result_mint(t_res.sid(),t_support.uid(7),jsonb_build_object('sessionId',t_res.other_sid(),'datasetId',t_res.ds(),'instructorId',t_res.ins(1),'uploadHash',repeat('a',64),'readHash',repeat('b',64),'courses',jsonb_build_array(t_res.course(1,1,'[]'::jsonb))))$q$,'t05_mint a body naming another session is refused','Invalid binding');
select t_res.fails($q$select t_res.mint(1,'J2',jsonb_build_array(t_res.course(1,1,'[]'::jsonb)),jsonb_build_object('holderId',t_support.uid(10)))$q$,'t05_mint a named holder with no coverage in force on the class is refused','Invalid class binding');
select t_res.act('postgres');
select t_support.check((select count(*) = 1 from public.audit_events where action = 'result_grant_minted' and subject_id = (select id from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-J1','UTF8')),'hex'))),'t05_mint minting is audited');

-- ---- tokens are stored hashed and never reach any audit row -------------------------------------------------------------
select t_support.check(not exists (select 1 from public.result_grants g where g::text like '%audit-upload-%' or g::text like '%audit-read-%'),'t05_hash no raw token in the grants table');
select t_support.check(not exists (select 1 from public.audit_events a where a::text like '%audit-upload-%' or a::text like '%audit-read-%' or a::text ~ '[a-f0-9]{64}'),'t05_hash no token and no token hash in any audit row');
select t_support.check(not exists (select 1 from public.result_operations o where o::text like '%audit-%'),'t05_hash nor in the receipts');
select t_support.check(not exists (select 1 from public.audit_events where action like 'result%' and (scope - 'session_id') <> '{}'::jsonb),'t05_hash audit rows of this block carry a session id and nothing else');
select t_support.check((select count(distinct action) from public.audit_events where action like 'result%') >= 3,'t05_hash and the block''s actions were audited (registry, mint, revoke)');

-- ---- receipts: unique per session, one application per operation id -------------------------------------------------
select t_res.act('service');
select t_res.mint(1,'A2',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_support.check(t_res.st(t_res.op(500,3),'audit-upload-A2')='accepted' and t_res.st(t_res.op(500,3),'audit-upload-J1')='already_accepted' and t_res.st(t_res.op(500,3),'audit-upload-A2')='already_accepted','t05_receipt two devices with the same operation id: applied once, the others get already_accepted');
select t_res.act('postgres');
select t_support.eq((select count(*) from public.result_history where record_id = t_res.arec(1) and revision = 4), 1::bigint, 't05_receipt one history row for that operation');
select t_support.eq((select count(*) from public.result_operations where operation_id = '7a000000-0000-0000-0000-000000000500'), 1::bigint, 't05_receipt one receipt row');
select t_support.denies($q$insert into public.result_operations (session_id, operation_id, operation_hash, operation, receipt, class_id) values (t_res.sid(),'7a000000-0000-0000-0000-000000000500',repeat('a',64),null,'{}',t_res.cls(1))$q$,'23505','t05_receipt the table itself refuses a second receipt for the session and operation id');
select t_res.act('service');
select t_support.check(t_res.st(t_res.op(501,1),'audit-upload-A2')='pending_review' and t_res.st(t_res.op(501,1),'audit-upload-A2')='pending_review','t05_receipt a stale revision from a device records one conflict and stays pending_review');
select t_res.act('postgres');
select t_support.eq((select count(*) from public.result_conflicts where operation->>'operationId' = '7a000000-0000-0000-0000-000000000501'), 1::bigint, 't05_receipt exactly one conflict row');
select t_support.eq((select revision from public.result_records where record_id = t_res.arec(1)), 4, 't05_receipt the record is untouched by the stale operation');
-- the same operation id in another session is a different receipt
select t_res.act('2');
select public.result_registry(t_res.sibling_sid(), jsonb_build_object('schemaVersion',1,'sessionId',t_res.sibling_sid(),'datasetId','decksupervisor:80000000-0000-0000-0000-0000000000b3','courses',jsonb_build_array(jsonb_build_object('sourceId',t_res.csid(93),'classId',t_support.id('cX'),'instructorId',t_support.id('si_kim'),'lessonDates',jsonb_build_array('2026-10-05'),'swimmers',jsonb_build_array(jsonb_build_object('sourceId',t_res.ssid(93),'enrollmentId',t_res.enr(9),'matchKey',repeat('9',64)))))));
select t_support.check(public.result_apply(t_res.sibling_sid(), t_res.op(500,0,1,1)||jsonb_build_object('sessionId',t_res.sibling_sid(),'datasetId','decksupervisor:80000000-0000-0000-0000-0000000000b3','classId',t_support.id('cX'),'enrollmentId',t_res.enr(9),'recordId',t_res.arec(9)),null)->>'status'='accepted','t05_receipt the same operation id in another session is its own operation');
select t_res.act('postgres');

-- ---- a transient failure is never turned into a durable rejection ---------------------------------------------------
select t_res.act('postgres');
create function t_res.boom() returns trigger language plpgsql as $$ begin raise exception 'injected' using errcode = '40001'; end $$;
create trigger t_boom before insert on public.result_history for each row execute function t_res.boom();
select t_res.act('7');
select t_support.denies($q$select t_res.ap(t_res.op(600, t_res.rev(t_res.arec(1))))$q$,'40001','t05_transient a serialization failure inside an apply is raised to the caller (it can retry), not stored as a rejection','injected');
select t_res.act('postgres');
select t_support.eq((select count(*) from public.result_operations where operation_id = '7a000000-0000-0000-0000-000000000600'), 0::bigint, 't05_transient and no receipt was written');
drop trigger t_boom on public.result_history;

-- ---- a new system starts empty ----------------------------------------------------------------------------------------------------
rollback;
\o /dev/null
begin;
select t_support.eq((select count(*) from public.result_grants) + (select count(*) from public.result_operations) + (select count(*) from public.result_records) + (select count(*) from public.result_history) + (select count(*) from public.result_conflicts) + (select count(*) from public.result_datasets) + (select count(*) from public.result_courses), 0::bigint, 't05_empty a fresh build holds no grant, receipt, record, conflict or registry (nothing old is carried over)');
select t_support.eq((select count(*) from public.result_curriculum), 716::bigint, 't05_empty the only rows are the 716 frozen curriculum criteria');
rollback;
