-- fixtures/schedule_world.sql (M5-3): the persona world of the schedule tests, built through the
-- real interface on top of t_support.world(). Included (\ir) inside the transaction of each t03
-- test file, so everything here is rolled back with it. Helpers live in schema t_sched.
--
-- Accounts (id n = t_support.uid(n)); 1 to 8 come from t_support.world():
--    1 central admin                 2 programmer, Swimming, Cedar scope (Cedar programmer)
--    3 programmer, Swimming, Maple   4 Alex: part-time staff, designated supervisor (by 12)
--    5 Jo: instructor, no staff      6 unconfirmed account
--    7 Casey: part-time staff, designated supervisor (by 12)   8 full-time staff, no appointment
--    9 Sam: instructor, no staff (the substitute)              10 Dana: instructor, no staff
--   11 Priya: part-time staff, designated supervisor (by 14, Lake)
--   12 North programmer (Swimming, family North = Cedar + Birch)
--   13 North Camps programmer (Camps, family North)            14 Lake programmer (Swimming, Lake)
--   15 Kim: instructor, no staff
-- Sessions (all Saturdays 09:00 to 12:00 local, 2040-01-01 to 2040-03-31):
--   S1 Cedar, run by Casey: classes A (10:00) and B (10:30) taught by Jo (linked account 5),
--      class C (10:00) taught by Dana (linked account 10)
--   S3 Cedar, a second session at the same time, supervised by Casey, class X (10:00) taught by Kim
--      (linked account 15); it shares S1's shift
--   S2 Lake, run by Priya: class L1 (10:00) taught by Pat (no account link)
-- Shifts exist for Saturday 2040-01-07 only: Cedar 14:00Z-17:00Z and Lake 14:00Z-17:00Z.
\set ON_ERROR_STOP on

create schema t_sched;
-- Only test helpers need to be callable across role switches.
alter default privileges in schema t_sched grant execute on functions to public;
grant usage on schema t_sched to public;

-- Moves app_private.clock() to a local Toronto wall time (or any timestamptz). The offset is whole
-- seconds and rounded UP, so clock() lands in [target, target + 1 s): "just after" the instant.
-- Definer so that every persona may call it; the schema exists only inside the test transaction.
create function t_sched.set_clock(p timestamptz) returns void language plpgsql security definer set search_path = pg_catalog as $$
begin
  update app_private.clock_offset set offset_seconds = ceil(extract(epoch from (p - now())))::bigint;
end $$;
create function t_sched.at(p_local text) returns void language plpgsql security definer set search_path = pg_catalog, t_sched as $$
begin
  perform t_sched.set_clock((p_local::timestamp) at time zone 'America/Toronto');
end $$;
create function t_sched.reset_clock() returns void language plpgsql security definer set search_path = pg_catalog as $$
begin
  update app_private.clock_offset set offset_seconds = 0;
end $$;

-- The current revision of a session (what an RPC call names as its expected revision).
create function t_sched.rev(p_session uuid) returns integer language sql security definer set search_path = pg_catalog as
$$ select revision from public.sessions where id = p_session $$;

-- Upgrade tests also build this fixture at 0150, before the revision argument exists.
create function t_sched.seed_classes(p_session uuid, p_classes jsonb) returns setof public.classes
language plpgsql as $$
begin
  if to_regprocedure('public.replace_classes(uuid,jsonb,integer)') is null then
    return query select * from public.replace_classes(p_session, p_classes);
  else
    return query select * from public.replace_classes(p_session, p_classes, t_sched.rev(p_session));
  end if;
end $$;

create function t_sched.world() returns void language plpgsql as $$
declare
  v_sw constant uuid := '00000000-0000-0000-0000-000000005001';
  v_cp constant uuid := '00000000-0000-0000-0000-000000005002';
  v_birch uuid; v_lake uuid; v_north uuid;
  v_staff uuid; v_role uuid; v_s1 uuid; v_s2 uuid; v_s3 uuid; v_roster jsonb; v_row record;
  i integer;
