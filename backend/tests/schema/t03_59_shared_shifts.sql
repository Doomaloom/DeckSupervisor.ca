\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(2));
select public.assign_session_supervisor(t_support.id('S3'), t_support.id('des4'), t_sched.rev(t_support.id('S3')));
insert into t_support.ids select 'pending', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
insert into t_support.ids select 'accepted', id from public.offer_coverage(t_support.id('d_kim'), t_support.uid(10));
select t_support.as_user(t_support.uid(10));
select public.accept_coverage(t_support.id('accepted'), 1);

select t_support.as_user(t_support.uid(7));
select t_support.eq(public.coverage_shift_actions(array[t_support.id('sh1')]), '[]'::jsonb,
  't03_shared_shift partial manager gets no counts or action');
select t_support.denies($$select public.cancel_shift(t_support.id('sh1'))$$, '42501',
  't03_shared_shift partial manager cannot cancel', 'not allowed');

select t_support.as_user(t_support.uid(2));
select t_support.eq(public.coverage_shift_actions(array[t_support.id('sh1')]),
  jsonb_build_array(jsonb_build_object('id', t_support.id('sh1'), 'can_cancel', true,
    'affected_sessions', 2, 'affected_requests', 2)), 't03_shared_shift manager sees full scope');
select public.cancel_shift(t_support.id('sh1'));
select t_support.eq(public.coverage_shift_actions(array[t_support.id('sh1')]), '[]'::jsonb,
  't03_shared_shift no action after cancellation');
select t_support.as_owner();
select t_support.eq(t_sched.st('pending') || '/' || t_sched.st('accepted'), 'revoked/revoked',
  't03_shared_shift both sessions lose coverage');
rollback;
