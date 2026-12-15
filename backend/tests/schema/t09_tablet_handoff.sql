\set ON_ERROR_STOP on
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
\ir fixtures/results_world.sql
select t_sl.freeze(true);
select t_sched.world();
select t_sched.at('2040-01-07 10:00');
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))));
select t_support.as_owner();
select t_sl.send('device',7,5,array['cA']);
select t_sl.send('mismatch',7,5,array['cA']);
select t_sl.send('revoked',7,5,array['cA']);
select t_sl.send('badmint',7,5,array['cA']);
create function pg_temp.binding() returns jsonb language sql as $$
 select jsonb_build_object('datasetId',t_res.ds(),'instructorId',t_res.ins(1),
   'uploadHash',encode(sha256(convert_to('audit-upload-device','UTF8')),'hex'),
   'readHash',encode(sha256(convert_to('audit-read-device','UTF8')),'hex'),
   'courses',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))
$$;
select t_res.act('7');
select t_support.denies($$select public.approve_tablet_handoff(t_sl.ref('device'),pg_temp.binding(),t_support.uid(5),t_support.id('h_device'))$$,'42501','authenticated client cannot bypass live approval','permission denied');
select t_res.act('service');
select t_res.refused($$select public.approve_tablet_handoff(t_sl.ref('device'),pg_temp.binding(),t_support.uid(10),t_support.id('h_device'))$$,'wrong named recipient cannot approve');
select t_res.refused($$select public.approve_tablet_handoff(t_sl.ref('device'),pg_temp.binding(),t_support.uid(5),t_support.id('h_mismatch'))$$,'reference cannot consume another handoff');
select t_support.denies($$select public.approve_tablet_handoff(t_sl.ref('badmint'),pg_temp.binding() || jsonb_build_object('datasetId','invalid'),t_support.uid(5),t_support.id('h_badmint'))$$,'P0001','failed mint rolls back claim','Invalid binding');
select t_res.refused($$select public.approve_tablet_handoff(t_sl.ref('mismatch'),pg_temp.binding() || jsonb_build_object('courses',jsonb_build_array(t_res.course(2,2,'[]'::jsonb))),t_support.uid(5),t_support.id('h_mismatch'))$$,'mismatched class refused');
select t_support.eq((public.approve_tablet_handoff(t_sl.ref('device'),pg_temp.binding(),t_support.uid(5),t_support.id('h_device'))->>'handoff_id')::uuid,t_support.id('h_device'),'atomic approval claims and mints');
select t_support.eq(t_res.st(t_res.op(1),'audit-upload-device'),'accepted','minted token uploads');
select t_res.refused($$select public.approve_tablet_handoff(t_sl.ref('device'),pg_temp.binding(),t_support.uid(5),t_support.id('h_device'))$$,'second approval refused');
select t_res.act('2');
select public.unlink_session_instructor(t_res.sid(),t_res.ins(1));
set constraints all immediate;
select public.link_session_instructor(t_res.sid(),t_res.ins(1),t_support.uid(5));
set constraints all immediate;
select t_res.act('service');
select t_res.refused($$select public.approve_tablet_handoff(t_sl.ref('revoked'),pg_temp.binding(),t_support.uid(5),t_support.id('h_revoked'))$$,'unlink and relink cannot revive pending approval');
select t_support.as_owner();
select t_support.eq((select claimed_at is null from public.handoffs where id=t_support.id('h_badmint')),true,'failed mint did not consume handoff');
select t_support.eq((select claimed_at is null from public.handoffs where id=t_support.id('h_mismatch')),true,'failed binding did not consume handoff');
rollback;
