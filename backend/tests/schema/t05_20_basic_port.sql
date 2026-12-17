-- t05_20 results basic port (M5-5): the first half of backend/tests/rls/rls_results_sync.sql (lines 1-129)
-- on the new sessions, classes and predicates: registry, idempotent operations, conflicts, aliases,
-- capability expiry, reassignment and revocation, benchmark timing, historical corrections.
-- Persona numbers: '2' supervisor of S1, '7' instructor A (Jo), '9' unassigned (see fixtures/results_world.sql).
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('postgres');
create function pg_temp.result_op(n integer,base integer default 0) returns jsonb language sql as $$select jsonb_build_object('operationId','70000000-0000-0000-0000-'||lpad(n::text,12,'0'),'sessionId',t_res.sid(),'datasetId','decksupervisor:80000000-0000-0000-0000-000000000001','classId',t_res.cls(1),'enrollmentId','90000000-0000-0000-0000-000000000001','recordId','attendance:90000000-0000-0000-0000-000000000001:2026-10-05','kind','attendance','action','upsert','baseRevision',base,'lessonDate','2026-10-05','curriculumVersion','templates-b50c7f987e101b7e','payload',jsonb_build_object('status','present'))$$;
grant execute on function pg_temp.result_op(integer,integer) to public;
select t_res.act('2');
select public.result_registry(t_res.sid(),jsonb_build_object('schemaVersion',1,'sessionId',t_res.sid(),'datasetId','decksupervisor:80000000-0000-0000-0000-000000000001','courses',jsonb_build_array(jsonb_build_object('sourceId',t_res.csid(31),'classId',t_res.cls(1),'instructorId',t_res.ins(1),'lessonDates',jsonb_build_array('2026-10-05'),'swimmers',jsonb_build_array(jsonb_build_object('sourceId',t_res.ssid(31),'enrollmentId','90000000-0000-0000-0000-000000000001','matchKey',repeat('a',64)))))));
select t_support.check(public.result_registry(t_res.sid())->'courses'->0->>'sourceId'=t_res.csid(31),'browser source IDs preserved');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(1))->>'status'='accepted','first operation accepted');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(1))->>'status'='already_accepted','idempotent retry');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(1)||'{"payload":{"status":"absent"}}')->>'status'='rejected','changed operation reuse denied');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(2))->>'status'='pending_review','stale revision durable conflict');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(2))->>'status'='pending_review','conflict retry durable');
select t_support.check(jsonb_array_length(result_snapshot(t_res.sid())::jsonb->'conflicts')=1,'one conflict immutable');
select public.result_admin(t_res.sid(),'resolve',jsonb_build_object('id',result_snapshot(t_res.sid())::jsonb->'conflicts'->0->>'id','choice','incoming'));
select t_support.check((result_snapshot(t_res.sid())::jsonb->'records'->0->>'revision')::int=2,'supervisor resolution new revision');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(3,2)||'{"action":"delete","payload":{}}')->>'status'='accepted','delete tombstone accepted');
select t_support.check((result_snapshot(t_res.sid())::jsonb->'records'->0->>'deleted')::boolean,'tombstone present');
select t_support.check(jsonb_array_length(result_snapshot(t_res.sid())::jsonb->'history')=3,'revision history retained');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(4,3)||'{"payload":{"status":"present","name":"DO-NOT-PERSIST"}}')->>'status'='rejected','PII payload rejected');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(5,0)||'{"kind":"attempt","recordId":"a0000000-0000-0000-0000-000000000001","payload":{"skillId":"LittleSplash1:1","createdAt":"2026-10-05T09:00:00Z","submittedAt":"2026-10-05T09:01:00Z","results":[{"subskillId":"LittleSplash1:1:1","status":"successful"}]}}')->>'status'='rejected','partial criteria cannot inflate success');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(6,0)||'{"kind":"attempt","recordId":"a0000000-0000-0000-0000-000000000001","payload":{"skillId":"LittleSplash1:1","createdAt":"2026-10-05T09:00:00Z","submittedAt":"2026-10-05T09:01:00Z","results":[{"subskillId":"LittleSplash1:1:1","status":"successful"},{"subskillId":"LittleSplash1:1:2","status":"not_yet"}]}}')->>'status'='accepted','complete criteria accepted');
select t_support.check(not (result_snapshot(t_res.sid())::jsonb->'records'->0->>'success')::boolean,'server computes not-yet success');
select public.result_registry(t_res.sid(),jsonb_build_object('courseId',t_res.csid(31),'swimmerId',t_res.ssid(31),'enrollmentId','90000000-0000-0000-0000-000000000001','matchKey',repeat('b',64)),true);
select t_support.check(not (public.result_registry(t_res.sid())->'courses'->0->'swimmers'->0 ?| array['matchKey','matchKeys']),'registry excludes matching values');
select t_res.act('postgres');
select t_support.check((select count(*) from public.result_aliases where session_id=t_res.sid() and enrollment_id='90000000-0000-0000-0000-000000000001')=2,'explicit aliases retained privately');
select t_res.act('2');
select t_res.denied($q$select * from public.result_records$q$,'direct result table denied');
select t_res.act('9');
select t_res.refused($q$select public.result_snapshot(t_res.sid())::jsonb$q$,'unassigned cannot read');
select t_res.refused($q$select public.result_apply(t_res.sid(),pg_temp.result_op(7,3))$q$,'unassigned cannot correct');
select t_res.act('7');
select t_support.check(jsonb_array_length(result_snapshot(t_res.sid())::jsonb->'records')=2,'assigned instructor reads scope');
select t_res.refused($q$select public.result_admin(t_res.sid(),'grants')$q$,'instructor cannot administer grants');
select t_res.act('postgres');
select t_res.act('service');
select public.result_mint(t_res.sid(),t_support.uid(7),jsonb_build_object('datasetId','decksupervisor:80000000-0000-0000-0000-000000000001','instructorId',t_res.ins(1),'uploadHash',encode(sha256(convert_to('upload-secret','UTF8')),'hex'),'readHash',encode(sha256(convert_to('read-secret','UTF8')),'hex'),'courses',jsonb_build_array(jsonb_build_object('sourceId',t_res.csid(31),'classId',t_res.cls(1),'swimmers',jsonb_build_array(jsonb_build_object('sourceId',t_res.ssid(31),'enrollmentId','90000000-0000-0000-0000-000000000001'))))));
select t_support.check(jsonb_array_length(result_snapshot(null,null,'read-secret')::jsonb->'records')=2,'read capability scoped');
select t_res.refused($q$select public.result_snapshot(null,null,'upload-secret')::jsonb$q$,'upload capability cannot read');
select t_res.refused($q$select public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'read-secret')$q$,'read capability cannot write');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-secret')->>'status'='accepted','upload capability accepted');
select t_res.act('postgres');
select t_support.check(not exists(select 1 from result_operations where operation::text like '%DO-NOT-PERSIST%'),'rejected PII not stored');
select t_res.after(interval '12 hours 1 second'); -- the read side lapses on its own clock (grant rows are immutable)
select t_res.act('service');
select t_res.refused($q$select public.result_snapshot(null,null,'read-secret')::jsonb$q$,'read expires separately');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-secret')->>'status'='already_accepted','upload survives read expiration');
select t_res.refused($q$select public.result_apply(t_res.other_sid(),pg_temp.result_op(7,3),'upload-secret')$q$,'upload capability cannot cross sessions even for an accepted operation');
select t_res.act('postgres');
select t_res.after(interval '30 days 1 second');
select t_res.act('service');
select t_res.refused($q$select public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-secret')$q$,'expired upload capability cannot replay an accepted operation');
select t_res.act('postgres');
select t_res.after(interval '0 seconds'); -- the clock returns; no row was edited
select t_res.act('service');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-secret')->>'status'='already_accepted','authorization failures preserve the original durable receipt');
select t_res.act('postgres');
savepoint reassigned;
select t_res.act('2');
select count(*) from public.replace_classes(t_res.sid(), t_res.classes_json('{}', 'A', t_res.ins(2)), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-secret')$q$,'reassignment invalidates even duplicate receipt');
rollback to savepoint reassigned;
-- revocation by the supervisor (the real admin RPC; grant rows are immutable otherwise)
select t_res.act('2');
select public.result_admin(t_res.sid(),'revoke',jsonb_build_object('id',t_res.grant_raw('upload-secret')));
select t_res.act('service');
select t_res.refused($q$select public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-secret')$q$,'revocation checked on retry');
select t_res.act('postgres');

-- A fingerprint cannot silently rebind to a different swimmer.
insert into public.result_enrollments values(t_res.sid(),t_res.csid(31),t_res.ssid(32),'90000000-0000-0000-0000-000000000002',true);
select t_res.act('2');
do $$ declare rejected boolean:=false; begin
 begin perform public.result_registry(t_res.sid(),jsonb_build_object('courseId',t_res.csid(31),'swimmerId',t_res.ssid(32),'enrollmentId','90000000-0000-0000-0000-000000000002','matchKey',repeat('a',64)),true); exception when unique_violation then rejected:=true; end;
 perform t_support.check(rejected,'alias collision never silently accepted');
end $$;
select t_res.act('postgres');
-- Benchmark timing is validated independently of client-computed criterion success.
create function pg_temp.timed_op(skill text,elapsed bigint,laps int default 4) returns jsonb language sql as $$
 select pg_temp.result_op(20,0)||jsonb_build_object('recordId','a0000000-0000-0000-0000-000000000002','kind','attempt','payload',jsonb_build_object('skillId',skill,'createdAt','2026-10-05T09:00:00Z','submittedAt','2026-10-05T09:01:00Z','results',(select jsonb_agg(jsonb_build_object('subskillId',value,'status','successful')) from result_curriculum,jsonb_array_elements_text(criteria) where skill_id=skill and version='templates-b50c7f987e101b7e'),'timed',jsonb_build_object('lapsRequired',4,'lapsCompleted',laps,'elapsedMs',elapsed)))
$$;
select t_support.check(app_private.result_validate(pg_temp.timed_op('Splash7:10',180000),t_res.sid()),'benchmark exact time limit succeeds');
select t_support.check(not app_private.result_validate(pg_temp.timed_op('Splash7:10',180001),t_res.sid()),'over-limit benchmark cannot succeed');
select t_support.check(not app_private.result_validate(pg_temp.timed_op('Splash8:9',360001),t_res.sid()),'second benchmark time enforced');
select t_support.check(not app_private.result_validate(pg_temp.timed_op('Splash9:11',540001),t_res.sid()),'third benchmark time enforced');
select t_support.check(not app_private.result_validate(pg_temp.timed_op('Splash7:10',100000,3),t_res.sid()),'incomplete laps cannot succeed');
do $$ declare rejected boolean:=false; begin
 begin perform app_private.result_validate(pg_temp.timed_op('Splash7:10',100000,5),t_res.sid()); exception when others then rejected:=true; end;
 perform t_support.check(rejected,'excess laps rejected');
 rejected:=false;
 begin perform app_private.result_validate(pg_temp.timed_op('LittleSplash1:1',100000),t_res.sid()); exception when others then rejected:=true; end;
 perform t_support.check(rejected,'nonbenchmark timing rejected');
end $$;
-- The accepted attendance is now revision 4. A third edit requires fresh conflict review.
select t_res.act('2');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(8,0))->>'status'='pending_review','second stale edit pending');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(9,4))->>'status'='accepted','third concurrent edit accepted');
do $$ declare rejected boolean:=false; cid uuid; begin
 select (value->>'id')::uuid into cid from jsonb_array_elements(result_snapshot(t_res.sid())::jsonb->'conflicts') where value->'operation'->>'operationId'='70000000-0000-0000-0000-000000000008';
 begin perform public.result_admin(t_res.sid(),'resolve',jsonb_build_object('id',cid,'choice','incoming','expectedRevision',4)); exception when others then rejected:=true; end;
 perform t_support.check(rejected,'stale reviewer cannot overwrite third edit');
 perform public.result_admin(t_res.sid(),'resolve',jsonb_build_object('id',cid,'choice','incoming','expectedRevision',5));
