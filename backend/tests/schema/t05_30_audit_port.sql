-- t05_30 results audit port (M5-5): the "completion audit" half of backend/tests/rls/rls_results_sync.sql
-- (lines 131-584 of the old suite) ported to the new sessions, classes, schedule entries and
-- predicates, assertion for assertion. Personas keep the old numbering (see fixtures/results_world.sql).
-- Where the model changed (the binding checks, grants that outlive their holder) the block says so
-- and the old assertion's replacement is listed in the evidence assertion-map.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();

-- ---- Identity registry ----------------------------------------------------
select t_res.act('2');
select t_support.check(t_res.reg() is null,'registry GET is null (HTTP 404) before registration');
select t_support.check((select bool_and((select array_agg(k order by k) from jsonb_object_keys(c) k)=array['code','id','instructorId']) and bool_or(c->>'id'=t_res.cls(1)::text and c->>'instructorId'=t_res.ins(1)::text and c->>'code'='A') from jsonb_array_elements(result_admin(t_res.sid(),'classes')->'classes') c),'result-classes returns only id/code/instructorId for active classes');
select t_res.act('7');
select t_res.refused($q$select t_res.reg()$q$,'assigned instructor cannot probe an unregistered registry');
select t_res.refused($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))$q$,'instructor cannot PUT the registry');
select t_res.refused($q$select result_admin(t_res.sid(),'classes')$q$,'result-classes is supervisor-only');
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_support.check(t_res.reg()->>'datasetId'=t_res.ds() and jsonb_array_length(t_res.reg()->'courses')=2 and (t_res.reg()->>'schemaVersion')::int=1 and t_res.reg()->>'sessionId'=t_res.sid()::text,'supervisor reads the whole registered dataset');
select t_support.check(t_res.swimmer(1,1)=jsonb_build_object('sourceId',t_res.ssid(1),'enrollmentId',t_res.enr(1),'active',true),'swimmer source and enrollment IDs exposed without matching values');
select t_res.act('7');
select t_support.check(jsonb_array_length(t_res.reg()->'courses')=1 and t_res.reg()->'courses'->0->>'classId'=t_res.cls(1)::text,'instructor A reads only the actively assigned course');
select t_res.refused($q$select t_res.reconcile(1,1,1,repeat('b',64))$q$,'reconcile is supervisor-only');
select t_res.act('8');
select t_support.check(jsonb_array_length(t_res.reg()->'courses')=1 and t_res.reg()->'courses'->0->>'classId'=t_res.cls(2)::text,'instructor B reads only the actively assigned course');
select t_res.act('9');
select t_res.refused($q$select t_res.reg()$q$,'unassigned account cannot read the registry');
select t_res.act('5');
select t_res.refused($q$select t_res.reg()$q$,'owner of a different session cannot read the registry');
select t_res.refused($q$select t_res.put('[]')$q$,'owner of a different session cannot replace the registry');
select t_res.act('2');
create temp table audit_registry on commit drop as select t_res.reg() as body;
grant select on audit_registry to authenticated;
select t_res.fails($q$select t_res.put('[]','{"datasetId":"decksupervisor:80000000-0000-0000-0000-0000000000ff"}')$q$,'dataset identity immutable','Dataset identity immutable');
select t_res.fails($q$select t_res.put('[]','{"sessionId":"20000000-0000-0000-0000-000000000003"}')$q$,'registry body must name the route session','Invalid registry');
select t_res.fails($q$select t_res.put('[]','{"exportedBy":"DO-NOT-PERSIST"}')$q$,'unknown registry field rejected','Invalid registry');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,'[]')||jsonb_build_object('classId',t_res.cls(3))))$q$,'course class identity immutable','Course identity immutable');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,2,'[]')))$q$,'class cannot be bound to an instructor who is not assigned to it','Invalid class binding');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,'[]')||'{"name":"DO-NOT-PERSIST"}'))$q$,'unknown course field (name) rejected','Invalid class binding');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,'[]')||'{"lessonDates":["2026-02-30"]}'))$q$,'impossible lesson date rejected','22008');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,'[]')||'{"lessonDates":["DO-NOT-PERSIST"]}'))$q$,'free-text lesson date rejected','Invalid date');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,'[]')||'{"lessonDates":[]}'))$q$,'empty lesson dates rejected','Invalid lesson dates');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,9,'1')))))$q$,'enrollment identity immutable for a known swimmer source','Enrollment identity immutable');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'))),t_res.course(2,2,jsonb_build_array(t_res.sw(8,1,'8')))))$q$,'an enrollment ID cannot move to another course','23505');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')||'{"name":"DO-NOT-PERSIST"}'))))$q$,'unknown swimmer field (name) rejected','Invalid swimmer identity');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')||'{"phone":"DO-NOT-PERSIST"}'))))$q$,'unknown swimmer field (phone) rejected','Invalid swimmer identity');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(8,8,'A')))))$q$,'uppercase match key rejected','23514');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(8,8,'g')))))$q$,'non-hex match key rejected','23514');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(8,8,'8')||jsonb_build_object('matchKey',repeat('8',63))))))$q$,'short match key rejected','23514');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(8,8,'8')||'{"matchKey":"DO-NOT-PERSIST Jane Doe 555-0100"}'))))$q$,'plain-text match key rejected','23514');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(8,8,'8')-'matchKey'))))$q$,'missing match key rejected','23502');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'c')))))$q$,'changed fingerprint requires explicit reconciliation','Explicit alias reconciliation required');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(8,8,'2')))))$q$,'a fingerprint cannot be claimed by a second enrollment','23505');
select t_support.check(t_res.reg()=(select body from audit_registry),'every rejected PUT is atomic: registry unchanged and nothing deactivated');
select t_res.fails($q$select t_res.reconcile(1,1,2,repeat('b',64))$q$,'reconcile must name the registered course/swimmer/enrollment triple','Invalid alias');
select t_res.fails($q$select t_res.reconcile(1,1,1,repeat('B',64))$q$,'reconcile rejects a non-opaque key','23514');
select t_res.fails($q$select t_res.reconcile(1,1,1,repeat('b',64),'{"name":"DO-NOT-PERSIST"}')$q$,'reconcile rejects extra fields','Invalid alias');
select t_res.reconcile(1,1,1,repeat('b',64));
select t_support.check(not (t_res.swimmer(1,1) ?| array['matchKey','matchKeys']),'reconcile adds an alias and keeps the old key');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'b'),t_res.sw(2,2,'2'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_support.check((t_res.swimmer(1,1)->>'active')::boolean and not (t_res.swimmer(1,1) ?| array['matchKey','matchKeys']),'a reconciled alias is accepted by the next PUT without creating another');

-- ---- Operations: revisions, idempotency, independent receipts --------------
select t_res.act('7');
select t_support.check(t_res.ap(t_res.op(1))=jsonb_build_object('operationId','7a000000-0000-0000-0000-000000000001','status','accepted','revision',1),'first revision is 1 from base 0');
select t_support.check(t_res.ap(t_res.op(1))=jsonb_build_object('operationId','7a000000-0000-0000-0000-000000000001','status','already_accepted','revision',1),'duplicate operationId is already_accepted at the same revision');
select t_support.check(t_res.ap(t_res.op(1,0,1,1,'2026-10-05','{"payload":{"status":"absent"}}'))=jsonb_build_object('operationId','7a000000-0000-0000-0000-000000000001','status','rejected','revision',0,'reason','operation_id_reused'),'changed reuse of an operationId is rejected');
select t_support.check(t_res.rev(t_res.arec(1))=1 and t_res.one(t_res.arec(1))->'payload'->>'status'='present' and (select count(*)=1 from jsonb_array_elements(t_res.snap()->'history')),'neither the duplicate nor the changed reuse created a revision or altered the record');
select t_support.check(t_res.st(t_res.op(1))='already_accepted','original receipt survives a rejected reuse');
select t_support.check(t_res.ap(t_res.op(2,1,1,1,'2026-10-05','{"payload":{"status":"absent"}}'))->>'revision'='2','correction from base 1 becomes revision 2');
select t_support.check(t_res.st(t_res.op(3,0,1,2))='accepted','second swimmer attendance accepted');
select t_res.refused($q$select t_res.ap(t_res.op(4,0,2,3))$q$,'instructor A cannot write to instructor B''s class');
select t_res.act('8');
select t_support.check(t_res.st(t_res.op(4,0,2,3))='accepted','instructor B writes own class');
select t_res.refused($q$select t_res.ap(t_res.op(5,2))$q$,'instructor B cannot correct instructor A''s record');
select t_res.act('7');

-- ---- Operations: schema validation. Each case is one mutation of a valid op. --
create temp table audit_bad(n int,label text,o jsonb,why text default null) on commit drop;
grant select on audit_bad to authenticated;
select t_res.act('postgres');
insert into audit_bad(n,label,o) values
(100,'unknown kind',t_res.op(100,2)||'{"kind":"note"}'),
(101,'unknown action',t_res.op(101,2)||'{"action":"patch"}'),
(102,'client-computed success field',t_res.op(102,2)||'{"success":true}'),
(103,'free-text field on the operation',t_res.op(103,2)||'{"note":"DO-NOT-PERSIST"}'),
(104,'swimmer name field on the operation',t_res.op(104,2)||'{"name":"DO-NOT-PERSIST"}'),
(105,'attendance recordId for another enrollment',t_res.op(105,2)||jsonb_build_object('recordId',t_res.arec(2))),
(106,'attendance recordId for another date',t_res.op(106,2)||jsonb_build_object('recordId',t_res.arec(1,'2026-10-12'))),
(107,'free-text attendance recordId',t_res.op(107,2)||'{"recordId":"DO-NOT-PERSIST"}'),
(108,'lesson date outside the registered dates',t_res.op(108,0,1,1,'2026-10-06')),
(109,'impossible lesson date',t_res.op(109,0,1,1,'2026-13-40')),
(110,'wrong dataset',t_res.op(110,2)||'{"datasetId":"decksupervisor:80000000-0000-0000-0000-0000000000ff"}'),
(111,'negative baseRevision',t_res.op(111,2)||'{"baseRevision":-1}'),
(112,'non-numeric baseRevision',t_res.op(112,2)||'{"baseRevision":"DO-NOT-PERSIST"}'),
(113,'free-text curriculumVersion',t_res.op(113,2)||'{"curriculumVersion":"DO-NOT-PERSIST"}'),
(114,'unknown attendance status',t_res.op(114,2)||'{"payload":{"status":"late"}}'),
(115,'attendance payload with a note',t_res.op(115,2)||'{"payload":{"status":"present","note":"DO-NOT-PERSIST"}}'),
(116,'attendance payload without status',t_res.op(116,2)||'{"payload":{}}'),
(117,'delete with a non-empty payload',t_res.op(117,2)||'{"action":"delete","payload":{"status":"absent"}}'),
(118,'payload that is not an object',t_res.op(118,2)||'{"payload":"DO-NOT-PERSIST"}'),
(119,'operation naming another session',t_res.op(119,2)||'{"sessionId":"20000000-0000-0000-0000-000000000003"}'),
(120,'enrollment that is not in the class',t_res.op(120,0,1,3)),
(121,'delete of a record that never existed',t_res.op(121,0,1,1,'2026-10-12')||'{"action":"delete","payload":{}}'),
(122,'missing required field',t_res.op(122,2)-'lessonDate'),
(130,'unknown skill',t_res.att(130,0,9,t_res.ls()||'{"skillId":"DO-NOT-PERSIST"}')),
(131,'unknown curriculum version',t_res.att(131,0,9,t_res.ls(),'{"curriculumVersion":"templates-0000000000000000"}')),
(132,'missing curriculum version',t_res.att(132,0,9,t_res.ls(),'{"curriculumVersion":""}')),
(133,'duplicated criterion hides a missing one',t_res.att(133,0,9,t_res.ls()||'{"results":[{"subskillId":"LittleSplash1:1:1","status":"successful"},{"subskillId":"LittleSplash1:1:1","status":"successful"}]}')),
(134,'missing criterion',t_res.att(134,0,9,t_res.ls()||'{"results":[{"subskillId":"LittleSplash1:1:1","status":"successful"}]}')),
(135,'criterion from another skill',t_res.att(135,0,9,t_res.ls()||'{"results":[{"subskillId":"LittleSplash1:1:1","status":"successful"},{"subskillId":"LittleSplash1:2:2","status":"successful"}]}')),
(136,'extra criterion beyond the catalog',t_res.att(136,0,9,t_res.ls()||'{"results":[{"subskillId":"LittleSplash1:1:1","status":"successful"},{"subskillId":"LittleSplash1:1:2","status":"successful"},{"subskillId":"LittleSplash1:1:3","status":"successful"}]}')),
(137,'criterion with a comment',t_res.att(137,0,9,t_res.ls()||'{"results":[{"subskillId":"LittleSplash1:1:1","status":"successful","comment":"DO-NOT-PERSIST"},{"subskillId":"LittleSplash1:1:2","status":"successful"}]}')),
(138,'unknown criterion status',t_res.att(138,0,9,t_res.ls('successful','DO-NOT-PERSIST'))),
(139,'draft flag in payload',t_res.att(139,0,9,t_res.ls()||'{"draft":true}')),
(140,'client-computed success in payload',t_res.att(140,0,9,t_res.ls('not_yet','not_yet')||'{"success":true}')),
(141,'free-text notes in payload',t_res.att(141,0,9,t_res.ls()||'{"notes":"DO-NOT-PERSIST"}')),
(142,'createdAt after submittedAt',t_res.att(142,0,9,t_res.ls('successful','successful','2026-10-05T10:00:00Z'))),
(143,'free-text createdAt',t_res.att(143,0,9,t_res.ls('successful','successful','DO-NOT-PERSIST'))),
(144,'date-prefixed free-text createdAt',t_res.att(144,0,9,t_res.ls('successful','successful','2026-10-05T DO-NOT-PERSIST'))),
(145,'attempt recordId that is not a UUID',t_res.att(145,0,9,t_res.ls(),'{"recordId":"DO-NOT-PERSIST"}')),
(146,'timing on a skill that is not a benchmark',t_res.att(146,0,9,t_res.ls()||'{"timed":{"lapsRequired":4,"lapsCompleted":4,"elapsedMs":1000}}')),
(147,'benchmark without timing',t_res.att(147,0,9,t_res.timed(1000)-'timed')),
(148,'timing with an extra field',t_res.att(148,0,9,jsonb_set(t_res.timed(1000),'{timed,note}','"DO-NOT-PERSIST"'))),
(149,'zero required laps',t_res.att(149,0,9,jsonb_set(jsonb_set(t_res.timed(1000),'{timed,lapsRequired}','0'),'{timed,lapsCompleted}','0'))),
(150,'more laps completed than required',t_res.att(150,0,9,t_res.timed(1000,5))),
(151,'negative elapsed time',t_res.att(151,0,9,jsonb_set(t_res.timed(1000),'{timed,elapsedMs}','-1'))),
(152,'fractional elapsed time',t_res.att(152,0,9,jsonb_set(t_res.timed(1000),'{timed,elapsedMs}','1000.5'))),
(153,'missing elapsed time',t_res.att(153,0,9,t_res.timed(1000)#-'{timed,elapsedMs}'));
update audit_bad b set why=v.why from (values (100,'Invalid operation'),(101,'Invalid operation'),(102,'Invalid operation'),(103,'Invalid operation'),(104,'Invalid operation'),(105,'Invalid attendance identity'),(106,'Invalid attendance identity'),(107,'Invalid attendance identity'),(108,'Invalid scope'),(109,'22008'),(110,'Invalid scope'),(111,'Invalid operation'),(112,'Invalid operation'),(113,'Invalid version'),(114,'Invalid attendance'),(115,'Invalid attendance'),(116,'Invalid attendance'),(117,'Invalid deletion'),(118,'Invalid operation'),(119,'Invalid operation'),(120,'Invalid scope'),(121,'accepted by validation'),(122,'Invalid identity'),(130,'Invalid curriculum'),(131,'Invalid curriculum'),(132,'Invalid curriculum'),(133,'Incomplete criteria'),(134,'Invalid curriculum'),(135,'Incomplete criteria'),(136,'Invalid curriculum'),(137,'Invalid criterion'),(138,'Invalid criterion'),(139,'Invalid curriculum'),(140,'Invalid curriculum'),(141,'Invalid curriculum'),(142,'Invalid assessment times'),(143,'Invalid assessment times'),(144,'Invalid assessment times'),(145,'22P02'),(146,'Skill is not timed'),(147,'Missing benchmark timing'),(148,'Invalid timing'),(149,'Invalid timing'),(150,'Invalid completed laps'),(151,'Invalid timing'),(152,'Invalid timing'),(153,'Invalid timing')) v(n,why) where v.n=b.n;
-- Prove WHY each case is refused (not merely that something refused it).
do $$ declare b record; outcome text; begin for b in select * from audit_bad order by n loop outcome:='accepted by validation'; begin perform app_private.result_validate(b.o,t_res.sid()); exception when others then outcome:=case when sqlstate='P0001' then sqlerrm else sqlstate end; end; perform t_support.check(outcome=b.why,format('refused for the intended reason: %s [%s]',b.label,outcome)); end loop; end $$;
select t_res.act('7');
select t_support.check(t_res.ap(o)=jsonb_build_object('operationId',o->>'operationId','status','rejected','revision',0,'reason','invalid_operation'),'rejected: '||label) from audit_bad where n<>120 order by n;
-- Changed on purpose (review round): an instructor sending an existing active enrollment of ANOTHER class gets the uniform denial, not a stored rejection.
select t_res.refused(format('select t_res.ap(%L::jsonb)', o), 'enrollment that is not in the class: uniform denial, nothing stored (was a stored rejection)') from audit_bad where n=120;
select t_support.check(t_res.ap(o)->>'status'='rejected','rejection is durable on retry: '||label) from audit_bad where n in (103,141);
select t_support.check(t_res.rev(t_res.arec(1))=2 and t_res.one(t_res.rec(9)) is null and jsonb_array_length(t_res.snap()->'conflicts')=0 and jsonb_array_length(t_res.snap()->'history')=3,'rejected operations created no record, revision, history or conflict');
select t_res.act('postgres');
select t_support.check((select count(*)=(select count(*) from audit_bad where n<>120) and bool_and(ro.operation is null and ro.receipt->>'status'='rejected' and ro.operation_hash ~ '^[a-f0-9]{64}$') from result_operations ro join audit_bad b on ro.operation_id=(b.o->>'operationId')::uuid),'rejected operations keep only a hash and receipt, never the submitted body');
select t_res.act('7');
-- Positive controls: the unmutated shapes are accepted and success is derived.
select t_support.check(t_res.ap(t_res.att(160,0,1,t_res.ls()))->>'status'='accepted' and (t_res.one(t_res.rec(1))->>'success')::boolean,'all criteria successful => server success true');
select t_support.check(t_res.st(t_res.att(161,0,2,t_res.timed(180000)))='accepted' and (t_res.one(t_res.rec(2))->>'success')::boolean,'benchmark at exactly the limit with all laps => success');
select t_support.check(t_res.st(t_res.att(162,0,3,t_res.timed(180001)))='accepted' and not (t_res.one(t_res.rec(3))->>'success')::boolean,'benchmark 1 ms over the limit is stored but not successful');
select t_support.check(t_res.st(t_res.att(163,0,4,t_res.timed(1000,3)))='accepted' and not (t_res.one(t_res.rec(4))->>'success')::boolean,'incomplete laps are stored but not successful');
select t_support.check(t_res.st(t_res.att(164,0,5,t_res.timed(1000,4,'not_yet')))='accepted' and not (t_res.one(t_res.rec(5))->>'success')::boolean,'fast benchmark with a not-yet criterion is not successful');
select t_support.check(t_res.one(t_res.rec(2))-array['revision','deleted','success','updatedAt']=t_res.att(161,0,2,t_res.timed(180000)) and (t_res.one(t_res.rec(2))->>'revision')::int=1 and not (t_res.one(t_res.rec(2))->>'deleted')::boolean and t_res.one(t_res.rec(2)) ? 'updatedAt','stored record is exactly the operation plus revision/deleted/success/updatedAt');

-- ---- Attempt identity is immutable across corrections and tombstones --------
select t_res.act('postgres');
insert into result_curriculum select 'audit-version-2',level,skill_id,criteria from result_curriculum where version='templates-b50c7f987e101b7e' and skill_id like 'LittleSplash1:%';
select t_res.act('7');
select t_support.check(t_res.st(t_res.att(170,1,1,t_res.ls('successful','successful','2026-10-05T09:00:00Z','LittleSplash1:2')))='rejected','correction cannot change skillId');
select t_support.check(t_res.st(t_res.att(171,1,1,t_res.ls(),'{"curriculumVersion":"audit-version-2"}'))='rejected','correction cannot change curriculumVersion (even to another valid version)');
select t_support.check(t_res.st(t_res.att(172,1,1,t_res.ls('successful','successful','2026-10-05T08:00:00Z')))='rejected','correction cannot change createdAt');
select t_support.check(t_res.st(t_res.att(173,1,1,'{}','{"action":"delete","curriculumVersion":"audit-version-2"}'))='rejected','tombstone cannot change curriculumVersion');
select t_support.check(t_res.st(t_res.att(174,1,1,t_res.ls())||jsonb_build_object('enrollmentId',t_res.enr(2)))='rejected','record cannot move to another enrollment');
select t_support.check(t_res.st(t_res.att(175,1,1,t_res.ls())||'{"lessonDate":"2026-10-12"}')='rejected','record cannot move to another lesson date');
select t_support.check(t_res.st(t_res.op(176,1)||jsonb_build_object('kind','attempt','payload',t_res.ls()))='rejected','record cannot change kind');
select t_support.check(t_res.ap(t_res.att(177,1,1,t_res.ls('not_yet','successful')))->>'revision'='2' and not (t_res.one(t_res.rec(1))->>'success')::boolean,'a correction that keeps identity is accepted and success is recomputed');
select t_support.check(t_res.ap(t_res.att(178,2,1,'{}','{"action":"delete"}'))->>'revision'='3' and (t_res.one(t_res.rec(1))->>'deleted')::boolean and t_res.one(t_res.rec(1))->>'curriculumVersion'='templates-b50c7f987e101b7e' and not (t_res.one(t_res.rec(1))->>'success')::boolean,'tombstone is revision 3, keeps curriculumVersion and is never successful');
select t_support.check(t_res.st(t_res.att(179,3,1,t_res.ls('successful','successful','2026-10-05T08:00:00Z')))='rejected','after a tombstone the original createdAt still binds');
select t_support.check(t_res.st(t_res.att(180,3,1,t_res.ls('successful','successful','2026-10-05T09:00:00Z','LittleSplash1:2')))='rejected','after a tombstone the original skillId still binds');
select t_support.check(t_res.ap(t_res.att(181,3,1,t_res.ls()))->>'revision'='4','re-recording with the original identity continues the revision chain');
select t_support.check((select array_agg((h->>'revision')::int order by (h->>'revision')::int)=array[1,2,3,4] and bool_and((h->'record'->>'deleted')::boolean=((h->>'revision')::int=3)) and bool_and((h->'record'->>'revision')=(h->>'revision')) from jsonb_array_elements(t_res.snap()->'history') h where h->>'recordId'=t_res.rec(1)),'history keeps every revision including the tombstone');

-- ---- Conflicts and supervisor review ----------------------------------------
select t_support.check(t_res.ap(t_res.op(200,1))=jsonb_build_object('operationId','7a000000-0000-0000-0000-000000000200','status','pending_review','revision',2,'reason','revision_conflict'),'stale baseRevision is pending_review at the current revision');
select t_support.check(t_res.rev(t_res.arec(1))=2 and t_res.one(t_res.arec(1))->'payload'->>'status'='absent','pending review is not silently applied');
select t_support.check(t_res.ap(t_res.op(200,1))->>'status'='pending_review' and (select count(*)=1 from jsonb_array_elements(t_res.snap()->'conflicts')),'conflict retry stays pending_review and records one conflict only');
select t_support.check(t_res.conflict(200)->'operation'=t_res.op(200,1) and t_res.conflict(200)->'current'=t_res.one(t_res.arec(1)) and not (t_res.conflict(200)->>'resolved')::boolean and (select array_agg(k order by k)=array['current','id','operation','resolved'] from jsonb_object_keys(t_res.conflict(200)) k),'conflict exposes exactly id/operation/current/resolved');
select t_support.check(t_res.st(t_res.op(201,1)||'{"payload":{"status":"late"}}')='rejected' and (select count(*)=1 from jsonb_array_elements(t_res.snap()->'conflicts')),'an invalid stale operation is rejected, never queued for review');
select t_res.refused($q$select t_res.resolve(200,'incoming',2)$q$,'instructor cannot resolve a conflict');
select t_res.act('2');
select t_res.fails($q$select t_res.resolve(200,'merge',2)$q$,'unknown resolution choice rejected','Invalid conflict');
select t_res.fails($q$select result_admin(t_res.sid(),'resolve','{"id":"00000000-0000-0000-0000-00000000dead","choice":"current","expectedRevision":2}')$q$,'unknown conflict rejected','Invalid conflict');
select t_res.fails($q$select result_admin(t_res.sibling_sid(),'resolve',jsonb_build_object('id',t_res.conflict(200)->>'id','choice','incoming','expectedRevision',2))$q$,'a conflict cannot be resolved through another session the caller supervises','Invalid conflict');
select t_res.fails($q$select result_admin(t_res.sid(),'purge')$q$,'unknown admin action rejected','Invalid action');
select t_support.check(t_res.resolve(200,'current',2)='{"resolved":true}' and t_res.rev(t_res.arec(1))=2 and t_res.one(t_res.arec(1))->'payload'->>'status'='absent' and (t_res.conflict(200)->>'resolved')::boolean and t_res.conflict(200)->'operation'=t_res.op(200,1),'choice current keeps the record and retains the reviewed operation');
select t_res.act('postgres');
select id as reviewed_id, resolved_by as reviewer, resolved_at as reviewed_at from result_conflicts
 where operation->>'operationId'='7a000000-0000-0000-0000-000000000200' \gset
select t_res.act('2');
select t_support.check(t_res.resolve(200,'current',2)='{"resolved":true}','retry of current succeeds');
select t_res.fails($q$select t_res.resolve(200,'incoming',2)$q$,'cannot change current to incoming','Conflict changed; refresh review');
select t_support.check(t_res.rev(t_res.arec(1))=2,'retries keep revision 2');
select t_res.act('postgres');
select t_support.check((select resolution='current' and resolved_by=:'reviewer' and resolved_at=:'reviewed_at' from result_conflicts where id=:'reviewed_id'),'review metadata retained');
select t_support.check((select count(*)=1 from audit_events where action='result_conflict_resolved' and subject_id=:'reviewed_id'),'one audit event for current');
select t_res.act('postgres');
select t_support.check((select resolution='current' and resolved_by=t_support.uid(7) and resolved_at is not null and success is not null from result_conflicts where operation->>'operationId'='7a000000-0000-0000-0000-000000000200'),'review audit (choice, reviewer, time) retained');
select t_res.act('7');
select t_support.check(t_res.st(t_res.op(202,1))='pending_review','second stale edit pending');
select t_support.check(t_res.ap(t_res.op(203,2,1,1,'2026-10-05','{"payload":{"status":"unmarked"}}'))->>'revision'='3','concurrent third edit accepted as revision 3');
select t_res.act('2');
select t_res.fails($q$select t_res.resolve(202,'incoming',2)$q$,'review of revision 2 cannot overwrite unseen revision 3','Conflict changed; refresh review');
select t_res.fails($q$select t_res.resolve(202,'incoming')$q$,'omitting expectedRevision falls back to the conflict-time revision and is equally guarded','Conflict changed; refresh review');
select t_res.fails($q$select t_res.resolve(202,'current',2)$q$,'even keeping current requires a fresh review','Conflict changed; refresh review');
select t_support.check(t_res.rev(t_res.arec(1))=3 and not (t_res.conflict(202)->>'resolved')::boolean,'failed reviews change nothing');
select t_support.check(t_res.resolve(202,'incoming',3)='{"resolved":true}' and t_res.rev(t_res.arec(1))=4 and t_res.one(t_res.arec(1))->>'operationId'='7a000000-0000-0000-0000-000000000202' and t_res.one(t_res.arec(1))->'payload'->>'status'='present','choice incoming becomes the next revision');
select t_res.act('postgres');
select id as reviewed_id, resolved_by as reviewer, resolved_at as reviewed_at from result_conflicts
 where operation->>'operationId'='7a000000-0000-0000-0000-000000000202' \gset
select t_res.act('2');
select t_support.check(t_res.resolve(202,'incoming',3)='{"resolved":true}','retry of incoming succeeds');
select t_res.fails($q$select t_res.resolve(202,'current',3)$q$,'cannot change incoming to current','Conflict changed; refresh review');
select t_support.check(t_res.rev(t_res.arec(1))=4,'retries keep revision 4');
select t_res.act('postgres');
select t_support.check((select resolution='incoming' and resolved_by=:'reviewer' and resolved_at=:'reviewed_at' from result_conflicts where id=:'reviewed_id'),'review metadata retained');
select t_support.check((select count(*)=1 from audit_events where action='result_conflict_resolved' and subject_id=:'reviewed_id'),'one audit event for incoming');
select t_res.act('2');
select t_support.check((select count(*)=4 from jsonb_array_elements(t_res.snap()->'history') h where h->>'recordId'=t_res.arec(1)) and (t_res.conflict(202)->>'resolved')::boolean,'incoming resolution is recorded in history and the conflict is kept');
select t_res.act('7');
select t_support.check(t_res.ap(t_res.op(202,1))->>'status'='pending_review' and t_res.rev(t_res.arec(1))=4,'retrying a reviewed operation never re-applies it');
select t_support.check(t_res.ap(t_res.op(204,5,1,1,'2026-10-12'))=jsonb_build_object('operationId','7a000000-0000-0000-0000-000000000204','status','pending_review','revision',0,'reason','revision_conflict') and t_res.conflict(204)->'current'='null'::jsonb,'nonzero base for a record the server has never seen is pending at revision 0');
select t_res.act('2');
select t_res.fails($q$select t_res.resolve(204,'incoming',1)$q$,'expectedRevision must be 0 when no accepted record exists','Conflict changed; refresh review');
select t_support.check(t_res.resolve(204,'incoming',0)='{"resolved":true}' and t_res.rev(t_res.arec(1,'2026-10-12'))=1,'expectedRevision 0 accepts the incoming version as revision 1');
select t_res.act('7');
select t_support.check(t_res.st(t_res.op(205,3,1,2,'2026-10-12'))='pending_review' and t_res.st(t_res.op(206,0,1,2,'2026-10-12'))='accepted','a record is created while a no-record conflict waits');
select t_res.act('2');
select t_res.fails($q$select t_res.resolve(205,'incoming',0)$q$,'expectedRevision 0 is stale once a record exists','Conflict changed; refresh review');
select t_support.check(t_res.resolve(205,'current',1)='{"resolved":true}' and t_res.one(t_res.arec(2,'2026-10-12'))->>'operationId'='7a000000-0000-0000-0000-000000000206','fresh review keeps the newer record');
select t_res.act('8');
select t_support.check(t_res.st(t_res.op(207,7,2,3))='pending_review','instructor B has a pending conflict in class 2');

-- ---- Read scoping ------------------------------------------------------------
select t_res.act('2');
select t_support.check((select count(distinct r->>'classId')=2 from jsonb_array_elements(t_res.snap()->'records') r) and (select count(distinct c->'operation'->>'classId')=2 from jsonb_array_elements(t_res.snap()->'conflicts') c) and (select array_agg(k order by k)=array['conflicts','history','records','schemaVersion'] from jsonb_object_keys(t_res.snap()) k),'supervisor reads records and conflicts for every class');
select t_support.check((select count(*)>0 and bool_and(r->>'classId'=t_res.cls(2)::text) from jsonb_array_elements(t_res.snap(2)->'records') r) and (select count(*)>0 and bool_and(h->'record'->>'classId'=t_res.cls(2)::text) from jsonb_array_elements(t_res.snap(2)->'history') h) and (select count(*)=1 and bool_and(c->'operation'->>'classId'=t_res.cls(2)::text) from jsonb_array_elements(t_res.snap(2)->'conflicts') c),'classId filter narrows records, history and conflicts');
select t_support.check((select bool_or((r->>'deleted')::boolean) from jsonb_array_elements(t_res.snap(1)->'history') h, lateral (select h->'record' as r) x),'snapshot history includes tombstones');
select t_res.act('7');
select t_support.check((select count(*)>0 and bool_and(r->>'classId'=t_res.cls(1)::text) from jsonb_array_elements(t_res.snap()->'records') r) and (select count(*)>0 and bool_and(h->'record'->>'classId'=t_res.cls(1)::text) from jsonb_array_elements(t_res.snap()->'history') h) and (select count(*)>0 and bool_and(c->'operation'->>'classId'=t_res.cls(1)::text) from jsonb_array_elements(t_res.snap()->'conflicts') c),'instructor A reads only own class records, history and conflicts');
select t_support.check(t_res.snap(2)=jsonb_build_object('schemaVersion',1,'records','[]'::jsonb,'conflicts','[]'::jsonb,'history','[]'::jsonb),'classId filter cannot widen an instructor''s scope');
select t_res.act('8');
select t_support.check((select count(*)=1 and bool_and(r->>'classId'=t_res.cls(2)::text) from jsonb_array_elements(t_res.snap()->'records') r) and (select bool_and(c->'operation'->>'classId'=t_res.cls(2)::text) from jsonb_array_elements(t_res.snap()->'conflicts') c),'instructor B reads only own class');
select t_res.act('9');
select t_res.refused($q$select t_res.snap()$q$,'unassigned account cannot read results');
select t_res.refused($q$select t_res.ap(t_res.op(208,4))$q$,'unassigned account cannot write results');
select t_res.act('5');
select t_res.refused($q$select t_res.snap()$q$,'owner of another session cannot read results');
select t_res.refused($q$select t_res.ap(t_res.op(208,4))$q$,'owner of another session cannot write results');
select t_res.refused($q$select result_admin(t_res.sid(),'grants')$q$,'owner of another session cannot list grants');
select t_res.act('anon');
select t_res.denied($q$select t_res.reg()$q$,'anonymous cannot call the registry RPC');
select t_res.denied($q$select t_res.snap()$q$,'anonymous cannot call the snapshot RPC');
select t_res.denied($q$select t_res.ap(t_res.op(208,4))$q$,'anonymous cannot call the apply RPC');
select t_res.denied($q$select result_admin(t_res.sid(),'grants')$q$,'anonymous cannot call the admin RPC');
select t_res.denied($q$select t_res.mint(1,'X','[]')$q$,'anonymous cannot mint');

-- ---- Grants --------------------------------------------------------------------
select t_res.act('2');
select t_res.denied($q$select t_res.mint(1,'X',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))$q$,'even the session owner cannot mint from the browser role');
select t_res.denied($q$select app_private.result_validate(t_res.op(1),t_res.sid())$q$,'validation helper is not callable by API roles');
select t_res.denied($q$select app_private.result_use_grant('audit-upload-A1',false,null,false)$q$,'grant lookup helper is not callable by API roles');
select t_res.act('service');
select t_res.refused($q$select t_res.snap()$q$,'service role without a capability has no ambient read access');
select t_res.refused($q$select t_res.ap(t_res.op(208,4))$q$,'service role without a capability has no ambient write access');
select t_res.denied($q$select t_res.reg()$q$,'service role cannot call the registry RPC');
select t_res.refused($q$select t_res.mint(1,'X',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{}','8')$q$,'mint requires a creator who is a supervisor of the session or the holder of that very entry');
select t_res.fails($q$select t_res.mint(1,'X',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{"datasetId":"decksupervisor:80000000-0000-0000-0000-0000000000ff"}')$q$,'mint rejects a foreign dataset','Invalid binding');
select t_res.fails($q$select t_res.mint(1,'X',jsonb_build_array(t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))))$q$,'mint cannot bind instructor A to instructor B''s class','Invalid class binding');
select t_res.fails($q$select t_res.mint(1,'X',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(3,3,'3')))))$q$,'mint cannot bind an enrollment from another class','Invalid enrollment binding');
select t_res.fails($q$select t_res.mint(1,'X',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,8,'1')))))$q$,'mint cannot bind an unknown enrollment','Invalid enrollment binding');
select t_res.fails($q$select t_res.mint(1,'X','[]')$q$,'mint requires at least one class','Invalid binding');
select t_res.fails($q$select t_res.mint(1,'X',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),'{"uploadHash":"audit-upload-plaintext-token"}')$q$,'mint refuses anything that is not a SHA-256 hex digest','Invalid binding');
select t_res.fails($q$select t_res.mint(1,'X',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))),jsonb_build_object('readHash',encode(sha256(convert_to('audit-upload-X','UTF8')),'hex')))$q$,'upload and read capabilities must differ','Invalid binding');
select t_support.check((select array_agg(k order by k)=array['expiresAt','id'] from jsonb_object_keys(t_res.mint(1,'A1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))))) k),'mint returns only id and expiry');
select t_res.mint(1,'A2',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2')))));
select t_res.mint(2,'B1',jsonb_build_array(t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3')))));
select t_res.fails($q$select t_res.mint(1,'A1',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))$q$,'a capability hash can never be issued twice','23505');
select t_res.act('postgres');
select t_support.check((select count(*)=3 and bool_and(expires_at=now()+interval '30 days' and read_expires_at=now()+interval '12 hours' and not revoked and creator_id=t_support.uid(7) and upload_hash ~ '^[a-f0-9]{64}$' and read_hash ~ '^[a-f0-9]{64}$' and upload_hash<>read_hash) from result_grants where session_id=t_res.sid()),'each redemption is an independent grant: upload 30 days, read 12 hours');
select t_support.check(not exists(select 1 from result_grants g where g::text like '%audit-upload-%' or g::text like '%audit-read-%'),'only hashes are stored, never a raw capability');
select t_res.act('service');
select t_support.check((select count(*)>0 and bool_and(r->>'classId'=t_res.cls(1)::text and r->>'enrollmentId' in (t_res.enr(1)::text,t_res.enr(2)::text)) from jsonb_array_elements(t_res.read('A1')->'records') r) and (select bool_and(h->'record'->>'classId'=t_res.cls(1)::text) from jsonb_array_elements(t_res.read('A1')->'history') h) and (select count(*)>0 and bool_and(c->'operation'->>'classId'=t_res.cls(1)::text) from jsonb_array_elements(t_res.read('A1')->'conflicts') c),'read capability returns only the grant''s class and enrollments');
select t_support.check((select count(*)=1 and bool_and(r->>'enrollmentId'=t_res.enr(3)::text) from jsonb_array_elements(t_res.read('B1')->'records') r),'instructor B''s read capability is scoped to B');
select t_support.check(result_snapshot(t_res.other_sid(),t_res.cls(2),'audit-read-A1')::jsonb->'records'='[]'::jsonb and result_snapshot(t_res.other_sid(),null,'audit-read-A1')::jsonb=t_res.read('A1'),'a read capability ignores a caller-supplied session and cannot be widened by classId');
select t_res.refused($q$select result_snapshot(null,null,'audit-upload-A1')::jsonb$q$,'upload capability cannot read');
select t_res.refused($q$select t_res.ap(t_res.op(210,4),'audit-read-A1')$q$,'read capability cannot upload');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-read-A1')$q$,'read capability cannot even fetch a duplicate receipt');
select t_res.refused($q$select t_res.ap(t_res.op(210,4),'audit-upload-unknown')$q$,'unknown capability denied');
select t_res.refused($q$select t_res.ap(t_res.op(210,4),'')$q$,'empty capability denied');
select t_res.refused($q$select result_snapshot(null,null,'')::jsonb$q$,'empty read capability denied');
select t_support.check(t_res.ap(t_res.op(210,4),'audit-upload-A1')->>'revision'='5' and t_res.st(t_res.op(210,4),'audit-upload-A1')='already_accepted','upload capability writes within its scope and retries idempotently');
select t_support.check(t_res.st(t_res.op(1),'audit-upload-A2')='already_accepted','a second independent grant for the same instructor works');
select t_res.refused($q$select t_res.ap(t_res.op(211,1,2,3),'audit-upload-A1')$q$,'capability cannot write another instructor''s class');
select t_res.refused($q$select t_res.ap(t_res.op(211,0,1,3),'audit-upload-A1')$q$,'capability cannot write an enrollment outside the grant');
select t_res.refused($q$select t_res.ap(t_res.op(4,0,2,3),'audit-upload-A1')$q$,'capability cannot fetch another instructor''s accepted receipt');
select t_support.check(t_res.st(t_res.op(212,1,2,3)||'{"payload":{"status":"absent"}}','audit-upload-B1')='accepted','instructor B''s capability writes B''s class');
select t_res.act('7');
select t_res.refused($q$select t_res.ap(t_res.op(210,4),'audit-upload-A1')$q$,'a capability is refused outside the server''s service role (instructor)');
select t_res.refused($q$select t_res.read('A1')$q$,'a read capability is refused outside the service role (instructor)');
select t_res.act('2');
select t_res.refused($q$select t_res.ap(t_res.op(210,4),'audit-upload-A1')$q$,'a capability is refused outside the service role (supervisor)');
select t_res.refused($q$select t_res.read('B1')$q$,'a read capability is refused outside the service role (supervisor)');

-- Grants never expand: a new swimmer and a newly assigned class after minting.
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(2,2,'2'),t_res.sw(5,5,'5'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3'))),t_res.course(3,1,jsonb_build_array(t_res.sw(6,6,'6')))));
select t_support.check(t_res.st(t_res.op(220,0,1,5))='accepted' and t_res.st(t_res.op(221,0,3,6))='accepted','supervisor records results for the new swimmer and new class');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(222,1,1,5),'audit-upload-A1')$q$,'old grant does not expand to a swimmer added later');
select t_res.refused($q$select t_res.ap(t_res.op(222,1,3,6),'audit-upload-A1')$q$,'old grant does not expand to a class assigned later');
select t_support.check((select bool_and(r->>'enrollmentId' in (t_res.enr(1)::text,t_res.enr(2)::text)) from jsonb_array_elements(t_res.read('A1')->'records') r) and (select bool_and(h->'record'->>'enrollmentId' in (t_res.enr(1)::text,t_res.enr(2)::text)) from jsonb_array_elements(t_res.read('A1')->'history') h),'old read capability does not expand either');
select t_res.mint(1,'A3',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(5,5,'5'))),t_res.course(3,1,jsonb_build_array(t_res.sw(6,6,'6')))));
select t_support.check(t_res.st(t_res.op(222,1,1,5),'audit-upload-A3')='accepted' and t_res.st(t_res.op(223,1,3,6),'audit-upload-A3')='accepted','only a newly redeemed grant covers the new scope');

-- Grant administration.
select t_res.act('7');
select t_res.refused($q$select result_admin(t_res.sid(),'grants')$q$,'instructor cannot list grants');
select t_res.refused($q$select result_admin(t_res.sid(),'revoke',jsonb_build_object('id','00000000-0000-0000-0000-000000000000'))$q$,'instructor cannot revoke grants');
select t_res.act('2');
select t_support.check((select count(*)=4 and bool_and((select array_agg(k order by k) from jsonb_object_keys(g) k)=array['expiresAt','id','instructorId','revoked']) and bool_and(not (g->>'revoked')::boolean) and count(*) filter (where g->>'instructorId'=t_res.ins(1)::text)=3 from jsonb_array_elements(result_admin(t_res.sid(),'grants')->'grants') g),'grant list exposes only id/instructorId/expiresAt/revoked');
create temp table audit_grant on commit drop as select (g->>'id')::uuid as id,g->>'instructorId' as instructor from jsonb_array_elements(result_admin(t_res.sid(),'grants')->'grants') g;
grant select on audit_grant to authenticated;
select t_res.act('postgres');
delete from audit_grant where id not in (select id from result_grants where upload_hash=encode(sha256(convert_to('audit-upload-A2','UTF8')),'hex'));
select t_res.act('5');
select result_admin(t_res.other_sid(),'revoke',jsonb_build_object('id',(select id from audit_grant)));
select t_res.act('service');
select t_support.check(t_res.st(t_res.op(1),'audit-upload-A2')='already_accepted','another session''s owner cannot revoke this session''s grant');
select t_res.act('2');
select t_support.check(result_admin(t_res.sid(),'revoke',jsonb_build_object('id',(select id from audit_grant)))='{}'::jsonb and (select count(*) filter (where (g->>'revoked')::boolean)=1 and bool_and((g->>'revoked')::boolean=((g->>'id')::uuid=(select id from audit_grant))) from jsonb_array_elements(result_admin(t_res.sid(),'grants')->'grants') g),'supervisor revokes exactly one grant');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A2')$q$,'revoked grant cannot fetch even a duplicate receipt');
select t_res.refused($q$select t_res.read('A2')$q$,'revoked grant cannot read');
select t_support.check(t_res.st(t_res.op(1),'audit-upload-A1')='already_accepted' and t_res.read('A1') is not null,'revoking one redemption leaves the other redemption working');

-- ---- Binding state is rechecked on every request, before any duplicate receipt. -----------------
-- (changed from the old suite: the binding is the live schedule. Each breakage is made through the
-- real schedule RPCs inside a savepoint; refusal is checked, then the savepoint is rolled back so the
-- next breakage starts from the intact state. That a breakage is NOT undone by restoring the schedule
-- is tested in t05_50.)
select t_res.act('postgres');
savepoint entry_removed;
select t_res.act('2');
select count(*) from public.replace_session_instructors(t_res.sid(), jsonb_build_array(jsonb_build_object('id', t_res.ins(2), 'display_name', 'Dana')), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'inactive instructor: duplicate receipt denied');
select t_res.refused($q$select t_res.ap(t_res.op(230,5),'audit-upload-A1')$q$,'inactive instructor: new upload denied');
select t_res.refused($q$select t_res.read('A1')$q$,'inactive instructor: read denied');
select t_res.fails($q$select t_res.mint(1,'A4',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))$q$,'inactive instructor: no new grant can be minted','Invalid class binding');
select t_support.check(t_res.st(t_res.op(4,0,2,3),'audit-upload-B1')='already_accepted','another instructor''s grant is unaffected');
select t_res.act('7');
select t_res.refused($q$select t_res.snap()$q$,'inactive instructor: website read denied');
select t_res.refused($q$select t_res.ap(t_res.op(1))$q$,'inactive instructor: website duplicate receipt denied');
select t_res.refused($q$select t_res.reg()$q$,'inactive instructor: registry read denied');
rollback to savepoint entry_removed;

savepoint class_removed;
select t_res.act('2');
select count(*) from public.replace_classes(t_res.sid(), t_res.classes_json(array['A']), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'inactive class: duplicate receipt denied');
select t_res.refused($q$select t_res.read('A1')$q$,'inactive class: read denied');
select t_res.act('7');
select t_res.refused($q$select t_res.ap(t_res.op(1))$q$,'inactive class: website write denied');
rollback to savepoint class_removed;

savepoint class_reassigned;
select t_res.act('2');
select count(*) from public.replace_classes(t_res.sid(), t_res.classes_json('{}', 'A', t_res.ins(2)), t_sched.rev(t_res.sid()));
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'reassigned class: duplicate receipt denied (replaces the old inactive-assignment case)');
select t_res.refused($q$select t_res.read('A1')$q$,'reassigned class: read denied (replaces the old inactive-assignment case)');
select t_res.act('7');
select t_res.refused($q$select t_res.ap(t_res.op(1))$q$,'reassigned class: website write denied (replaces the old inactive-assignment case)');
rollback to savepoint class_reassigned;

