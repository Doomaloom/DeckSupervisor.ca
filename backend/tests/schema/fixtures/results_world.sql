-- fixtures/results_world.sql (M5-5): helpers of the results tests, on top of fixtures/schedule_world.sql
-- (included first, and t_sched.world() called, by every t05 file). Helpers live in schema t_res.
-- Persona numbers keep the numbering of the old results suite (backend/tests/rls/rls_results_sync.sql)
-- so that the ported assertions read the same:
--   '2' supervisor of S1 (Casey, account 7)      '7' instructor A (Jo, account 5, classes A and B)
--   '8' instructor B (Dana, account 10, class C) '9' unassigned (Sam, account 9)
--   '5' supervisor of ANOTHER session (Priya, account 11, session S2)
--   'postgres' the owner, 'service' the privileged server client, 'anon'
-- Class numbers of the old suite: cls(1) = A (Jo), cls(2) = C (Dana), cls(3) = B (Jo); instructor
-- (schedule entry) numbers: ins(1) = Jo's entry, ins(2) = Dana's entry. All ids are synthetic.
\set ON_ERROR_STOP on

create schema t_res;
-- Only test helpers need to be callable across role switches.
alter default privileges in schema t_res grant execute on functions to public;
grant usage on schema t_res to public;

create function t_res.sid() returns uuid language sql stable as $$select t_support.id('S1')$$;
create function t_res.other_sid() returns uuid language sql stable as $$select t_support.id('S2')$$;
create function t_res.sibling_sid() returns uuid language sql stable as $$select t_support.id('S3')$$;
create function t_res.ds() returns text language sql immutable as $$select 'decksupervisor:80000000-0000-0000-0000-0000000000a1'$$;
create function t_res.ins(n int) returns uuid language sql stable as $$select t_support.id(case n when 1 then 'si_jo' else 'si_dana' end)$$;
create function t_res.cls(n int) returns uuid language sql stable as $$select t_support.id(case n when 1 then 'cA' when 2 then 'cC' else 'cB' end)$$;
create function t_res.enr(n int) returns uuid language sql immutable as $$select ('90000000-0000-0000-0000-0000000000a'||n)::uuid$$;
create function t_res.rec(n int) returns text language sql immutable as $$select 'a1000000-0000-0000-0000-'||lpad(n::text,12,'0')$$;
create function t_res.arec(e int,d text default '2026-10-05') returns text language sql stable as $$select 'attendance:'||t_res.enr(e)||':'||d$$;
create function t_res.acct(who text) returns uuid language sql immutable as $$
  select t_support.uid(case who when '2' then 7 when '7' then 5 when '8' then 10 when '9' then 9 when '5' then 11 else who::int end) $$;
-- who: 'postgres', 'service', 'anon', or an old persona number (see the header).
create function t_res.act(who text) returns void language plpgsql as $$
begin
  if who = 'postgres' then perform t_support.as_owner();
  elsif who = 'service' then perform t_support.as_service();
  elsif who = 'anon' then perform t_support.as_anon();
  else perform t_support.as_user(t_res.acct(who));
  end if;
end $$;
-- Expect one specific failure (the raised message, or the SQLSTATE of a constraint/cast error);
-- an authority refusal reads "denied", so a typo or an authorization error cannot pass.
create function t_res.fails(statement text,label text,expect text) returns void language plpgsql as $$
declare outcome text:='none';
begin
  begin execute statement; exception when others then
    outcome:=case when sqlstate='42501' then 'denied' when sqlstate='P0001' then sqlerrm else sqlstate end; end;
  if outcome is distinct from expect then raise exception 'FAIL: (expected "%", got "%"): %',expect,outcome,label; end if;
  raise notice 'PASS: % [%]',label,outcome;
