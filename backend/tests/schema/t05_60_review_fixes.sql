-- t05_60 review round (M5-5): creator authority through coverage is bound to its request; automatic
-- revocations are audited; growth bounds (stored rejections, history, conflicts, field and body sizes);
-- source ids are tokens, never names or phone numbers; uniform denials of the last two oracles; the
-- archived-session read-only rule; the 1000-grant cap.
-- Fixture: fixtures/schedule_world.sql and fixtures/results_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();

select t_sched.at('2040-01-06 20:00');
select t_res.act('2');
select public.materialise_shifts(t_support.id('S1'), array['2040-01-14'::date]);
insert into t_support.ids select 'd_casey2', d.id from public.duties d join public.shifts sh on sh.id = d.shift_id
  where d.designation_id = t_support.id('des7') and sh.starts_at > '2040-01-10';
-- Casey (the session's supervisor) hands his week-1 supervisor duty to Alex (account 4, a designated supervisor)
insert into t_support.ids select 'cov_a', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4));
select t_res.act('4');
select public.accept_coverage(t_support.id('cov_a'), 1);
select t_res.act('postgres');
select t_sched.at('2040-01-07 09:30');
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_res.act('4');
select t_support.check(public.result_admin(t_res.sid(),'classes') is not null,'t05_creatorcov Alex, covering the supervisor duty, has the supervisor tools inside the window');
select t_res.act('service');
select t_res.mint(1,'K1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{}','4');
select t_support.check(t_res.st(t_res.op(9101),'audit-upload-K1')='accepted','t05_creatorcov the grant a covering supervisor minted works inside his coverage');
select t_res.act('postgres');
select t_support.check((select creator_coverage_request_id = t_support.id('cov_a') and coverage_request_id is null and creator_id = t_support.uid(4) from public.result_grants where id = t_res.grant_of('K1')),'t05_creatorcov the grant records the coverage request the creator''s authority rests on');

-- (1) the reviewer's sequence: window ends (refused, not revoked), a LATER coverage of his must not revive it
savepoint s_revival;
select t_sched.at('2040-01-07 13:00');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(9102),'audit-upload-K1')$q$,'t05_creatorcov after the window the creator has no authority: the upload is refused');
select t_res.refused($q$select t_res.read('K1')$q$,'t05_creatorcov and the snapshot');
select t_res.act('postgres');
select t_support.check(not t_res.is_revoked('K1'),'t05_creatorcov nothing fired: the grant is refused by the live check, not revoked');
select t_sched.at('2040-01-13 20:00');
select t_res.act('2');
insert into t_support.ids select 'cov_b', id from public.offer_coverage(t_support.id('d_casey2'), t_support.uid(4));
select t_res.act('4');
select public.accept_coverage(t_support.id('cov_b'), 1);
select t_res.act('postgres');
select t_sched.at('2040-01-14 09:30');
select t_res.act('4');
select t_support.check(public.result_admin(t_res.sid(),'classes') is not null,'t05_creatorcov (Alex covers again, week 2: he has the supervisor tools again)');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(9103),'audit-upload-K1')$q$,'t05_creatorcov a LATER coverage of the creator does not revive the grant minted under the first');
select t_res.refused($q$select t_res.read('K1')$q$,'t05_creatorcov nor its snapshot');
rollback to savepoint s_revival;

-- (2) the request ends inside the window (revoked, cancelled): the trigger revokes for good and audits it
savepoint s_ended;
select t_res.act('2');
select public.revoke_coverage(t_support.id('cov_a'), 2);
select t_res.act('postgres');
select t_support.check(t_res.is_revoked('K1') and (select revoke_reason from public.result_grants where id = t_res.grant_of('K1')) = 'coverage_ended','t05_creatorcov the end of the creator''s coverage revokes the grant (coverage_ended)');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(9104),'audit-upload-K1')$q$,'t05_creatorcov and the upload is refused');
rollback to savepoint s_ended;