begin
  perform t_support.world();
  for i in 9..15 loop perform t_support.mk_user(i); end loop;
  insert into public.centres (name) values ('Birch') returning id into v_birch;
  insert into public.centres (name) values ('Lake') returning id into v_lake;
  insert into public.families (name) values ('North') returning id into v_north;
  insert into public.family_centres (family_id, centre_id) values (v_north, t_support.id('cedar')), (v_north, v_birch);
  insert into public.programs (id, code, name) values (v_cp, 'camps', 'Camps');
  insert into public.program_roles values (v_cp, 'instructor'), (v_cp, 'programmer');
  insert into t_support.ids values ('birch', v_birch), ('lake', v_lake), ('north', v_north), ('camps', v_cp);
  insert into public.centre_pools (centre_id, name) values (t_support.id('cedar'), 'Lane pool'), (v_lake, 'Lake pool');
  insert into t_support.ids select 'pool_cedar', id from public.centre_pools where name = 'Lane pool';
  insert into t_support.ids select 'pool_lake', id from public.centre_pools where name = 'Lake pool';

  perform t_support.as_user(t_support.uid(1));
  for i in 11..14 loop
    v_staff := public.admin_upsert_staff('S-' || lpad(i::text, 3, '0'), 'Staff ' || i, case when i = 11 then 'part_time' else 'full_time' end);
    insert into t_support.ids values ('staff' || i, v_staff);
    insert into t_support.ids values ('link' || i, public.admin_link_staff_account(v_staff, t_support.uid(i)));
  end loop;
  v_role := public.appoint_programmer(t_support.id('staff12'), v_sw);
  insert into t_support.ids values ('prog12', v_role), ('scope12', public.add_management_scope(v_role, null, v_north));
  v_role := public.appoint_programmer(t_support.id('staff13'), v_cp);
  insert into t_support.ids values ('prog13', v_role), ('scope13', public.add_management_scope(v_role, null, v_north));
  v_role := public.appoint_programmer(t_support.id('staff14'), v_sw);
  insert into t_support.ids values ('prog14', v_role), ('scope14', public.add_management_scope(v_role, v_lake, null));
  perform t_support.as_user(t_support.uid(12));
  insert into t_support.ids values ('des7', public.designate_supervisor(t_support.id('staff7'), v_sw, t_support.id('scope12'), true));
  insert into t_support.ids values ('des4', public.designate_supervisor(t_support.id('staff4'), v_sw, t_support.id('scope12'), true));
  perform t_support.as_user(t_support.uid(14));
  insert into t_support.ids values ('des11', public.designate_supervisor(t_support.id('staff11'), v_sw, t_support.id('scope14'), true));

  -- S1: Casey runs a Cedar session; roster Jo and Dana, linked directly (no Team, no staff record)
  perform t_support.as_user(t_support.uid(7));
  v_s1 := public.create_session(jsonb_build_object('program_id', v_sw, 'centre_id', t_support.id('cedar'), 'season', 'Winter', 'year', 2040,
    'start_date', '2040-01-01', 'end_date', '2040-03-31', 'weekday', 6, 'start_time', '09:00', 'end_time', '12:00'));
  insert into t_support.ids values ('S1', v_s1);
  perform public.replace_session_instructors(v_s1, '[{"display_name":"Jo","position":0},{"display_name":"Dana","position":1}]', t_sched.rev(v_s1));
  insert into t_support.ids select 'si_jo', id from public.session_instructors where session_id = v_s1 and display_name = 'Jo';
  insert into t_support.ids select 'si_dana', id from public.session_instructors where session_id = v_s1 and display_name = 'Dana';
  perform public.link_session_instructor(v_s1, t_support.id('si_jo'), t_support.uid(5));
  perform public.link_session_instructor(v_s1, t_support.id('si_dana'), t_support.uid(10));
  perform t_sched.seed_classes(v_s1, jsonb_build_array(
    jsonb_build_object('code', 'A', 'level', 'Swimmer 1', 'pool_id', t_support.id('pool_cedar'), 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:00', 'end_time', '10:30'),
    jsonb_build_object('code', 'B', 'level', 'Swimmer 1', 'pool_id', t_support.id('pool_cedar'), 'session_instructor_id', t_support.id('si_jo'), 'start_time', '10:30', 'end_time', '11:00'),
    jsonb_build_object('code', 'C', 'level', 'Swimmer 2', 'pool_id', t_support.id('pool_cedar'), 'session_instructor_id', t_support.id('si_dana'), 'start_time', '10:00', 'end_time', '10:30')));
  insert into t_support.ids select 'cA', id from public.classes where session_id = v_s1 and code = 'A';
  insert into t_support.ids select 'cB', id from public.classes where session_id = v_s1 and code = 'B';
  insert into t_support.ids select 'cC', id from public.classes where session_id = v_s1 and code = 'C';

  -- S3: a second Cedar session in the same time slot, supervised by Casey, assigned by a programmer
  perform t_support.as_user(t_support.uid(12));
  v_s3 := public.create_session(jsonb_build_object('program_id', v_sw, 'centre_id', t_support.id('cedar'), 'season', 'Winter', 'year', 2040,
    'start_date', '2040-01-01', 'end_date', '2040-03-31', 'weekday', 6, 'start_time', '09:00', 'end_time', '12:00'));
  insert into t_support.ids values ('S3', v_s3);
  perform public.assign_session_supervisor(v_s3, t_support.id('des7'), t_sched.rev(v_s3));
  perform public.replace_session_instructors(v_s3, '[{"display_name":"Kim","position":0}]', t_sched.rev(v_s3));
  insert into t_support.ids select 'si_kim', id from public.session_instructors where session_id = v_s3 and display_name = 'Kim';
  perform public.link_session_instructor(v_s3, t_support.id('si_kim'), t_support.uid(15));
  perform t_sched.seed_classes(v_s3, jsonb_build_array(
    jsonb_build_object('code', 'X', 'level', 'Swimmer 3', 'session_instructor_id', t_support.id('si_kim'), 'start_time', '10:00', 'end_time', '10:30')));
  insert into t_support.ids select 'cX', id from public.classes where session_id = v_s3 and code = 'X';

  -- S2: Priya runs a Lake session; Pat has no account link
  perform t_support.as_user(t_support.uid(11));
  v_s2 := public.create_session(jsonb_build_object('program_id', v_sw, 'centre_id', v_lake, 'season', 'Winter', 'year', 2040,
    'start_date', '2040-01-01', 'end_date', '2040-03-31', 'weekday', 6, 'start_time', '09:00', 'end_time', '12:00'));
  insert into t_support.ids values ('S2', v_s2);
  perform public.replace_session_instructors(v_s2, '[{"display_name":"Pat","position":0}]', t_sched.rev(v_s2));
  insert into t_support.ids select 'si_pat', id from public.session_instructors where session_id = v_s2;
  perform t_sched.seed_classes(v_s2, jsonb_build_array(
    jsonb_build_object('code', 'L1', 'level', 'Swimmer 1', 'pool_id', t_support.id('pool_lake'), 'session_instructor_id', t_support.id('si_pat'), 'start_time', '10:00', 'end_time', '10:30')));
  insert into t_support.ids select 'cL1', id from public.classes where session_id = v_s2;

  -- shifts for Saturday 2040-01-07 (09:00-12:00 Toronto = 14:00Z-17:00Z in winter)
  perform t_support.as_user(t_support.uid(7));
  perform public.materialise_shifts(v_s1, array['2040-01-07'::date]);
  perform t_support.as_user(t_support.uid(12));
  perform public.materialise_shifts(v_s3, array['2040-01-07'::date]);
  perform t_support.as_user(t_support.uid(11));
  perform public.materialise_shifts(v_s2, array['2040-01-07'::date]);
  perform t_support.as_owner();
  insert into t_support.ids select 'sh1', id from public.shifts where centre_id = t_support.id('cedar');
  insert into t_support.ids select 'sh2', id from public.shifts where centre_id = v_lake;
  insert into t_support.ids select 'd_jo', id from public.duties where session_instructor_id = t_support.id('si_jo');
  insert into t_support.ids select 'd_dana', id from public.duties where session_instructor_id = t_support.id('si_dana');
  insert into t_support.ids select 'd_kim', id from public.duties where session_instructor_id = t_support.id('si_kim');
  insert into t_support.ids select 'd_pat', id from public.duties where session_instructor_id = t_support.id('si_pat');
  insert into t_support.ids select 'd_casey', id from public.duties where designation_id = t_support.id('des7');
  insert into t_support.ids select 'd_priya', id from public.duties where designation_id = t_support.id('des11');
  insert into t_support.ids select 'mA', m.id from public.meetings m where m.class_id = t_support.id('cA');
  insert into t_support.ids select 'mB', m.id from public.meetings m where m.class_id = t_support.id('cB');
  insert into t_support.ids select 'mC', m.id from public.meetings m where m.class_id = t_support.id('cC');
  insert into t_support.ids select 'mX', m.id from public.meetings m where m.class_id = t_support.id('cX');
  insert into t_support.ids select 'mL1', m.id from public.meetings m where m.class_id = t_support.id('cL1');
end $$;

-- A one-class session of its own for the time-zone tests: creator (account number), centre key,
-- weekday, session and class times, the linked instructor's account number, the lesson date.
-- Returns the ids as jsonb {session, entry, class, shift, duty, meeting, supervisor_duty}.
create function t_sched.one_class_session(
  p_creator integer, p_centre text, p_weekday integer, p_start time, p_end time,
  p_class_start time, p_class_end time, p_instructor integer, p_date date
) returns jsonb language plpgsql as $$
declare
  v_s uuid; v_si uuid; v_c uuid; v_shift uuid; v_duty uuid; v_m uuid; v_sup uuid;
begin
  perform t_support.as_user(t_support.uid(p_creator));
  v_s := public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id(p_centre),
    'start_date', (p_date - 28)::text, 'end_date', (p_date + 28)::text, 'weekday', p_weekday,
    'start_time', p_start::text, 'end_time', p_end::text));
  perform public.replace_session_instructors(v_s, '[{"display_name":"Solo"}]', t_sched.rev(v_s));
  select id into v_si from public.session_instructors where session_id = v_s;
  perform public.link_session_instructor(v_s, v_si, t_support.uid(p_instructor));
  perform t_sched.seed_classes(v_s, jsonb_build_array(jsonb_build_object('code', 'Z', 'level', 'L', 'session_instructor_id', v_si,
    'start_time', p_class_start::text, 'end_time', p_class_end::text)));
  perform public.materialise_shifts(v_s, array[p_date]);
  perform t_support.as_owner();
  select id into v_c from public.classes where session_id = v_s;
  select m.id, m.shift_id into v_m, v_shift from public.meetings m where m.class_id = v_c;
  select id into v_duty from public.duties where session_instructor_id = v_si;
  select id into v_sup from public.duties where shift_id = v_shift and role_code = 'supervisor';
  return jsonb_build_object('session', v_s, 'entry', v_si, 'class', v_c, 'shift', v_shift, 'duty', v_duty, 'meeting', v_m, 'supervisor_duty', v_sup);
