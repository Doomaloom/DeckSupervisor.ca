\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();
select t_support.as_user(t_support.uid(5));
select t_support.eq(jsonb_array_length(public.read_report_card_forms(t_support.id('swimming'))->'forms'), 1, 'one seeded Swimming form');
select t_support.eq(public.read_report_card_forms(t_support.id('swimming'))->'forms'->0->>'curriculum_version', 'reportcards-1235f5a7e24f', 'form cites exact report card curriculum');
select t_support.eq(jsonb_array_length(public.read_report_card_forms(t_support.id('swimming'))->'forms'->0->'maps'), 21, 'all 21 level maps published');
select t_support.check(exists(select 1 from jsonb_array_elements(public.read_report_card_forms(t_support.id('swimming'))->'forms'->0->'maps') m where m->>'level'='Splash2A' and m->'map'->>'level'='Splash2A'), 'level map retains its exact identifier');
select t_support.eq(jsonb_array_length(public.read_report_card_forms('00000000-0000-0000-0000-000000005002')->'forms'), 0, 'other programs do not inherit Swimming maps');
select t_support.as_anon();
select t_support.denies($$select public.read_report_card_forms('00000000-0000-0000-0000-000000005001')$$,'42501','anonymous cannot read form RPC','permission denied');
rollback;
