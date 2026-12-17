-- Roster and class replacement share a single optimistic session revision.
drop function public.replace_classes(uuid, jsonb);

create function public.replace_classes(p_session uuid, p_classes jsonb, p_expected_revision integer) returns setof public.classes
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
    if not exists (select 1 from public.session_instructors si
                   where si.id = (v_el ->> 'session_instructor_id')::uuid and si.session_id = p_session and si.active) then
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

revoke all on function public.replace_classes(uuid,jsonb,integer) from public, anon, authenticated, service_role;
grant execute on function public.replace_classes(uuid,jsonb,integer) to authenticated;
update app_private.expected_fn_grants set object = 'public.replace_classes(uuid,jsonb,integer)'
  where object = 'public.replace_classes(uuid,jsonb)' and grantee = 'authenticated';

create or replace function app_private.coverage_in_force(p_account uuid, p_meeting uuid, p_role text, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.coverage_meetings cm
    join public.coverage_requests r on r.id = cm.request_id
    join public.duties d on d.id = r.duty_id
    join public.shifts sh on sh.id = d.shift_id
    join public.meetings mt on mt.id = cm.meeting_id
    join public.classes cl on cl.id = mt.class_id
    join public.sessions se on se.id = cl.session_id
    where cm.meeting_id = p_meeting and cm.holds
      and (d.role_code <> 'instructor' or cl.session_instructor_id = d.session_instructor_id)
      and cl.active and se.archived_at is null
      -- a LIVE holder: when the duty has no holder at p_at (designation ended, arranger banned or
      -- unconfirmed, entry unlinked) the substitute's access ends too, unless a manager offered the
      -- coverage (the way a vacant duty is covered). The request row may still read 'accepted'; only
      -- this predicate is authoritative.
      and (app_private.duty_holder(d.id, p_at) is not null
           or exists (select 1 from public.coverage_events ev
                      where ev.request_id = r.id and ev.actor_capacity = 'manager'
                        and ev.action in ('offered', 'replacement_offered')))
      and (d.role_code <> 'supervisor' or se.supervisor_designation_id = d.designation_id)
      and r.substitute_account_id = p_account and r.status = 'accepted' and r.ended_at is null
      and r.access_start <= coalesce(p_at, app_private.clock())
      and coalesce(p_at, app_private.clock()) < r.access_end
      and d.cancelled_at is null and sh.cancelled_at is null
      and (p_role is null or d.role_code = p_role)
      and (d.role_code <> 'supervisor'
           or app_private.is_designated_supervisor(p_account, sh.program_id, p_at) is not null))
    and app_private.account_confirmed(p_account)
$$;

create or replace function public.accept_coverage(p_request uuid, p_expected_version integer)
  returns public.coverage_requests
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := app_private.clock();
  v_duty_id uuid;
  v_req public.coverage_requests;
  v_duty public.duties;
  v_shift public.shifts;
  v_window tstzrange;
begin
  select r.duty_id into v_duty_id from public.coverage_requests r where r.id = p_request;
  if v_duty_id is not null then
    perform 1 from public.duties d where d.id = v_duty_id for update;
  end if;
  select * into v_req from public.coverage_requests r where r.id = p_request for update;
  if v_uid is null or not found or v_req.substitute_account_id <> v_uid or not app_private.me_usable() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_req.version <> p_expected_version then
    raise exception 'the request changed; reload it (version % is stale)', p_expected_version using errcode = '40001';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'the request is not pending' using errcode = '55000';
  end if;
  if v_now >= v_req.expires_at or v_now >= v_req.shift_ends_at + interval '30 minutes' then
    raise exception 'the offer has expired' using errcode = '55000';
  end if;
  select * into v_duty from public.duties d where d.id = v_req.duty_id;
  select * into v_shift from public.shifts sh where sh.id = v_duty.shift_id;
  if v_duty.cancelled_at is not null or v_shift.cancelled_at is not null then
    raise exception 'the work was cancelled' using errcode = '55000';
  end if;
  if v_duty.role_code = 'instructor' and exists (
    select from public.coverage_meetings cm join public.meetings m on m.id = cm.meeting_id
    join public.classes c on c.id = m.class_id
    where cm.request_id = p_request and c.session_instructor_id <> v_duty.session_instructor_id) then
    raise exception 'the class was reassigned' using errcode = '55000';
  end if;
  if not exists (select 1 from public.coverage_events e
                 where e.request_id = p_request and e.actor_capacity = 'manager' and e.action in ('offered', 'replacement_offered'))
     and app_private.duty_holder(v_req.duty_id, v_now) is distinct from v_req.arranger_account_id then
    raise exception 'the arranger no longer holds this duty' using errcode = '55000';
  end if;
  if not app_private.account_confirmed(v_uid)
     or (v_duty.role_code = 'supervisor'
         and app_private.is_designated_supervisor(v_uid, v_shift.program_id, v_now) is null) then
    raise exception 'you are not eligible for this work' using errcode = '55000';
  end if;
  if v_req.replaces_id is not null then
    -- the coverage being replaced must still stand at this moment (a revoke, cancel or an earlier
    -- replacement in between makes this offer void)
    perform 1 from public.coverage_requests o where o.id = v_req.replaces_id for update;
    if not exists (select 1 from public.coverage_requests o
                   where o.id = v_req.replaces_id and o.status = 'accepted' and o.ended_at is null) then
      raise exception 'the coverage this offer replaces is no longer in force' using errcode = '55000';
    end if;
    perform app_private.end_coverage_request(v_req.replaces_id, 'replaced', 'replaced', v_uid, 'system', null);
  end if;
  v_window := app_private.coverage_window(v_req.shift_starts_at, v_req.shift_ends_at, v_now);
  update public.coverage_requests
    set status = 'accepted', version = version + 1, accepted_at = v_now,
        access_start = lower(v_window), access_end = upper(v_window)
    where id = p_request returning * into v_req;
  begin
    update public.coverage_meetings set holds = true where request_id = p_request;
  exception when unique_violation then
    raise exception 'overlapping coverage: another accepted request holds this work' using errcode = '23P01';
  end;
  insert into public.coverage_events (request_id, version, action, actor_account_id, actor_capacity, at)
    values (p_request, v_req.version, 'accepted', v_uid, 'substitute', v_now);
  perform app_private.write_audit(v_uid, 'coverage_accepted', 'coverage_request', p_request,
    jsonb_build_object('program_id', v_shift.program_id, 'centre_id', v_shift.centre_id, 'shift_id', v_shift.id,
      'duty_id', v_req.duty_id, 'request_id', p_request), 'allowed');
  return v_req;
end
$$;