-- (3) the creator's designation expires inside the window: nothing fires, the live check refuses; a renewal
--     inside the same request works again (same authority), but never after the window
savepoint s_designation;
select t_res.act('postgres');
-- (the foundation refuses an UPDATE of effective_to: emulate an end date by setting it without the guard)
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = '2040-01-07 10:00:00-05' where id = t_support.id('des4');
alter table public.staff_roles enable trigger user;
select t_sched.at('2040-01-07 10:30');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(9105),'audit-upload-K1')$q$,'t05_creatorcov the creator''s designation expired: the live check refuses the grant');
select t_res.act('postgres');
select t_support.check(not t_res.is_revoked('K1'),'t05_creatorcov (no trigger fires on a designation: the grant is not revoked)');
select t_res.act('4');
select t_res.refused($q$select public.result_admin(t_res.sid(),'classes')$q$,'t05_creatorcov (and Alex has no supervisor tools either)');
select t_res.act('postgres');
select t_sched.at('2040-01-07 13:00');
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = null where id = t_support.id('des4');
alter table public.staff_roles enable trigger user;
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(9106),'audit-upload-K1')$q$,'t05_creatorcov a designation renewed after the window does not revive the grant minted under coverage');
select t_res.refused($q$select t_res.read('K1')$q$,'t05_creatorcov nor its snapshot');
rollback to savepoint s_designation;


