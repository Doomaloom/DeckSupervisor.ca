\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_res.act('postgres');
insert into public.enrolments(id,session_id,class_id,created_by_account_id)
 values(t_res.enr(1),t_res.sid(),t_res.cls(1),t_res.acct('2'));
insert into public.enrolment_aliases(session_id,class_id,enrolment_id,match_key)
 values(t_res.sid(),t_res.cls(1),t_res.enr(1),repeat('a',64));
select t_res.act('service');
select t_support.check((select enrolment_id is null from public.match_enrolments(t_res.acct('7'),t_res.cls(1),array[repeat('a',64)])), 'unconfirmed alias withheld');
select t_res.act('2');
select public.replace_result_roster(t_res.cls(1),0,array[t_res.enr(1)]);
select t_support.check(public.session_setup(t_res.sid(),null) = '{"step":null,"acceptedRevision":null,"dayOneStatus":"pending"}'::jsonb,'default setup');
select t_support.check(public.my_setup_snapshot(t_res.sid())->'record'='null'::jsonb,'setup can open before first layout save');
select public.save_schematic(t_res.sid(),'{}',0);
select revision as original_revision from public.sessions where id=t_res.sid() \gset
select public.session_setup(t_res.sid(),jsonb_build_object('step','schematic','acceptedRevision',1,'expectedSessionRevision',:original_revision));
select t_support.check(public.session_setup(t_res.sid(),'{"dayOneStatus":"printed"}') =
  '{"step":"schematic","acceptedRevision":1,"dayOneStatus":"printed"}'::jsonb,'patch preserves other fields');
select t_support.check((select revision=:original_revision from public.sessions where id=t_res.sid()),'progress leaves shared revision alone');
select t_support.check(public.my_setup_snapshot(t_res.sid()) @>
  '{"record":{"revision":1},"progress":{"step":"schematic","acceptedRevision":1,"dayOneStatus":"printed"}}'::jsonb,
  'setup reads the reviewed layout and account progress together');
