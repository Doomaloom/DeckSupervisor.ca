\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('2');
select t_sched.rev(t_res.sid()) as rev \gset
select t_res.act('service');
select jsonb_build_array(
  jsonb_build_object('class_id',t_res.cls(1),'match_keys',array[repeat('a',64),repeat('b',64)]),
  jsonb_build_object('class_id',t_res.cls(3),'match_keys','[]'::jsonb)) as keys \gset
select :'keys'::jsonb || jsonb_build_array(jsonb_build_object(
  'class_id',t_res.cls(2),'match_keys','[]'::jsonb)) as all_keys \gset
select t_support.denies(format('select public.resolve_roster_batch(t_res.acct(''2''),t_res.sid(),%L,false,%s)',
  :'all_keys', :rev-1), '40001', 'stale schedule blocks registration','stale session');
select public.resolve_roster_batch(t_res.acct('2'), t_res.sid(), :'all_keys', false, :rev) as batch \gset
select t_support.check(:'batch'::jsonb #>> '{0,revision}' = '0' and :'batch'::jsonb #> '{1,enrolment_ids}' = '[]',
  'new classes start at zero and include empty rosters');
select t_support.check(:'batch'::jsonb = public.resolve_roster_batch(t_res.acct('2'), t_res.sid(), :'all_keys', false, :rev),
  'registration preserves ordered IDs on reload');
select t_support.check(public.resolve_roster_batch(t_res.acct('7'), t_res.sid(), :'keys', true, null) #> '{0,enrolment_ids}' = '[null,null]',
  'only confirmed enrolments can be matched');
select t_res.refused(format('select public.resolve_roster_batch(t_res.acct(''7''),t_res.sid(),%L,false,1)', :'keys'),'instructor cannot register');
select t_res.refused($$select public.resolve_roster_batch(t_res.acct('8'),t_res.sid(),
  jsonb_build_array(jsonb_build_object('class_id',t_res.cls(1),'match_keys','[]'::jsonb)), true, null)$$,
  'even an empty class must be assigned');
select t_res.refused(format($$select public.resolve_roster_batch(t_res.acct('2'),t_res.sid(),
  jsonb_build_array(jsonb_build_object('class_id',t_res.other_sid(),'match_keys','[]'::jsonb)), false, %s)$$, :rev),
  'cross-session class denied');

select t_res.act('2');
select jsonb_agg((b - 'revision') || jsonb_build_object('expected_revision',0) order by ord) as rosters,
  jsonb_agg(jsonb_build_object('class_id',b->'class_id','hash_version',1,'roster_hash',repeat('c',64)) order by ord) as baselines
  from jsonb_array_elements(:'batch') with ordinality as t(b,ord) \gset
select t_support.denies(format('select public.save_roster_batch(t_res.sid(),%s,%L,%L,repeat(''d'',64))',
  :rev, :'rosters'::jsonb - 2, :'baselines'::jsonb - 2), '22023', 'omitted active class cannot be cleared by baseline sync');
select t_support.denies(format('select public.save_roster_batch(t_res.sid(),%s,%L,%L,repeat(''d'',64))',
  :rev, jsonb_set(:'rosters','{1,expected_revision}','1'), :'baselines'), '40001', 'stale second class aborts batch','stale roster');
select t_support.check(public.read_result_roster(t_res.cls(1))->>'revision'='0', 'first replacement rolled back');
select t_support.denies(format('select public.save_roster_batch(t_res.sid(),%s,%L,%L,repeat(''d'',64))',
  :rev-1, :'rosters', :'baselines'), '40001', 'stale schedule aborts batch','stale session');
select t_support.denies(format('select public.save_roster_batch(t_res.sid(),%s,%L,%L,repeat(''d'',64))',
  :rev, :'rosters', jsonb_set(:'baselines','{0,roster_hash}','"invalid"')), '22023', 'invalid print metadata aborts batch');
select t_support.check(public.read_result_roster(t_res.cls(1))->>'revision'='0', 'print failure rolled back roster');
select t_support.check(public.save_roster_batch(t_res.sid(),:rev,:'rosters',:'baselines',repeat('d',64)) =
  '{"revisions":{}}'::jsonb, 'first import establishes print baseline');
select t_support.check(public.read_result_roster(t_res.cls(3))->>'confirmed'='true', 'empty roster is confirmed');
select t_res.act('service');
select t_support.check(public.resolve_roster_batch(t_res.acct('7'),t_res.sid(),:'keys',true,null) #> '{0,enrolment_ids}' =
  :'batch'::jsonb #> '{0,enrolment_ids}', 'instructor receives confirmed IDs in CSV order');
select t_support.check(public.resolve_roster_batch(t_res.acct('2'),t_res.sid(),:'all_keys',false,:rev) #>> '{1,revision}' = '1',
  'next import receives current revision');
select t_res.act('7');
select t_res.refused(format('select public.save_roster_batch(t_res.sid(),%s,%L,%L,repeat(''d'',64))',
  :rev, :'rosters', :'baselines'), 'instructor cannot replace rosters');
select t_res.refused(format('select public.save_roster_with_setup(t_res.sid(),%s,%L,%L,repeat(''d'',64))',
  :rev, :'rosters', :'baselines'), 'requesting setup never expands roster write access');
select t_res.act('2');
select t_support.denies(format('select public.save_roster_with_setup(t_res.sid(),%s,%L,%L,repeat(''d'',64))',
  :rev, :'rosters', :'baselines'), '40001', 'optional setup does not hide a stale roster','stale roster');
select public.save_roster_with_setup(t_res.sid(),:rev,
  (select jsonb_agg(b || jsonb_build_object('expected_revision',1)) from jsonb_array_elements(:'rosters') b),
  jsonb_set(:'baselines','{0,roster_hash}',to_jsonb(repeat('e',64))),repeat('d',64)) as changed \gset
select t_support.check(:'changed'::jsonb->'revisions' =
  (select jsonb_object_agg(class_id,revision) from public.print_updates where class_id=t_res.cls(1)),
  'only the changed class returns a pending print revision');
select t_support.check(:'changed'::jsonb->'setup' = public.my_setup_snapshot(t_res.sid()),
  'the attached setup matches a fresh authorized read');

-- Simulate an unavailable optional page inside this rolled-back test.
select t_res.act('postgres');
revoke execute on function public.my_setup_snapshot(uuid) from authenticated;
select t_res.act('2');
select public.save_roster_with_setup(t_res.sid(),:rev,
  (select jsonb_agg(b || jsonb_build_object('expected_revision',2)) from jsonb_array_elements(:'rosters') b),
  :'baselines', repeat('d',64)) as without_page \gset
select t_support.check(:'without_page'::jsonb ? 'revisions' and not (:'without_page'::jsonb ? 'setup')
  and public.read_result_roster(t_res.cls(1))->>'revision'='3',
  'missing optional page leaves the saved roster and receipt intact');
rollback;