end $$;
-- A refusal of authority: SQLSTATE 42501 and exactly the text "not allowed" (uniform, no oracle).
create function t_res.refused(p_sql text,p_label text) returns void language sql as
$$select t_support.denies(p_sql,'42501',p_label,'not allowed')$$;
-- A statement that must succeed: any error is reported as a failed assertion naming the label.
create function t_res.works(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then raise exception 'FAIL: % (raised % %)', p_label, sqlstate, sqlerrm; end;
  raise notice 'PASS: %', p_label;
end $$;
-- A privilege refusal (a missing EXECUTE or table grant): 42501 with PostgreSQL's own text.
create function t_res.denied(p_sql text,p_label text) returns void language sql as
$$select t_support.denies(p_sql,'42501',p_label,'permission denied')$$;

create function t_res.op(n int,base int default 0,c int default 1,e int default 1,d text default '2026-10-05',extra jsonb default '{}') returns jsonb language sql stable as $$
 select jsonb_build_object('operationId','7a000000-0000-0000-0000-'||lpad(n::text,12,'0'),'sessionId',t_res.sid(),'datasetId',t_res.ds(),'classId',t_res.cls(c),'enrollmentId',t_res.enr(e),'recordId',t_res.arec(e,d),'kind','attendance','action','upsert','baseRevision',base,'lessonDate',d,'curriculumVersion','templates-b50c7f987e101b7e','payload',jsonb_build_object('status','present'))||extra $$;
create function t_res.ls(a text default 'successful',b text default 'successful',created text default '2026-10-05T09:00:00Z',skill text default 'LittleSplash1:1') returns jsonb language sql as $$
 select jsonb_build_object('skillId',skill,'createdAt',created,'submittedAt','2026-10-05T09:30:00Z','results',jsonb_build_array(jsonb_build_object('subskillId',skill||':1','status',a),jsonb_build_object('subskillId',skill||':2','status',b))) $$;
create function t_res.timed(elapsed bigint,laps int default 4,first text default 'successful') returns jsonb language sql as $$
 select jsonb_build_object('skillId','Splash7:10','createdAt','2026-10-05T09:00:00Z','submittedAt','2026-10-05T09:30:00Z','results',jsonb_build_array(jsonb_build_object('subskillId','Splash7:10:1','status',first),jsonb_build_object('subskillId','Splash7:10:2','status','successful'),jsonb_build_object('subskillId','Splash7:10:3','status','successful')),'timed',jsonb_build_object('lapsRequired',4,'lapsCompleted',laps,'elapsedMs',elapsed)) $$;
create function t_res.att(n int,base int,r int,payload jsonb,extra jsonb default '{}') returns jsonb language sql stable as $$
 select t_res.op(n,base,1,1,'2026-10-05',jsonb_build_object('kind','attempt','recordId',t_res.rec(r),'payload',payload)||extra) $$;
create function t_res.ap(o jsonb,token text default null) returns jsonb language sql as $$select public.result_apply(t_res.sid(),o,token)$$;
create function t_res.st(o jsonb,token text default null) returns text language sql as $$select public.result_apply(t_res.sid(),o,token)->>'status'$$;
create function t_res.snap(c int default null) returns jsonb language sql as $$select public.result_snapshot(t_res.sid(),case when c is null then null else t_res.cls(c) end)::jsonb$$;
create function t_res.one(record_id text) returns jsonb language sql as $$select r from jsonb_array_elements(t_res.snap()->'records') r where r->>'recordId'=record_id$$;
create function t_res.rev(record_id text) returns int language sql as $$select coalesce((t_res.one(record_id)->>'revision')::int,0)$$;
create function t_res.conflict(n int) returns jsonb language sql as $$select c from jsonb_array_elements(t_res.snap()->'conflicts') c where c->'operation'->>'operationId'='7a000000-0000-0000-0000-'||lpad(n::text,12,'0')$$;
create function t_res.resolve(n int,choice text,expected int default null) returns jsonb language sql as $$
 select public.result_admin(t_res.sid(),'resolve',jsonb_strip_nulls(jsonb_build_object('id',t_res.conflict(n)->>'id','choice',choice,'expectedRevision',expected)))$$;
-- Source ids in the shapes the real producers send: a course id session:<uuid>:course:<6-digit code>, a swimmer uuid.
create function t_res.csid(n int) returns text language sql stable as $$ select 'session:' || t_res.sid() || ':course:' || lpad(n::text, 6, '0') $$;
create function t_res.ssid(n int) returns text language sql immutable as $$ select '73000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function t_res.sw(n int,e int,k text,active boolean default null) returns jsonb language sql stable as $$
 select jsonb_strip_nulls(jsonb_build_object('sourceId',t_res.ssid(n),'enrollmentId',t_res.enr(e),'matchKey',repeat(k,64),'active',active))$$;
create function t_res.course(n int,instr int,swimmers jsonb) returns jsonb language sql stable as $$
 select jsonb_build_object('sourceId',t_res.csid(n),'classId',t_res.cls(n),'instructorId',t_res.ins(instr),'lessonDates',jsonb_build_array('2026-10-05','2026-10-12'),'swimmers',swimmers)$$;
create function t_res.put(courses jsonb,extra jsonb default '{}') returns jsonb language sql as $$
 select public.result_registry(t_res.sid(),jsonb_build_object('schemaVersion',1,'sessionId',t_res.sid(),'datasetId',t_res.ds(),'courses',courses)||extra)$$;
create function t_res.reg() returns jsonb language sql as $$select public.result_registry(t_res.sid())$$;
create function t_res.swimmer(n int,e int) returns jsonb language sql as $$
 select s from jsonb_array_elements(t_res.reg()->'courses') c,jsonb_array_elements(c->'swimmers') s where c->>'sourceId'=t_res.csid(n) and s->>'enrollmentId'=t_res.enr(e)::text$$;
create function t_res.reconcile(n int,s int,e int,k text,extra jsonb default '{}') returns jsonb language sql as $$
 select public.result_registry(t_res.sid(),jsonb_build_object('courseId',t_res.csid(n),'swimmerId',t_res.ssid(s),'enrollmentId',t_res.enr(e),'matchKey',k)||extra,true)$$;
create function t_res.mint(instr int,token text,courses jsonb,extra jsonb default '{}',creator text default '2') returns jsonb language sql as $$
 select public.result_mint(t_res.sid(),t_res.acct(creator),jsonb_build_object('datasetId',t_res.ds(),'instructorId',t_res.ins(instr),'uploadHash',encode(sha256(convert_to('audit-upload-'||token,'UTF8')),'hex'),'readHash',encode(sha256(convert_to('audit-read-'||token,'UTF8')),'hex'),'courses',courses)||extra)$$;
create function t_res.read(token text) returns jsonb language sql as $$select public.result_snapshot(null,null,'audit-read-'||token)::jsonb$$;

-- Moves the clock by whole seconds from the real now(): t_res.after(interval).
create function t_res.after(p interval) returns void language sql security definer set search_path = pg_catalog as
$$ update app_private.clock_offset set offset_seconds = ceil(extract(epoch from p))::bigint $$;
-- The grant of a token (upload side), by hash, read as the owner.
create function t_res.grant_of(token text) returns uuid language sql security definer set search_path = pg_catalog as
$$ select id from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-'||token,'UTF8')),'hex') $$;
create function t_res.is_revoked(token text) returns boolean language sql security definer set search_path = pg_catalog as
$$ select revoked from public.result_grants where upload_hash = encode(sha256(convert_to('audit-upload-'||token,'UTF8')),'hex') $$;
-- Full-session registry used by most tests: courses 1 (A, Jo), 2 (C, Dana) as the audit suite builds them.

-- The class list of S1 as replace_classes takes it, without the codes in p_drop and with the class
-- p_move_code taught by schedule entry p_to (null: unchanged).
create function t_res.classes_json(p_drop text[] default '{}', p_move_code text default null, p_to uuid default null) returns jsonb
  language sql security definer set search_path = pg_catalog as
$$ select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'level', c.level, 'pool_id', c.pool_id,
         'session_instructor_id', case when c.code = p_move_code then p_to else c.session_instructor_id end,
         'start_time', c.start_time::text, 'end_time', c.end_time::text) order by c.code), '[]'::jsonb)
   from public.classes c where c.session_id = t_support.id('S1') and c.active and c.code <> all (p_drop) $$;
-- The grant whose raw upload token is p_raw (tests only; hashing as the Go server does).
create function t_res.grant_raw(p_raw text) returns uuid language sql security definer set search_path = pg_catalog as
$$ select id from public.result_grants where upload_hash = encode(sha256(convert_to(p_raw,'UTF8')),'hex') $$;
