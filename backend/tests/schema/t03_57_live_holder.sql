-- t03_57 coverage needs a live holder; relink ends coverage; space ids; plan text; delete guards;
-- audit of created duties (M5-3, last review round). Fixture: fixtures/schedule_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- ---- t03_live_holder: a designation that runs out takes the substitute's access with it -------------------------
select t_sched.at('2040-01-06 12:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'r1', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4));
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(t_support.id('r1'), 1);
select t_support.as_owner();
-- emulate expiry by effective_to (the foundation refuses an UPDATE of it, so set it without guards, as a creation-time end date would be)
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = '2040-01-07 10:00:00-05' where id = t_support.id('des7');
alter table public.staff_roles enable trigger user;
select t_support.eq(t_sched.st('r1'), 'accepted', 't03_live_holder the request row still reads accepted after the end date (only the predicates are authoritative)');
select t_support.check(app_private.can_open_supervisor(t_support.uid(4), t_support.id('S1'), '2040-01-07 09:59:59.999999-05'), 't03_live_holder one microsecond before expiry the substitute has the supervisor tools');
select t_support.check(app_private.session_responsible(t_support.uid(7), t_support.id('S1'), '2040-01-07 09:59:59.999999-05'), 't03_live_holder and the holder is still responsible');
select t_support.check(not app_private.can_open_supervisor(t_support.uid(4), t_support.id('S1'), '2040-01-07 10:00:00-05'), 't03_live_holder at the expiry instant the substitute has none');
select t_support.check(not app_private.session_responsible(t_support.uid(7), t_support.id('S1'), '2040-01-07 10:00:00-05'), 't03_live_holder and neither has the holder');
select t_support.check(not app_private.can_open_supervisor(t_support.uid(4), t_support.id('S1'), '2040-01-07 10:00:00.000001-05'), 't03_live_holder a microsecond after, still none');
select t_sched.at('2040-01-07 09:59');
select t_support.as_user(t_support.uid(4));
select t_support.check(exists (select 1 from jsonb_array_elements(public.my_session_coverage_windows()) w
  where w->>'session_id' = t_support.id('S1')::text and w ? 'supervisorWindowEnd' and not (w ? 'instructorWindowEnd')),
  't03_live_holder caller sees their supervisor coverage deadline for the session');
select t_sched.at('2040-01-07 10:30');
select t_support.as_user(t_support.uid(4));
select t_support.eq(public.my_session_coverage_windows(), '[]'::jsonb, 't03_live_holder stale accepted supervisor request gives no deadline after its holder expires');
select t_support.eq((select count(*) from public.sessions) + (select count(*) from public.classes) + (select count(*) from public.meetings), 0::bigint, 't03_live_holder through RLS the substitute reads no session, class or meeting after expiry');
select t_support.as_owner();

-- arranger banned or unconfirmed after acceptance
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'r2', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('r2'), 1);
select t_support.as_owner();
select t_sched.at('2040-01-07 09:30');
select t_support.eq(t_sched.opens(9), 'A,B', 't03_live_holder (setup) the substitute covers A and B');
update auth.users set banned_until = '2041-01-01' where id = t_support.uid(5);
select t_support.eq(t_sched.opens(9), '', 't03_live_holder the arranger banned: the substitute''s access ends');
update auth.users set banned_until = null where id = t_support.uid(5);
select t_support.eq(t_sched.opens(9), 'A,B', 't03_live_holder the ban lifted: it is back (the predicate is live)');
update auth.users set email_confirmed_at = null where id = t_support.uid(5);
select t_support.eq(t_sched.opens(9), '', 't03_live_holder the arranger unconfirmed: the access ends');
update auth.users set email_confirmed_at = now() where id = t_support.uid(5);
select t_support.as_user(t_support.uid(9));
select t_support.eq((select count(*) from public.classes), 2::bigint, 't03_live_holder through RLS: both classes again');
select t_support.check(exists (select 1 from jsonb_array_elements(public.my_session_coverage_windows()) w
  where w->>'session_id' = t_support.id('S1')::text and w ? 'instructorWindowEnd' and not (w ? 'supervisorWindowEnd')),
  't03_live_holder instructor coverage gives only an instructor deadline');
