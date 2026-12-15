\set ON_ERROR_STOP on
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
\ir fixtures/results_world.sql
create function t_sl.send_device(p_key text, p_sender integer, p_recipient integer, p_classes text[], p_content bytea default '\x0102030405'::bytea)
returns void language plpgsql as $$
declare v_h uuid; v_ref text; v_session uuid;
begin
  perform t_support.as_owner();
  select c.session_id into v_session from public.classes c where c.id = t_support.id(p_classes[1]);
  perform t_support.as_user(t_support.uid(p_sender));
  select h.handoff_id, h.ref into v_h, v_ref from public.prepare_device_handoff(v_session,
    (select array_agg(t_support.id(x)) from unnest(p_classes) x), t_support.uid(p_recipient)) h;
  perform public.issue_handoff_key(v_h);
  perform public.store_handoff_content(v_h, p_content);
  insert into t_support.ids values ('h_' || p_key, v_h);
  insert into t_sl.refs values (p_key, v_ref);
end $$;
select t_sl.freeze(true);
select t_sched.world();
select t_sched.at('2040-01-07 10:00');
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))));
select t_support.as_owner();
select t_sl.send_device('device',7,5,array['cA']);
select t_sl.send_device('mismatch',7,5,array['cA']);
select t_sl.send_device('revoked',7,5,array['cA']);
select t_sl.send_device('badmint',7,5,array['cA']);
create function pg_temp.binding() returns jsonb language sql as $$
 select jsonb_build_object('datasetId',t_res.ds(),'instructorId',t_res.ins(1),
   'uploadHash',encode(sha256(convert_to('audit-upload-device','UTF8')),'hex'),
   'readHash',encode(sha256(convert_to('audit-read-device','UTF8')),'hex'),
   'courses',jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1')))))
$$;
select t_res.act('7');
select t_support.denies($$select public.preview_tablet_handoff(t_sl.ref('device'),t_support.uid(5),t_support.id('h_device'))$$,'42501','authenticated client cannot preview device content','permission denied');
select t_res.refused($$select public.claim_handoff(t_sl.ref('device'))$$,'ordinary names claim cannot consume a device handoff');
select t_res.act('postgres');
select t_sl.send('names',7,5,array['cA']);
select t_res.act('service');
select t_res.refused($$select public.preview_tablet_handoff(t_sl.ref('device'),t_support.uid(10),t_support.id('h_device'))$$,'wrong recipient cannot preview');
select t_support.eq((public.preview_tablet_handoff(t_sl.ref('device'),t_support.uid(5),t_support.id('h_device'))->>'handoff_id')::uuid,t_support.id('h_device'),'authorized preview is non-consuming');
select t_res.refused($$select public.approve_tablet_handoff(t_sl.ref('names'),pg_temp.binding(),t_support.uid(5),t_support.id('h_names'))$$,'device approval cannot consume names handoff');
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
