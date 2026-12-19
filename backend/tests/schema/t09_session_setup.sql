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
select public.save_schematic(t_res.sid(),'{}',0);
select revision as original_revision from public.sessions where id=t_res.sid() \gset
select public.session_setup(t_res.sid(),'{"step":"schematic","acceptedRevision":1}');
select t_support.check(public.session_setup(t_res.sid(),'{"dayOneStatus":"printed"}') =
  '{"step":"schematic","acceptedRevision":1,"dayOneStatus":"printed"}'::jsonb,'patch preserves other fields');
select t_support.check((select revision=:original_revision from public.sessions where id=t_res.sid()),'progress leaves shared revision alone');
select t_res.act('12');
select t_support.check(public.session_setup(t_res.sid(),null)->>'dayOneStatus'='pending','another manager has independent progress');
select t_res.act('2');
select public.save_schematic(t_res.sid(),'{}',1);
select t_support.check(public.session_setup(t_res.sid(),null)->>'acceptedRevision' is null,'new layout invalidates acceptance');
select t_support.denies($$select public.session_setup(t_res.sid(),'{"acceptedRevision":1}')$$,'40001','stale layout rejected','stale');
select t_res.act('7');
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
rollback;
