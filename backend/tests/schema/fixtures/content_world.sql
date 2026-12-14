-- fixtures/content_world.sql (M5-4): personas and data of the content tests, on top of
-- fixtures/schedule_world.sql (included first by every t04 file; this file does not edit it).
-- Helpers live in schema t_content. Everything is built through the real interface.
--   t_content.world()  : t_sched.world() plus two Saturday sessions at Cedar run by Casey (account 7),
--                        morning SAM 09:00-12:00 and afternoon SPM 13:00-16:00, the same instructor
--                        entry name Jo linked to account 5 in both (keys si_am, si_pm; classes cAM,
--                        cPM). Fixture dates are 2040 so nothing depends on the real date.
--   t_content.key(n)   : a synthetic 64-hex match key for participant number n (not a hash of a name).
--   t_content.fields_v1(): a valid field list (text, yes_no, table).
-- Persona recap: 2 Cedar programmer, 3 Maple programmer, 12 North (family) programmer, 13 Camps North
-- programmer, 14 Lake programmer, 7 Casey (responsible for S1, S3, SAM, SPM), 4 Alex, 11 Priya
-- (designated supervisors without these sessions), 5 Jo, 10 Dana, 15 Kim, 9 Sam (instructors).
\set ON_ERROR_STOP on

create schema t_content;
-- Only test helpers need to be callable across role switches.
alter default privileges in schema t_content grant execute on functions to public;
grant usage on schema t_content to public;

create function t_content.key(n integer) returns text language sql immutable as
$$ select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('synthetic-participant-' || n::text, 'UTF8')), 'hex') $$;

-- register_enrolments is service-role only and takes the acting account; the tests act as the signed-in
-- persona: this wrapper passes the current persona (auth.uid()) as the actor. Tests of the grant itself
-- and of an explicit actor call public.register_enrolments directly as service_role.
create function t_content.reg(p_class uuid, p_keys text[]) returns table (match_key text, enrolment_id uuid)
  language sql security definer as
$$ select * from public.register_enrolments(auth.uid(), p_class, p_keys) $$;

-- print baseline entry of a class (by fixture key): hash is one repeated hex digit
create function t_content.pc(p_class text, p_hash text, p_details jsonb default '{}'::jsonb, p_version integer default 1) returns jsonb
  language sql stable as $$ select jsonb_build_object('class_id', t_support.id(p_class), 'hash_version', p_version, 'roster_hash', repeat(p_hash, 64), 'class_details', p_details) $$;
-- confirmation entry for the pending print update of a class
create function t_content.pq(p_class text) returns jsonb
  language sql stable as $$ select jsonb_build_object('class_id', t_support.id(p_class), 'revision', (select revision from public.print_updates where class_id = t_support.id(p_class))) $$;

create function t_content.fields_v1() returns jsonb language sql immutable as $$
  select '[
    {"id":"summary","type":"long_text","label":"How did the session go?","required":true,"max_length":500},
    {"id":"lane_use","type":"choice","label":"Lane use","choices":[{"id":"good","label":"Good"},{"id":"crowded","label":"Crowded"}]},
    {"id":"incident","type":"yes_no","label":"Any incident?","required":true},
    {"id":"staffing","type":"table","label":"Staffing","max_rows":5,"columns":[
      {"id":"role","type":"text","label":"Role","max_length":40},{"id":"count","type":"number","label":"Count","min":0,"max":50}]}
  ]'::jsonb $$;

create function t_content.answers_v1() returns jsonb language sql immutable as $$
  select '{"summary":"A calm morning, lanes were shared well.","lane_use":"good","incident":false,
           "staffing":[{"role":"guard","count":3}]}'::jsonb $$;

create function t_content.world() returns void language plpgsql as $$
declare
  v_sw constant uuid := '00000000-0000-0000-0000-000000005001';
  v_s uuid; v_si uuid; v_c uuid;
begin
  perform t_sched.world();
  perform t_support.as_user(t_support.uid(7));
  v_s := public.create_session(jsonb_build_object('program_id', v_sw, 'centre_id', t_support.id('cedar'), 'season', 'Winter', 'year', 2040,
    'start_date', '2040-01-01', 'end_date', '2040-03-31', 'weekday', 6, 'start_time', '09:00', 'end_time', '12:00'));
  insert into t_support.ids values ('SAM', v_s);
  perform public.replace_session_instructors(v_s, '[{"display_name":"Jo","position":0}]', t_sched.rev(v_s));
  select id into v_si from public.session_instructors where session_id = v_s;
  insert into t_support.ids values ('si_am', v_si);
  perform public.link_session_instructor(v_s, v_si, t_support.uid(5));
  select id into v_c from public.replace_classes(v_s, jsonb_build_array(jsonb_build_object('code', 'A', 'level', 'Swimmer 1',
    'session_instructor_id', v_si, 'start_time', '10:00', 'end_time', '10:30'))) limit 1;
  insert into t_support.ids values ('cAM', v_c);
  v_s := public.create_session(jsonb_build_object('program_id', v_sw, 'centre_id', t_support.id('cedar'), 'season', 'Winter', 'year', 2040,
    'start_date', '2040-01-01', 'end_date', '2040-03-31', 'weekday', 6, 'start_time', '13:00', 'end_time', '16:00'));
  insert into t_support.ids values ('SPM', v_s);
  perform public.replace_session_instructors(v_s, '[{"display_name":"Jo","position":0}]', t_sched.rev(v_s));
  select id into v_si from public.session_instructors where session_id = v_s;
  insert into t_support.ids values ('si_pm', v_si);
  perform public.link_session_instructor(v_s, v_si, t_support.uid(5));
  select id into v_c from public.replace_classes(v_s, jsonb_build_array(jsonb_build_object('code', 'A', 'level', 'Swimmer 1',
    'session_instructor_id', v_si, 'start_time', '14:00', 'end_time', '14:30'))) limit 1;
  insert into t_support.ids values ('cPM', v_c);
  perform t_support.as_owner();
end $$;

-- A Cedar template with a published first version, made by the Cedar programmer (account 2).
-- Saved under keys 'T' (template) and leaves the persona as owner.
create function t_content.cedar_template() returns uuid language plpgsql as $$
declare v_t uuid;
begin
  perform t_support.as_user(t_support.uid(2));
  v_t := public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Session report');
  perform public.save_report_template_draft(v_t, 1, t_content.fields_v1());
  perform public.publish_report_template(v_t, 2);
  perform t_support.as_owner();
  insert into t_support.ids values ('T', v_t);
  return v_t;
end $$;
