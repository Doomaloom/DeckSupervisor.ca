-- t05_40 results outcomes port (M5-5): lines 672-739 of backend/tests/rls/rls_results_sync.sql, the
-- completion overrides (kind 'outcome'). Website only: a device token can neither write an outcome
-- nor ever receive one (records, conflicts or history). The old "outcomes migration is a no-op over
-- the canonical file" checks have no counterpart (one definition in 0310/0320); see t05_10.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
-- class B (Jo's second class) is the class of the overrides
create function pg_temp.oop(n int,base int,payload jsonb,extra jsonb default '{}') returns jsonb language sql as $$select jsonb_build_object('operationId','7c000000-0000-0000-0000-'||lpad(n::text,12,'0'),'sessionId',t_res.sid(),'datasetId','decksupervisor:80000000-0000-0000-0000-0000000000c1','classId',t_res.cls(3),'enrollmentId','90000000-0000-0000-0000-0000000000c1','recordId','outcome:90000000-0000-0000-0000-0000000000c1','kind','outcome','action','upsert','baseRevision',base,'lessonDate','2026-10-05','curriculumVersion','reportcards-1235f5a7e24f','payload',payload)||extra$$;
create function pg_temp.ost(o jsonb,token text default null) returns text language sql as $$select public.result_apply(t_res.sid(),o,token)->>'status'$$;
create function pg_temp.kinds(part text,token text default null) returns text[] language sql as $$select coalesce(array_agg(k order by k),'{}') from (select distinct coalesce(v->>'kind',v->'operation'->>'kind',v->'record'->>'kind') k from jsonb_array_elements(public.result_snapshot(case when token is null then t_res.sid()::uuid end,null,token)::jsonb->part) v) t$$;
grant execute on function pg_temp.oop(int,int,jsonb,jsonb), pg_temp.ost(jsonb,text), pg_temp.kinds(text,text) to public;
select t_res.act('2');
select public.result_registry(t_res.sid(),jsonb_build_object('schemaVersion',1,'sessionId',t_res.sid(),'datasetId','decksupervisor:80000000-0000-0000-0000-0000000000c1','courses',jsonb_build_array(jsonb_build_object('sourceId',t_res.csid(41),'classId',t_res.cls(3),'instructorId',t_res.ins(1),'lessonDates',jsonb_build_array('2026-10-05','2026-10-12'),'swimmers',jsonb_build_array(jsonb_build_object('sourceId',t_res.ssid(41),'enrollmentId','90000000-0000-0000-0000-0000000000c1','matchKey',repeat('c',64)))))));
-- Supervisor (session owner) sets pass and a next level.
select t_support.check(pg_temp.ost(pg_temp.oop(1,0,'{"pass":true,"nextLevel":"Splash4"}'))='accepted','supervisor saves a pass and next level override');
select t_support.check(pg_temp.ost(pg_temp.oop(2,0,'{"status":"present"}',jsonb_build_object('kind','attendance','recordId','attendance:90000000-0000-0000-0000-0000000000c1:2026-10-05')))='accepted','attendance beside it');
select t_support.check((select bool_and(pg_temp.ost(o)='rejected') from (values
 (pg_temp.oop(10,1,'{"pass":false}')),(pg_temp.oop(11,1,'{"pass":"true"}')),(pg_temp.oop(12,1,'{}')),(pg_temp.oop(13,1,'{"pass":true,"note":"DO-NOT-PERSIST"}')),
 (pg_temp.oop(23,1,'{"hideResult":false}')),(pg_temp.oop(24,1,'{"hideResult":"true"}')),(pg_temp.oop(25,1,'{"hideResult":true,"note":"DO-NOT-PERSIST"}')),
 (pg_temp.oop(14,1,'{"nextLevel":"BronzeStar"}')),(pg_temp.oop(15,1,'{"nextLevel":4}')),(pg_temp.oop(16,1,'{"nextLevel":"Splash4:1"}')),
 (pg_temp.oop(17,1,'{"pass":true}',jsonb_build_object('recordId','outcome:90000000-0000-0000-0000-000000000001'))),
 (pg_temp.oop(18,1,'{"pass":true}',jsonb_build_object('recordId','b0000000-0000-0000-0000-000000000001'))),
 (pg_temp.oop(19,1,'{"pass":true}',jsonb_build_object('lessonDate','2026-10-12'))),
 (pg_temp.oop(20,1,'{"pass":true}',jsonb_build_object('lessonDate','2026-10-19'))),
 (pg_temp.oop(21,1,'{"pass":true}',jsonb_build_object('curriculumVersion','not-a-version'))),
 (pg_temp.oop(22,1,'{"pass":true}',jsonb_build_object('action','delete')))) t(o)),'malformed outcomes rejected: pass and hideResult must be true, known level id only, strict keys, fixed identity and lesson date, empty deletion');
select t_res.act('postgres');
select t_support.check(not exists(select 1 from result_operations where operation::text like '%DO-NOT-PERSIST%') and not exists(select 1 from result_records where record::text like '%DO-NOT-PERSIST%'),'rejected outcome payload not stored');
-- The class instructor edits it (revision rules as for attempts), a stale edit becomes a conflict.
select t_res.act('7');
select t_support.check(pg_temp.ost(pg_temp.oop(30,1,'{"nextLevel":"Splash2B"}'))='accepted','class instructor changes the override');
select t_support.check(pg_temp.ost(pg_temp.oop(31,1,'{"pass":true}'))='pending_review','stale outcome edit becomes a conflict');
select t_support.check(pg_temp.kinds('records')=array['attendance','outcome'] and pg_temp.kinds('conflicts')=array['outcome'] and pg_temp.kinds('history')=array['attendance','outcome'],'signed-in callers see outcome records, conflicts and history');
select t_res.act('9');
select t_res.refused($q$select pg_temp.ost(pg_temp.oop(32,2,'{"pass":true}'))$q$,'unassigned account cannot set an override');
select t_res.act('postgres');
-- Tablets: the read token never sees outcomes (records, conflicts or history); the upload token cannot write one.
select t_res.act('service');
select public.result_mint(t_res.sid(),t_support.uid(7),jsonb_build_object('datasetId','decksupervisor:80000000-0000-0000-0000-0000000000c1','instructorId',t_res.ins(1),'uploadHash',encode(sha256(convert_to('outcome-upload','UTF8')),'hex'),'readHash',encode(sha256(convert_to('outcome-read','UTF8')),'hex'),'courses',jsonb_build_array(jsonb_build_object('sourceId',t_res.csid(41),'classId',t_res.cls(3),'swimmers',jsonb_build_array(jsonb_build_object('sourceId',t_res.ssid(41),'enrollmentId','90000000-0000-0000-0000-0000000000c1'))))));
select t_support.check(pg_temp.kinds('records','outcome-read')=array['attendance'] and pg_temp.kinds('conflicts','outcome-read')='{}' and pg_temp.kinds('history','outcome-read')=array['attendance'],'tablet read token receives no outcome record, conflict or history');
select t_support.check(public.result_snapshot(null,null,'outcome-read')::text not like '%outcome%','nothing about outcomes in the tablet snapshot');
select t_res.refused($q$select pg_temp.ost(pg_temp.oop(40,2,'{"pass":true}'),'outcome-upload')$q$,'tablet upload token cannot write an outcome');
select t_res.refused($q$select pg_temp.ost(pg_temp.oop(41,0,'{"pass":true}',jsonb_build_object('enrollmentId','90000000-0000-0000-0000-0000000000c2','recordId','outcome:90000000-0000-0000-0000-0000000000c2')),'outcome-upload')$q$,'tablet upload token cannot create an outcome either');
select t_support.check(pg_temp.ost(pg_temp.oop(42,1,'{"status":"absent"}',jsonb_build_object('kind','attendance','recordId','attendance:90000000-0000-0000-0000-0000000000c1:2026-10-05')),'outcome-upload')='accepted','tablet attendance still accepted');
select t_res.act('postgres');
-- The supervisor resolves the conflict, then clears the override with a tombstone; signed-in reads show it deleted.
select t_res.act('2');
select public.result_admin(t_res.sid(),'resolve',jsonb_build_object('id',(select value->>'id' from jsonb_array_elements(public.result_snapshot(t_res.sid())::jsonb->'conflicts') where value->'operation'->>'kind'='outcome'),'choice','incoming','expectedRevision',2));
select t_support.check((select value->'payload' from jsonb_array_elements(public.result_snapshot(t_res.sid())::jsonb->'records') where value->>'kind'='outcome')='{"pass":true}'::jsonb,'accepting the incoming outcome replaces the payload');
select t_support.check(pg_temp.ost(pg_temp.oop(50,3,'{}',jsonb_build_object('action','delete')))='accepted','clearing both is a delete');
select t_support.check((select (value->>'deleted')::boolean from jsonb_array_elements(public.result_snapshot(t_res.sid())::jsonb->'records') where value->>'kind'='outcome'),'cleared override is a tombstone');
select t_support.check(pg_temp.ost(pg_temp.oop(51,4,'{"nextLevel":"Splash3"}'))='accepted','an override can be set again after clearing');
select t_support.check(pg_temp.ost(pg_temp.oop(52,5,'{"hideResult":true}'))='accepted','hideResult alone is a valid override');
select t_res.act('postgres');
select t_res.act('service');
select t_support.check(public.result_snapshot(null,null,'outcome-read')::text not like '%outcome%','still nothing about outcomes for the tablet after resolution and deletion');
select t_res.act('postgres');
rollback;
