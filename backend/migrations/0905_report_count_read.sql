-- Session count reads require live supervisor or manager authority, including for empty sets.
create function public.read_report_card_counts(p_session uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_revision integer; v_counts jsonb;
begin
  if v_uid is null or not (app_private.can_manage_session(v_uid, p_session, app_private.clock())
      or app_private.can_open_supervisor(v_uid, p_session, app_private.clock())) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select coalesce((select revision from public.report_card_count_sets where session_id = p_session), 0),
    coalesce((select jsonb_agg(jsonb_build_object('sessionInstructorId', session_instructor_id, 'count', card_count)
      order by session_instructor_id) from public.report_card_counts where session_id = p_session), '[]'::jsonb)
    into v_revision, v_counts;
  return jsonb_build_object('revision', coalesce(v_revision, 0), 'counts', v_counts);
end $$;
revoke all on function public.read_report_card_counts(uuid) from public, anon, service_role;
grant execute on function public.read_report_card_counts(uuid) to authenticated;

-- Materialize only classes the current caller may open. The session advisory lock is
-- shared with result_apply and the registry writer, preventing half-built snapshots.
create function public.prepare_result_registry(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_at timestamptz; c record; v_source text; v_dates jsonb;
begin
  if v_uid is null or p_session is null then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session::text, 0));
  perform 1 from public.sessions where id = p_session and archived_at is null for share;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  perform app_private.result_lock_chain(p_session,
    array(select id from public.classes where session_id = p_session order by id), array[v_uid]);
  v_at := app_private.clock();
  if not app_private.result_supervisor(v_uid, p_session, v_at) and not exists (
    select 1 from public.classes cl where cl.session_id = p_session and cl.active
      and app_private.result_class_access(p_session, cl.id, v_uid, v_at)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.result_datasets(session_id,dataset_id) values (p_session,'decksupervisor:' || p_session::text)
    on conflict (session_id) do nothing;
  for c in select cl.* from public.classes cl where cl.session_id = p_session and cl.active
    and app_private.result_class_access(p_session, cl.id, v_uid, v_at) order by cl.id loop
    select jsonb_agg(m.lesson_date::text order by m.lesson_date) into v_dates
      from public.meetings m where m.class_id = c.id;
    if v_dates is null then continue; end if;
    select source_id into v_source from public.result_courses where session_id = p_session and class_id = c.id;
    if v_source is null then
      v_source := 'session:' || p_session::text || ':course:c' || translate(md5(c.id::text),'0123456789','ghijklmnop');
    end if;
    insert into public.result_courses(session_id,source_id,class_id,instructor_id,lesson_dates)
      values(p_session,v_source,c.id,c.session_instructor_id,v_dates)
      on conflict (session_id,source_id) do update set instructor_id = excluded.instructor_id, lesson_dates = excluded.lesson_dates;
    insert into public.result_enrollments(session_id,course_id,source_id,enrollment_id,active)
      select p_session,v_source,e.id::text,e.id,e.active from public.enrolments e
      where e.session_id = p_session and e.class_id = c.id
      on conflict (session_id,enrollment_id) do update set active = excluded.active;
    insert into public.result_aliases(session_id,enrollment_id,match_key)
      select p_session,a.enrolment_id,a.match_key from public.enrolment_aliases a
      where a.session_id = p_session and a.class_id = c.id
      on conflict do nothing;
  end loop;
end $$;
revoke all on function public.prepare_result_registry(uuid) from public, anon, service_role;
grant execute on function public.prepare_result_registry(uuid) to authenticated;

do $$
declare definition text := pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
 marker constant text := 'expected_fn_grants(object, grantee, privilege) as (' || chr(10) || '    values';
begin
 if strpos(definition, marker) = 0 then raise exception 'cannot locate grant allow-list'; end if;
 execute replace(definition, marker, marker || $grants$
      ('public.read_report_card_counts', 'authenticated', 'EXECUTE'),
      ('public.prepare_result_registry', 'authenticated', 'EXECUTE'),$grants$);
end $$;
