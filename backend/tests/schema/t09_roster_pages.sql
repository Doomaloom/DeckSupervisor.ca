\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.my_roster_page(t_support.id('S1'), 'other')$$,
  '22023', 'only known pages can be selected');
select t_support.check(public.my_roster_page(t_support.id('S1'), 'print') @>
  '{"edits":{"classes":[],"enrolments":[]},"print":{"progress":{"dayOneStatus":"pending"},"record":null,"pending_updates":0}}'::jsonb,
  'empty session progress includes the missing layout and empty queue');
select enrolment_id as e from t_content.reg(t_support.id('cA'), array[t_content.key(1)]) \gset
select public.set_class_level(t_support.id('cA'), 'Swimmer 2');
select public.set_class_level(t_support.id('cC'), 'Swimmer 3');
select public.set_class_level(t_support.id('cX'), 'Swimmer 4');
select public.set_enrolment_level(t_support.id('cA'), :'e', 'Swimmer 5');
select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'Owner group', 6::smallint,
  array[t_support.id('cA')], array[:'e'::uuid], 0, t_support.id('si_jo'));
select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cA', 'a')), repeat('0',64));
select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cA', 'b')), repeat('0',64));
select public.save_schematic(t_support.id('S1'), '{}', 0);
select public.session_setup(t_support.id('S1'), '{"dayOneStatus":"printed"}');
insert into t_support.ids select 'sub', id from public.offer_coverage(
  t_support.id('d_casey'), t_support.uid(4), array[t_support.id('mA')]);
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(t_support.id('sub'), 1);
select t_sched.at('2040-01-07 10:00');
select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'Cover group', null,
  array[t_support.id('cA')], '{}'::uuid[], 0);
select public.my_roster_page(t_support.id('S1'), 'rosters') as covered \gset
select t_support.check(:'covered'::jsonb#>>'{groups,0,label}' = 'Cover group'
  and jsonb_array_length(:'covered'::jsonb->'groups') = 1
  and jsonb_array_length(:'covered'::jsonb#>'{edits,classes}') = 1
  and :'covered'::jsonb#>>'{edits,classes,0,class_id}' = t_support.id('cA')::text,
  'a substitute sees their own group and edits for the exact class');
select t_support.check(not public.my_roster_page(t_support.id('S1'), 'print') ? 'print',
  'temporary coverage has no management progress or layout');

select t_support.as_user(t_support.uid(7));
select public.my_roster_page(t_support.id('S1'), 'rosters') as roster \gset
select public.my_roster_page(t_support.id('S1'), 'print') as printing \gset
select t_support.check(:'roster'::jsonb->'detail' = public.my_session_snapshot(t_support.id('S1'), null)
  and :'printing'::jsonb->'detail' = :'roster'::jsonb->'detail'
  and :'printing'::jsonb->'edits' = :'roster'::jsonb->'edits'
  and jsonb_array_length(:'roster'::jsonb#>'{edits,classes}') = 2
  and :'roster'::jsonb#>>'{edits,enrolments,0,enrolment_id}' = :'e',
  'both pages reuse the current session detail and only edits for this session');
select t_support.check((select count(*) from public.custom_roster_groups) = 2
  and jsonb_array_length(:'roster'::jsonb->'groups') = 1
  and :'roster'::jsonb#>>'{groups,0,label}' = 'Owner group'
  and :'roster'::jsonb#>>'{groups,0,class_ids,0}' = t_support.id('cA')::text
  and :'roster'::jsonb#>>'{groups,0,enrolment_ids,0}' = :'e'
  and not :'roster'::jsonb ? 'print', 'the responsible supervisor sees only their own group');
select t_support.check(:'printing'::jsonb#>'{print,progress}' = public.session_setup(t_support.id('S1'), null)
  and :'printing'::jsonb#>'{print,record}' = public.my_setup_snapshot(t_support.id('S1'))->'record'
  and :'printing'::jsonb#>>'{print,pending_updates}' = '1' and not :'printing'::jsonb ? 'groups',
  'print has the current setup and queue count without custom groups');
select t_support.as_user(t_support.uid(12));
select t_support.check(public.my_roster_page(t_support.id('S1'), 'print')#>>'{print,progress,dayOneStatus}' = 'pending',
  'an overseeing programmer sees independent progress');
select t_support.as_user(t_support.uid(5));
select public.my_roster_page(t_support.id('S1'), 'rosters') as linked \gset
select t_support.check(:'linked'::jsonb->'groups' = '[]' and :'linked'::jsonb->'edits' = :'covered'::jsonb->'edits'
  and not public.my_roster_page(t_support.id('S1'), 'print') ? 'print',
  'a linked instructor sees assigned edits without groups or setup data');
select t_support.as_user(t_support.uid(9));
select t_support.check(not public.my_roster_page(t_support.id('S1'), 'print') ?| array['print','edits']
  and not public.my_roster_page(t_support.id('S1'), 'rosters') ?| array['groups','edits'],
  'an unrelated caller receives no page data');
select t_support.as_user(t_support.uid(7));
select public.archive_session(t_support.id('S1'));
select t_support.check(not public.my_roster_page(t_support.id('S1'), 'print') ? 'print',
  'an archived session omits print setup');
rollback;
