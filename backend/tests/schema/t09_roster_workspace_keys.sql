\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);
select t_sched.world();
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(5));
-- Jo is assigned A and B only.
select t_support.denies($$select * from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('cA'),t_support.id('cB'),t_support.id('cC')],t_support.id('S1'))$$,
  '42501','a class import is all-or-nothing','not allowed');
select t_support.check((select bool_and(denied and key_ref is null and material is null and expires_at is null)
  from public.roster_workspace_keys(auth.uid(),array[t_support.id('cA'),t_support.id('cB')],null)),
  'failed class issue left no new keys, release creates none');
select t_support.denies($$select * from public.roster_workspace_keys(t_support.uid(7),
  array[t_support.id('cA')],null)$$,'42501','a stale account fails the whole request','not allowed');
select t_support.denies($$select * from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('cA'),t_support.id('cA')],null)$$,'22023','reject duplicate work IDs');
select t_support.denies($$select * from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('S1')],t_support.id('S1'))$$,'22023','class issue cannot request a session key');
select t_support.denies($$select * from public.roster_workspace_keys(auth.uid(),
  array(select gen_random_uuid() from generate_series(1,101)),null)$$,'22023','bounded batch size');
select t_support.eq((select count(*) from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('cB'),t_support.id('cA')],t_support.id('S1'))
  where not denied and octet_length(material)=32 and expires_at=app_private.clock()+interval '8 hours'),
  2::bigint,'multi-class issue preserves existing key contract');
select t_support.check((select bool_and(k.key_ref=s.key_ref and k.material=s.material and k.expires_at=s.expires_at)
  from public.roster_workspace_keys(auth.uid(),array[t_support.id('cB'),t_support.id('cA')],null) k
  cross join lateral public.release_workspace_key('roster',k.work_id::text) s),
  'batch agrees with each individual release');
select t_sched.at('2040-01-07 11:00');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('cA'),t_support.id('cB')],t_support.id('S1'))
  where expires_at=app_private.clock()+interval '7 hours'),2::bigint,'batch reissue does not extend lifetimes');
select public.revoke_workspace_keys('sign_out','roster',t_support.id('cA')::text);
select t_support.eq((select count(*) from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('cB'),t_support.id('cA')],null) k
  where (k.work_id=t_support.id('cB') and not k.denied and k.material is not null)
     or (k.work_id=t_support.id('cA') and k.denied and k.material is null)),2::bigint,
  'denial of a revoked work item does not remove a different class');
select t_support.as_user(t_support.uid(7));
select t_support.check((select denied and material is null from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('cB')],null)),'another account has no access to these keys');
select t_sched.at('2040-01-07 18:00');
select t_support.as_user(t_support.uid(5));
select t_support.check((select denied and material is null from public.roster_workspace_keys(auth.uid(),
  array[t_support.id('cB')],null)),'deadline is enforced even without purge');
rollback;
