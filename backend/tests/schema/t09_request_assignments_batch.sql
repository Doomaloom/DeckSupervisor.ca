\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/personas.sql
select t_personas.world();
select t_support.as_user(t_support.uid(2));
select jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('cedar'),
  'event_id', 'EV-101', 'term', 'Winter 2040', 'instructor_label', 'Sam',
  'created_by_account_id', t_support.uid(7)) as row \gset
select public.create_request_assignments(jsonb_build_array(
  :'row'::jsonb,
  :'row'::jsonb,
  :'row'::jsonb || jsonb_build_object('centre_id', t_support.id('maple')),
  :'row'::jsonb || jsonb_build_object('program_id', t_support.id('camps')),
  :'row'::jsonb || jsonb_build_object('term', repeat('x', 201)),
  null,
  :'row'::jsonb || jsonb_build_object('event_id', 'EV-102')
))->'assignments' as result \gset
select t_support.check(jsonb_array_length(:'result'::jsonb) = 7 and
  :'result'::jsonb #>> '{0,event_id}' = 'EV-101' and :'result'::jsonb #>> '{6,event_id}' = 'EV-102' and
  :'result'::jsonb #>> '{0,created_by_account_id}' = auth.uid()::text,
  'the batch preserves order and always uses the caller as author');
select t_support.check((:'result'::jsonb - 6 - 0) = '[null,null,null,null,null]',
  'duplicates, forbidden places, other programs and invalid rows fail independently');
select t_support.check((select count(*) from public.request_assignments where event_id in ('EV-101','EV-102')) = 2,
  'only the two successful assignments were saved');
select t_support.denies($$select public.create_request_assignments('[]')$$,'22023','empty batch refused');
select t_support.denies($$select public.create_request_assignments((select jsonb_agg(n) from generate_series(1,101) n))$$,
  '22023','oversized batch refused');
select t_support.as_user(t_support.uid(7));
select t_support.check(public.create_request_assignments(jsonb_build_array(
  :'row'::jsonb || jsonb_build_object('event_id', 'EV-103')))->'assignments' = '[null]',
  'a responsible supervisor can read assignments but cannot insert');
select t_support.as_user(t_support.uid(1));
select public.end_management_scope(t_support.id('scope2'), 'ended');
select t_support.as_user(t_support.uid(2));
select t_support.check(public.create_request_assignments(jsonb_build_array(
  :'row'::jsonb || jsonb_build_object('event_id', 'EV-104')))->'assignments' = '[null]',
  'ending a scope removes batch write access');
select t_support.as_anon();
select t_support.denies($$select public.create_request_assignments('[{}]')$$,'42501','anonymous insert refused');
select t_support.as_service();
select t_support.denies($$select public.create_request_assignments('[{}]')$$,'42501','service insert refused');
rollback;