-- ---- a substitute instructor's grant is not confused by another account's coverage of the same meetings -------------
-- (Alex covers Casey's supervisor duty on the very meetings Sam is about to cover as instructor)
select t_res.act('postgres');
select t_sched.at('2040-01-06 21:00');
select t_res.act('7');
insert into t_support.ids select 'cov_s', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_res.act('9');
select public.accept_coverage(t_support.id('cov_s'), 1);
select t_res.act('postgres');
select t_sched.at('2040-01-07 09:30');
select t_res.act('service');
select t_res.works($q$select t_res.mint(1,'S1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),jsonb_build_object('holderId',t_support.uid(9)))$q$,'t05_cover a substitute instructor can be minted a grant while another account covers the same meetings');
select t_res.act('postgres');
select t_support.check((select coverage_request_id = t_support.id('cov_s') and creator_coverage_request_id is null from public.result_grants where id = t_res.grant_of('S1')),'t05_cover a substitute instructor''s grant rests on HIS request even while another account covers the same meetings');
select t_res.act('service');
select t_support.check(t_res.st(t_res.op(9290,0,1,1,'2026-10-12'),'audit-upload-S1')='accepted','t05_cover and it works');
select t_res.act('postgres');

-- the creator's binding names HIS request, whatever other accounts cover the same meetings (twelve mints: a wrong pick is random)
select t_res.act('service');
select t_res.mint(1,'KX'||i,jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{}','4') from generate_series(1,12) i;
select t_res.act('postgres');
select t_support.check((select count(*) = 12 and bool_and(g.creator_coverage_request_id = t_support.id('cov_a')) from public.result_grants g
   where g.creator_id = t_support.uid(4) and g.upload_hash in (select encode(sha256(convert_to('audit-upload-KX'||i,'UTF8')),'hex') from generate_series(1,12) i)),'t05_creatorcov the grant binds the creator''s OWN supervisor request even when another account''s request covers the same meetings');

-- ---- automatic revocations are audited (ids only, the reason in the action word, no token or digest) ---------------
select t_res.act('service');
select t_res.mint(1,'A1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_res.act('postgres');
create function t_res.audit_ok(p_reason text, p_token text) returns boolean language sql security definer set search_path = pg_catalog as $$
  select count(*) = 1 and bool_and(e.subject_kind = 'result_grant' and e.outcome = 'allowed' and e.scope = jsonb_build_object('session_id', t_res.sid())
         and e.actor_account_id is not null
         and e.subject_id = t_res.grant_of(p_token)
         and row_to_json(e)::text !~ '[0-9a-f]{64}' and row_to_json(e)::text not like '%audit-upload%' and row_to_json(e)::text not like '%audit-read%')
    from public.audit_events e where e.action = 'result_grant_revoked_' || p_reason and e.subject_id = t_res.grant_of(p_token) $$;
select t_support.check(not exists (select 1 from public.audit_events where action like 'result_grant_revoked%'),'t05_auditrev nothing audited yet');

savepoint s_a1;
select t_res.act('2');
select public.unlink_session_instructor(t_res.sid(), t_res.ins(1));
select t_res.act('postgres');
select t_support.check(t_res.audit_ok('instructor_changed','A1'),'t05_auditrev unlinking the holder revokes the grant and writes one audit row with ids only (instructor_changed)');
rollback to savepoint s_a1;
savepoint s_a2;
select t_res.act('2');
select public.replace_classes(t_res.sid(), t_res.classes_json(array['A']));
select t_res.act('postgres');
select t_support.check(t_res.audit_ok('class_changed','A1'),'t05_auditrev removing the class writes the audit row (class_changed)');
rollback to savepoint s_a2;
savepoint s_a3;
select t_res.act('2');
select public.revoke_coverage(t_support.id('cov_a'), 2);
select t_res.act('postgres');
select t_support.check(t_res.audit_ok('coverage_ended','K1'),'t05_auditrev the end of the coverage writes the audit row (coverage_ended)');
select t_support.check(not exists (select 1 from public.audit_events where action = 'result_grant_revoked_coverage_ended' and subject_id = t_res.grant_of('A1')),'t05_auditrev and only for the grants that rested on it');
rollback to savepoint s_a3;
savepoint s_a4;
select t_res.act('2');
select public.archive_session(t_res.sid());
select t_res.act('postgres');
select t_support.check(t_res.audit_ok('session_archived','A1') and t_res.audit_ok('session_archived','K1'),'t05_auditrev archiving the session writes one audit row per grant (session_archived)');
rollback to savepoint s_a4;
savepoint s_a5;
select t_res.act('12');
select public.assign_session_supervisor(t_res.sid(), t_support.id('des4'), t_sched.rev(t_res.sid()));
select t_res.act('postgres');
select t_support.check(t_res.audit_ok('supervisor_changed','A1'),'t05_auditrev replacing the supervisor writes the audit row (supervisor_changed)');
rollback to savepoint s_a5;


-- ---- bounds: stored invalid-operation receipts, per grant and per session --------------------------------------------
select t_res.act('service');
select t_res.mint(2,'B1',jsonb_build_array(t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_res.act('postgres');
create function t_res.bad(n int, c int default 1, e int default 1) returns jsonb language sql stable as $$
  select t_res.op(n,0,c,e) || jsonb_build_object('payload', jsonb_build_object('status','bogus')) $$;
savepoint s_cap_grant;
select t_res.act('service');
do $$ declare i int; s text; begin
  for i in 1..200 loop s := t_res.st(t_res.bad(9300+i),'audit-upload-A1'); if s <> 'rejected' then raise exception 'FAIL: % was %', i, s; end if; end loop; end $$;
select t_res.refused($q$select t_res.ap(t_res.bad(9501),'audit-upload-A1')$q$,'t05_cap the 201st stored rejection of one grant is refused uniformly');
select t_res.act('postgres');
select t_support.eq((select count(*) from public.result_operations where rejected and grant_id = t_res.grant_of('A1')), 200::bigint, 't05_cap and nothing was stored for it: 200 rejections per grant at most');
select t_res.act('service');
select t_support.check(t_res.st(t_res.op(9502,1),'audit-upload-A1')='accepted','t05_cap a VALID operation of the same grant still works');
select t_support.check(t_res.st(t_res.bad(9503,2,3),'audit-upload-B1')='rejected','t05_cap another grant of the session has its own allowance');
rollback to savepoint s_cap_grant;
savepoint s_cap_session;
select t_res.act('postgres');
insert into public.result_operations (session_id, operation_id, operation_hash, operation, receipt, class_id, rejected)
  select t_res.sid(), gen_random_uuid(), repeat('b',64), null, '{"status":"rejected"}', t_res.cls(2), true from generate_series(1,2000);
select t_res.act('7');
select t_res.refused($q$select t_res.ap(t_res.bad(9510))$q$,'t05_cap with 2000 stored rejections in the session the next invalid operation is refused, even from the website');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.bad(9511),'audit-upload-A1')$q$,'t05_cap and from a device');
select t_support.check(t_res.st(t_res.op(9512,1),'audit-upload-A1')='accepted','t05_cap valid operations are not affected');
rollback to savepoint s_cap_session;

-- ---- bounds: history per record, conflicts per session ---------------------------------------------------------------------
savepoint s_cap_hist;
select t_res.act('7');
select t_support.check(t_res.st(t_res.op(9520,1))='accepted','t05_cap first revision of a record');
select t_res.act('postgres');
update public.result_records set revision = 1000 where record_id = t_res.arec(1);
select t_res.act('7');
select t_res.refused($q$select t_res.ap(t_res.op(9521,1000))$q$,'t05_cap a record that already has 1000 revisions takes no more (uniform refusal)');
select t_res.act('postgres');
select t_support.eq((select count(*) from public.result_history where record_id = t_res.arec(1)), 2::bigint, 't05_cap and no history row was added (the two earlier revisions only)');
rollback to savepoint s_cap_hist;
savepoint s_cap_conf;
select t_res.act('postgres');
insert into public.result_conflicts (session_id, class_id, operation, current_record, success)
  select t_res.sid(), t_res.cls(2), '{}', null, true from generate_series(1,5000);
select t_res.act('7');
select t_res.refused($q$select t_res.ap(t_res.op(9530,5))$q$,'t05_cap a stale revision that would be conflict number 5001 is refused (uniform)');
select t_support.check(t_res.st(t_res.op(9531,1))='accepted','t05_cap a fresh, valid operation still works with 5000 conflicts');
rollback to savepoint s_cap_conf;

-- ---- bounds: field lengths and sizes -------------------------------------------------------------------------------------
select t_res.act('postgres');
select t_res.fails(format($q$select app_private.result_validate(%L::jsonb, t_res.sid())$q$, t_res.att(9540,0,9,t_res.ls('successful','successful','2026-10-05T09:00:00Z'||repeat(' ',20000)))),'t05_size a createdAt padded with 20000 trailing spaces is refused (whole operation over 16 KiB)','Operation too large');
select t_res.fails(format($q$select app_private.result_validate(%L::jsonb, t_res.sid())$q$, t_res.att(9548,0,9,t_res.ls('successful','successful','2026-10-05T09:00:00Z'||repeat(' ',200)))),'t05_size and padded within the size cap it fails the anchored time pattern','Invalid assessment times');
select t_res.fails(format($q$select app_private.result_validate(%L::jsonb, t_res.sid())$q$, t_res.att(9541,0,9,t_res.ls('successful','successful','2026-10-05T09:00:00Z '))),'t05_size even one trailing space','Invalid assessment times');
select t_res.fails(format($q$select app_private.result_validate(%L::jsonb, t_res.sid())$q$, t_res.att(9542,0,9,t_res.ls('successful','successful','2026-10-05T09:00:00 Jane Doe'))),'t05_size free text after the time','Invalid assessment times');
select t_res.fails(format($q$select app_private.result_validate(%L::jsonb, t_res.sid())$q$, t_res.op(9544) || jsonb_build_object('junk', repeat('x',20000))),'t05_size an operation over 16 KiB is refused whole','Operation too large');
select t_res.fails(format($q$select app_private.result_validate(%L::jsonb, t_res.sid())$q$, t_res.op(9545) || jsonb_build_object('recordId', repeat('x',81))),'t05_size a record id over 80 characters','Field too long');
select t_res.fails(format($q$select app_private.result_validate(%L::jsonb, t_res.sid())$q$, t_res.op(9546) || jsonb_build_object('curriculumVersion', repeat('x',65))),'t05_size a curriculum version over 64 characters','Field too long');
select t_res.fails(format($q$select app_private.result_validate(%L::jsonb, t_res.sid())$q$, t_res.att(9547,0,9,t_res.ls('successful','successful','2026-10-05T09:00:00Z',repeat('s',65)))),'t05_size a skill id over 64 characters','Field too long');
select t_res.act('2');
select t_res.fails(format($q$select public.result_registry(t_res.sid(), %L::jsonb)$q$, jsonb_build_object('schemaVersion',1,'sessionId',t_res.sid(),'datasetId',t_res.ds(),'courses',
   jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')||jsonb_build_object('matchKeys',jsonb_build_array(repeat('x',17000000)))))))),'t05_size a registry body over 16 MiB is refused','Registry too large');
select t_res.fails(format($q$select public.result_registry(t_res.sid(), %L::jsonb, true)$q$, jsonb_build_object('courseId','audit:course:1','swimmerId','audit-swimmer-1','enrollmentId',t_res.enr(1),'matchKey',repeat('1',64),'x',repeat('x',2000))),'t05_size an alias reconciliation over 1 KiB is refused','Registry too large');
select t_res.fails(format($q$select public.result_registry(t_res.sid(), %L::jsonb)$q$, jsonb_build_object('schemaVersion',1,'sessionId',t_res.sid(),'datasetId',t_res.ds(),'courses',
   jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')||jsonb_build_object('matchKeys',(select jsonb_agg(repeat('a',64)) from generate_series(1,21)))))))),'t05_size more than 20 matchKeys of a swimmer are refused','Invalid swimmer identity');
select t_res.act('service');
select t_res.fails(format($q$select public.result_mint(t_res.sid(), t_support.uid(7), %L::jsonb)$q$, jsonb_build_object('datasetId',t_res.ds(),'junk',repeat('x',2200000))),'t05_size a mint body over 2 MiB is refused','Mint body too large');
select t_res.act('postgres');
savepoint s_grow;
insert into public.result_enrollments (session_id, course_id, source_id, enrollment_id, active)
  select t_res.sid(), 'audit:course:1', 'bulk-' || i, gen_random_uuid(), false from generate_series(1,100001) i;
select t_res.act('2');
select t_res.fails(format($q$select public.result_registry(t_res.sid(), %L::jsonb)$q$, jsonb_build_object('schemaVersion',1,'sessionId',t_res.sid(),'datasetId',t_res.ds(),'courses',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))),'t05_size a session registry that grew past 100000 enrollments takes no more','Registry grew too large');
rollback to savepoint s_grow;

-- ---- source ids are tokens: no names, no phone numbers, no email addresses ------------------------------------------------
create function t_res.course_with(p_source text, p_swimmer text) returns jsonb language sql stable as $$
  select jsonb_build_array(jsonb_set(t_res.course(1,1,jsonb_build_array(jsonb_set(t_res.sw(1,1,'1'),'{sourceId}',to_jsonb(p_swimmer)))), '{sourceId}', to_jsonb(p_source))) $$;
select t_res.act('2');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('Learn to Swim Jane Doe','audit-swimmer-1')),'t05_source a course id with spaces and a name is refused','Invalid class binding');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('course-416-555-0100','audit-swimmer-1')),'t05_source a course id that carries a phone number is refused','Invalid class binding');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('course-4165550100','audit-swimmer-1')),'t05_source a course id with ten digits in a row is refused','Invalid class binding');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('jane@example.com','audit-swimmer-1')),'t05_source an email-like course id is refused','Invalid class binding');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with(repeat('c',101),'audit-swimmer-1')),'t05_source a course id over 100 characters is refused','Invalid class binding');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('','audit-swimmer-1')),'t05_source an empty course id is refused','Invalid class binding');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with(E'audit:course:1\n','audit-swimmer-1')),'t05_source a course id with a line break is refused','Invalid class binding');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('audit:course:1','Jane Doe 416-555-0100 DOB 2016-03-02')),'t05_source a swimmer id with a name, phone and birth date is refused','Invalid swimmer identity');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('audit:course:1','416-555-0100')),'t05_source a swimmer id that is a phone number is refused','Invalid swimmer identity');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('audit:course:1','jane.doe@example.com')),'t05_source an email-like swimmer id is refused','Invalid swimmer identity');
select t_res.fails(format($q$select t_res.put(%L::jsonb)$q$, t_res.course_with('audit:course:1',repeat('s',65))),'t05_source a swimmer id over 64 characters is refused','Invalid swimmer identity');
-- what the real producers send fits: session:<uuid>:course:<6-digit code>, and a random uuid for a swimmer
select t_support.check(t_res.put(jsonb_build_array(jsonb_set(t_res.course(3,1,jsonb_build_array(jsonb_set(t_res.sw(7,7,'7'),'{sourceId}','"12345678-9012-4567-8901-234567890123"'))),'{sourceId}','"session:12345678-9012-3456-7890-123456789012:course:004201"'))) is not null,'t05_source the website''s own shapes are accepted (a uuid may hold ten digits in a row)');
select t_res.act('postgres');
select t_support.check((select source_id from public.result_enrollments where enrollment_id = t_res.enr(7)) = '12345678-9012-4567-8901-234567890123' and (select course_id from public.result_enrollments where enrollment_id = t_res.enr(7)) like 'session:%:course:004201','t05_source and stored as sent');
select t_res.act('postgres');
select t_support.denies($q$insert into public.result_courses values (t_res.sid(),'Jane Doe 416-555-0100',t_res.cls(3),t_res.ins(1),'["2026-10-05"]')$q$,'23514','t05_source the table itself refuses a course id with a name and phone','result_courses_source_id_check');
select t_support.denies($q$insert into public.result_enrollments values (t_res.sid(),'audit:course:1','Jane Doe 416-555-0100',gen_random_uuid(),true)$q$,'23514','t05_source and a swimmer id with a name and phone','result_enrollments_source_id_check');


