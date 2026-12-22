\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('7');
select public.create_csv_session(jsonb_build_object(
  'program_id','00000000-0000-0000-0000-000000005001', 'centre_id', t_support.id('cedar'),
  'start_date','2040-01-01','end_date','2040-01-14','weekday',6,
  'start_time','15:00','end_time','17:00')) as sid \gset
select t_sched.rev(:'sid') as rev \gset
select '[{"display_name":"Second","position":1},{"display_name":"First","position":0}]'::jsonb as names \gset
select public.session_setup(:'sid','{"dayOneStatus":"printed"}');

select t_res.act('8');
select t_res.refused(format('select public.save_setup_instructors(%L,%L,%s,%L)', :'sid', :'names', :rev, 'schematic'),
  'unassigned account cannot change the roster or setup bookmark');

select t_res.act('7');
select t_support.denies(format('select public.save_setup_instructors(%L,%L,%s,%L)', :'sid', :'names', :rev, 'unknown'),
  '22023','unknown step rejected','invalid setup step');
select t_support.check(t_sched.rev(:'sid')=:rev and not exists (
  select from public.session_instructors where session_id=:'sid'), 'invalid saves left the session alone');

select public.save_setup_instructors(:'sid', :'names', :rev, 'instructors') as draft \gset
select t_support.check(t_sched.rev(:'sid')=:rev+1
  and :'draft'::jsonb#>>'{instructors,0,display_name}'='First'
  and :'draft'::jsonb#>>'{progress,step}'='instructors'
  and :'draft'::jsonb#>>'{progress,dayOneStatus}'='printed',
  'saving a draft returns the sorted roster and preserves other private settings');

select t_support.denies(format('select public.save_setup_instructors(%L,%L,%s,%L)', :'sid', '[]', :rev, 'schematic'),
  '40001','stale save rejected','stale');
select t_support.check(public.session_setup(:'sid',null)->>'step'='instructors'
  and (select count(*) from public.session_instructors where session_id=:'sid' and active)=2,
  'a stale save cannot advance the wizard or remove instructors');

select jsonb_build_array(jsonb_build_object('id', :'draft'::jsonb#>>'{instructors,0,id}',
  'display_name','Only','position',0)) as next_names \gset
select public.save_setup_instructors(:'sid', :'next_names', :rev+1, 'schematic') as saved \gset
select t_support.check(jsonb_array_length(:'saved'::jsonb->'instructors')=1
  and :'saved'::jsonb#>>'{instructors,0,display_name}'='Only'
  and public.session_setup(:'sid',null)->>'step'='schematic',
  'saving and continuing omits retired slots and advances the caller to the schematic');
rollback;
