-- Coverage offer details are visible to the parties before the affected schedule opens.
-- Keep the projection limited to the request's meetings and non-roster schedule metadata.
create function public.coverage_work(p_requests uuid[])
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'request_id', r.id,
    'meeting_id', m.id,
    'class', jsonb_build_object('id', c.id, 'session_id', c.session_id, 'code', c.code,
      'level', c.level, 'start_time', c.start_time, 'end_time', c.end_time),
    'session', jsonb_build_object('id', s.id, 'season', s.season, 'year', s.year,
      'weekday', s.weekday, 'start_date', s.start_date, 'end_date', s.end_date,
      'start_time', s.start_time, 'end_time', s.end_time)
  ) order by r.id, m.starts_at, m.id), '[]'::jsonb)
  from public.coverage_requests r
  join public.coverage_meetings cm on cm.request_id = r.id
  join public.meetings m on m.id = cm.meeting_id
  join public.classes c on c.id = m.class_id
  join public.sessions s on s.id = c.session_id
  where r.id = any (p_requests)
    and auth.uid() in (r.arranger_account_id, r.substitute_account_id)
    and app_private.me_usable()
    and (
      (r.status = 'pending' and app_private.clock() < r.expires_at)
      or (r.status = 'accepted' and r.ended_at is null and app_private.clock() < r.access_end)
    )
$$;

-- Current action availability for duties the caller may see. Mutations recheck it.
create function public.coverage_duty_actions(p_duties uuid[])
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  with caller as (select auth.uid() as id, app_private.clock() as at)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'can_manage', app_private.can_manage_duty(caller.id, d.id, caller.at),
    'can_offer', d.cancelled_at is null and sh.cancelled_at is null and caller.at < sh.ends_at
      and (app_private.can_manage_duty(caller.id, d.id, caller.at)
        or (caller.at < sh.starts_at
          and coalesce(app_private.duty_holder(d.id, caller.at) = caller.id, false)))
  )), '[]'::jsonb)
  from public.duties d
  join public.shifts sh on sh.id = d.shift_id
  cross join caller
  where d.id = any (p_duties) and app_private.can_see_duty(caller.id, d.id, caller.at)
$$;

revoke all on function public.coverage_work(uuid[]), public.coverage_duty_actions(uuid[]) from public, anon, service_role;
grant execute on function public.coverage_work(uuid[]), public.coverage_duty_actions(uuid[]) to authenticated;

-- Extend the existing seal in place so new migrations preserve every earlier grant entry.
do $$
declare
  definition text := pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
  marker constant text := 'expected_fn_grants(object, grantee, privilege) as (' || chr(10) || '    values';
begin
  if strpos(definition, marker) = 0 then
    raise exception 'cannot locate the coverage RPC grant allow-list';
  end if;
  execute replace(definition, marker, marker ||
    $grants$
      ('public.coverage_work', 'authenticated', 'EXECUTE'),
      ('public.coverage_duty_actions', 'authenticated', 'EXECUTE'),$grants$);
end
$$;
