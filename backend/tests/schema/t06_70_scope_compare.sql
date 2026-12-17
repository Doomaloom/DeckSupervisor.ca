-- t06_70 narrowed versus full (M5-6 review): after every authority-ending event the scoped trigger pass must have
-- left NOTHING for a full pass to revoke, for handoffs and for roster keys. Each event runs in a sub-transaction that is
-- rolled back. The events are the reviewer's list (every trigger table, owner SQL and RPC paths), plus designation expiry
-- by time through the scheduled pass, plus the revival checks (a banned duty holder unbanned: the substitute stays dead).
-- The triggers run immediately here (SET CONSTRAINTS) so the effect is visible inside the transaction.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);
select t_sched.world();
set constraints all immediate;

-- Runs the event (as account n, or as the owner), then the full pass; reports "handoffs-left roster-keys-left" the full pass
-- still had to revoke; the event is rolled back.
create function t_sl.event(p_name text, p_who integer, p_sql text) returns text language plpgsql as $$
declare v_h integer; v_k integer; v_res text;
begin
  begin
    if p_who is null then perform t_support.as_owner(); else perform t_support.as_user(t_support.uid(p_who)); end if;
    execute p_sql;
    perform t_support.as_owner();
    v_k := app_private.revalidate_roster_keys('{}', '{}', true);
    v_h := app_private.revalidate_handoffs('{}', '{}', true);
    raise exception 'RESULT %', v_h || ' ' || v_k;
  exception when others then
    v_res := case when sqlerrm like 'RESULT %' then substr(sqlerrm, 8) else 'ERROR ' || sqlerrm end;
  end;
  perform t_support.as_owner();
  return v_res;
end $$;
create function t_sl.openset() returns text language sql security definer set search_path = pg_catalog as
$$ select coalesce(string_agg(substr(i.k,3), ',' order by i.k), '-') from t_support.ids i join public.handoffs h on h.id = i.v
   where i.k like 'h\_%' and h.revoked_at is null and h.claimed_at is null $$;
create function t_sl.rkeys() returns bigint language sql security definer set search_path = pg_catalog as
$$ select count(*) from public.workspace_keys where kind = 'roster' and revoked_at is null $$;
create function t_sl.roster(p_acct integer, p_session text, p_class text default null) returns void language plpgsql as $$
begin
  perform t_support.as_user(t_support.uid(p_acct));
  perform * from public.issue_workspace_key('roster', t_support.id(p_session), case when p_class is null then null else t_support.id(p_class) end);
  perform t_support.as_owner();
end $$;
create function t_sl.claim_probe(p_who integer, p_key text) returns text language plpgsql as $$
declare v_r text;
begin
  perform t_support.as_user(t_support.uid(p_who));
  begin perform * from public.claim_handoff(t_sl.ref(p_key)); raise exception 'CLAIMED';
  exception when others then v_r := case when sqlerrm = 'CLAIMED' then 'claim would succeed' else sqlstate || ' ' || sqlerrm end; end;
  perform t_support.as_owner();
  return v_r;
end $$;

