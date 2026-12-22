-- Requests needs the names of centres represented in the caller's active
-- schedules, not the class and instructor details needed for a CSV match.
create function public.my_request_assignment_centres(p_program uuid, p_centre uuid)
  returns jsonb language sql stable security invoker set search_path = ''
as $$
  with places as (
    -- Preserve the first occurrence in the match list. Separate centre IDs
    -- must survive even if their names happen to be identical.
    select distinct on (s.centre_id) s.centre_id, s.start_date, s.id
    from public.sessions s
    where s.program_id = p_program and (p_centre is null or s.centre_id = p_centre)
      and s.archived_at is null
      and (app_private.me_session_responsible(s.id) or app_private.me_manages(s.program_id, s.centre_id))
    order by s.centre_id, s.start_date desc, s.id
  )
  select jsonb_build_object(
    'account_id', auth.uid(),
    'centres', coalesce(jsonb_agg(jsonb_build_object(
      'centre_id', p.centre_id, 'centre_name', c.name
    ) order by p.start_date desc, p.id), '[]'::jsonb))
  from places p join public.centres c on c.id = p.centre_id
$$;

revoke all on function public.my_request_assignment_centres(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_request_assignment_centres(uuid,uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.my_request_assignment_centres(uuid,uuid)','authenticated','EXECUTE');
