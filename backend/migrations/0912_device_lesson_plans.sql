-- A session-wide snapshot is restricted to the current supervisor duty, including
-- accepted supervisor coverage. Direct instructors cannot enumerate other classes.
create function public.device_lesson_plans(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_session is null
     or not app_private.can_open_supervisor(auth.uid(), p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object('plans', coalesce((
    select jsonb_agg(jsonb_build_object(
      'session_id', p.session_id, 'class_id', p.class_id, 'week', p.week,
      'rows', p.rows, 'curriculum_level', p.curriculum_level, 'updated_at', p.updated_at,
      'code', c.code, 'level', c.level, 'instructor', si.display_name
    ) order by p.class_id, p.week)
    from public.lesson_plans p
    join public.classes c on c.id = p.class_id and c.session_id = p.session_id and c.active
    join public.session_instructors si on si.id = c.session_instructor_id and si.session_id = c.session_id and si.active
    where p.session_id = p_session
      and (app_private.session_responsible(auth.uid(), p_session, app_private.clock())
           or exists (select 1 from public.meetings m
                      where m.class_id = p.class_id and m.lesson_date = p.week
                        and app_private.coverage_in_force(auth.uid(), m.id, 'supervisor', app_private.clock())))
  ), '[]'::jsonb));
end $$;
revoke all on function public.device_lesson_plans(uuid) from public, anon, authenticated, service_role;
grant execute on function public.device_lesson_plans(uuid) to authenticated;

do $$
declare definition text := pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
  marker constant text := 'expected_fn_grants(object, grantee, privilege) as (' || chr(10) || '    values';
begin
  if strpos(definition, marker) = 0 then raise exception 'cannot locate grant allow-list'; end if;
  execute replace(definition, marker, marker || $grants$
      ('public.device_lesson_plans', 'authenticated', 'EXECUTE'),$grants$);
end $$;
