\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('2');
select public.my_session_snapshot(t_res.sid(),null) as detail \gset
select t_support.check(:'detail'::jsonb#>>'{sessions,0,responsible}'='true'
  and jsonb_array_length(:'detail'::jsonb->'classes')=3, 'responsible supervisor sees entire schedule');
select t_support.check(:'detail'::jsonb#>>'{sessions,0,centre_name}' is not null
  and not (:'detail'::jsonb#>'{sessions,0}') ? 'csv_owner_account_id', 'centre resolved without exposing owner');
select t_support.check(jsonb_array_length(public.my_session_snapshot(null,null)->'centres')>0, 'designated supervisor sees centre directory');
select t_support.check(public.my_targeted_import(t_res.sid(),'[{"weekday":6}]')->'target'=:'detail'::jsonb,
  'selecting a session includes the same supervisor detail');
select t_res.act('7');
select public.my_session_snapshot(t_res.sid(),null) as detail \gset
select t_support.check(:'detail'::jsonb#>>'{sessions,0,linked}'='true' and jsonb_array_length(:'detail'::jsonb->'classes')=2
  and jsonb_array_length(:'detail'::jsonb->'instructors')=1, 'linked instructor sees only assigned classes and entry');
select public.my_session_snapshot(null,'[{"weekday":6,"start_date":"2040-01-07","end_date":"2040-01-07"}]') as options \gset
select t_support.check(exists(select from jsonb_array_elements(:'options'::jsonb->'sessions') s
  where s->>'id'=t_res.sid()::text and jsonb_array_length(s->'classes')=2 and not (s#>'{classes,0}') ? 'level'),
  'CSV returns only visible class codes and ids');
select t_support.check(:'options'::jsonb->'centres'='[]' and :'options'::jsonb->'instructors'='[]'
  and jsonb_array_length(:'options'::jsonb->'known_centres')>0, 'instructor has no management directory or staff data');
select public.my_targeted_import(t_res.sid(),'[{"weekday":6,"start_date":"2040-01-07","end_date":"2040-01-07"}]') as upload \gset
select t_support.check(:'upload'::jsonb->'options'=:'options'::jsonb and :'upload'::jsonb->'target'=:'detail'::jsonb,
  'targeted upload preserves all matches and only the assigned instructor detail');
select t_support.check(not (public.my_targeted_import(t_res.sid(),'[{"weekday":3}]') ? 'target'),
  'a selected session outside the CSV window sends no extra data');
select public.my_session_snapshot(null,'[{"weekday":3,"start_date":"2010-02-03","end_date":"2010-02-03"}]') as outside \gset
select t_support.check(:'outside'::jsonb->'sessions'='[]' and :'outside'::jsonb->'known_centres'=:'options'::jsonb->'known_centres',
  'unrelated dates excluded without losing facility names');
select t_res.act('9');
select t_support.check(not (public.my_targeted_import(t_res.sid(),'[{"weekday":6}]') ? 'target'),
  'the selected ID does not expose an unassigned session');
select public.my_session_snapshot(t_res.sid(),null) as denied \gset
select t_support.check(:'denied'::jsonb->'sessions'='[]' and :'denied'::jsonb->'classes'='[]'
  and :'denied'::jsonb->'instructors'='[]' and :'denied'::jsonb->'pools'='[]', 'unassigned users see no session data');
rollback;