-- population: Alex (4) covers Casey's supervisor duty, Sam (9) covers Jo's duty
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rqA', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4));
select t_support.as_user(t_support.uid(4)); select public.accept_coverage(t_support.id('rqA'), 1);
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rqS', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_support.as_user(t_support.uid(9)); select public.accept_coverage(t_support.id('rqS'), 1);
select t_sched.at('2040-01-07 10:00');
select t_sl.send('jo_casey', 5, 7, array['cA']);
select t_sl.send('casey_jo', 7, 5, array['cB']);
select t_sl.send('dana_casey', 10, 7, array['cC']);
select t_sl.send('kim_casey', 15, 7, array['cX']);
select t_sl.send('sam_casey', 9, 7, array['cA']);
select t_sl.send('casey_sam', 7, 9, array['cA']);
select t_sl.send('alex_jo', 4, 5, array['cA']);
select t_sl.send('jo_alex', 5, 4, array['cB']);
select t_sl.send('alex_dana', 4, 10, array['cC']);
select t_sl.roster(5, 'S1', 'cA'); select t_sl.roster(10, 'S1', 'cC'); select t_sl.roster(15, 'S3', 'cX');
select t_sl.roster(7, 'S1'); select t_sl.roster(9, 'S1', 'cA'); select t_sl.roster(4, 'S1');
select t_support.as_owner();
select t_support.eq(t_sl.openset(), 'alex_dana,alex_jo,casey_jo,casey_sam,dana_casey,jo_alex,jo_casey,kim_casey,sam_casey', 't06_compare (setup) nine open handoffs');
select t_support.eq(t_sl.rkeys(), 6::bigint, 't06_compare (setup) six live roster keys');

