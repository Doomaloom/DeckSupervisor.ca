\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(12));
select public.create_csv_session(jsonb_build_object(
  'program_id',t_support.id('swimming'),'centre_id',t_support.id('cedar'),
  'start_date','2040-01-01','end_date','2040-01-28','weekday',6,
  'start_time','15:00','end_time','17:00')) as sid \gset
select id as teacher from public.replace_session_instructors(:'sid','[{"display_name":"Teacher"}]',t_sched.rev(:'sid')) \gset
select id as course from t_sched.seed_classes(:'sid',jsonb_build_array(jsonb_build_object(
  'code','L1','level','Swimmer 1','session_instructor_id',:'teacher','start_time','15:00','end_time','15:30'))) \gset
select enrolment_id as e from t_content.reg(:'course', array[t_content.key(1)]) \gset
select public.save_custom_roster_group(gen_random_uuid(), :'sid', 'Blue group', 6::smallint,
  array[:'course'::uuid], array[:'e'::uuid], 0, :'teacher');
select public.my_swimming_review_groups(:'sid') as result \gset
select t_support.check(jsonb_array_length(:'result'::jsonb->'groups')=1
  and :'result'::jsonb#>>'{groups,0,class_ids,0}'=:'course'
  and :'result'::jsonb#>>'{groups,0,enrolment_ids,0}'=:'e'
  and not (:'result'::jsonb#>'{groups,0}') ? 'owner_account_id',
  'a managed CSV owner can review the selected group without exposing its owner');
select t_support.as_user(t_support.uid(2));
select t_support.check(public.my_swimming_review_groups(:'sid')->'groups'='[]',
  'management alone cannot read another supervisor group');
select t_support.as_user(t_support.uid(12));
select public.assign_session_supervisor(:'sid',t_support.id('des7'),t_sched.rev(:'sid'));
select t_support.check(public.my_swimming_review_groups(:'sid')->'groups'='[]',
  'after handoff the former owner retains management but loses group access');
select t_support.as_user(t_support.uid(7));
select t_support.check(exists(select from public.custom_roster_groups where session_id=:'sid')
  and public.my_swimming_review_groups(:'sid')->'groups'='[]',
  'the new supervisor has group access but needs separate management authority for a full-time review');
select id as offer from public.offer_coverage(t_support.id('d_casey'),t_support.uid(4),array[t_support.id('mA')]) \gset
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(:'offer',1);
select t_sched.at('2040-01-07 10:00');
select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'Cover group', null,
  array[t_support.id('cA')], '{}'::uuid[], 0);
select t_support.check(exists(select from public.custom_roster_groups where session_id=t_support.id('S1'))
  and public.my_swimming_review_groups(t_support.id('S1'))->'groups'='[]',
  'coverage alone allows the owner to read their own group but grants no management access');
select t_support.as_anon();
select t_support.denies($$select public.my_swimming_review_groups(gen_random_uuid())$$,'42501','no anonymous read');
rollback;
