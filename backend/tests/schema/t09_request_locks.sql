\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('12');
select jsonb_build_object('program_id','00000000-0000-0000-0000-000000005001',
  'centre_id', t_support.id('cedar'),'term','Winter 2040','event_id','LOCK-A',
  'instructor_label','Sam Unknown','weekday',6,'start_time','15:00','end_time','15:30') as a \gset
select public.create_request_assignments(jsonb_build_array(
  :'a'::jsonb,
  :'a'::jsonb || jsonb_build_object('centre_id',t_support.id('birch'),'event_id','LOCK-X',
    'instructor_label',' sam   UNKNOWN ', 'start_time','15:15'),
  :'a'::jsonb || '{"event_id":"LOCK-B","instructor_label":"Lee"}',
  :'a'::jsonb || '{"event_id":"LOCK-C","start_time":"15:30","end_time":"16:00"}',
  :'a'::jsonb || '{"event_id":"LOCK-D","weekday":7}',
  :'a'::jsonb || '{"event_id":"LOCK-E","term":"Spring 2040"}',
  :'a'::jsonb || '{"term":" winter   2040 ","instructor_label":"Lee"}'
))->'assignments' as locks \gset
select t_support.check(:'locks'::jsonb->1='null'::jsonb and :'locks'::jsonb->6='null'::jsonb
  and (select count(*)=5 from public.request_assignments where event_id like 'LOCK-%'),
  'reject cross-centre overlaps and duplicate events, preserve adjacent, other people, days and terms');
select t_support.denies($$update public.request_assignments set instructor_label='SAM UNKNOWN'
  where event_id='LOCK-B'$$,'23505','updates also check overlap');

select t_res.act('7');
select jsonb_build_object('program_id','00000000-0000-0000-0000-000000005001',
  'centre_id',t_support.id('cedar'),'season','Winter','year',2040,
  'start_date','2040-01-01','end_date','2040-01-14','weekday',6,
  'start_time','15:00','end_time','17:00') as fields \gset
select name as centre from public.centres where id=t_support.id('cedar') \gset
select '[
  {"code":"LOCK-A","level":"2","session_instructor_id":"new-0","start_time":"15:00","end_time":"15:30"},
  {"code":"LOCK-B","level":"3","session_instructor_id":"new-1","start_time":"15:00","end_time":"15:30"}
]'::jsonb as incoming \gset
select public.create_scheduled_session(:'fields',:'incoming',2,:'centre') as created \gset
select :'created'::jsonb->>'session_id' as sid, :'created'::jsonb#>>'{slot_ids,0}' as first,
  :'created'::jsonb#>>'{slot_ids,1}' as second \gset
select t_support.check(:'created'::jsonb#>>'{detail,classes,0,requested_instructor_label}'='Sam Unknown'
  and public.my_setup_snapshot(:'sid')#>>'{detail,classes,1,requested_instructor_label}'='Lee'
  and (select display_name='Sam Unknown' and account_id is null from public.session_instructors where id=:'first'),
  'create and reload preserve explicit requests without granting account access');
select t_sched.rev(:'sid') as rev \gset
select t_support.denies(format('select public.replace_classes(%L,%L,%s)',:'sid',
  replace(replace(:'incoming','new-0',:'second'),'new-1',:'first'),:rev),'23514','cannot swap instructors');
select t_support.denies(format('select public.replace_classes(%L,''[]'',%s)',:'sid',:rev),
  '23514','cannot remove locked classes');
select t_support.denies(format('select public.replace_session_instructors(%L,%L,%s)',:'sid',
  jsonb_build_array(jsonb_build_object('id',:'first','display_name','Other')),:rev),
  '23514','cannot rename locked instructor');
select t_support.denies(format('select public.replace_session_instructors(%L,%L,%s)',:'sid',
  jsonb_build_array(jsonb_build_object('display_name','Sam  UNKNOWN')),:rev),
  '23514','cannot add an ambiguous active instructor');
select t_support.denies(format('select public.replace_session_instructors(%L,''[]'',%s)',:'sid',:rev),
  '23514','cannot remove locked instructor');
