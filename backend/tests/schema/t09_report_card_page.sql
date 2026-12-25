\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(7));
select t_support.check(public.my_report_card_page(t_support.id('S1')) @>
  '{"edits":{"classes":[],"enrolments":[]},"report_cards":{"record":null,"snapshot":{"counts":[],"revision":0}}}'::jsonb,
  'an empty page distinguishes a missing layout from an unavailable page');
select enrolment_id as e from t_content.reg(t_support.id('cA'), array[t_content.key(1)]) \gset
select public.set_class_level(t_support.id('cA'), 'Splash 2A');
select public.set_enrolment_level(t_support.id('cA'), :'e', 'Splash 3');
select public.set_class_level(t_support.id('cX'), 'Splash 4');
select public.save_schematic(t_support.id('S1'), '{"version":1,"assignments":[],"spaces":[]}', 0);
select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(
  jsonb_build_object('session_instructor_id',t_support.id('si_jo'),'count',7),
  jsonb_build_object('session_instructor_id',t_support.id('si_dana'),'count',5)));
select public.my_report_card_page(t_support.id('S1')) as page \gset
select t_support.check(:'page'::jsonb = jsonb_build_object(
  'detail',public.my_session_snapshot(t_support.id('S1'),null),
  'edits',public.my_roster_page(t_support.id('S1'),'rosters')->'edits',
  'report_cards',jsonb_build_object('record',public.my_setup_snapshot(t_support.id('S1'))->'record',
    'snapshot',public.read_report_card_counts(t_support.id('S1')))),
  'the supervisor receives roster edits, layout and counts without setup progress or term totals');
select t_support.check(jsonb_array_length(:'page'::jsonb#>'{edits,classes}')=1
  and :'page'::jsonb#>>'{edits,classes,0,level}'='Splash 2A'
  and :'page'::jsonb#>>'{edits,enrolments,0,level}'='Splash 3',
  'both edit types are present and restricted to this session');
select t_support.check(:'page'::jsonb#>>'{report_cards,record,revision}'='1'
  and :'page'::jsonb#>>'{report_cards,snapshot,revision}'='1'
  and jsonb_array_length(:'page'::jsonb#>'{report_cards,snapshot,counts}')=2,
  'both revisions and the complete count set are present');
insert into t_support.ids select 'sub', id from public.offer_coverage(
  t_support.id('d_casey'),t_support.uid(4),array[t_support.id('mA')]);
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(t_support.id('sub'),1);
select t_sched.at('2040-01-07 10:00');
select t_support.check(not public.my_report_card_page(t_support.id('S1')) ?| array['report_cards','edits'],
  'temporary coverage does not add layout rights');
select t_support.as_user(t_support.uid(12));
select t_support.check(public.my_report_card_page(t_support.id('S1'))->'report_cards'=:'page'::jsonb->'report_cards',
  'an overseeing programmer can open the same count set and layout');
select t_support.as_user(t_support.uid(5));
select t_support.check(not public.my_report_card_page(t_support.id('S1')) ?| array['report_cards','edits'],
  'a linked instructor cannot fetch the saved count set');
select t_support.as_user(t_support.uid(9));
select t_support.check(not public.my_report_card_page(t_support.id('S1')) ?| array['report_cards','edits'],
  'an unrelated account receives no page data');
select t_support.as_user(t_support.uid(7));
select public.archive_session(t_support.id('S1'));
select t_support.check(not public.my_report_card_page(t_support.id('S1')) ?| array['report_cards','edits'],
  'an archived session has no setup layout in the combined page');
select t_support.as_anon();
select t_support.denies($$select public.my_report_card_page(t_support.id('S1'))$$,'42501','anonymous access denied');
select t_support.as_service();
select t_support.denies($$select public.my_report_card_page(t_support.id('S1'))$$,'42501','service clients cannot invoke the browser page');
rollback;