savepoint unlinked;
select t_res.act('2');
select public.unlink_session_instructor(t_res.sid(), t_res.ins(1));
select t_res.act('7');
select t_res.refused($q$select t_res.snap()$q$,'unlinked account: website read denied');
select t_res.refused($q$select t_res.ap(t_res.op(1))$q$,'unlinked account: website write denied');
select t_res.act('service');
select t_res.refused($q$select t_res.ap(t_res.op(1),'audit-upload-A1')$q$,'unlinked account: device duplicate receipt denied');
rollback to savepoint unlinked;
select t_res.act('service');
-- control: with the breakages rolled back the original receipt is served again (the refusals above
-- were caused by the breakages, not by the fixture). That reinstating does NOT revive is t05_50.
select t_support.check(t_res.st(t_res.op(1),'audit-upload-A1')='already_accepted' and t_res.read('A1') is not null,'control: with the schedule intact the original durable receipt and the read grant work');


-- ---- Transfers, removals and history ------------------------------------------
select t_res.act('2');
select t_res.fails($q$select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3'),t_res.sw(2,2,'4'))),t_res.course(3,1,jsonb_build_array(t_res.sw(6,6,'6')))))$q$,'a transfer cannot reuse the old enrollment ID','23505');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(5,5,'5',false))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3'),t_res.sw(2,4,'4'))),t_res.course(3,1,jsonb_build_array(t_res.sw(6,6,'6')))));
select t_support.check(not (t_res.swimmer(1,2)->>'active')::boolean and t_res.swimmer(1,2)->>'sourceId'=t_res.ssid(2) and not (t_res.swimmer(1,2) ?| array['matchKey','matchKeys']),'omitted enrollment becomes inactive and is still returned with its identity');
select t_support.check(not (t_res.swimmer(1,5)->>'active')::boolean,'PUT active:false is stored inactive');
select t_support.check((t_res.swimmer(2,4)->>'active')::boolean and t_res.swimmer(2,4)->>'sourceId'=t_res.ssid(2) and (t_res.swimmer(1,1)->>'active')::boolean,'transfer creates a new active enrollment in the destination class');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'),t_res.sw(5,5,'5',false))),t_res.course(2,2,jsonb_build_array(t_res.sw(3,3,'3'),t_res.sw(2,4,'4'))),t_res.course(3,1,jsonb_build_array(t_res.sw(6,6,'6')))));
select t_support.check(not (t_res.swimmer(1,2)->>'active')::boolean and not (t_res.swimmer(1,5)->>'active')::boolean and jsonb_array_length(t_res.reg()->'courses'->0->'swimmers')+jsonb_array_length(t_res.reg()->'courses'->1->'swimmers')+jsonb_array_length(t_res.reg()->'courses'->2->'swimmers')=6,'repeating the PUT keeps inactive enrollments inactive and keeps every historical enrollment');
select t_support.check(t_res.one(t_res.arec(2)) is not null and (select count(*)>0 from jsonb_array_elements(t_res.snap(1)->'history') h where h->'record'->>'enrollmentId'=t_res.enr(2)::text),'results recorded before the transfer are retained under the old enrollment');
select t_support.check(t_res.ap(t_res.op(240,1,1,2,'2026-10-05','{"payload":{"status":"absent"}}'))->>'revision'='2','supervisor can still correct an existing record of a removed enrollment');
select t_support.check(t_res.ap(t_res.op(241,2,1,2)||'{"action":"delete","payload":{}}')->>'revision'='3','supervisor can still tombstone an existing record of a removed enrollment');
select t_support.check(t_res.st(t_res.op(242,0,1,2)||jsonb_build_object('kind','attempt','recordId',t_res.rec(20),'payload',t_res.ls()))='rejected' and t_res.one(t_res.rec(20)) is null,'a removed enrollment cannot receive a new record');
select t_support.check(t_res.st(t_res.op(243,0,2,2))='rejected','the old enrollment cannot be used in the destination class');
select t_res.act('8');
select t_support.check(t_res.st(t_res.op(244,0,2,4))='accepted','the new enrollment records results in the destination class');
select t_support.check(t_res.reg()->'courses'->0->'swimmers' @> jsonb_build_array(jsonb_build_object('enrollmentId',t_res.enr(4))) and not exists(select 1 from jsonb_array_elements(t_res.snap()->'records') r where r->>'enrollmentId'=t_res.enr(2)::text),'destination instructor sees the new enrollment but not the previous class history');
select t_res.act('service');
select t_res.fails($q$select t_res.mint(1,'A5',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(2,2,'2')))))$q$,'a removed enrollment cannot be bound into a new grant','Invalid enrollment binding');
select t_support.check(exists(select 1 from jsonb_array_elements(t_res.read('A1')->'history') h where h->'record'->>'enrollmentId'=t_res.enr(2)::text and (h->'record'->>'deleted')::boolean),'an existing read grant still returns the retained history and tombstone');

