\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('service');
select jsonb_build_array(
  jsonb_build_object('class_id',t_res.cls(1),'match_keys',array[repeat('a',64),repeat('b',64)]),
  jsonb_build_object('class_id',t_res.cls(3),'match_keys','[]'::jsonb)) as keys \gset
select public.resolve_roster_batch(t_res.acct('2'), t_res.sid(), :'keys', false) as batch \gset
select t_support.check(:'batch'::jsonb #>> '{0,revision}' = '0' and :'batch'::jsonb #> '{1,enrolment_ids}' = '[]',
  'new classes start at zero and include empty rosters');
select t_support.check(:'batch'::jsonb = public.resolve_roster_batch(t_res.acct('2'), t_res.sid(), :'keys', false),
  'registration preserves ordered IDs on reload');
select t_support.check(public.resolve_roster_batch(t_res.acct('7'), t_res.sid(), :'keys', true) #> '{0,enrolment_ids}' = '[null,null]',
  'only confirmed enrolments can be matched');
select t_res.refused(format('select public.resolve_roster_batch(t_res.acct(''7''),t_res.sid(),%L,false)', :'keys'),'instructor cannot register');
select t_res.refused($$select public.resolve_roster_batch(t_res.acct('8'),t_res.sid(),
  jsonb_build_array(jsonb_build_object('class_id',t_res.cls(1),'match_keys','[]'::jsonb)), true)$$,
  'even an empty class must be assigned');
select t_res.refused($$select public.resolve_roster_batch(t_res.acct('2'),t_res.sid(),
  jsonb_build_array(jsonb_build_object('class_id',t_res.other_sid(),'match_keys','[]'::jsonb)), false)$$,
  'cross-session class denied');

select t_res.act('2');
select t_sched.rev(t_res.sid()) as rev \gset
select jsonb_agg((b - 'revision') || jsonb_build_object('expected_revision',0) order by ord) as rosters,
  jsonb_agg(jsonb_build_object('class_id',b->'class_id','hash_version',1,'roster_hash',repeat('c',64)) order by ord) as baselines
  from jsonb_array_elements(:'batch') with ordinality as t(b,ord) \gset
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
select t_support.check(public.resolve_roster_batch(t_res.acct('7'),t_res.sid(),:'keys',true) #> '{0,enrolment_ids}' =
  :'batch'::jsonb #> '{0,enrolment_ids}', 'instructor receives confirmed IDs in CSV order');
select t_support.check(public.resolve_roster_batch(t_res.acct('2'),t_res.sid(),:'keys',false) #>> '{1,revision}' = '1',
  'next import receives current revision');
select t_res.act('7');
select t_res.refused(format('select public.save_roster_batch(t_res.sid(),%s,%L,%L,repeat(''d'',64))',
  :rev, :'rosters', :'baselines'), 'instructor cannot replace rosters');
select t_res.act('2');
select public.save_roster_batch(t_res.sid(),:rev,
  jsonb_set(jsonb_set(:'rosters','{0,expected_revision}','1'),'{1,expected_revision}','1'),
  jsonb_set(:'baselines','{0,roster_hash}',to_jsonb(repeat('e',64))),repeat('d',64)) as changed \gset
select t_support.check(:'changed'::jsonb->'revisions' =
  (select jsonb_object_agg(class_id,revision) from public.print_updates where class_id=t_res.cls(1)),
  'only the changed class returns a pending print revision');
rollback;