-- ---- the last oracles are uniform ------------------------------------------------------------------------------------------------
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_res.act('7');
select t_support.check(t_res.st(t_res.op(9600,1))='accepted','t05_oracle Jo''s accepted operation (class A)');
select t_res.refused($q$select t_res.ap(t_res.op(9601,0,1,3))$q$,'t05_oracle Jo sending an existing active enrollment of ANOTHER class (Dana''s swimmer) gets the uniform denial, not a rejection');
select t_res.refused($q$select t_res.ap(t_res.op(9602,0,3,1))$q$,'t05_oracle and a class that is not his (a class id of another entry with his swimmer)');
select t_support.check(t_res.ap(t_res.op(9600,1)||'{"lessonDate":"2026-10-12"}')->>'reason'='operation_id_reused','t05_oracle his own operation id with another body reads operation_id_reused (documented: he is authorised for that class)');
select t_res.act('8');
select t_res.refused($q$select t_res.ap(t_res.op(9600,0,2,3))$q$,'t05_oracle Dana presenting Jo''s operation id for her own class: uniform denial, the id of a class she cannot open is not confirmed');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(9600,0,2,3),'audit-upload-B1')$q$,'t05_oracle the same from Dana''s device grant');
select t_res.act('2');
select t_support.check(t_res.ap(t_res.op(9600,0,2,3))->>'reason'='operation_id_reused','t05_oracle the session''s supervisor, authorised for every class, reads operation_id_reused');
select t_support.check(t_res.st(t_res.op(9600,1))='already_accepted','t05_oracle and the identical retry reads already_accepted');

