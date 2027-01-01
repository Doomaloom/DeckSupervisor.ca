-- t03_50 access matrix (M5-3): catalog shape of the block, then every persona and anon against every
-- table, view and function. Outsiders read nothing, write nothing, and every refusal of authority is
-- the same "42501:not allowed" whether the object exists or not. Fixture: fixtures/schedule_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- ---- catalog shape ------------------------------------------------------------------------------------------------
create temp table t_tables (t text primary key);
insert into t_tables values ('sessions'),('session_instructors'),('classes'),('shifts'),('meetings'),('duties'),('coverage_requests'),
  ('coverage_meetings'),('coverage_events'),('schematics'),('request_assignments'),('lesson_plans');
grant all on t_tables to public;
select t_support.eq((select count(*) from pg_class c join t_tables t on t.t = c.relname where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'), 12::bigint, 't03_catalog twelve tables');
select t_support.eq((select count(*) from pg_class c join t_tables t on t.t = c.relname where c.relnamespace = 'public'::regnamespace and c.relrowsecurity and c.relforcerowsecurity), 12::bigint, 't03_catalog RLS is enabled and forced on every one');
select t_support.eq((select count(*) from pg_policies p join t_tables t on t.t = p.tablename where p.schemaname = 'public'), 15::bigint, 't03_catalog fifteen policies');
select t_support.eq((select count(*) from pg_policies p join t_tables t on t.t = p.tablename where p.schemaname = 'public' and (p.roles <> '{authenticated}'::name[])), 0::bigint, 't03_catalog every policy is for authenticated only');
select t_support.eq((select count(*) from pg_policies p join t_tables t on t.t = p.tablename where p.schemaname = 'public' and p.cmd <> 'SELECT' and p.tablename <> 'request_assignments'), 0::bigint, 't03_catalog only request_assignments has write policies');
select t_support.eq((select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid join t_tables t on t.t = c.relname where not g.tgisinternal and c.relnamespace = 'public'::regnamespace), 47::bigint, 't03_catalog forty-seven triggers (thirty-two of the block, four result-grant invalidation triggers of 0330, six short-lived invalidation triggers of 0440, and five request lock guards of 0962)');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('create_session','update_session','archive_session','assign_session_supervisor','replace_session_instructors','replace_classes','link_session_instructor','unlink_session_instructor','materialise_shifts','cancel_shift','cancel_duty','save_schematic','save_lesson_plan','list_vacancies','offer_coverage','accept_coverage','decline_coverage','cancel_coverage','revoke_coverage','expire_coverage_offers')), 20::bigint, 't03_catalog twenty public functions');
select t_support.eq((select count(*) from t_support.audit_rls()), 0::bigint, 't03_catalog the foundation RLS audit stays clean with the block present');
select t_support.eq((select count(*) from t_support.audit_policies()), 0::bigint, 't03_catalog no always-true write policy, none open to public or anon');
select t_support.eq((select count(*) from t_support.audit_definers()), 0::bigint, 't03_catalog every definer function pins search_path');
select t_support.eq((select count(*) from t_support.audit_function_exposure()), 0::bigint, 't03_catalog no function executable by PUBLIC or anon');
select t_support.eq((select count(*) from t_support.audit_table_grants()), 0::bigint, 't03_catalog no PUBLIC or anon table privilege, no TRUNCATE, no grant option');
select t_support.eq((select count(*) from t_support.audit_grant_policy_pairs()), 0::bigint, 't03_catalog every authenticated grant has a matching policy');
select t_support.eq((select count(*) from t_support.audit_clock()), 0::bigint, 't03_catalog the clock audit stays clean');
-- grants: authenticated may only select (request_assignments: also insert, update, delete); service_role may select
select t_support.eq((select count(*) from information_schema.role_table_grants g join t_tables t on t.t = g.table_name
   where g.table_schema = 'public' and g.grantee = 'authenticated' and g.privilege_type <> 'SELECT' and g.table_name <> 'request_assignments'), 0::bigint, 't03_catalog authenticated can only select from the schedule tables');
