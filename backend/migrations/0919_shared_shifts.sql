-- Never silently merge separate duty, coverage and audit histories.
do $$
begin
  if exists (select 1 from public.shifts
             group by centre_id, program_id, starts_at, ends_at having count(*) > 1) then
    raise exception 'Reconcile duplicate shifts before migration 0919' using errcode = '23505';
  end if;
end
$$;

create unique index shifts_scope_interval on public.shifts (centre_id, program_id, starts_at, ends_at);

-- Missing rows mean no cancellation authority. Count the same pending and
-- accepted requests that cancel_shift revokes, including supervisor duties.
create function public.coverage_shift_actions(p_shifts uuid[])
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', sh.id,
    'can_cancel', true,
    'affected_sessions', (select count(distinct c.session_id)
      from public.meetings m join public.classes c on c.id = m.class_id
      where m.shift_id = sh.id),
    'affected_requests', (select count(*)
      from public.duties d join public.coverage_requests r on r.duty_id = d.id
      where d.shift_id = sh.id and r.status in ('pending', 'accepted'))
  )), '[]'::jsonb)
  from public.shifts sh
  where sh.id = any(p_shifts) and sh.cancelled_at is null
    and app_private.can_manage_shift(auth.uid(), sh.id, app_private.clock())
$$;

revoke all on function public.coverage_shift_actions(uuid[]) from public, anon, service_role;
grant execute on function public.coverage_shift_actions(uuid[]) to authenticated;
insert into app_private.expected_fn_grants (object, grantee, privilege)
values ('public.coverage_shift_actions(uuid[])', 'authenticated', 'EXECUTE');

-- p_dates: local calendar days in the centre's zone, each the session's weekday and inside its dates.
-- Instants come from the local time of day in the centre's zone ("(date + time) at time zone"), never
-- from adding 24 hours, so a spring-forward or fall-back day is exact. Idempotent: a shift that
-- exists for the same centre, program and instants is reused (a cancelled one stays cancelled and is
-- skipped); meetings and duties never duplicate. Returns the number of shifts created.
create or replace function public.materialise_shifts(p_session uuid, p_dates date[]) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_zone text;
  v_date date;
  v_start timestamptz;
  v_end timestamptz;
  v_shift public.shifts;
  v_created integer := 0;
  v_class record;
  v_m_start timestamptz;
  v_m_end timestamptz;
begin
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_dates is null or cardinality(p_dates) = 0 then
    return 0;
  end if;
  if cardinality(p_dates) > 120 then
    raise exception 'at most 120 dates at a time' using errcode = '22023';
  end if;
  select c.time_zone into v_zone from public.centres c where c.id = v_s.centre_id;
  for v_date in select distinct d from unnest(p_dates) d where d is not null order by d loop
    if extract(isodow from v_date)::integer <> v_s.weekday or v_date < v_s.start_date or v_date > v_s.end_date then
      raise exception 'the date is not a lesson date of the session' using errcode = '22023';
    end if;
    v_start := (v_date + v_s.start_time) at time zone v_zone;
    v_end := (v_date + v_s.end_time) at time zone v_zone;
    insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id)
      values (v_s.centre_id, v_s.program_id, v_start, v_end, v_uid)
      on conflict (centre_id, program_id, starts_at, ends_at) do nothing
      returning * into v_shift;
    if found then
      v_created := v_created + 1;
    else
      -- A concurrent winner may only become visible in this next statement.
      select * into strict v_shift from public.shifts sh
        where sh.centre_id = v_s.centre_id and sh.program_id = v_s.program_id
          and sh.starts_at = v_start and sh.ends_at = v_end for update;
      continue when v_shift.cancelled_at is not null;
    end if;
    for v_class in
      select c.* from public.classes c join public.session_instructors si on si.id = c.session_instructor_id
      where c.session_id = p_session and c.active and si.active order by c.code
    loop
      v_m_start := (v_date + v_class.start_time) at time zone v_zone;
      v_m_end := (v_date + v_class.end_time) at time zone v_zone;
      if v_m_start < v_shift.starts_at or v_m_end > v_shift.ends_at then
        raise exception 'class % lies outside the session times', v_class.code using errcode = '22023';
      end if;
      insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
        values (v_class.id, v_s.program_id, v_s.centre_id, v_shift.id, v_date, v_m_start, v_m_end)
        on conflict (class_id, lesson_date) do nothing;
      insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id)
        values (v_shift.id, 'instructor', v_class.session_instructor_id, v_uid)
        on conflict (shift_id, session_instructor_id)
          where session_instructor_id is not null and cancelled_at is null do nothing;
    end loop;
    if v_s.supervisor_designation_id is not null then
      insert into public.duties (shift_id, role_code, designation_id, created_by_account_id)
        values (v_shift.id, 'supervisor', v_s.supervisor_designation_id, v_uid)
        on conflict (shift_id, designation_id)
          where designation_id is not null and cancelled_at is null do nothing;
    end if;
  end loop;
  return v_created;
end
$$;
