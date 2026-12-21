\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();

-- Alex covers a single supervisor meeting in S1 and teaches X in S3.
-- The sessions share a shift and have the same responsible supervisor.
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'supervising', id from public.offer_coverage(
  t_support.id('d_casey'), t_support.uid(4), array[t_support.id('mA')]);
select t_support.as_user(t_support.uid(15));
insert into t_support.ids select 'teaching', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(4));
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(t_support.id('supervising'), 1);
select public.accept_coverage(t_support.id('teaching'), 1);
select t_support.as_owner();

-- Count calls within this transaction so the regression check is independent
-- of database size, query plans and machine speed.
set local track_functions = 'all';
create temporary view live_checks as
  select coalesce(max(calls), 0) as n from pg_catalog.pg_stat_xact_user_functions
  where funcid = 'app_private.coverage_in_force(uuid,uuid,text,timestamptz)'::regprocedure;
select n as before_checks from live_checks \gset
select t_support.check(not app_private.can_open_class(t_support.uid(9), t_support.id('cX'), '2040-01-07 13:30Z')
  and not app_private.can_open_supervisor(t_support.uid(9), t_support.id('S1'), '2040-01-07 13:30Z'),
  'an unrelated account has no access');
select t_support.check(not app_private.can_open_class(t_support.uid(4), t_support.id('cX'), '2040-01-07 13:29:59.999999Z')
  and not app_private.can_open_supervisor(t_support.uid(4), t_support.id('S1'), '2040-01-07 13:29:59.999999Z'),
  'accepted requests are closed one microsecond before the window');
select t_support.check(not app_private.can_open_class(t_support.uid(4), t_support.id('cX'), '2040-01-07 17:30Z')
  and not app_private.can_open_supervisor(t_support.uid(4), t_support.id('S1'), '2040-01-07 17:30Z'),
  'the explicit end instant is excluded for both roles');
select t_support.check(not app_private.can_open_class(t_support.uid(4), t_support.id('cB'), '2040-01-07 13:30Z')
  and not app_private.can_open_supervisor(t_support.uid(4), t_support.id('S2'), '2040-01-07 13:30Z'),
  'other classes and sessions stay closed at the start instant');
select t_support.eq((select n from live_checks), :before_checks::bigint,
  'no live meeting checks for unrelated accounts, windows, classes or sessions');

select t_support.check(app_private.can_open_class(t_support.uid(4), t_support.id('cX'), '2040-01-07 13:30Z')
  and app_private.can_open_supervisor(t_support.uid(4), t_support.id('S1'), '2040-01-07 13:30Z'),
  'both roles respect the explicit inclusive start even when the clock is earlier');
select t_support.eq((select n from live_checks), :before_checks::bigint + 2,
  'each held meeting still passes the live authorization check');
select t_support.check(app_private.can_open_class(t_support.uid(4), t_support.id('cX'), '2040-01-07 17:29:59.999999Z')
  and app_private.can_open_supervisor(t_support.uid(4), t_support.id('S1'), '2040-01-07 17:29:59.999999Z'),
  'both roles remain open through the last microsecond of the window');
select t_sched.at('2040-01-07 08:45');
select t_support.eq(t_sched.opens(4), 'X', 'supervisor coverage never opens instructor access');
select t_support.check(t_sched.sup(4, t_support.id('S1')) and not t_sched.sup(4, t_support.id('S3')),
  'instructor coverage never opens supervisor tools on a shared shift');

select t_support.as_user(t_support.uid(4));
select public.my_session_snapshot(null, '[{"weekday":6}]') -> 'sessions' as sessions \gset
select t_support.check(jsonb_array_length(:'sessions'::jsonb) = 2
  and exists (select from jsonb_array_elements(:'sessions'::jsonb) s where s->>'id' = t_support.id('S1')::text
    and s->>'supervisorWindowEnd' is not null and s->>'instructorWindowEnd' is null)
  and exists (select from jsonb_array_elements(:'sessions'::jsonb) s where s->>'id' = t_support.id('S3')::text
    and s->>'instructorWindowEnd' is not null and s->>'supervisorWindowEnd' is null),
  'the CSV chooser keeps simultaneous roles separate');
select public.cancel_coverage(t_support.id('supervising'), 2);
select t_support.check(not t_sched.sup(4, t_support.id('S1')) and t_sched.opens(4) = 'X',
  'cancelling supervisor coverage preserves the instructor assignment on the same shift');
select public.cancel_coverage(t_support.id('teaching'), 2);
select t_support.eq(t_sched.opens(4), '', 'cancelling the remaining coverage closes the class');
select t_support.check(t_sched.opens(15) = 'X' and t_sched.sup(7, t_support.id('S1')),
  'the linked instructor and responsible supervisor retain their own access');
rollback;
