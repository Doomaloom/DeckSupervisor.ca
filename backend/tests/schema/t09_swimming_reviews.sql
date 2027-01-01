\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(7));
select enrolment_id as e from t_content.reg(t_support.id('cA'), array[t_content.key(1)]) \gset
select public.set_enrolment_level(t_support.id('cA'), :'e', 'Splash 3');
select public.replace_result_roster(t_support.id('cA'),0,array[:'e'::uuid]);
select t_support.check(public.my_swimming_reviews()->'sessions'='[]','supervising alone does not grant management access');
select t_support.as_user(t_support.uid(12));
select public.my_swimming_reviews() as review \gset
select t_support.check(not exists(select 1 from jsonb_array_elements(:'review'::jsonb->'sessions') s
  where (s->>'centre_id')::uuid<>t_support.id('cedar')), 'only managed locations');
select t_support.check(exists(select 1 from jsonb_array_elements(:'review'::jsonb->'sessions') s,
  jsonb_array_elements(s->'classes') c where c->>'id'=t_support.id('cA')::text and c->'levels'='{"Splash 3":1}'),
  'counts reflect booked enrolments and individual level edits');
select t_support.check(position(:'e' in :'review')=0,'no enrolment identifiers');
select t_support.as_user(t_support.uid(7));
select public.replace_result_roster(t_support.id('cA'),1,'{}');
select t_support.as_user(t_support.uid(12));
select t_support.check(exists(select 1 from jsonb_array_elements(public.my_swimming_reviews()->'sessions') s,
  jsonb_array_elements(s->'classes') c where c->>'id'=t_support.id('cA')::text and c->'levels'='{}'),
  'roster replacement reports a known zero without a manual count save');
select t_support.as_anon();
select t_support.denies($$select public.my_swimming_reviews()$$,'42501','no anonymous read');
rollback;
