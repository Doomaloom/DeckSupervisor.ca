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

select t_support.check(public.my_account_snapshot(false)#>>'{profile,instructor_search}'='false', 'search starts disabled');
select t_res.refused(format('select public.search_instructor_accounts(%L,%L)', :'sid','Jo'), 'disabled search refused');
select t_res.act('8');
select public.update_my_profile_preferences('Morgan','Reed',null,true);
select t_res.refused(format('select public.search_instructor_accounts(%L,%L)', :'sid','Mo'), 'non-manager refused');
select t_res.act('7');
select public.update_my_profile_preferences('Jo','River',null,true);
select t_support.check(public.my_account_snapshot(false)#>>'{profile,instructor_search}'='true', 'preference stored');
select t_support.denies(format('select public.search_instructor_accounts(%L,%L)', :'sid','M'),
  '22023','one character rejected','invalid name query');
select t_support.check(exists (select from public.search_instructor_accounts(:'sid','mo')
  where id=t_res.acct('8') and display_name='Morgan Reed'), 'two characters match confirmed account');
select t_support.check(not exists (select from public.search_instructor_accounts(:'sid','%%')), 'literal matching');

select public.save_setup_instructors(:'sid',jsonb_build_array(
  jsonb_build_object('display_name','Morgan Reed'),
  jsonb_build_object('display_name','Morgan','link_account_id',t_res.acct('8'))), :rev,'schematic') as saved \gset
select t_support.check(:'saved'::jsonb#>>'{instructors,0,account_id}' is null
  and (:'saved'::jsonb#>>'{instructors,1,account_id}')::uuid=t_res.acct('8'),
  'only explicit selection creates a link');
select public.update_my_profile_preferences('Jo','River',null,false);
select t_support.check(t_sched.rev(:'sid')=:rev+1 and exists (
  select from public.session_instructors where session_id=:'sid' and account_id=t_res.acct('8') and display_name='Morgan'),
  'changing preference leaves the roster untouched');
select t_res.act('anon');
select t_res.denied(format('select public.search_instructor_accounts(%L,%L)', :'sid','Mo'), 'guest refused');
rollback;
