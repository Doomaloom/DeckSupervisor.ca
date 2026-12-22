\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/personas.sql
select t_personas.world();

select t_support.as_user(t_support.uid(2));
select public.create_team('Another team', t_support.id('swimming'), '{}') as second \gset
select public.my_swimming_teams(true, null) as first_page \gset
select t_support.check(:'first_page'::jsonb #>> '{panel,team_id}' = :'second',
  'the first owned team opens in name order');
select t_support.check(:'first_page'::jsonb #> '{panel,members}' = '[]',
  'the owner is separate from the list of members');
select t_support.check(:'first_page'::jsonb->'centres' =
  jsonb_build_array(jsonb_build_object('id', t_support.id('cedar'), 'name', 'Cedar')),
  'centre choices match the active management scope');
select public.my_swimming_teams(true, t_support.id('team_cedar')) as owned \gset
select t_support.check(:'owned'::jsonb #>> '{panel,invites,0,id}' = t_support.id('inv_17')::text and
  :'owned'::jsonb #>> '{panel,members,0,account_id}' = t_support.uid(16)::text,
  'the selected owner panel includes pending invitations and member names');
select t_support.check(public.my_swimming_teams(false, t_support.id('team_cedar'))->'teams' = '[]',
  'a membership-only request excludes owned teams');

select t_support.as_user(t_support.uid(16));
select public.my_swimming_teams(true, :'second') as member \gset
select t_support.check(:'member'::jsonb #>> '{panel,team_id}' = t_support.id('team_cedar')::text and
  :'member'::jsonb #> '{panel,members}' = :'owned'::jsonb #> '{panel,members}',
  'an inaccessible selection falls back to a joined team with the same names');
select t_support.check(:'member'::jsonb #> '{panel,invites}' = '[]' and
  :'member'::jsonb->'can_manage' = 'false' and :'member'::jsonb->'centres' = '[]' and
  :'member'::jsonb #> '{teams,0,owner}' = 'false' and :'member' not like '%email%',
  'asking for management as a member reveals no invites, controls, or email');
select t_support.as_user(t_support.uid(17));
select t_support.check(public.my_swimming_teams(true, t_support.id('team_cedar'))->'panel' = 'null',
  'an invitation alone grants no team details');
select t_support.as_user(t_support.uid(2));
select public.remove_team_member(t_support.id('team_cedar'), t_support.uid(16));
select t_support.as_user(t_support.uid(16));
select t_support.check(public.my_swimming_teams(false, t_support.id('team_cedar'))->'panel' = 'null',
  'removal ends access on the next read');
select t_support.as_user(t_support.uid(1));
select t_support.check(public.my_swimming_teams(true, t_support.id('team_cedar'))->'teams' = '[]',
  'central administration grants no team access');
select public.end_management_scope(t_support.id('scope2'), 'ended');
select t_support.as_user(t_support.uid(2));
select t_support.check(public.my_swimming_teams(true, t_support.id('team_cedar'))->'teams' = '[]',
  'the owner view requires an active management scope');
select t_support.as_anon();
select t_support.denies($$select public.my_swimming_teams(true,null)$$,'42501','anonymous read refused');
select t_support.as_service();
select t_support.denies($$select public.my_swimming_teams(true,null)$$,'42501','service read refused');
rollback;
