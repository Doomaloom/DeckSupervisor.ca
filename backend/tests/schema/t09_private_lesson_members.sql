\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 19:00');
select t_support.as_owner();
update public.classes set level='SplashPrivate' where id=t_support.id('cA');
select t_support.as_user(t_support.uid(7));
select enrolment_id as booked from t_content.reg(t_support.id('cA'), array[t_content.key(1)]) \gset
select enrolment_id as other from t_content.reg(t_support.id('cA'), array[t_content.key(2)]) \gset
select enrolment_id as sibling from t_content.reg(t_support.id('cA'), array[t_content.key(3)]) \gset
select enrolment_id as wrong from t_content.reg(t_support.id('cB'), array[t_content.key(4)]) \gset
select public.replace_result_roster(t_support.id('cA'),0,array[:'booked'::uuid,:'other'::uuid]);
select t_support.denies(format('select public.change_private_lesson_member(t_support.id(''cB''),1,%L,%L,true,''Splash 2'')',
  :'booked',:'sibling'),'42501','requires a private class');
select t_support.denies(format('select public.change_private_lesson_member(t_support.id(''cA''),1,%L,%L,true,''Splash 2'')',
  :'booked',:'wrong'),'22023','cannot add a swimmer from another class');
select t_support.as_user(t_support.uid(5));
select t_support.denies(format('select public.change_private_lesson_member(t_support.id(''cA''),1,%L,%L,true,''Splash 2'')',
  :'booked',:'sibling'),'42501','an assigned instructor cannot add a family member');
select t_support.as_user(t_support.uid(7));
select t_support.eq(public.change_private_lesson_member(t_support.id('cA'),1,:'booked',:'sibling',true,'Splash 2'),
  '{"revision":2,"level":"Splash 2"}'::jsonb,'add membership and level together');
select t_support.as_user(t_support.uid(12));
select public.my_swimming_reviews() as review \gset
select t_support.check(exists(select 1 from jsonb_array_elements(:'review'::jsonb->'sessions') s,
  jsonb_array_elements(s->'classes') c where c->>'id'=t_support.id('cA')::text
    and c->'levels'='{"SplashPrivate":2,"Splash 2":1}'), 'family member counts at the selected level');
select t_support.check(position(:'sibling' in :'review')=0,'managed review exposes no family member IDs');
select t_support.as_user(t_support.uid(7));
select public.set_enrolment_level(t_support.id('cA'),:'sibling','Splash 3');
select t_support.eq(public.change_private_lesson_member(t_support.id('cA'),2,:'booked',:'sibling',true,'Splash 2'),
  '{"revision":2,"level":"Splash 3"}'::jsonb,'retry after a lost response keeps a newer level and a single member');
select t_support.denies(format('select public.change_private_lesson_member(t_support.id(''cA''),1,%L,%L,false,null)',
  :'booked',:'sibling'),'40001','stale removal cannot overwrite a newer roster','stale');
select t_support.denies(format('select public.change_private_lesson_member(t_support.id(''cA''),2,%L,%L,false,null)',
  :'booked',:'other'),'40001','cannot remove another official booking','stale');
select t_support.denies(format('select public.change_private_lesson_member(t_support.id(''cA''),2,%L,%L,false,null)',
  :'other',:'sibling'),'40001','cannot remove a member from another booking','stale');
select public.prepare_result_registry(t_support.id('S1'));
select public.replace_result_roster(t_support.id('cA'),2,array[:'booked'::uuid,:'other'::uuid]);
select t_support.eq(public.read_result_roster(t_support.id('cA'))->'enrolmentIds',
  to_jsonb(array[:'booked',:'other',:'sibling']), 'a CSV replacement retains a family addition with its booking');
select t_support.eq(public.change_private_lesson_member(t_support.id('cA'),3,:'booked',:'sibling',false,null),
  '{"revision":4,"level":null}'::jsonb,'remove only the named family member');
select t_support.eq(public.read_result_roster(t_support.id('cA'))->'enrolmentIds',
  to_jsonb(array[:'booked',:'other']), 'unrelated bookings are unchanged');
select t_support.as_owner();
select t_support.check((select not active from public.result_enrollments where enrollment_id=:'sibling'),
  'removal preserves result history and closes the member to new results');
select t_support.as_user(t_support.uid(7));
select public.change_private_lesson_member(t_support.id('cA'),4,:'booked',:'sibling',true,'SplashPrivate');
select public.replace_result_roster(t_support.id('cA'),5,array[:'other'::uuid]);
select t_support.eq(public.read_result_roster(t_support.id('cA'))->'enrolmentIds',
  to_jsonb(array[:'other']), 'cancelled booking removes its additions');
select t_support.denies(format('select public.change_private_lesson_member(t_support.id(''cA''),6,%L,%L,true,''Splash 2'')',
  :'booked',:'sibling'),'40001','a stale device cannot restore a cancelled booking','stale');
select public.replace_result_roster(t_support.id('cA'),6,array[:'booked'::uuid]);
select t_support.eq(public.read_result_roster(t_support.id('cA'))->'enrolmentIds',
  to_jsonb(array[:'booked']), 'a new import does not revive cancelled members');
rollback;
