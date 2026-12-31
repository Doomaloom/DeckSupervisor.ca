\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('2');
select public.create_csv_session(jsonb_build_object(
  'program_id','00000000-0000-0000-0000-000000005001', 'centre_id', t_support.id('cedar'),
  'start_date','2040-01-01','end_date','2040-01-14','weekday',6,
  'start_time','15:00','end_time','17:00')) as sid \gset
select t_sched.rev(:'sid') as rev \gset

select t_support.check(public.my_account_snapshot(false)#>>'{profile,instructor_search}'='false', 'search starts disabled');
select t_res.refused(format('select public.search_instructor_accounts(%L,%L)', :'sid','Jo'), 'disabled search refused');
select t_res.refused($$select public.match_instructor_accounts(null,array['Jo Lee'],null)$$, 'batch requires opt-in');
select t_res.refused($$select public.match_instructor_accounts('Jo',null,null)$$, 'dialog requires opt-in');
select t_res.act('4');
select t_support.check(exists (select from public.match_instructor_accounts(null,null,' USER05@example.test ')
  where id=t_support.uid(5) and detail='us•••5@example.test'), 'supervisor exact email without opt-in');
select t_support.check(not exists (select from public.match_instructor_accounts(null,null,'user06@example.test')),
  'unconfirmed account excluded');
select t_res.act('13');
select t_res.refused($$select public.match_instructor_accounts(null,null,'user05@example.test')$$, 'other program denied');
select t_res.act('9');
select public.update_my_profile_preferences('Morgan','Reed',null,true);
select t_res.refused(format('select public.search_instructor_accounts(%L,%L)', :'sid','Mo'), 'non-manager refused');
select t_res.refused($$select public.match_instructor_accounts('Jo',null,null)$$, 'ordinary instructor denied');
select t_res.refused($$select public.match_instructor_accounts(null,null,'user05@example.test')$$, 'exact email role gate');
select t_res.act('11');
select public.link_session_instructor(t_support.id('S2'), t_support.id('si_pat'), t_res.acct('9'));
select t_res.act('postgres');
update public.profiles set first_name='Alex', last_name='Chen' where id in (t_support.uid(5),t_support.uid(10));
select t_res.act('2');
select public.update_my_profile_preferences('Jo','River',null,true);
select t_support.check(public.my_account_snapshot(false)#>>'{profile,instructor_search}'='true', 'preference stored');
select t_support.check((select count(*)=2 and count(id)=2 and bool_or(detail='Cedar · Swimmer 1')
  from public.match_instructor_accounts(null,array[' alex  CHEN','Alex Chen','Morgan'],null)),
  'programmer batch deduplicates exact names and restricts history');
select t_support.check(exists (select from public.match_instructor_accounts('mo',null,null)
  where id=t_res.acct('9') and detail='us•••9@example.test'), 'partial search hides inaccessible history');
select t_support.denies($$select public.match_instructor_accounts('Jo',null,'user05@example.test')$$,
  '22023','mixed request rejected','choose one lookup');
select t_support.denies(format('select public.search_instructor_accounts(%L,%L)', :'sid','M'),
  '22023','one character rejected','invalid name query');
select t_support.check(exists (select from public.search_instructor_accounts(:'sid','mo')
  where id=t_res.acct('9') and display_name='Morgan Reed' and detail='us•••9@example.test'),
  'two characters match a confirmed account without disclosing an inaccessible session');
select t_support.check((select count(*)=2
    and bool_or(id=t_support.uid(5) and detail='Cedar · Swimmer 1')
    and bool_or(id=t_support.uid(10) and detail='Cedar · Swimmer 2')
  from public.search_instructor_accounts(:'sid','alex chen')),
  'namesakes with distinct shared classes are individually selectable');
select t_support.check(not exists (select from public.search_instructor_accounts(:'sid','%%')), 'literal matching');

select t_res.act('postgres');
update public.classes set level='Swimmer  1' where id=t_support.id('cC');
select t_res.act('2');
select t_support.check((select count(*)=1 and count(id)=0 and count(detail)=0
  from public.search_instructor_accounts(:'sid','Alex   Chen')),
  'namesakes with class cues differing only in spacing require exact email');

-- Nine earlier names put the two confirmed namesakes at rows ten and eleven.
select t_res.act('postgres');
select t_support.mk_user(n, n <> 31) from generate_series(20,31) n;
update public.profiles p set first_name = case
    when n=29 then 'Zoe' when n=30 then 'zoe  ' when n=31 then 'A' else chr(65+n-20) end,
    last_name = 'Westlake'
  from generate_series(20,31) n where p.id = t_support.uid(n);
select t_res.act('2');
select t_support.check((select count(*) = 10 and count(id) = 9
    and bool_or(lower(display_name) = 'zoe westlake' and id is null)
    and bool_or(id = t_support.uid(20))
  from public.search_instructor_accounts(:'sid','westlake')),
  'ambiguity ignores case and spacing at the page boundary and considers only confirmed accounts');

select t_res.act('postgres');
update public.profiles set first_name='Sam', last_name='Westlake' where id in (t_support.uid(20),t_support.uid(30));
select t_res.act('2');
select t_support.check((select count(*)=1 and count(id)=0 and count(detail)=0
  from public.search_instructor_accounts(:'sid','Sam Westlake')),
  'identical masked emails and names require exact email');

select t_support.check((select count(*)=1 and count(id)=0 and count(detail)=0
  from public.match_instructor_accounts(null,array['Sam Westlake'],null)), 'batch hides indistinguishable IDs');

-- The first of 100 requested names belongs to two distinguishable accounts.
select t_res.act('postgres');
insert into auth.users (id, email, email_confirmed_at, created_at)
  select t_support.uid(n), 'batch' || n || '@example.test', now(), now() from generate_series(100,200) n;
update public.profiles p set first_name='Batch', last_name=greatest(n,101)::text
  from generate_series(100,200) n where p.id=t_support.uid(n);
select t_res.act('2');
select t_support.check((select count(distinct display_name)=100 and count(id)=101 and bool_or(id=t_support.uid(200))
  from public.match_instructor_accounts(null,array(select 'Batch ' || n from generate_series(101,200) n),null)),
  'early namesakes do not displace the last exact name in a full batch');

select t_res.act('postgres');
update public.profiles set last_name='101' where id between t_support.uid(102) and t_support.uid(110);
select t_res.act('2');
select t_support.check((select count(*)=2 and bool_or(display_name='Batch 101' and id is null and detail is null)
    and bool_or(id=t_support.uid(200))
  from public.match_instructor_accounts(null,array['Batch 101','Batch 200'],null)),
  'more than ten namesakes require exact email without hiding other names');

select public.save_setup_instructors(:'sid',jsonb_build_array(
  jsonb_build_object('display_name','Morgan Reed'),
  jsonb_build_object('display_name','Morgan','link_account_id',t_res.acct('9'))), :rev,'schematic') as saved \gset
select t_support.check(:'saved'::jsonb#>>'{instructors,0,account_id}' is null
  and (:'saved'::jsonb#>>'{instructors,1,account_id}')::uuid=t_res.acct('9'),
  'only explicit selection creates a link');
select public.update_my_profile_preferences('Jo','River',null,false);
select t_support.check(t_sched.rev(:'sid')=:rev+1 and exists (
  select from public.session_instructors where session_id=:'sid' and account_id=t_res.acct('9') and display_name='Morgan'),
  'changing preference leaves the roster untouched');
select t_res.act('anon');
select t_res.denied(format('select public.search_instructor_accounts(%L,%L)', :'sid','Mo'), 'guest refused');
rollback;