end $$;
select t_res.act('postgres');
update result_enrollments set active=false;
select t_res.act('2');
select t_support.check(not (public.result_registry(t_res.sid())->'courses'->0->'swimmers'->0->>'active')::boolean,'inactive enrollment remains inspectable');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(10,6))->>'status'='accepted','historical existing record correctable');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(11)||'{"kind":"attempt","recordId":"a0000000-0000-0000-0000-000000000003","payload":{"skillId":"LittleSplash1:1","createdAt":"2026-10-05T09:00:00Z","submittedAt":"2026-10-05T09:01:00Z","results":[{"subskillId":"LittleSplash1:1:1","status":"successful"},{"subskillId":"LittleSplash1:1:2","status":"successful"}]}}')->>'status'='rejected','inactive enrollment rejects new records');
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(12,1)||'{"kind":"attempt","recordId":"a0000000-0000-0000-0000-000000000001","payload":{"skillId":"LittleSplash1:1","createdAt":"2026-10-05T08:00:00Z","submittedAt":"2026-10-05T09:01:00Z","results":[{"subskillId":"LittleSplash1:1:1","status":"successful"},{"subskillId":"LittleSplash1:1:2","status":"successful"}]}}')->>'status'='rejected','attempt creation identity immutable');
select t_res.act('postgres');
-- A fresh grant (the revoked one above is final); the enrollment is made active again first.
select t_res.act('postgres');
update result_enrollments set active=true;
select t_res.act('service');
select public.result_mint(t_res.sid(),t_support.uid(7),jsonb_build_object('datasetId','decksupervisor:80000000-0000-0000-0000-000000000001','instructorId',t_res.ins(1),'uploadHash',encode(sha256(convert_to('upload-2','UTF8')),'hex'),'readHash',encode(sha256(convert_to('read-2','UTF8')),'hex'),'courses',jsonb_build_array(jsonb_build_object('sourceId',t_res.csid(31),'classId',t_res.cls(1),'swimmers',jsonb_build_array(jsonb_build_object('sourceId',t_res.ssid(31),'enrollmentId','90000000-0000-0000-0000-000000000001'))))));
select t_support.check(public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-2')->>'status'='already_accepted','a fresh grant works before the creator loses authority');
select t_res.act('postgres');
select t_res.act('12');
select public.assign_session_supervisor(t_res.sid(), t_support.id('des4'), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-2')$q$,'creator permission loss revokes old capability');
select t_res.act('12');
select public.assign_session_supervisor(t_res.sid(), t_support.id('des7'), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select public.result_apply(t_res.sid(),pg_temp.result_op(7,3),'upload-2')$q$,'putting the supervisor back does not revive the capability (reinstating never revives)');

select t_res.act('postgres');
select t_sched.reset_clock();
rollback;
