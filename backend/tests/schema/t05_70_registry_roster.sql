\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('postgres');
insert into public.enrolments(id,session_id,class_id,created_by_account_id)
 values(t_res.enr(1),t_res.sid(),t_res.cls(1),t_res.acct('2')),
       (t_res.enr(2),t_res.sid(),t_res.cls(2),t_res.acct('2'));
select t_res.act('2');
select t_support.eq(public.replace_result_roster(t_res.cls(1),0,array[t_res.enr(1)]),1,'first roster confirmed');
select t_support.eq(public.replace_result_roster(t_res.cls(2),0,array[t_res.enr(2)]),1,'second roster confirmed');
select t_res.act('9');
select t_res.refused($$select public.prepare_result_registry(t_res.sid())$$,'unassigned cannot prepare');
select t_res.act('7');
select public.prepare_result_registry(t_res.sid());
select t_support.check(exists(select 1 from jsonb_array_elements(public.result_registry(t_res.sid())->'courses') c,
 jsonb_array_elements(c->'swimmers') e where c->>'classId'=t_res.cls(1)::text and e->>'enrollmentId'=t_res.enr(1)::text), 'assigned instructor sees materialized enrolment');
select t_support.check(not exists(select 1 from jsonb_array_elements(public.result_registry(t_res.sid())->'courses') c where c->>'classId'=t_res.cls(2)::text), 'other class omitted');
select t_res.act('postgres');
select t_support.check(not exists(select 1 from public.result_enrollments where enrollment_id=t_res.enr(2)), 'other class not materialized');
select t_res.act('8');
select public.prepare_result_registry(t_res.sid());
select t_support.check(exists(select 1 from jsonb_array_elements(public.result_registry(t_res.sid())->'courses') c,
 jsonb_array_elements(c->'swimmers') e where e->>'enrollmentId'=t_res.enr(2)::text), 'second instructor can prepare own roster');
select t_res.act('7');
select t_res.refused($$select public.replace_result_roster(t_res.cls(1),1,array[t_res.enr(1)])$$,'instructor cannot replace');
select t_res.act('2');
select t_support.denies($$select public.replace_result_roster(t_res.cls(1),0,array[t_res.enr(1)])$$,'40001','stale roster refused','stale');
select t_support.denies($$select public.replace_result_roster(t_res.cls(1),1,array[t_res.enr(2)])$$,'22023','foreign class enrolment refused','invalid');
select t_support.eq(public.replace_result_roster(t_res.cls(1),1,'{}'),2,'confirmed empty roster');
select public.prepare_result_registry(t_res.sid());
select t_res.act('postgres');
select t_support.check(not (select active from public.result_enrollments where enrollment_id=t_res.enr(1)), 'removed swimmer is inactive but retained');
select t_res.act('2');
select t_support.eq(public.replace_result_roster(t_res.cls(1),2,array[t_res.enr(1)]),3,'swimmer can return');
select public.prepare_result_registry(t_res.sid());
select t_res.act('postgres');
select t_support.check((select active from public.result_enrollments where enrollment_id=t_res.enr(1)), 'returning swimmer retains stable identity');
rollback;
