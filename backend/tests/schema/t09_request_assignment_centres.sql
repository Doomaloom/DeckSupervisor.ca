\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();
select t_support.as_user(t_support.uid(12));
select public.my_request_assignment_centres(t_support.id('swimming'),null) as options \gset
select t_support.check(:'options'::jsonb = jsonb_build_object('account_id', auth.uid(),
  'centres', jsonb_build_array(jsonb_build_object('centre_id', t_support.id('cedar'),
    'centre_name', (select name from public.centres where id = t_support.id('cedar'))))),
  'family oversight sees Cedar once across sessions, without classes, names of staff, or unused Birch');
select t_support.check(public.my_request_assignment_centres(t_support.id('swimming'), t_support.id('lake'))->'centres'='[]',
  'a centre parameter cannot widen the caller scope');
select t_support.check(public.my_request_assignment_centres(t_support.id('camps'),null)->'centres'='[]',
  'a programme parameter cannot widen the caller scope');
select t_support.as_user(t_support.uid(7));
select t_support.check(public.my_request_assignment_centres(t_support.id('swimming'),t_support.id('cedar'))->'centres'
  = :'options'::jsonb->'centres','the active responsible supervisor sees the same centre');
select t_support.as_user(t_support.uid(5));
select t_support.check(public.my_request_assignment_centres(t_support.id('swimming'),null)->'centres'='[]',
  'a linked instructor cannot use teaching access as a request destination');
select public.create_csv_session(jsonb_build_object('program_id',t_support.id('swimming'),
  'centre_id',t_support.id('cedar'),'start_date','2040-01-01','end_date','2040-03-31',
  'weekday',6,'start_time','13:00','end_time','14:00')) as owned \gset
select t_support.check(public.my_request_assignment_centres(t_support.id('swimming'),null)->'centres'
  = :'options'::jsonb->'centres','only the newly owned CSV session makes the centre visible');
select public.archive_session(:'owned');
select t_support.check(public.my_request_assignment_centres(t_support.id('swimming'),null)->'centres'='[]',
  'archived sessions do not supply centres');
select t_support.as_user(t_support.uid(2));
select t_support.check(public.my_request_assignment_centres(t_support.id('swimming'),null)->'centres'
  = :'options'::jsonb->'centres','centre-only oversight sees Cedar once');
select t_support.as_user(t_support.uid(1));
select public.end_management_scope(t_support.id('scope2'), 'ended');
select t_support.as_user(t_support.uid(2));
select t_support.check(public.my_request_assignment_centres(t_support.id('swimming'),null)->'centres'='[]',
  'the next request reflects ended oversight');
select t_support.as_anon();
select t_support.denies($$select public.my_request_assignment_centres(null,null)$$,'42501','anonymous read refused');
select t_support.as_service();
select t_support.denies($$select public.my_request_assignment_centres(null,null)$$,'42501','service read refused');
rollback;
