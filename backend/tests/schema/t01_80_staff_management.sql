\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.list_appointments()$$,'42501','Instructor has no management read');
select t_support.denies($$select public.staff_lists(t_support.id('staff4'),'[]')$$,'42501','Instructor cannot clear lists');
select t_support.as_user(t_support.uid(2));
select public.designate_supervisor(t_support.id('staff4'), t_support.id('swimming'), t_support.id('scope2'), true);
select t_support.eq(public.list_appointments() #>> '{supervisors,0,canRevoke}', 'true', 'appointing programmer can revoke');
select public.staff_lists(t_support.id('staff4'),jsonb_build_array(jsonb_build_object('centreId',t_support.id('cedar'))));
select t_support.denies($$select public.staff_lists(t_support.id('staff4'),jsonb_build_array(jsonb_build_object('centreId',t_support.id('maple'))))$$,'42501','outside scope rejected');
select t_support.eq(jsonb_array_length(public.staff_lists(t_support.id('staff4'))),1,'failure rolls back removal');
select t_support.as_user(t_support.uid(3));
select t_support.eq(jsonb_array_length(public.list_appointments()->'supervisors'),0,'unrelated supervisor hidden');
select t_support.eq(jsonb_array_length(public.staff_lists(t_support.id('staff4'),'[]')),0,'outside scope hidden');
select t_support.as_user(t_support.uid(4));
select t_support.eq(jsonb_array_length(public.staff_lists(t_support.id('staff4'))),1,'staff sees own preserved list');
select t_support.as_user(t_support.uid(1));
select t_support.eq(jsonb_array_length(public.list_appointments()->'programmers'),2,'admin sees both programmers');
select public.add_management_scope(t_support.id('prog3'),t_support.id('cedar'),null);
select t_support.as_user(t_support.uid(3));
select t_support.eq(public.list_appointments() #>> '{supervisors,0,canRevoke}', 'false','same place programmer can see but cannot revoke');
rollback;

-- Both kinds of scope expire at the exclusive end of their window.
begin;
select t_support.world();
insert into public.families (name) values ('North');
insert into t_support.ids select 'north', id from public.families where name = 'North';
select t_support.as_user(t_support.uid(1));
insert into t_support.ids values
  ('old_c', public.add_management_scope(t_support.id('prog2'), t_support.id('maple'), null, now() + interval '1 hour')),
  ('old_f', public.add_management_scope(t_support.id('prog3'), null, t_support.id('north'), now() + interval '1 hour'));
select t_support.as_owner();
update app_private.clock_offset set offset_seconds = 3600;
select t_support.check(not app_private.manages(t_support.uid(2), t_support.id('swimming'), t_support.id('maple')), 'centre expired');
select t_support.check(not app_private.manages_family(t_support.uid(3), t_support.id('swimming'), t_support.id('north')), 'family expired');
select t_support.as_user(t_support.uid(1));
insert into t_support.ids values
  ('new_c', public.add_management_scope(t_support.id('prog2'), t_support.id('maple'), null)),
  ('new_f', public.add_management_scope(t_support.id('prog3'), null, t_support.id('north')));
select t_support.check(t_support.id('new_c') <> t_support.id('old_c') and t_support.id('new_f') <> t_support.id('old_f'), 'renewals create new scopes');
select t_support.eq(public.add_management_scope(t_support.id('prog2'), t_support.id('maple'), null), t_support.id('new_c'), 'centre retry is idempotent');
select t_support.eq(public.add_management_scope(t_support.id('prog3'), null, t_support.id('north')), t_support.id('new_f'), 'family retry is idempotent');
select t_support.eq((select count(*) from jsonb_array_elements(public.list_appointments()->'programmers') p,
  jsonb_array_elements(p->'scopes') s where s->>'centreId' = t_support.id('maple')::text and p->>'id' = t_support.id('prog2')::text),
  1::bigint, 'one renewed centre visible');
select t_support.eq((select count(*) from jsonb_array_elements(public.list_appointments()->'programmers') p,
  jsonb_array_elements(p->'scopes') s where s->>'familyId' = t_support.id('north')::text),
  1::bigint, 'one renewed family visible');
select t_support.as_owner();
select t_support.check(app_private.manages(t_support.uid(2), t_support.id('swimming'), t_support.id('maple')), 'centre restored');
select t_support.check(app_private.manages_family(t_support.uid(3), t_support.id('swimming'), t_support.id('north')), 'family restored');
select t_support.eq((select count(distinct subject_id) from public.audit_events where action = 'scope_ended'
  and subject_id in (t_support.id('old_c'), t_support.id('old_f'))), 2::bigint, 'expired scopes audited');
rollback;