-- ---- Privacy and storage boundary ------------------------------------------------
select t_res.act('postgres');
do $$ declare t text; hits bigint; total bigint:=0; begin
 for t in select tablename from pg_tables where schemaname='public' and tablename like 'result\_%' loop
  execute format('select count(*) from public.%I x where x::text like %L',t,'%DO-NOT-PERSIST%') into hits; total:=total+hits;
 end loop;
 perform t_support.check(total=0,'no rejected free text, name or contact value reached any result table');
end $$;
select t_support.check(not exists(select 1 from information_schema.columns where table_schema='public' and table_name like 'result\_%' and column_name ~* '(name|email|phone|contact|address|birth|guardian|note|comment)'),'no result table has a name, contact or free-text column');
select t_support.check((select bool_and((select count(*)=0 from jsonb_object_keys(c.operation) k where k not in ('operationId','sessionId','datasetId','classId','enrollmentId','recordId','kind','action','baseRevision','lessonDate','curriculumVersion','payload'))) from result_conflicts c) and (select bool_and((select count(*)=0 from jsonb_object_keys(r.record) k where k not in ('operationId','sessionId','datasetId','classId','enrollmentId','recordId','kind','action','baseRevision','lessonDate','curriculumVersion','payload','revision','deleted','success','updatedAt'))) from result_history r),'stored operations, conflicts and history contain only contract fields');
select t_support.check((select bool_and(case when record->>'kind'='attendance' then record->'payload' in ('{}'::jsonb,'{"status":"present"}','{"status":"absent"}','{"status":"unmarked"}') else (select count(*)=0 from jsonb_object_keys(record->'payload') k where k not in ('skillId','createdAt','submittedAt','results','timed')) end) from result_history),'stored payloads contain only enumerated statuses and catalog criteria');
select t_support.check((select count(*)=10 and bool_and(c.relrowsecurity) from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname like 'result\_%') and not exists(select 1 from pg_policies where schemaname='public' and tablename like 'result\_%'),'all 10 result tables have RLS enabled and no policy grants direct access');
select t_support.check(not exists(select 1 from pg_class c,unnest(array['anon','authenticated']) r where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname like 'result\_%' and (has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),'anon and authenticated hold no table or column privilege on result tables');
select t_res.act('2');
select t_res.denied('select * from public.'||t,'direct select denied: '||t) from unnest(array['result_datasets','result_courses','result_enrollments','result_aliases','result_grants','result_records','result_history','result_operations','result_conflicts','result_curriculum']) t;
select t_res.denied($q$insert into public.result_records values(t_res.sid(),'x',t_res.cls(1),t_res.enr(1),1,'{}')$q$,'direct insert denied');
select t_res.denied($q$update public.result_grants set revoked=false$q$,'direct update denied');
select t_res.denied($q$delete from public.result_history$q$,'direct delete denied');
select t_res.denied($q$update public.result_enrollments set active=true$q$,'direct registry update denied');
select t_res.act('postgres');
rollback;
