-- Lesson plans for a direct-linked instructor without a Team, including revision and denial.
\set ON_ERROR_STOP on
begin;
\ir fixtures/personas.sql
select t_personas.world();
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(5));
select t_support.eq((public.read_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07')->'plan'->>'revision')::int, 1, 'lesson plan read for standalone instructor');
select t_support.eq((public.write_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07',
  '[{"skill":"Float","activity":"Back float","activities":[{"kind":"custom","text":"Back float"}],"equipment":["Noodle"],"location":"Lane 2","duration":10}]', 'swimmer-1', 1)).revision,
  2, 'structured plan saves with revision');
select t_support.eq(public.read_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07')->'plan'->>'curriculum_level', 'swimmer-1', 'selected curriculum level survives');
select t_support.denies($$select public.write_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07', '[]', null, 1)$$, '40001', 'stale revision refused');
select t_support.denies($$select public.write_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07', '[{"skill":"x","activity":"y","location":"Lane","duration":5,"extra":1}]', null, 2)$$, '23514', 'unknown row field refused');
select t_support.denies($$select public.write_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07', '[{"skill":"x","activity":"y","location":"Lane","duration":5,"equipment":["x@example.test"]}]', null, 2)$$, '23514', 'contact data refused in equipment');
select t_support.eq((public.write_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07',
  '[{"skill":"Workout","activity":"Sprint","location":"Lane","duration":15,"workout":{"version":1,"title":"Sprint","sections":{"warmUp":[{"repetitions":2,"distance":25,"activity":"kick","notes":""}],"mainSet":[{"repetitions":4,"distance":50,"activity":"free","notes":""}],"coolDown":[{"repetitions":1,"distance":25,"activity":"easy","notes":""}]}}}]', 'Splash1', 2)).revision,
  3, 'structured workout saves');
select t_support.as_user(t_support.uid(17));
select t_support.denies($$select public.read_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07')$$, '42501', 'unlinked instructor cannot read plan');
select t_support.denies($$select public.write_lesson_plan(t_support.id('S1'), t_support.id('cA'), '2040-01-07', '[]', null, 3)$$, '42501', 'unlinked instructor cannot write plan');
rollback;