select t_support.eq((select count(*) from information_schema.role_table_grants g join t_tables t on t.t = g.table_name
   where g.table_schema = 'public' and g.grantee in ('anon', 'PUBLIC')), 0::bigint, 't03_catalog anon and PUBLIC hold nothing');
select t_support.eq((select count(*) from pg_attribute a join pg_class c on c.oid = a.attrelid join t_tables t on t.t = c.relname where c.relnamespace = 'public'::regnamespace and a.attnum > 0 and a.attacl is not null), 0::bigint, 't03_catalog no column-level write grants');
select t_support.check(not has_table_privilege('anon', 'public.session_public_fields', 'select') and not has_table_privilege('anon', 'public.coverage_history', 'select'), 't03_catalog anon cannot read the views');
select t_support.check(has_table_privilege('authenticated', 'public.session_public_fields', 'select') and has_table_privilege('authenticated', 'public.coverage_history', 'select'), 't03_catalog authenticated can read the views');
-- functions: exact execute rights
select t_support.eq((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('create_session','update_session','archive_session','assign_session_supervisor','replace_session_instructors','replace_classes','link_session_instructor','unlink_session_instructor','materialise_shifts','cancel_shift','cancel_duty','save_schematic','save_lesson_plan','list_vacancies','offer_coverage','accept_coverage','decline_coverage','cancel_coverage','revoke_coverage')
   and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')), 19::bigint, 't03_catalog nineteen RPCs for authenticated, none for anon');
select t_support.check(has_function_privilege('service_role', 'public.expire_coverage_offers()', 'execute') and not has_function_privilege('authenticated', 'public.expire_coverage_offers()', 'execute') and not has_function_privilege('anon', 'public.expire_coverage_offers()', 'execute'), 't03_catalog expire_coverage_offers is for service_role alone');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace = 'app_private'::regnamespace
   and p.proname in ('coverage_window','duty_holder','class_assigned','coverage_in_force','meeting_covered','can_open_class','can_open_meeting','session_responsible','can_oversee_session','can_open_supervisor','can_manage_session','can_open','can_manage_shift','can_review_shift','can_manage_duty','can_review_duty','duty_sessions','can_see_session','can_see_session_public','can_see_class','can_see_meeting','can_see_duty','can_see_shift','can_see_request','linked_in_session','responsible_at')
   and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('service_role', p.oid, 'execute'))), 0::bigint, 't03_catalog parameterised predicates: service_role only, never authenticated or anon');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace = 'app_private'::regnamespace and p.proname like 'me\_%' escape '\' and p.proname in ('me_can_manage_session','me_session_responsible','me_can_open_class','me_can_open','me_can_see_session','me_can_see_session_public')
   and (not has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))), 0::bigint, 't03_catalog the me_ wrappers run for authenticated and not for anon');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace = 'app_private'::regnamespace and p.proname = 'session_responsible' and p.pronargs = 3 and p.prosecdef), 1::bigint, 't03_catalog session_responsible(uuid, uuid, timestamptz) exists as a definer function');
select t_support.check(to_regprocedure('app_private.session_responsible(uuid,uuid,timestamptz)') is not null, 't03_catalog with the signature the lookup depends on');

