-- Read only the selected managed session. Invoker rights preserve the group
-- policies for both the responsible supervisor and an owner with live coverage.
-- The ordinary roster editor continues to retrieve only its caller's groups.
create function public.my_swimming_review_groups(p_session uuid) returns jsonb
language sql stable strict security invoker set search_path = ''
as $$
  select jsonb_build_object('account_id',auth.uid(),'groups',coalesce(jsonb_agg(
    jsonb_build_object(
      'id',g.id,'session_id',g.session_id,'label',g.label,'weekday',g.weekday,
      'session_instructor_id',g.session_instructor_id,'revision',g.revision,
      'class_ids',array(select c.class_id from public.custom_roster_group_classes c
        where c.session_id=p_session and c.group_id=g.id order by c.class_id),
      'enrolment_ids',array(select m.enrolment_id from public.custom_roster_members m
        where m.session_id=p_session and m.group_id=g.id order by m.enrolment_id)
    ) order by g.created_at,g.id),'[]'::jsonb))
  from public.sessions s join public.custom_roster_groups g on g.session_id=s.id
  where s.id=p_session and s.archived_at is null
    and s.program_id='00000000-0000-0000-0000-000000005001'
    and app_private.me_manages(s.program_id,s.centre_id)
    and (g.weekday is null or g.weekday=s.weekday)
$$;
revoke all on function public.my_swimming_review_groups(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_swimming_review_groups(uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.my_swimming_review_groups(uuid)','authenticated','EXECUTE');
