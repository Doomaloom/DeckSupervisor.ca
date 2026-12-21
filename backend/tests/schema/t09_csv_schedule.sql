\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('7');
select public.create_csv_session(jsonb_build_object('program_id','00000000-0000-0000-0000-000000005001',
  'centre_id',t_support.id('cedar'),'start_date','2040-01-01','end_date','2040-01-14',
  'weekday',6,'start_time','15:00','end_time','17:00')) as sid \gset
select t_sched.rev(:'sid') as rev \gset
select '[
  {"code":"B","level":"2","session_instructor_id":"new-1","start_time":"15:00","end_time":"15:30"},
  {"code":"C","level":"3","session_instructor_id":"new-0","start_time":"15:30","end_time":"16:00"},
  {"code":"A","level":"1","session_instructor_id":"new-0","start_time":"15:00","end_time":"15:30"}
]'::jsonb as incoming \gset

select t_res.act('12');
select t_res.refused(format('select public.save_csv_schedule(%L,%L,2,%s)', :'sid', :'incoming', :rev),
  'centre oversight alone cannot replace a CSV schedule');
select t_res.act('7');
select t_support.denies(format('select public.save_csv_schedule(%L,%L,2,%s)', :'sid', :'incoming', :rev+1),
  '40001','stale revision rejected before creating slots','stale');
select t_support.denies(format('select public.save_csv_schedule(%L,%L,3,%s)', :'sid', :'incoming', :rev),
  '22023','every new slot must be used','unused');
select t_support.denies(format('select public.save_csv_schedule(%L,%L,2,%s)', :'sid',
  jsonb_set(:'incoming','{0,end_time}','"18:00"'), :rev), '22023','lesson outside session rejected','outside');
select t_support.check(t_sched.rev(:'sid')=:rev
  and not exists(select from public.session_instructors where session_id=:'sid')
  and not exists(select from public.classes where session_id=:'sid'),
  'lesson failure rolls back slot and class writes and both revision increments');

select public.save_csv_schedule(:'sid',:'incoming',2,:rev) as saved \gset
select :'saved'::jsonb#>>'{slot_ids,0}' as first, :'saved'::jsonb#>>'{slot_ids,1}' as second \gset
select t_support.check((:'saved'::jsonb->>'revision')::int=:rev+2 and t_sched.rev(:'sid')=:rev+2
  and jsonb_array_length(:'saved'::jsonb->'classes')=3 and jsonb_array_length(:'saved'::jsonb->'slot_ids')=2
  and :'saved'::jsonb#>>'{classes,0,session_instructor_id}'=:'first'
  and :'saved'::jsonb#>>'{classes,1,session_instructor_id}'=:'second'
  and :'saved'::jsonb#>>'{classes,2,session_instructor_id}'=:'first',
  'returns all active classes and ordered new slots, including repeated out-of-order references');
select t_support.check((select count(*)=6 from public.classes c join public.meetings m on c.id=m.class_id
  where c.session_id=:'sid'),'all three classes materialise on both Saturdays');
select t_support.check((select array_agg(id order by position)=array[:'first'::uuid,:'second'::uuid]
  from public.session_instructors where session_id=:'sid'),'setup receives slot IDs in instructor order');

-- Keep a named, linked instructor at a sparse position. The other slot is
-- retired. Its existing class B is intentionally omitted on replacement.
select public.replace_session_instructors(:'sid',
  jsonb_build_array(jsonb_build_object('id',:'first','display_name','Coach','position',7)),t_sched.rev(:'sid'));
select public.link_session_instructor(:'sid',:'first',t_res.acct('8'));
select t_sched.rev(:'sid') as rev \gset
select replace((:'incoming'::jsonb - 0)::text, 'new-0', :'first')::jsonb as retained \gset
select :'retained'::jsonb || '{"code":"D","level":"1","session_instructor_id":"new-0","start_time":"15:00","end_time":"15:30"}'::jsonb as updated \gset
select t_res.act('8');
select t_res.refused(format('select public.save_csv_schedule(%L,%L,1,%s)', :'sid', :'updated', :rev),
  'linked instructor cannot change a schedule');
select t_res.act('7');
select public.save_csv_schedule(:'sid',:'updated',1,:rev) as changed \gset
select t_support.check((select position=7 and account_id=t_res.acct('8') and display_name='Coach'
  from public.session_instructors where id=:'first')
  and (select position=8 and account_id is null and display_name='' from public.session_instructors
    where id=(:'changed'::jsonb#>>'{slot_ids,0}')::uuid)
  and (select not active from public.session_instructors where id=:'second'),
  'append keeps names, links and positions without restoring retired slots');
select t_support.check((select not active from public.classes where session_id=:'sid' and code='B')
  and jsonb_array_length(:'changed'::jsonb->'classes')=3
  and :'changed'::jsonb#>>'{classes,0,id}'=:'saved'::jsonb#>>'{classes,0,id}',
  'class IDs survive replacement and omitted classes are inactive');
select t_sched.rev(:'sid') as rev \gset
select t_support.denies(format('select public.save_csv_schedule(%L,%L,0,%s)', :'sid', :'retained', :rev-1),
  '40001','stale class-only replacement refused','stale');
select public.save_csv_schedule(:'sid',:'retained',0,:rev) as result \gset
select t_support.check(t_sched.rev(:'sid')=:rev+1 and :'result'::jsonb->'slot_ids'='[]'
  and jsonb_array_length(:'result'::jsonb->'classes')=2,'class-only replacement advances the revision once');
rollback;
