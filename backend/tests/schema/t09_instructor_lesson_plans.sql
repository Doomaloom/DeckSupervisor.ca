\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/personas.sql
select t_personas.world();
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(7));
select public.replace_result_roster(t_support.id('cA'),0,array[t_support.id('enr_a')]);
select t_support.check(public.my_instructor_schedule(t_support.id('S1'),true)='{"sessions":[],"classes":[]}'::jsonb,
  'supervisor duties alone do not confer instructor assignments');
select t_support.check(jsonb_array_length(public.read_lesson_plans(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07'])),false,t_support.id('si_jo'))->'plans')=1,
  'responsible supervisor may export registered instructor dates');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07'])),true,null)$$,
  '42501','supervisor cannot print an unassigned marking sheet');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07'])),false,t_support.id('si_dana'))$$,
  '42501','export cannot use the wrong instructor');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-14'])),false,t_support.id('si_jo'))$$,
  '42501','export cannot use unregistered dates');

select t_support.as_user(t_support.uid(5));
select public.my_instructor_schedule(t_support.id('S1'),true) as schedule \gset
select t_support.check(jsonb_array_length(:'schedule'::jsonb->'classes')=2 and :'schedule'::jsonb#>>'{classes,0,code}'='A'
  and :'schedule'::jsonb#>>'{classes,1,code}'='B' and :'schedule'::jsonb#>>'{classes,0,instructor}'='Jo'
  and :'schedule'::jsonb#>>'{classes,0,assignment_id}'=t_support.id('si_jo')::text,
  'current own classes only in start order');
select t_support.check(exists(select from jsonb_array_elements(:'schedule'::jsonb->'sessions') s
  where s->>'id'=t_support.id('S1')::text and s->>'session_day'='Saturday'
    and s->'weeks'='["2040-01-07"]'::jsonb and s->>'finalLessonEnd' is not null and s->>'windowEnd' is null),
  'session metadata and distinct lesson dates');
select t_support.check(public.my_instructor_schedule(null,true)->'classes'='[]'::jsonb
  and public.my_instructor_schedule(t_support.id('S1'),false)->'sessions'='[]'::jsonb,
  'optional schedule parts are omitted from list and class-only reads');
select public.read_lesson_plans(t_support.id('S1'),jsonb_build_array(
  jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07','2040-01-14']),
  jsonb_build_object('class_id',t_support.id('cB'),'weeks',array['2040-01-07'])),true,null) as batch \gset
select t_support.check(jsonb_array_length(:'batch'::jsonb->'plans')=1 and :'batch'::jsonb#>>'{plans,0,revision}'='1'
  and :'batch'::jsonb#>>'{plans,0,rows,0,activity}'='Back float', 'one saved plan among three requested class dates');
select t_support.check(:'batch'::jsonb->'rosters'=jsonb_build_array(jsonb_build_object(
  'class_id',t_support.id('cA'),'revision',1,'enrolmentIds',array[t_support.id('enr_a')])),
  'only opaque confirmed IDs for the class with a plan');
select t_support.check(public.read_lesson_plans(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07'])),false,null)->'rosters'='[]'::jsonb,
  'editing does not receive enrolments');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),jsonb_build_array(
  jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07']),
  jsonb_build_object('class_id',t_support.id('cC'),'weeks',array['2040-01-07'])),false,null)$$,
  '42501','a single unassigned class rejects the entire read');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S3'),
  jsonb_build_array(jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07'])),true,null)$$,
  '42501','cross-session plan read denied');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07','2040-01-07'])),true,null)$$,
  '22023','duplicate class dates denied');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('class_id',t_support.id('cA'),'weeks',array(select '2040-01-07'::date+d from generate_series(0,256) d))),false,null)$$,
  '22023','plan batch bounded to 256 class dates');

select t_support.as_user(t_support.uid(10));
select public.save_lesson_plan(t_support.id('cC'),'2040-01-07','[]',0);
select public.save_lesson_plan(t_support.id('cC'),'2040-01-14','[]',0);
select t_support.as_user(t_support.uid(9));
select public.my_instructor_schedule(t_support.id('S1'),true) as covered \gset
select t_support.check(:'covered'::jsonb#>>'{sessions,0,windowEnd}' is not null
  and :'covered'::jsonb#>>'{classes,0,instructor}'='' and :'covered'::jsonb#>>'{classes,0,code}'='C'
  and jsonb_array_length(:'covered'::jsonb->'classes')=1, 'coverage has a deadline and omits the regular instructor name');
select public.read_lesson_plans(t_support.id('S1'),jsonb_build_array(
  jsonb_build_object('class_id',t_support.id('cC'),'weeks',array['2040-01-07','2040-01-14'])),true,null) as substitute \gset
select t_support.check(jsonb_array_length(:'substitute'::jsonb->'plans')=1 and :'substitute'::jsonb#>>'{plans,0,week}'='2040-01-07',
  'substitute receives only the covered meeting');
select t_sched.at('2040-01-07 12:30');
select t_support.check(public.my_instructor_schedule(t_support.id('S1'),true)='{"sessions":[],"classes":[]}'::jsonb,
  'coverage disappears at the exclusive deadline');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),jsonb_build_array(
  jsonb_build_object('class_id',t_support.id('cC'),'weeks',array['2040-01-07'])),true,null)$$,
  '42501','expired coverage denied');
select t_support.as_user(t_support.uid(7));
select public.unlink_session_instructor(t_support.id('S1'),t_support.id('si_jo'));
select t_support.as_user(t_support.uid(5));
select t_support.check(public.my_instructor_schedule(t_support.id('S1'),true)->'classes'='[]'::jsonb
  and not exists(select from jsonb_array_elements(public.my_instructor_schedule(null,true)->'sessions') s where s->>'id'=t_support.id('S1')::text),
  'unlink removes access from the next schedule read');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),jsonb_build_array(
  jsonb_build_object('class_id',t_support.id('cA'),'weeks',array['2040-01-07'])),false,null)$$,
  '42501','unlink denies the next plan read');
select t_support.as_anon();
select t_support.denies($$select public.my_instructor_schedule(null,true)$$,'42501','guest cannot read schedule');
select t_support.denies($$select public.read_lesson_plans(t_support.id('S1'),'[]',false,null)$$,'42501','guest cannot read plans');
rollback;