-- ---- tables: every persona and anon -------------------------------------------------------------------------------------
-- anon: no privilege at all
select t_support.as_anon();
select t_support.denies(format('select count(*) from public.%I', t), '42501', 't03_matrix anon cannot read ' || t, 'permission denied') from t_tables order by t;
select t_support.denies(format('insert into public.%I default values', t), '42501', 't03_matrix anon cannot insert into ' || t, 'permission denied') from t_tables order by t;
select t_support.denies($$select count(*) from public.session_public_fields$$, '42501', 't03_matrix anon cannot read session_public_fields', 'permission denied');
select t_support.denies($$select count(*) from public.coverage_history$$, '42501', 't03_matrix anon cannot read coverage_history', 'permission denied');
select t_support.as_owner();
-- authenticated: no write on any table (request_assignments aside), for every persona
do $$
declare p integer; t text; r text;
begin
  foreach p in array array[1,2,3,4,5,7,9,10,11,12,13,14,15] loop
    perform t_support.as_user(t_support.uid(p));
    for t in select x.t from t_tables x where x.t <> 'request_assignments' order by 1 loop
      foreach r in array array[format('insert into public.%I default values', t), format('update public.%1$I set %2$I = default', t, (select a.attname from pg_attribute a where a.attrelid = ('public.' || t)::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum limit 1)), format('delete from public.%I', t), format('truncate public.%I', t)] loop
        if t_sched.deny_msg(r) not like '42501:%' then
          raise exception 'FAIL: t03_matrix persona % reached a write path on %: % -> %', p, t, r, t_sched.deny_msg(r);
        end if;
      end loop;
    end loop;
  end loop;
  perform t_support.as_owner();
end $$;
select t_support.check(true, 't03_matrix no persona can insert, update, delete or truncate any table except request_assignments');
-- outsiders read nothing of the Cedar world
do $$
declare p integer; t text; n bigint;
begin
  foreach p in array array[1,3,13,14] loop
    perform t_support.as_user(t_support.uid(p));
    for t in select x.t from t_tables x where x.t not in ('request_assignments') order by 1 loop
      execute format('select count(*) from public.%I', t) into n;
      if p in (14) and t in ('sessions','shifts','duties','meetings','classes','session_instructors') then
        continue; -- the Lake programmer rightly sees the Lake rows; checked by name below
      end if;
      if n <> 0 then
        raise exception 'FAIL: t03_matrix persona % sees % rows of %', p, n, t;
      end if;
    end loop;
  end loop;
  perform t_support.as_owner();
end $$;
select t_support.check(true, 't03_matrix the admin, the Maple and Camps programmers see no row of any schedule table; the Lake programmer none of the coverage, schematic, plan or assignment tables');
select t_support.as_user(t_support.uid(14));
select t_support.eq((select count(*) from public.sessions where id <> t_support.id('S2')) + (select count(*) from public.classes where session_id <> t_support.id('S2')) + (select count(*) from public.shifts where id <> t_support.id('sh2'))
  + (select count(*) from public.session_instructors where session_id <> t_support.id('S2')) + (select count(*) from public.duties where shift_id <> t_support.id('sh2')) + (select count(*) from public.meetings where shift_id <> t_support.id('sh2')), 0::bigint, 't03_matrix the Lake programmer sees Lake rows and no Cedar row');
select t_support.as_user(t_support.uid(13));
select t_support.eq((select count(*) from public.session_public_fields) + (select count(*) from public.coverage_history), 0::bigint, 't03_matrix the Camps programmer sees no session or history through the views');
select t_support.as_user(t_support.uid(1));
select t_support.eq((select count(*) from public.session_public_fields) + (select count(*) from public.coverage_history), 0::bigint, 't03_matrix nor does the admin');
select t_support.as_owner();

