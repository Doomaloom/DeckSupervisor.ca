\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);
select t_sched.world();
select t_sched.at('2040-01-07 10:00');

-- PostgreSQL exposes the two halves of a bigint advisory lock in pg_locks.
-- Each issuer must independently lock the same account, across work and kind.
create function t_sl.holds_issue_lock(p_account uuid) returns boolean language sql as $$
  select exists (select from pg_catalog.pg_locks
    where pid = pg_backend_pid() and locktype = 'advisory' and mode = 'ExclusiveLock' and granted
      and objsubid = 1 and ((classid::bigint << 32) | objid::bigint) =
        pg_catalog.hashtextextended('roster-keys:' || p_account::text, 0))
$$;
select t_support.as_user(t_support.uid(7));
savepoint single_roster;
select count(*) from public.issue_workspace_key('roster', t_support.id('S1'));
select t_support.check(t_sl.holds_issue_lock(auth.uid()) and not t_sl.holds_issue_lock(t_support.uid(5)),
  'a session roster takes only its own account lock');
rollback to single_roster;
savepoint single_edit;
select count(*) from public.issue_workspace_key('pending_edits', t_support.id('S1'), t_support.id('cA'));
select t_support.check(t_sl.holds_issue_lock(auth.uid()), 'a pending edit takes the same account lock');
rollback to single_edit;
select t_support.check(not t_sl.holds_issue_lock(auth.uid()), 'rolling back the issue releases its lock');

-- Fill 99 places with real classes, leaving room for just one more work item.
select public.create_session(jsonb_build_object('program_id', t_support.id('swimming'), 'centre_id', t_support.id('cedar'),
  'season', 'Winter', 'year', 2040, 'weekday', 6, 'start_date', '2040-01-01', 'end_date', '2040-03-31',
  'start_time', '09:00', 'end_time', '12:00')) as sid \gset
select id as instructor from public.replace_session_instructors(:'sid',
  '[{"display_name":"Instructor","position":0}]', t_sched.rev(:'sid')) \gset
select count(*) from t_sched.seed_classes(:'sid', (select jsonb_agg(jsonb_build_object(
  'code', 'W' || n, 'level', 'Swimmer', 'session_instructor_id', :'instructor',
  'start_time', '10:00', 'end_time', '10:30')) from generate_series(1,99) n));
select t_support.eq((select count(*) from public.roster_workspace_keys(auth.uid(),
  array(select id from public.classes where session_id = :'sid'), :'sid')), 99::bigint,
  'one class batch takes 99 places');
select t_support.check(t_sl.holds_issue_lock(auth.uid()), 'the class batch takes the same account lock');
select key_ref, expires_at from public.issue_workspace_key('pending_edits', t_support.id('S1')) \gset
select t_support.denies($$select * from public.issue_workspace_key('roster', t_support.id('S1'))$$,
  '54000', 'a single roster cannot exceed the mixed account limit', 'limit');
select t_support.denies($$select * from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('cA')], t_support.id('S1'))$$,
  '54000', 'a class batch cannot exceed the mixed account limit', 'limit');
select t_sl.advance(3600);
select t_support.check((select key_ref = :'key_ref' and expires_at = :'expires_at'
  and expires_at = app_private.clock() + interval '23 hours'
  from public.issue_workspace_key('pending_edits', t_support.id('S1'))),
  'an existing key at capacity retains its original deadline');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.issue_workspace_key('roster', t_support.id('S1'), t_support.id('cB'))),
  1::bigint, 'the limit leaves another account independent');
rollback;