select t_support.eq(t_sl.event('E01 unlink Jo', 7, $q$select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_jo'))$q$), '0 0', 't06_compare E01 unlink Jo: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E02 retire Casey link (admin)', 1, $q$select public.admin_retire_staff_link(t_support.id('link7'), 'employment_ended')$q$), '0 0', 't06_compare E02 retire Casey link (admin): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E03 staff7 inactive (owner SQL)', null, $q$update public.staff set active=false where id=t_support.id('staff7')$q$), '0 0', 't06_compare E03 staff7 inactive (owner SQL): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E04 ban Casey', null, $q$update auth.users set banned_until='2041-01-01' where id=t_support.uid(7)$q$), '0 0', 't06_compare E04 ban Casey: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E05 unconfirm Casey', null, $q$update auth.users set email_confirmed_at=null where id=t_support.uid(7)$q$), '0 0', 't06_compare E05 unconfirm Casey: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E06 ban Jo (Sam covers Jo duty)', null, $q$update auth.users set banned_until='2041-01-01' where id=t_support.uid(5)$q$), '0 0', 't06_compare E06 ban Jo (Sam covers Jo duty): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E07 unconfirm Jo', null, $q$update auth.users set email_confirmed_at=null where id=t_support.uid(5)$q$), '0 0', 't06_compare E07 unconfirm Jo: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E08 ban Alex', null, $q$update auth.users set banned_until='2041-01-01' where id=t_support.uid(4)$q$), '0 0', 't06_compare E08 ban Alex: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E09 revoke designation des7 (Casey)', 12, $q$select public.revoke_designation(t_support.id('des7'), 'citywide_revocation')$q$), '0 0', 't06_compare E09 revoke designation des7 (Casey): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E10 revoke designation des4 (Alex)', 12, $q$select public.revoke_designation(t_support.id('des4'), 'citywide_revocation')$q$), '0 0', 't06_compare E10 revoke designation des4 (Alex): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E11 cancel duty d_casey', 12, $q$select public.cancel_duty(t_support.id('d_casey'))$q$), '0 0', 't06_compare E11 cancel duty d_casey: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E12 cancel duty d_jo', 12, $q$select public.cancel_duty(t_support.id('d_jo'))$q$), '0 0', 't06_compare E12 cancel duty d_jo: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E13 cancel shift sh1', 12, $q$select public.cancel_shift(t_support.id('sh1'))$q$), '0 0', 't06_compare E13 cancel shift sh1: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E14 revoke coverage rqA (Alex)', 7, $q$select public.revoke_coverage(t_support.id('rqA'), t_sched.ver('rqA'))$q$), '0 0', 't06_compare E14 revoke coverage rqA (Alex): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E15 revoke coverage rqS (Sam)', 7, $q$select public.revoke_coverage(t_support.id('rqS'), t_sched.ver('rqS'))$q$), '0 0', 't06_compare E15 revoke coverage rqS (Sam): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E16 assign supervisor S1 -> des4 (Alex)', 12, $q$select count(*) from public.assign_session_supervisor(t_support.id('S1'), t_support.id('des4'), t_sched.rev(t_support.id('S1')))$q$), '0 0', 't06_compare E16 assign supervisor S1 -> des4 (Alex): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E17 assign supervisor S1 -> null', 12, $q$select count(*) from public.assign_session_supervisor(t_support.id('S1'), null, t_sched.rev(t_support.id('S1')))$q$), '0 0', 't06_compare E17 assign supervisor S1 -> null: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E18 archive S1', 7, $q$select public.archive_session(t_support.id('S1'))$q$), '0 0', 't06_compare E18 archive S1: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E19 class A reassigned to Dana (owner SQL)', null, $q$update public.classes set session_instructor_id=t_support.id('si_dana') where id=t_support.id('cA')$q$), '0 0', 't06_compare E19 class A reassigned to Dana (owner SQL): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E20 class C dropped via replace_classes', 7, $q$select count(*) from public.replace_classes(t_support.id('S1'), jsonb_build_array(jsonb_build_object('code','A','level','Swimmer 1','pool_id',t_support.id('pool_cedar'),'session_instructor_id',t_support.id('si_jo'),'start_time','10:00','end_time','10:30'),jsonb_build_object('code','B','level','Swimmer 1','pool_id',t_support.id('pool_cedar'),'session_instructor_id',t_support.id('si_jo'),'start_time','10:30','end_time','11:00')), t_sched.rev(t_support.id('S1')))$q$), '0 0', 't06_compare E20 class C dropped via replace_classes: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E21 roster removal of Jo (replace_session_instructors keeps Dana)', 7, $q$select count(*) from public.replace_session_instructors(t_support.id('S1'), jsonb_build_array(jsonb_build_object('id', t_support.id('si_dana'), 'display_name','Dana','position',0)), t_sched.rev(t_support.id('S1')))$q$), '0 0', 't06_compare E21 roster removal of Jo (replace_session_instructors keeps Dana): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E22 Casey designation: staff_roles.revoked_at owner SQL', null, $q$update public.staff_roles set revoked_at=now(), revoked_by_account_id=t_support.uid(1), revoke_reason='citywide_revocation' where id=t_support.id('des7')$q$), '0 0', 't06_compare E22 Casey designation: staff_roles.revoked_at owner SQL: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E23 shift cancelled owner SQL', null, $q$update public.shifts set cancelled_at=now(), cancelled_by_account_id=t_support.uid(1) where id=t_support.id('sh1')$q$), '0 0', 't06_compare E23 shift cancelled owner SQL: the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E25 Dana link removed (unlink Dana)', 7, $q$select public.unlink_session_instructor(t_support.id('S1'), t_support.id('si_dana'))$q$), '0 0', 't06_compare E25 Dana link removed (unlink Dana): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E27 retire Casey link (owner SQL)', null, $q$update public.staff_identity_links set retired_at = now(), retired_reason = 'employment_ended' where id = t_support.id('link7')$q$), '0 0', 't06_compare E27 retire Casey link (owner SQL): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E28 duty d_casey cancelled (owner SQL)', null, $q$update public.duties set cancelled_at = now() where id = t_support.id('d_casey')$q$), '0 0', 't06_compare E28 duty d_casey cancelled (owner SQL): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E29 duty d_jo cancelled (owner SQL)', null, $q$update public.duties set cancelled_at = now() where id = t_support.id('d_jo')$q$), '0 0', 't06_compare E29 duty d_jo cancelled (owner SQL): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E30 duty d_dana cancelled (owner SQL)', null, $q$update public.duties set cancelled_at = now() where id = t_support.id('d_dana')$q$), '0 0', 't06_compare E30 duty d_dana cancelled (owner SQL): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E32 Jo roster line made inactive (owner SQL)', null, $q$update public.session_instructors set active = false where id = t_support.id('si_jo')$q$), '0 0', 't06_compare E32 Jo roster line made inactive (owner SQL): the full pass finds nothing left to revoke (handoffs and roster keys)');
select t_support.eq(t_sl.event('E33 Casey staff record made inactive (owner SQL)', null, $q$update public.staff set active = false where id = t_support.id('staff7')$q$), '0 0', 't06_compare E33 Casey staff record made inactive (owner SQL): the full pass finds nothing left to revoke (handoffs and roster keys)');
-- designation expiry by time: nothing fires; the scheduled pass revokes, and a second full pass finds nothing
alter table public.staff_roles disable trigger user;
update public.staff_roles set effective_to = '2040-01-07 10:05:00-05' where id = t_support.id('des7');
alter table public.staff_roles enable trigger user;
select t_sl.advance(300);
select t_support.eq(t_sl.openset() like '%jo_casey%', true, 't06_compare_expiry (setup) the end date fired nothing: Casey''s handoffs read open');
select t_support.as_service();
select public.revoke_invalid_handoffs() > 0 as did_revoke \gset
select t_support.as_owner();
select t_support.check(:'did_revoke'::boolean, 't06_compare_expiry the scheduled pass revokes the handoffs of the expired designation');
select t_support.eq(app_private.revalidate_roster_keys('{}', '{}', true) || ' ' || app_private.revalidate_handoffs('{}', '{}', true), '0 0', 't06_compare_expiry and the pass leaves nothing further (the scheduled pass revoked the roster keys too)');
select t_support.eq((select count(*) from public.workspace_keys where account_id = t_support.uid(7) and kind = 'roster' and revoke_reason = 'authority_ended'), 1::bigint, 't06_compare_expiry Casey''s roster key was revoked by the scheduled pass');
select t_sl.advance(-300);

-- revival: a banned duty holder, then unbanned. The substitute's handoffs and roster key stay dead.
select t_sl.send('rv', 4, 5, array['cA']);
select t_sl.send('rv2', 9, 7, array['cA']);
select t_support.as_owner(); update auth.users set banned_until = '2041-01-01' where id = t_support.uid(7);
select t_support.eq(t_sl.claim_probe(5, 'rv'), '42501 not allowed', 't06_revival the duty holder (Casey) banned: the substitute''s (Alex) handoff is refused');
select t_support.eq((select revoke_reason from public.handoffs where id = t_support.id('h_rv')), 'coverage_cancelled', 't06_revival and it is revoked, not merely refused');
select t_support.eq((select revoke_reason from public.workspace_keys where account_id = t_support.uid(4) and kind = 'roster'), 'authority_ended', 't06_revival the substitute''s roster key is revoked too');
select t_support.as_owner(); update auth.users set banned_until = null where id = t_support.uid(7);
select t_support.eq(t_sl.claim_probe(5, 'rv'), '42501 not allowed', 't06_revival unbanning the duty holder does not revive the substitute''s handoff');
select t_support.as_owner(); update auth.users set banned_until = '2041-01-01' where id = t_support.uid(5);
select t_support.eq(t_sl.claim_probe(7, 'rv2'), '42501 not allowed', 't06_revival the duty holder (Jo) banned: the substitute''s (Sam) handoff is refused');
select t_support.eq((select revoke_reason from public.workspace_keys where account_id = t_support.uid(9) and kind = 'roster'), 'authority_ended', 't06_revival and the substitute''s roster key is revoked');
select t_support.as_owner(); update auth.users set banned_until = null where id = t_support.uid(5);
select t_support.eq(t_sl.claim_probe(7, 'rv2'), '42501 not allowed', 't06_revival unbanning Jo does not revive Sam''s handoff');
select t_support.eq((select count(*) from public.workspace_keys where account_id = t_support.uid(9) and kind = 'roster' and revoked_at is null), 0::bigint, 't06_revival nor Sam''s roster key');
rollback;

