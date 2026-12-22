\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('7');
select jsonb_build_object(
  'program_id','00000000-0000-0000-0000-000000005001','centre_id',t_support.id('cedar'),
  'start_date','2040-01-01','end_date','2040-01-14','weekday',6,
  'start_time','15:00','end_time','17:00') as fields \gset
select name as centre from public.centres where id=t_support.id('cedar') \gset
select '[
  {"code":"B","level":"2","session_instructor_id":"new-1","start_time":"15:00","end_time":"15:30"},
  {"code":"C","level":"3","session_instructor_id":"new-0","start_time":"15:30","end_time":"16:00"},
  {"code":"A","level":"1","session_instructor_id":"new-0","start_time":"15:00","end_time":"15:30"}
]'::jsonb as incoming \gset
select count(*) as before_count from public.sessions \gset
select t_support.denies(format('select public.create_scheduled_session(%L,%L,2,%L)',
  :'fields', :'incoming', 'Changed name'), '40001','renamed centre refused', 'centre changed');
select t_support.denies(format('select public.create_scheduled_session(%L,%L,3,%L)',
  :'fields', :'incoming', :'centre'), '22023','unused slot refused','unused');
select t_support.check((select count(*) from public.sessions)=:before_count,
  'failed schedules leave no new session');

select public.create_scheduled_session(:'fields', :'incoming', 2, '  '||upper(:'centre')||' ') as created \gset
select :'created'::jsonb->>'session_id' as sid, :'created'::jsonb->'detail' as detail,
  :'created'::jsonb->'slot_ids' as slots \gset
select t_support.check(:'detail'::jsonb=public.my_session_snapshot(:'sid',null)
  and jsonb_array_length(:'detail'::jsonb->'classes')=3
  and jsonb_array_length(:'detail'::jsonb->'instructors')=2,
  'the response is the authorized snapshot after scheduling');
select t_support.check(jsonb_array_length(:'slots'::jsonb)=2 and
  (select count(*) from public.classes where session_id=:'sid' and session_instructor_id=(:'slots'::jsonb->>0)::uuid)=2
  and (select count(*) from public.classes where session_id=:'sid' and session_instructor_id=(:'slots'::jsonb->>1)::uuid)=1,
  'provisional slot order survives class sorting');

select public.create_scheduled_session((:'fields'::jsonb-'centre_id') ||
  '{"csv_facility":"New Test Facility"}'::jsonb, :'incoming', 2, 'New Test Facility') as created \gset
select t_support.check(:'created'::jsonb#>>'{detail,sessions,0,centre_name}'='New Test Facility',
  'new facilities also use the stored centre name');
rollback;