select t_support.denies(format('select public.link_session_instructor(%L,%L,%L)',:'sid',:'first',t_res.acct('8')),
  '23514','cannot link an unrelated account under the requested display name');
select :'created'::jsonb#>>'{detail,classes,0,id}' as ca, :'created'::jsonb#>>'{detail,classes,1,id}' as cb,
  replace(replace(:'incoming','new-0',:'first'),'new-1',:'second') as correct_classes \gset
select jsonb_build_object('assignments',jsonb_build_array(
  jsonb_build_object('instructorId',:'first','classIds',jsonb_build_array(:'ca')),
  jsonb_build_object('instructorId',:'second','classIds',jsonb_build_array(:'cb')))) as board \gset
select jsonb_set(:'board','{assignments,0,instructorId}',to_jsonb(:'second'::text)) as moved \gset
select t_support.denies(format('select public.save_schematic(%L,%L,0)',:'sid',:'moved'),
  '23514','a layout-only save cannot move a locked class to another instructor');
select t_support.denies(format('select public.save_schematic(%L,%L,0)',:'sid',
  :'board'::jsonb #- '{assignments,0}'),'23514','a missing locked class is refused');
select t_support.denies(format('select public.save_schematic(%L,%L,0)',:'sid',
  jsonb_set(:'board','{assignments,0,classIds}',jsonb_build_array(:'ca',:'ca'))),
  '23514','a duplicate locked class is refused even when the instructor is correct');
select t_support.denies(format('select public.save_schematic_schedule(%L,%L,0,%L,%s)',
  :'sid',:'moved',:'correct_classes',:rev),'23514','correct class rows cannot excuse a conflicting layout');
select t_support.check(t_sched.rev(:'sid') = :rev and not exists(select from public.schematics where session_id=:'sid'),
  'failed combined save rolls back both revisions');
select t_support.check((public.save_schematic(:'sid',:'board',0)).data = :'board'::jsonb,
  'valid layout-only save keeps confirmed placements');
select t_support.check(public.save_schematic_schedule(:'sid',:'board',1,:'correct_classes',:rev)->'data' = :'board'::jsonb,
  'valid combined save keeps confirmed placements');
select t_res.act('12');
update public.request_assignments set instructor_label='Pat' where event_id='LOCK-A' and term='Winter 2040';
select t_res.act('7');
select t_support.denies(format('select public.save_schematic(%L,%L,2)',:'sid',:'board'),
  '23514','the prior board is stale after a new lock, even with the current schematic revision');
select t_res.act('12');
update public.request_assignments set instructor_label='Sam Unknown' where event_id='LOCK-A' and term='Winter 2040';
select t_res.act('7');
-- A blank shared placeholder must remain unassigned for the unrelated class.
select public.create_scheduled_session(:'fields', '[
  {"code":"LOCK-A","level":"2","session_instructor_id":"new-0","start_time":"15:00","end_time":"15:30"},
  {"code":"LOCK-C","level":"3","session_instructor_id":"new-0","start_time":"15:30","end_time":"16:00"},
  {"code":"OTHER","level":"4","session_instructor_id":"new-0","start_time":"16:00","end_time":"16:30"}
]',1,:'centre') as split \gset
select t_support.check(jsonb_array_length(:'split'::jsonb#>'{detail,instructors}')=2
  and :'split'::jsonb#>>'{detail,instructors,0,display_name}'=''
  and :'split'::jsonb#>>'{detail,instructors,1,display_name}'='Sam Unknown'
  and :'split'::jsonb#>>'{detail,classes,0,session_instructor_id}'=:'split'::jsonb#>>'{detail,classes,1,session_instructor_id}'
  and :'split'::jsonb#>>'{detail,classes,2,session_instructor_id}'=:'split'::jsonb#>>'{slot_ids,0}',
  'shared provisional slot splits without assigning an unrelated lesson');
select t_res.act('8');
select t_support.check(app_private.my_session_request_labels(:'sid') is null,
  'session locks unavailable to unrelated staff');
rollback;
