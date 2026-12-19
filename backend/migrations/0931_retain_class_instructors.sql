create or replace function public.replace_classes(p_session uuid, p_classes jsonb, p_expected_revision integer) returns setof public.classes
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.sessions;
  v_el jsonb;
  v_codes text[] := '{}';
  v_code text;
  v_moved uuid[];
  v_request uuid;
  v_duty record;
begin
  select * into v_row from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_row.revision is distinct from p_expected_revision then
    raise exception 'the session changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
  end if;
  if jsonb_typeof(p_classes) is distinct from 'array' or jsonb_array_length(p_classes) > 200 then
    raise exception 'classes must be a list of at most 200 entries' using errcode = '22023';
  end if;
  -- Class IDs survive reassignment. Serialize with cancellation (shift first),
  -- then with offers and acceptance (duty before request).
  select array_agg(c.id) into v_moved
    from public.classes c join jsonb_array_elements(p_classes) e on c.code = e.value ->> 'code'
    where c.session_id = p_session and c.session_instructor_id <> (e.value ->> 'session_instructor_id')::uuid;
  if v_moved is not null then
    perform 1 from public.shifts sh
      where exists (select from public.meetings m where m.shift_id = sh.id and m.class_id = any(v_moved))
      order by sh.starts_at, sh.id for update;
    perform 1 from public.duties d
      where d.role_code = 'instructor' and exists (
        select from public.meetings m join public.session_instructors si on si.id = d.session_instructor_id
        where m.shift_id = d.shift_id and m.class_id = any(v_moved) and si.session_id = p_session)
      order by d.id for update;
  end if;

  for v_el in select e.value from jsonb_array_elements(p_classes) e loop
    if jsonb_typeof(v_el) <> 'object' or exists (
         select 1 from jsonb_object_keys(v_el) k
         where k <> all (array['code','level','pool_id','session_instructor_id','start_time','end_time']))
       or jsonb_typeof(v_el -> 'code') is distinct from 'string'
       or jsonb_typeof(v_el -> 'level') is distinct from 'string' then
      raise exception 'invalid class entry' using errcode = '22023';
    end if;
    v_code := v_el ->> 'code';
    if v_code = any (v_codes) then
      raise exception 'duplicate class code' using errcode = '22023';
    end if;
    -- Roster removal leaves active classes in place. A full schedule save can
    -- retain that assignment, but cannot create, restore or move one onto it.
    if not exists (
      select 1 from public.session_instructors si
      where si.id = (v_el ->> 'session_instructor_id')::uuid and si.session_id = p_session
        and (si.active or exists (
          select 1 from public.classes c
          where c.session_id = p_session and c.code = v_code
            and c.active and c.session_instructor_id = si.id
        ))
    ) then
      raise exception 'unknown schedule entry' using errcode = '22023';
    end if;
    insert into public.classes (session_id, program_id, centre_id, code, level, pool_id, session_instructor_id, start_time, end_time)
      values (p_session, v_row.program_id, v_row.centre_id, v_code, v_el ->> 'level', (v_el ->> 'pool_id')::uuid,
        (v_el ->> 'session_instructor_id')::uuid, (v_el ->> 'start_time')::time, (v_el ->> 'end_time')::time)
      on conflict (session_id, code) do update
        set level = excluded.level, pool_id = excluded.pool_id, session_instructor_id = excluded.session_instructor_id,
            start_time = excluded.start_time, end_time = excluded.end_time, active = true;
    v_codes := v_codes || v_code;
  end loop;
  update public.classes set active = false where session_id = p_session and active and code <> all (v_codes);
  if v_moved is not null then
    -- End the entire request, including any other meetings in that request.
    for v_request in
      select r.id from public.coverage_requests r join public.duties d on d.id = r.duty_id
        where d.role_code = 'instructor' and r.status in ('pending', 'accepted')
          and exists (
            select from public.coverage_meetings cm join public.meetings m on m.id = cm.meeting_id
            where cm.request_id = r.id and m.class_id = any(v_moved))
        order by r.id for update of r
    loop
      perform app_private.end_coverage_request(v_request, 'revoked', 'revoked', v_uid, 'manager', 'coverage_revoked');
    end loop;
    for v_duty in
      insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id)
        select distinct m.shift_id, 'instructor', c.session_instructor_id, v_uid
        from public.meetings m join public.classes c on c.id = m.class_id
        join public.shifts sh on sh.id = m.shift_id
        where c.id = any(v_moved) and sh.cancelled_at is null and sh.ends_at > app_private.clock()
        on conflict (shift_id, session_instructor_id)
          where session_instructor_id is not null and cancelled_at is null do nothing
        returning id, shift_id
    loop
      perform app_private.write_audit(v_uid, 'duty_created', 'duty', v_duty.id,
        jsonb_build_object('program_id', v_row.program_id, 'centre_id', v_row.centre_id,
          'shift_id', v_duty.shift_id, 'duty_id', v_duty.id, 'session_id', p_session), 'allowed');
    end loop;
  end if;

  update public.sessions set updated_at = updated_at where id = p_session;
  return query select c.* from public.classes c where c.session_id = p_session order by c.code;
end
$$;