select t_support.as_owner();

-- coverage a manager offered for a vacant duty does not need a holder
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(14));
insert into t_support.ids select 'r3', id from public.offer_coverage(t_support.id('d_pat'), t_support.uid(9));
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('r3'), 1);
select t_support.as_owner();
select t_sched.at('2040-01-07 09:30');
select t_support.check(t_sched.can(9, 'class', t_support.id('cL1')), 't03_live_holder a manager-offered coverage of a vacant duty works with no holder');

-- ---- t03_relink_ends_coverage -----------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select public.link_session_instructor(t_support.id('S1'), t_support.id('si_jo'), t_support.uid(8));
select t_support.as_owner();
select t_support.eq(t_sched.st('r2'), 'revoked', 't03_relink_ends_coverage relinking the entry to another account revokes the coverage the first account arranged');
select t_support.eq(t_sched.opens(9), 'L1', 't03_relink_ends_coverage and the substitute keeps only the Lake class (a different request)');

-- ---- t03_duty_audit ---------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select public.assign_session_supervisor(t_support.id('S3'), t_support.id('des4'), t_sched.rev(t_support.id('S3')));
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'duty_created' and subject_kind = 'duty'
  and subject_id in (select id from public.duties where designation_id = t_support.id('des4'))), 1::bigint, 't03_duty_audit the duty created for the new supervisor is audited');
select t_support.check(not exists (select 1 from public.audit_events where action = 'duty_created' and scope::text ~* '(@|example)'), 't03_duty_audit with ids only');

-- ---- t03_space_ids: a schematic space id is a uuid -------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.save_schematic(t_support.id('S1'), '{"spaces":[{"id":"JoSmith"}]}', 0)$$, '23514', 't03_space_ids a name-like token is refused', 'never names');
select t_support.denies($$select public.save_schematic(t_support.id('S1'), '{"spaces":[{"id":"Jo.Smith.416"}]}', 0)$$, '23514', 't03_space_ids nor a dotted token', 'never names');
select t_support.denies($$select public.save_schematic(t_support.id('S1'), '{"spaces":[{"id":"L-1"}]}', 0)$$, '23514', 't03_space_ids nor a short machine token', 'never names');
select t_support.eq((select revision from public.save_schematic(t_support.id('S1'), jsonb_build_object('spaces', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'kind', 'lane'))), 0)), 1, 't03_space_ids a lower-case uuid is accepted');
select t_support.as_owner();

-- ---- t03_plan_text: ordinary drill numbers pass, phone forms do not ----------------------------------------------------------
select t_support.check(not app_private.text_has_contact('4 x 100 200 1000 m, 25 50 75 100'), 't03_plan_text drill numbers such as "100 200 1000" pass');
select t_support.check(not app_private.text_has_contact('Rest 10 15 20 30 seconds, 2000 m total'), 't03_plan_text and rest times');
select t_support.check(app_private.text_has_contact('416-555-0100') and app_private.text_has_contact('416.555.0100') and app_private.text_has_contact('4165550100')
  and app_private.text_has_contact('(416) 555-0100') and app_private.text_has_contact('+1 416 555 0100'), 't03_plan_text the usual 10-digit phone forms are refused');
select t_support.check(app_private.text_has_contact('jo@example.test'), 't03_plan_text and an email');

-- ---- t03_no_delete: layouts and plans are never deleted ----------------------------------------------------------------------
select t_support.denies($$delete from public.schematics$$, '42501', 't03_no_delete a layout is never deleted', 'never deleted');
select t_support.as_user(t_support.uid(8));
select t_support.eq((select revision from public.save_lesson_plan(t_support.id('cA'), '2040-01-07', '[]', 0)), 1, 't03_no_delete (setup) a plan');
select t_support.as_owner();
select t_support.denies($$delete from public.lesson_plans$$, '42501', 't03_no_delete a plan is never deleted', 'never deleted');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$delete from public.schematics$$, '42501', 't03_no_delete a programmer cannot delete a layout either (no grant)', 'permission denied');
select t_support.as_owner();
rollback;
