\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/personas.sql
select t_personas.world();
select t_support.as_user(t_support.uid(17));
select t_support.eq((select name from public.my_pending_team_names()), 'Cedar Team'::text, 'pending invite reveals team name');
select t_support.eq((select count(*) from public.teams), 0::bigint, 'pending invite does not reveal team rows');
select t_support.eq((select count(*) from public.team_member_names(t_support.id('team_cedar'))), 0::bigint, 'pending invite hides members');
select public.accept_team_invite(t_support.id('inv_17'));
select t_support.eq((select count(*) from public.my_pending_team_names()), 0::bigint, 'accepted invite leaves pending list');
select t_support.eq((select count(*) from public.team_member_names(t_support.id('team_cedar'))), 2::bigint, 'member sees both member names');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.team_member_names(t_support.id('team_cedar'))), 2::bigint, 'owner sees both member names');
select public.remove_team_member(t_support.id('team_cedar'), t_support.uid(17));
select t_support.as_user(t_support.uid(17));
select t_support.eq((select count(*) from public.team_member_names(t_support.id('team_cedar'))), 0::bigint, 'removal ends name access');
select t_support.as_user(t_support.uid(1));
select t_support.eq((select count(*) from public.team_member_names(t_support.id('team_cedar'))), 0::bigint, 'administrator has no implicit access');
select t_support.as_owner();
rollback;
