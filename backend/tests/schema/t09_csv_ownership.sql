\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 20:00');
select t_res.act('12');
insert into public.request_assignments(program_id,centre_id,event_id,term,instructor_label,created_by_account_id)
  values ('00000000-0000-0000-0000-000000005001',t_support.id('cedar'),'E1','Winter','Kim',t_res.acct('12'));
select id as offer from public.offer_coverage(t_support.id('d_kim'),t_support.uid(9)) \gset
select t_res.act('2');
select t_support.check(exists(select from public.request_assignments where event_id='E1')
  and exists(select from public.coverage_history where request_id=:'offer'),'designated supervisor retains access');
select t_sched.at('2040-01-08 10:00');
select t_res.act('7');
select jsonb_build_object('program_id','00000000-0000-0000-0000-000000005001',
  'centre_id',t_support.id('cedar'),'start_date','2039-12-31','end_date','2040-01-07',
  'weekday',6,'start_time','09:00','end_time','12:00') as fields \gset
select t_res.refused(format('select public.create_session(%L)', :'fields'),'manual creation unchanged');
select t_support.denies(format('select public.create_csv_session(%L)', :'fields'::jsonb ||
  jsonb_build_object('csv_owner_account_id',t_res.acct('7'))),'22023','owner cannot be supplied');
select t_res.refused(format('select public.create_csv_session(%L)', :'fields'::jsonb ||
  jsonb_build_object('program_id',gen_random_uuid())),'only swimming');
select public.create_csv_session(:'fields') as owned \gset
select t_support.check((select csv_owner_account_id=t_res.acct('7') and supervisor_designation_id is null
  from public.sessions where id=:'owned'),'instructor owns past CSV without designation');
select id as teacher from public.replace_session_instructors(:'owned','[{"display_name":"Teacher"}]',t_sched.rev(:'owned')) \gset
select id as course from t_sched.seed_classes(:'owned',jsonb_build_array(jsonb_build_object('code','L1',
  'level','Swimmer 1','session_instructor_id',:'teacher','start_time','10:00','end_time','10:30'))) \gset
select public.csv_lessons(:'owned',t_sched.rev(:'owned'));
select t_support.check(exists(select from public.meetings where class_id=:'course' and shift_id=t_support.id('sh1')),
  'past lesson materialised on existing shared shift');
select shift_id as solo from public.meetings where class_id=:'course' and lesson_date='2039-12-31' \gset
select t_support.eq(public.coverage_shift_actions(array[:'solo'::uuid]),'[]'::jsonb,'no facility action via ownership');
select t_res.refused(format('select public.cancel_shift(%L)', :'solo'),'cannot block a future import using this slot');
select t_res.refused($$select public.cancel_shift(t_support.id('sh1'))$$,'cannot cancel shared shift');
select t_res.refused($$select public.csv_lessons(t_res.sid(),t_sched.rev(t_res.sid()))$$,'cannot supervise prior class');
select t_res.refused($$select public.session_setup(t_res.sibling_sid(),null)$$,'cannot manage sibling session');
select t_support.check(not exists(select from public.sessions where id=t_res.sibling_sid()),'sibling remains hidden');
select t_support.check(app_private.me_can_read_reports(:'owned') and not app_private.me_can_read_reports(t_res.sid())
  and not app_private.me_can_read_reports(t_res.sibling_sid()),'report submissions restricted to owned session');
select t_support.check(not exists(select from public.request_assignments where event_id='E1'),'centre requests hidden');
select t_support.check(not exists(select from public.duties where id in (t_support.id('d_kim'),t_support.id('d_casey'))),
  'sibling instructor and supervisor duties hidden');
select t_support.check(not exists(select from public.coverage_history where request_id=:'offer'),'sibling history hidden');
select t_res.act('postgres');
select t_support.check((select o_basis=:'owned' and o_kind='supervisor_responsibility' from
  app_private.handoff_standing(t_res.acct('7'),:'owned',array[:'course'::uuid])),'handoff basis is this session');
select t_support.check(app_private.is_designated_supervisor(t_res.acct('7'),(:'fields'::jsonb->>'program_id')::uuid)
  is null,'no program designation created');
update auth.users set banned_until='infinity' where id=t_res.acct('7');
select t_res.act('7');
select t_res.refused(format('select public.create_csv_session(%L)', :'fields'),'banned creator blocked');
select t_res.refused(format('select public.session_setup(%L,null)', :'owned'),'banned owner blocked');
select t_res.act('postgres');
update auth.users set banned_until=null where id=t_res.acct('7');
select t_res.act('12');
select public.assign_session_supervisor(:'owned',t_support.id('des7'),t_sched.rev(:'owned'));
select t_res.act('2');
select public.cancel_shift(:'solo');
select t_support.check((select cancelled_at is not null from public.shifts where id=:'solo'),'designated supervisor can cancel');
select t_res.act('12');
select public.assign_session_supervisor(:'owned',null,t_sched.rev(:'owned'));
select t_support.check((select csv_owner_account_id is null from public.sessions where id=:'owned'),'handover permanent');
select public.create_csv_session(:'fields'::jsonb || '{"start_date":"2040-01-14","end_date":"2040-01-14"}') as future \gset
select t_support.check((select csv_owner_account_id=t_res.acct('12') from public.sessions where id=:'future'),'programmer owns future CSV');
select public.archive_session(:'future');
select t_res.refused(format('select public.csv_lessons(%L,1)', :'future'),'archived import refused');
select t_res.act('7');
select t_res.refused(format('select public.session_setup(%L,null)', :'owned'),'removed owner cannot manage');
rollback;
