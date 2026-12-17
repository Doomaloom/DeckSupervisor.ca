-- Required columns apply to each supplied row, even in optional tables.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_content.world();
select t_sched.at('2040-01-06 12:00');
select t_support.as_user(t_support.uid(12));
insert into t_support.ids values ('TR', public.create_report_template(t_support.id('swimming'), null, t_support.id('north'), 'Staffing'));
select public.save_report_template_draft(t_support.id('TR'), 1, '[
  {"id":"staff","type":"table","label":"Staff","max_rows":5,"columns":[
    {"id":"role","type":"text","label":"Role","required":true},
    {"id":"count","type":"number","label":"Count","required":true},
    {"id":"shift","type":"choice","label":"Shift","required":true,"choices":[{"id":"am","label":"AM"},{"id":"pm","label":"PM"}]},
    {"id":"note","type":"text","label":"Note"}]}
]');
select public.publish_report_template(t_support.id('TR'), 2);
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TR'), '{"staff":[{}]}')$$, '22023', 't04_cells empty row', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TR'), '{"staff":[{"role":"guard","count":0,"shift":"am"},{"count":0,"shift":"pm"}]}')$$, '22023', 't04_cells omitted text on second row', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TR'), '{"staff":[{"role":" \t ","count":0,"shift":"am"}]}')$$, '22023', 't04_cells blank text', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TR'), '{"staff":[{"role":"guard","count":null,"shift":"am"}]}')$$, '22023', 't04_cells null number', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TR'), '{"staff":[{"role":"guard","count":0}]}')$$, '22023', 't04_cells omitted choice', 'do not fit');
select t_support.check(public.submit_report(t_support.id('S1'), t_support.id('TR'), '{"staff":[{"role":"guard","count":0,"shift":"am","note":""}]}') is not null, 't04_cells zero and blank optional text accepted');
select t_support.check(public.submit_report(t_support.id('S1'), t_support.id('TR'), '{}') is not null, 't04_cells absent optional table accepted');
select t_support.as_owner();
rollback;
