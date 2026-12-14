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
