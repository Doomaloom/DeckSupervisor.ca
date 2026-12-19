-- Removing Jo from the roster leaves A and B assigned until individually moved.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(7));
select public.replace_session_instructors(t_support.id('S1'),
  jsonb_build_array(jsonb_build_object('id', t_support.id('si_dana'), 'display_name', 'Dana')),
  t_sched.rev(t_support.id('S1')));
select t_sched.rev(t_support.id('S1')) as original \gset

create function pg_temp.entry(code text, instructor text) returns jsonb language sql as $$
  select jsonb_build_object('code', code, 'level', 'Swimmer 1', 'session_instructor_id', t_support.id(instructor),
    'start_time', '10:30', 'end_time', '11:00')
$$;
select public.replace_classes(t_support.id('S1'), jsonb_build_array(
  pg_temp.entry('A', 'si_dana'), pg_temp.entry('B', 'si_jo'), pg_temp.entry('C', 'si_dana')), :original);
select t_support.eq(t_sched.rev(t_support.id('S1')), :original + 1, 't03_retain partial move advances once');
select t_support.check((select active and session_instructor_id = t_support.id('si_jo')
  from public.classes where id = t_support.id('cB')), 't03_retain unchanged active class keeps Jo');
select t_support.check((select not active from public.session_instructors where id = t_support.id('si_jo')),
  't03_retain Jo remains removed');

select t_support.denies($$select public.replace_classes(t_support.id('S1'),
  jsonb_build_array(pg_temp.entry('D', 'si_jo')), t_sched.rev(t_support.id('S1')))$$,
  '22023', 't03_retain no new class for Jo', 'unknown schedule entry');
select t_support.denies($$select public.replace_classes(t_support.id('S1'),
  jsonb_build_array(pg_temp.entry('A', 'si_jo')), t_sched.rev(t_support.id('S1')))$$,
  '22023', 't03_retain cannot move A back to Jo', 'unknown schedule entry');
select public.replace_classes(t_support.id('S1'), '[]', :original + 1);
select t_support.denies($$select public.replace_classes(t_support.id('S1'),
  jsonb_build_array(pg_temp.entry('B', 'si_jo')), t_sched.rev(t_support.id('S1')))$$,
  '22023', 't03_retain cannot restore B with Jo', 'unknown schedule entry');
rollback;
