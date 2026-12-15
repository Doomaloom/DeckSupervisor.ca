\set ON_ERROR_STOP on
begin;
\ir fixtures/personas.sql
select t_personas.world();
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(7));
select t_support.eq(jsonb_array_length(public.device_lesson_plans(t_support.id('S1'))->'plans'), 1, 'responsible supervisor sees saved plan');
select t_support.eq(public.device_lesson_plans(t_support.id('S1'))->'plans'->0->>'code', 'A', 'device plan includes class code');
select t_support.eq(public.device_lesson_plans(t_support.id('S1'))->'plans'->0->>'instructor', 'Jo', 'device plan includes instructor label');
select t_support.as_user(t_support.uid(5));
select public.save_lesson_plan(t_support.id('cB'), '2040-01-07', '[{"skill":"Float","activity":"Other","location":"Lane","duration":5}]', 0);
select t_support.denies($$select public.device_lesson_plans(t_support.id('S1'))$$, '42501', 'linked instructor cannot enumerate session plans');
select t_sched.at('2040-01-06 19:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'device_sup_offer', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4), array[t_support.id('mA')]);
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(t_support.id('device_sup_offer'), 1);
select t_sched.at('2040-01-07 10:00');
select t_support.eq(jsonb_array_length(public.device_lesson_plans(t_support.id('S1'))->'plans'), 1, 'covering supervisor sees only covered meeting plan');
select t_support.eq(public.device_lesson_plans(t_support.id('S1'))->'plans'->0->>'code', 'A', 'uncovered class plan excluded');
select t_sched.at('2040-01-07 12:30');
select t_support.denies($$select public.device_lesson_plans(t_support.id('S1'))$$, '42501', 'expired supervisor coverage cannot read plans');
select t_support.as_user(t_support.uid(17));
select t_support.denies($$select public.device_lesson_plans(t_support.id('S1'))$$, '42501', 'unlinked instructor cannot enumerate session plans');
select t_support.as_anon();
select t_support.denies($$select public.device_lesson_plans(t_support.id('S1'))$$, '42501', 'guest cannot enumerate session plans');
rollback;