select t_res.act('12');
select t_support.check(public.my_setup_snapshot(t_res.sid())#>>'{progress,dayOneStatus}'='pending','setup snapshot uses current manager');
select t_support.check(public.session_setup(t_res.sid(),null)->>'dayOneStatus'='pending','another manager has independent progress');
select t_res.act('2');
select public.save_schematic(t_res.sid(),'{}',1);
select t_support.check(public.session_setup(t_res.sid(),null)->>'acceptedRevision' is null,'new layout invalidates acceptance');
select t_support.denies($$select public.session_setup(t_res.sid(),jsonb_build_object('acceptedRevision',1,'expectedSessionRevision',t_sched.rev(t_res.sid())))$$,'40001','stale layout rejected','stale');
select t_res.act('7');
select t_support.check(not (public.my_setup_snapshot(t_res.sid()) ?| array['record','progress']),'instructor cannot read management setup');
select t_res.refused($$select public.session_setup(t_res.sid(),null)$$,'instructor cannot read progress');
select t_res.refused($$select public.session_setup(t_res.sid(),'{"step":"schematic"}')$$,'instructor cannot write progress');
select t_res.act('service');
select t_res.refused($$select public.match_enrolments(t_res.acct('8'),t_res.cls(1),array[repeat('a',64)])$$,'other instructor blocked');
select t_support.check((select enrolment_id=t_res.enr(1) from public.match_enrolments(t_res.acct('7'),t_res.cls(1),array[repeat('a',64)])), 'confirmed alias resolved');
select t_support.check((select count(enrolment_id)=0 from public.match_enrolments(t_res.acct('7'),t_res.cls(1),array[repeat('a',64),repeat('a',64),repeat('b',64)])), 'duplicate and unknown keys withheld');
select t_res.act('2');
select public.replace_result_roster(t_res.cls(1),1,'{}');
select t_res.act('service');
select t_support.check((select enrolment_id is null from public.match_enrolments(t_res.acct('7'),t_res.cls(1),array[repeat('a',64)])), 'dropped registration withheld');
-- Count attempts before conflict handling. S1 has three classes, two
-- instructors and an already materialised first lesson.
select t_res.act('postgres');
create temp table attempts(kind text);
create function t_res.count_attempt() returns trigger language plpgsql as $$
begin
  insert into pg_temp.attempts values (tg_table_name);
  return new;
end $$;
create trigger attempted_meeting before insert on public.meetings
  for each row execute function t_res.count_attempt();
create trigger attempted_duty before insert on public.duties
  for each row when (new.role_code='instructor') execute function t_res.count_attempt();
select t_res.act('2');
select t_support.check(public.csv_lessons(t_res.sid(),t_sched.rev(t_res.sid()))=0,'retry preserves curated one-day term');
select t_support.check((select final_lesson_end='2040-01-07 16:00Z'::timestamptz from public.session_public_fields where id=t_res.sid()), 'actual final class before shift end');

select t_res.act('postgres');
select t_support.check(not exists(select from attempts),'unchanged reload skips meeting and instructor inserts');
select t_res.act('2');
select public.materialise_shifts(t_res.sid(),array['2040-01-14'::date]);
select t_res.act('postgres');
select t_support.check((select count(*)=3 from attempts where kind='meetings'),'one insert per new meeting');
select t_support.check((select count(*)=2 from attempts where kind='duties'),'one insert per distinct instructor');
drop trigger attempted_meeting on public.meetings;
drop trigger attempted_duty on public.duties;
select t_res.act('2');
select public.session_setup(t_res.sid(),jsonb_build_object('acceptedRevision',2,'expectedSessionRevision',t_sched.rev(t_res.sid())));
select jsonb_agg(jsonb_build_object('id',id,'display_name',display_name,'position',position) order by position) as roster
  from public.session_instructors where session_id=t_res.sid() and active \gset
select public.replace_session_instructors(t_res.sid(),:'roster',t_sched.rev(t_res.sid()));
select t_support.check(public.session_setup(t_res.sid(),null)->>'acceptedRevision'='2','identical roster preserves acceptance');
select t_support.denies($$select public.session_setup(t_res.sid(),jsonb_build_object('acceptedRevision',2,'expectedSessionRevision',t_sched.rev(t_res.sid())-1))$$,'40001','stale schedule rejected','stale');
select public.replace_session_instructors(t_res.sid(),jsonb_set(:'roster','{0,display_name}','""'),t_sched.rev(t_res.sid()));
select t_support.check(public.session_setup(t_res.sid(),null)->>'acceptedRevision' is null,'cleared instructor invalidates approval');
select public.session_setup(t_res.sid(),'{"acceptedRevision":null}');

select t_res.act('2');
select public.create_csv_session(jsonb_build_object('program_id','00000000-0000-0000-0000-000000005001','centre_id',t_support.id('cedar'),'start_date','2040-01-01','end_date','2040-01-28','weekday',6,'start_time','15:00','end_time','17:00')) as csv_id \gset
select t_support.check((select supervisor_designation_id=t_support.id('des7') from public.sessions where id=:'csv_id'),'bound to current designation');
select id as teacher from public.replace_session_instructors(:'csv_id','[{"display_name":"Jo"}]',t_sched.rev(:'csv_id')) \gset
select public.link_session_instructor(:'csv_id',:'teacher',t_support.uid(5));
select jsonb_build_array(jsonb_build_object('code','L1','level','Swimmer 1','session_instructor_id',:'teacher','start_time','16:00','end_time','16:30')) as courses \gset
select t_sched.seed_classes(:'csv_id',:'courses');
select t_support.check(public.csv_lessons(:'csv_id',t_sched.rev(:'csv_id'))=4,'four Saturdays inclusive');
select t_support.check(public.csv_lessons(:'csv_id',t_sched.rev(:'csv_id'))=0,'no duplicate shifts on retry');
select t_res.act('7');
select t_support.check((select count(*)=4 from public.meetings m join public.classes c on m.class_id=c.id where c.session_id=:'csv_id'),'linked instructor sees all four meetings');
select public.prepare_result_registry(:'csv_id');
select t_res.act('postgres');
select t_support.check((select jsonb_array_length(lesson_dates)=4 from public.result_courses where session_id=:'csv_id'),'four dates in instructor result course');
select t_res.act('2');
select public.cancel_shift(m.shift_id) from public.meetings m join public.classes c on m.class_id=c.id where c.session_id=:'csv_id' and m.lesson_date='2040-01-28';
select t_sched.seed_classes(:'csv_id',:'courses'::jsonb || jsonb_set(:'courses','{0,code}','"L2"'));
select public.csv_lessons(:'csv_id',t_sched.rev(:'csv_id'));
select t_support.check((select count(*)=3 from public.meetings m join public.classes c on m.class_id=c.id where c.session_id=:'csv_id' and c.code='L2'),'new class skips cancelled shift');
select t_support.check((select final_lesson_end='2040-01-21 21:30Z'::timestamptz from public.session_public_fields where id=:'csv_id'),'last live lesson');

select t_support.denies($$select public.save_schematic_schedule(t_res.sid(),'{}',2,'[]',t_sched.rev(t_res.sid())-1)$$,
  '40001','stale teaching assignments roll back layout','stale');
select t_support.check((select revision=2 from public.schematics where session_id=t_res.sid()),'failed assignment save leaves board unchanged');
select jsonb_agg(jsonb_build_object('code',code,'level',level,'pool_id',pool_id,'start_time',start_time,'end_time',end_time,
  'session_instructor_id',t_support.id('si_dana'))) as reassigned
  from public.classes where session_id=t_res.sid() and active \gset
select t_sched.rev(t_res.sid()) as reviewed \gset
select public.save_schematic_schedule(t_res.sid(),'{}',2,:'reassigned',:reviewed) as result \gset
select t_support.check((:'result'::jsonb->>'revision')::integer=3 and (:'result'::jsonb->>'session_revision')::integer=:reviewed+1
  and jsonb_array_length(:'result'::jsonb->'classes')=3,'atomic save returns both revisions and updated classes');
select t_res.act('7');
select t_support.check(not app_private.me_can_open_class(t_res.cls(1)), 'former instructor no longer sees reassigned class');
select t_res.act('8');
select t_support.check(app_private.me_can_open_class(t_res.cls(1)), 'new instructor sees reassigned class');
rollback;