-- ---- functions: refusals are uniform ------------------------------------------------------------------------------------
-- Personas without authority over Cedar S1: admin, Maple, Camps, Lake programmers; Priya; Alex; Jo; Sam; Kim.
do $$
declare p integer; stmt text; got text; stmts text[];
begin
  stmts := array[
    format('select public.update_session(%L, %L, 1)', t_support.id('S1'), '{"season":"x"}'),
    format('select public.archive_session(%L)', t_support.id('S1')),
    format('select public.assign_session_supervisor(%L, null, 1)', t_support.id('S1')),
    format('select * from public.replace_session_instructors(%L, %L, 1)', t_support.id('S1'), '[]'),
    format('select * from public.replace_classes(%L, %L, 1)', t_support.id('S1'), '[]'),
    format('select public.link_session_instructor(%L, %L, %L)', t_support.id('S1'), t_support.id('si_dana'), t_support.uid(9)),
    format('select public.unlink_session_instructor(%L, %L)', t_support.id('S1'), t_support.id('si_dana')),
    format('select public.materialise_shifts(%L, array[''2040-02-04''::date])', t_support.id('S1')),
    format('select public.cancel_shift(%L)', t_support.id('sh1')),
    format('select public.cancel_duty(%L)', t_support.id('d_dana')),
    format('select public.save_schematic(%L, %L, 0)', t_support.id('S1'), '{}'),
    format('select public.save_lesson_plan(%L, %L, %L, 0)', t_support.id('cC'), '2040-01-07', '[]'),
    format('select public.offer_coverage(%L, %L)', t_support.id('d_dana'), t_support.uid(9)),
    format('select * from public.list_vacancies(%L, %L, %L)', t_support.id('swimming'), '2040-01-01', '2040-02-01'),
    format('select public.revoke_coverage(%L, 1)', gen_random_uuid()),
    format('select public.accept_coverage(%L, 1)', gen_random_uuid()),
    format('select public.decline_coverage(%L, 1)', gen_random_uuid()),
    format('select public.cancel_coverage(%L, 1)', gen_random_uuid())];
  foreach p in array array[1,3,13,14,11,4,9,15] loop
    perform t_support.as_user(t_support.uid(p));
    foreach stmt in array stmts loop
      got := t_sched.deny_msg(stmt);
      if got not in ('42501:not allowed') and not (p in (3, 14) and stmt like '%list_vacancies%') then
        raise exception 'FAIL: t03_matrix persona % got "%" for %', p, got, stmt;
      end if;
    end loop;
  end loop;
  perform t_support.as_owner();
end $$;
select t_support.check(true, 't03_matrix eight personas outside Cedar authority get the identical "42501:not allowed" from every RPC, for real ids and random ids alike');
-- anon: no execute right on any RPC
select t_support.as_anon();
select t_support.denies(format('select %s', 'public.' || p.proname || '(' || coalesce((select string_agg('null', ',') from generate_series(1, p.pronargs)), '') || ')'), '42501', 't03_matrix anon cannot execute ' || p.proname, 'permission denied')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('create_session','update_session','archive_session','assign_session_supervisor','replace_session_instructors','replace_classes','link_session_instructor','unlink_session_instructor','materialise_shifts','cancel_shift','cancel_duty','save_schematic','save_lesson_plan','list_vacancies','offer_coverage','accept_coverage','decline_coverage','cancel_coverage','revoke_coverage','expire_coverage_offers') order by p.proname;
select t_support.as_owner();
-- authenticated cannot call a parameterised predicate or end_coverage_request
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select app_private.session_responsible(auth.uid(), t_support.id('S1'), null)$$, '42501', 't03_matrix an authenticated caller cannot call session_responsible directly', 'permission denied');
select t_support.denies($$select app_private.can_manage_session(auth.uid(), t_support.id('S1'), null)$$, '42501', 't03_matrix nor can_manage_session', 'permission denied');
select t_support.denies($$select app_private.coverage_in_force(auth.uid(), t_support.id('mA'), null, null)$$, '42501', 't03_matrix nor coverage_in_force', 'permission denied');
select t_support.denies($$select app_private.end_coverage_request(gen_random_uuid(), 'revoked', 'revoked', auth.uid(), 'manager', null)$$, '42501', 't03_matrix nor end_coverage_request (it would let anyone end any coverage)', 'permission denied');
select t_support.denies($$select app_private.duty_holder(t_support.id('d_jo'), null)$$, '42501', 't03_matrix nor duty_holder (it would tell who holds a duty)', 'permission denied');
select t_support.check(app_private.me_can_open_class(t_support.id('cA')) is not null, 't03_matrix the me_ wrappers answer for the caller only');
select t_support.as_owner();
rollback;