end $$;

-- Runs a statement as the current persona and reports "sqlstate:message", or 'ok' when it succeeds
-- (used to compare refusals: every denial of authority must read the same).
create function t_sched.deny_msg(p_sql text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  return v_state || ':' || v_msg;
end $$;

-- Convenience for assertions (definer, so any persona may call them; they read as the owner).
-- can(): the privileged can_open entry point for account number n at the current clock().
create function t_sched.can(p_acct integer, p_kind text, p_id uuid) returns boolean language sql security definer set search_path = pg_catalog as
$$ select app_private.can_open(('00000000-0000-0000-0001-' || lpad(p_acct::text, 12, '0'))::uuid, p_kind, p_id, null) $$;
-- opens(): the codes of every class account number n can open right now, comma separated.
create function t_sched.opens(p_acct integer) returns text language sql security definer set search_path = pg_catalog as
$$ select coalesce(string_agg(c.code, ',' order by c.code), '') from public.classes c
   where app_private.can_open_class(('00000000-0000-0000-0001-' || lpad(p_acct::text, 12, '0'))::uuid, c.id, null) $$;
-- sup(): the supervisor tools of session S? for account number n right now.
create function t_sched.sup(p_acct integer, p_session uuid) returns boolean language sql security definer set search_path = pg_catalog as
$$ select app_private.can_open_supervisor(('00000000-0000-0000-0001-' || lpad(p_acct::text, 12, '0'))::uuid, p_session, null) $$;
-- ver(): the stored version of a request saved under key p_key in t_support.ids.
create function t_sched.ver(p_key text) returns integer language sql security definer set search_path = pg_catalog as
$$ select version from public.coverage_requests where id = (select v from t_support.ids where k = p_key) $$;
create function t_sched.st(p_key text) returns text language sql security definer set search_path = pg_catalog as
$$ select status from public.coverage_requests where id = (select v from t_support.ids where k = p_key) $$;

-- other_session(creator account, centre key, entry name, class code): a Saturday 09:00-12:00 session at
-- that centre created by that designated supervisor with ONE class (10:00-10:30) taught by a new
-- unlinked entry, materialised for 2040-01-07; it therefore shares the shift of any session at the
-- same centre and time. Returns the session id; the class id is saved under key '<code>_class'.
create function t_sched.other_session(p_creator integer, p_centre text, p_code text) returns uuid language plpgsql as $$
declare v_s uuid; v_si uuid; v_cls uuid;
begin
  perform t_support.as_user(t_support.uid(p_creator));
  v_s := public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id(p_centre),
    'season', 'Winter', 'year', 2040, 'start_date', '2040-01-01', 'end_date', '2040-03-31', 'weekday', 6,
    'start_time', '09:00', 'end_time', '12:00'));
  select id into v_si from public.replace_session_instructors(v_s, jsonb_build_array(jsonb_build_object('display_name', 'Zed ' || p_code)), t_sched.rev(v_s)) limit 1;
  select id into v_cls from t_sched.seed_classes(v_s, jsonb_build_array(jsonb_build_object('code', p_code, 'level', 'L',
    'session_instructor_id', v_si, 'start_time', '10:00', 'end_time', '10:30'))) limit 1;
  perform public.materialise_shifts(v_s, array['2040-01-07'::date]);
  perform t_support.as_owner();
  insert into t_support.ids values (p_code || '_class', v_cls), (p_code || '_entry', v_si);
  return v_s;
end $$;
