-- A and B share Jo's duty. Dana stays linked throughout the move.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 20:00');

create function t_sched.assignments(a uuid, add_class boolean) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('code', code, 'level', 'Swimmer 1',
    'session_instructor_id', instructor, 'start_time', starts, 'end_time', ends))
  from (values ('A', a, '10:00','10:30'), ('B', t_support.id('si_jo'), '10:30','11:00'),
               ('C', t_support.id('si_dana'), '10:00','10:30'), ('D', t_support.id('si_jo'), '11:00','11:30'))
       rows(code, instructor, starts, ends)
  where add_class or code <> 'D'
$$;
grant execute on function t_sched.assignments(uuid, boolean) to authenticated;
select t_support.as_user(t_support.uid(7));
select public.cancel_duty(t_support.id('d_dana'));
insert into t_support.ids select 'mixed', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(8));
insert into t_support.ids select 'single', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9), array[t_support.id('mA')]);
insert into t_support.ids select 'other', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(15), array[t_support.id('mB')]);
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('single'), 1);
select t_support.as_owner();
select t_sched.at('2040-01-07 09:30');
select t_support.check(t_sched.can(9, 'class', t_support.id('cA')), 't03_move initial access');

-- Simulate a historical mismatch that did not run the replacement RPC.
savepoint legacy;
update public.classes set session_instructor_id = t_support.id('si_dana') where id = t_support.id('cA');
select t_support.check(not t_sched.can(9, 'class', t_support.id('cA')), 't03_move a manager offer cannot bypass current ownership');
select t_support.as_user(t_support.uid(8));
select t_support.denies($$select public.accept_coverage(t_support.id('mixed'), 1)$$, '55000', 't03_move acceptance checks every meeting', 'reassigned');
rollback to legacy;

select t_support.as_user(t_support.uid(7));
select t_sched.rev(t_support.id('S1')) as original \gset
select public.replace_classes(t_support.id('S1'), t_sched.assignments(t_support.id('si_jo'), true), :original);
select t_support.eq(t_sched.rev(t_support.id('S1')), :original + 1, 't03_move one revision for added class');
select t_support.denies(format('select public.replace_classes(t_support.id(''S1''), t_sched.assignments(t_support.id(''si_dana''), false), %s)', :original), '40001', 't03_move stale second tab rejected', 'stale');
select t_support.as_owner();
select t_support.eq((select count(*) from public.classes where session_id = t_support.id('S1') and active), 4::bigint, 't03_move added class survives');
select t_support.check(t_sched.can(9, 'class', t_support.id('cA')) and t_sched.st('mixed') = 'pending', 't03_move stale save preserves access and offers');

select t_support.as_user(t_support.uid(7));
select public.replace_classes(t_support.id('S1'), t_sched.assignments(t_support.id('si_dana'), true), :original + 1);
select public.replace_classes(t_support.id('S1'), t_sched.assignments(t_support.id('si_dana'), true), :original + 2);
select t_support.as_owner();
select t_support.check(not t_sched.can(9, 'class', t_support.id('cA')), 't03_move old access ends');
select t_support.check(t_sched.st('mixed') = 'revoked' and t_sched.st('single') = 'revoked' and t_sched.st('other') = 'pending', 't03_move ends whole affected requests only');
select t_support.eq((select count(*) from public.audit_events where action = 'coverage_revoked' and subject_id in (t_support.id('mixed'),t_support.id('single'))), 2::bigint, 't03_move each revocation audited once');
insert into t_support.ids select 'new_duty', id from public.duties where session_instructor_id = t_support.id('si_dana') and cancelled_at is null;
select t_support.as_user(t_support.uid(8));
select t_support.denies($$select public.accept_coverage(t_support.id('mixed'), 1)$$, '40001', 't03_move stale acceptance rejected', 'stale');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'fresh', id from public.offer_coverage(t_support.id('new_duty'), t_support.uid(8), array[t_support.id('mA')]);
select t_support.as_user(t_support.uid(8));
select public.accept_coverage(t_support.id('fresh'), 1);
select t_support.as_owner();
select t_support.check(t_sched.can(8, 'class', t_support.id('cA')), 't03_move substitute on new duty opens the class');

select t_support.as_user(t_support.uid(7));
select public.replace_classes(t_support.id('S1'), '[]', :original + 3);
select t_support.eq(t_sched.rev(t_support.id('S1')), :original + 4, 't03_move empty class list advances once');
select public.replace_session_instructors(t_support.id('S1'), '[{"display_name":"New"}]', :original + 4);
select t_support.eq(t_sched.rev(t_support.id('S1')), :original + 5, 't03_move nonempty roster advances once');
select public.replace_session_instructors(t_support.id('S1'), '[]', :original + 5);
select t_support.eq(t_sched.rev(t_support.id('S1')), :original + 6, 't03_move empty roster advances once');
select t_support.as_owner();
rollback;
