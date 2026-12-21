\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(5));
select public.my_account_snapshot(true) as initial \gset
select t_support.check(:'initial'::jsonb->'capabilities'=public.my_capabilities(),'initial capabilities match standalone read');
select t_support.check(:'initial'::jsonb #>> '{profile,id}'=auth.uid()::text,'profile belongs to caller');
select t_support.check(:'initial'::jsonb #> '{home,library}'=public.my_session_snapshot(null,null),'initial library agrees with independent session read');
select t_support.check(:'initial'::jsonb #> '{home,assignments}'=public.my_instructor_schedule(null,true)->'sessions',
  'initial teaching feed agrees with independent instructor read');
select t_support.check(public.my_account_snapshot(false)->'home'='null','ordinary profile reads skip schedules');
select t_support.check(public.my_swimming_home(false)->'assignments'='[]','supervisor-only lookup skips instructor schedule');
select t_support.as_user(t_support.uid(7));
select t_support.check(public.my_swimming_home(true)->'library'=public.my_session_snapshot(null,null),'supervisor receives the same scoped library');
select t_support.check(public.my_account_snapshot(true)->'profile'->>'id'=auth.uid()::text,'second caller has own profile');
select t_support.check(not exists (select 1 from jsonb_array_elements(public.my_account_snapshot(false)->'invites') i
  where i->>'invitee_account_id'<>auth.uid()::text),'only caller invitations');
rollback;
