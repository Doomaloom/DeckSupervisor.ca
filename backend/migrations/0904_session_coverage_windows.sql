-- Expose only the signed-in caller's currently effective coverage windows by session and duty role.
-- A live holder and an unchanged supervisor designation are required by coverage_in_force.
create function public.my_session_coverage_windows()
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  with caller as (
    select auth.uid() as id, app_private.clock() as at
  ), windows as (
    select c.session_id,
           max(r.access_end) filter (where d.role_code = 'supervisor') as supervisor_end,
           max(r.access_end) filter (where d.role_code = 'instructor') as instructor_end
    from caller
    join public.coverage_requests r on r.substitute_account_id = caller.id
    join public.coverage_meetings cm on cm.request_id = r.id and cm.holds
    join public.duties d on d.id = r.duty_id and d.cancelled_at is null
    join public.shifts sh on sh.id = d.shift_id and sh.cancelled_at is null
    join public.meetings m on m.id = cm.meeting_id
    join public.classes c on c.id = m.class_id
    join public.sessions s on s.id = c.session_id
    where r.status = 'accepted' and r.ended_at is null
      and caller.at >= r.access_start and caller.at < r.access_end
      -- Another duty could also cover this meeting. Check this request's holder or manager offer.
      and (d.role_code <> 'supervisor' or d.designation_id = s.supervisor_designation_id)
      and (app_private.duty_holder(d.id, caller.at) is not null
           or exists (select 1 from public.coverage_events ev
                      where ev.request_id = r.id and ev.actor_capacity = 'manager'
                        and ev.action in ('offered', 'replacement_offered')))
      and app_private.coverage_in_force(caller.id, cm.meeting_id, d.role_code, caller.at)
    group by c.session_id
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'session_id', session_id, 'supervisorWindowEnd', supervisor_end, 'instructorWindowEnd', instructor_end
  )) order by session_id), '[]'::jsonb)
  from windows
$$;

revoke all on function public.my_session_coverage_windows() from public, anon, service_role;
grant execute on function public.my_session_coverage_windows() to authenticated;

do $$
declare
  definition text := pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
  marker constant text := 'expected_fn_grants(object, grantee, privilege) as (' || chr(10) || '    values';
begin
  if strpos(definition, marker) = 0 then
    raise exception 'cannot locate the session coverage window grant allow-list';
  end if;
  execute replace(definition, marker, marker ||
    $grants$
      ('public.my_session_coverage_windows', 'authenticated', 'EXECUTE'),$grants$);
end
$$;