-- ---- an archived session: the responsible supervisor keeps a READ-ONLY view; nobody else, no write at all -----------------
savepoint s_arch;
select t_res.act('2');
select public.archive_session(t_res.sid());
select t_support.check(jsonb_array_length(t_res.snap()->'records') >= 1,'t05_archived the responsible supervisor still reads the snapshot');
select t_support.check(jsonb_array_length(public.result_admin(t_res.sid(),'grants')->'grants') >= 1 and public.result_admin(t_res.sid(),'classes') is not null,'t05_archived and the grants list and the class list');
select t_support.check(t_res.reg() is not null,'t05_archived and the registry');
select t_res.fails($q$select t_res.ap(t_res.op(9610,2))$q$,'t05_archived but cannot write an operation','55000');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))$q$,'t05_archived nor the registry','55000');
select t_res.fails($q$select public.result_admin(t_res.sid(),'resolve',jsonb_build_object('id',gen_random_uuid(),'choice','current'))$q$,'t05_archived nor resolve a conflict','55000');
select t_res.act('service');
select t_res.fails($q$select t_res.mint(1,'Z1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))$q$,'t05_archived nor mint a grant','55000');
select t_res.refused($q$select t_res.read('A1')$q$,'t05_archived a device cannot read');
select t_res.refused($q$select t_res.ap(t_res.op(9611,2),'audit-upload-A1')$q$,'t05_archived nor write');
select t_res.act('7');
select t_res.refused($q$select t_res.snap()$q$,'t05_archived the instructor cannot read the snapshot any more');
select t_res.refused($q$select t_res.reg()$q$,'t05_archived nor the registry');
select t_res.refused($q$select t_res.ap(t_res.op(9612,2))$q$,'t05_archived nor write');
select t_res.act('postgres');
select t_support.eq((select count(*) from public.result_grants where not revoked), 0::bigint, 't05_archived every grant of the session was revoked by the archive');
rollback to savepoint s_arch;

-- ---- at most 1000 active grants per session --------------------------------------------------------------------------------
savepoint s_grants;
select t_res.act('postgres');
insert into public.result_grants (session_id, creator_id, holder_account_id, instructor_id, class_ids, enrollment_ids, upload_hash, read_hash, created_at, expires_at, read_expires_at, link_stamp)
  select t_res.sid(), t_support.uid(7), t_support.uid(5), t_res.ins(1), array[t_res.cls(1)], '{}',
         encode(sha256(convert_to('fu' || i, 'UTF8')), 'hex'), encode(sha256(convert_to('fr' || i, 'UTF8')), 'hex'),
         app_private.clock(), app_private.clock() + interval '30 days', app_private.clock() + interval '12 hours', null
  from generate_series(1, 1000 - (select count(*) from public.result_grants where not revoked and session_id = t_res.sid())::int) i;
select t_res.act('service');
select t_res.fails($q$select t_res.mint(1,'Y1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))$q$,'t05_grantcap the 1001st active grant of a session is refused','22023');
select t_res.act('postgres');
update public.result_grants set revoked = true, revoked_at = app_private.clock(), revoke_reason = 'supervisor' where upload_hash = encode(sha256(convert_to('fu1', 'UTF8')), 'hex');
select t_res.act('service');
select t_support.check(t_res.mint(1,'Y2',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'))))) is not null,'t05_grantcap a revoked grant frees a place');
rollback to savepoint s_grants;

rollback;
