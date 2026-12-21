\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 19:00');
insert into public.enrolments(id,session_id,class_id,created_by_account_id)
 values(t_res.enr(1),t_res.sid(),t_res.cls(1),t_res.acct('2')),
       (t_res.enr(2),t_res.sid(),t_res.cls(2),t_res.acct('2'));
select t_res.act('2');
select public.replace_result_roster(t_res.cls(1),0,array[t_res.enr(1)]);
select public.replace_result_roster(t_res.cls(2),0,array[t_res.enr(2)]);
select t_res.act('7');
select t_support.check(not public.my_results_page(t_res.sid())::jsonb ? 'results',
  'teaching access alone cannot open the supervisor projection');
select t_res.act('postgres');
select t_support.check(not exists (select from public.result_enrollments where session_id=t_res.sid()),
  'a non-supervisor request does not materialize any enrolments');
select t_res.act('2');
select public.my_results_page(t_res.sid()) as page \gset
select t_support.check(:'page'::jsonb->'detail'=public.my_session_snapshot(t_res.sid(),null),
  'the session header keeps its original visibility rules');
select t_support.check(:'page'::jsonb#>'{results,registry}'=public.result_registry(t_res.sid())
  and (select count(*) from jsonb_array_elements(:'page'::jsonb#>'{results,registry,courses}') c,
      jsonb_array_elements(c->'swimmers') e where e->>'active'='true' and not e ?| array['matchKey','matchKeys'])=2,
  'the results view prepares both rosters without including matching keys');
select t_support.check(:'page'::jsonb#>'{results,current}'=public.read_current_results(t_res.sid(),
  :'page'::jsonb#>>'{results,registry,datasetId}', array[t_res.cls(1),t_res.cls(2)])::jsonb,
  'the first results page is identical to a bounded current read');
select public.replace_result_roster(t_res.cls(1),1,'{}');
select t_support.check(exists(
  select from jsonb_array_elements(public.my_results_page(t_res.sid())::jsonb#>'{results,registry,courses}') c,
     jsonb_array_elements(c->'swimmers') e where e->>'enrollmentId'=t_res.enr(1)::text and e->>'active'='false'),
  'a new visit rechecks the confirmed roster after a removal');
select t_res.act('5');
select t_support.check(not public.my_results_page(t_res.sid())::jsonb ? 'results',
  'another supervisor cannot read this registry');
select t_support.as_user(t_support.uid(12));
select t_support.check(not public.my_results_page(t_res.sid())::jsonb ? 'results',
  'oversight access alone does not load supervisor results');
select t_res.act('anon');
select t_support.denies($$select public.my_results_page(t_support.id('S1'))$$,'42501','anonymous opening denied');
select t_res.act('service');
select t_support.denies($$select public.my_results_page(t_support.id('S1'))$$,'42501','service clients cannot invoke the results projection');
rollback;
