\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('postgres');
insert into public.centres(name,active) values
  ('Closed Pool',false), ('Twin Pool',true), ('Twin  Pool',true), ('Old  Pool',true);
select jsonb_build_object('program_id','00000000-0000-0000-0000-000000005001',
  'start_date','2040-01-01','end_date','2040-01-28','weekday',6,
  'start_time','15:00','end_time','17:00','csv_facility',E' New\t  Pool ') as fields \gset
select t_res.act('12');
select t_support.denies(format('select public.create_csv_session(%L)', :'fields'),'42501','designation required');
select t_res.act('2');
select public.create_csv_session(:'fields'::jsonb || '{"csv_facility":"Lake"}') as lake_id \gset
select t_support.check(exists(select from public.sessions where id=:'lake_id'
  and centre_id=t_support.id('lake') and supervisor_designation_id=t_support.id('des7')),
  'out-of-scope Lake upload reuses the centre and assigns the uploader');
select t_res.refused('select public.csv_lessons(t_res.other_sid(), t_sched.rev(t_res.other_sid()))',
  'cannot edit the other supervisor''s Lake session');
select t_support.check(not exists(select from public.centres where name='New Pool'),'unauthorized import creates nothing');
select public.create_csv_session(:'fields') as first_id \gset
select public.create_csv_session(:'fields'::jsonb || '{"csv_facility":"new POOL","weekday":5}') as second_id \gset
select t_support.check((select count(*)=2 and count(distinct centre_id)=1 from public.sessions s
  join public.centres c on c.id=s.centre_id where s.id in (:'first_id',:'second_id')
  and c.name='New Pool' and c.active and s.supervisor_designation_id=t_support.id('des7')),
  'new centre reused and both sessions assigned');
select public.create_csv_session(:'fields'::jsonb || '{"csv_facility":"old pool"}') as old_id \gset
select t_support.check((select centre_id from public.sessions where id=:'old_id')=
  (select id from public.centres where name='Old  Pool'),'reuse legacy spacing');
select t_support.denies(format('select public.create_csv_session(%L)', :'fields'::jsonb || patch),
  '22023','invalid facility rejected') from (values
  (jsonb_build_object('centre_id',t_support.id('cedar'))),
  ('{"csv_facility":"  "}'::jsonb), ('{"csv_facility":null}'::jsonb),
  (jsonb_build_object('csv_facility',repeat('x',201))), ('{"csv_facility":"TWIN pool"}'::jsonb)
) as bad(patch);
select t_support.denies(format('select public.create_csv_session(%L)', :'fields'::jsonb || '{"csv_facility":"closed pool"}'),
  '42501','inactive facility still blocked');
select t_support.check((select not active from public.centres where name='Closed Pool'),'closed centre remains inactive');
rollback;
