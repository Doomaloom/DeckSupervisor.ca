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
  v_outside text;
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
    -- Validate even existing meetings. A retry repairs missing rows but
    -- must never hide an invalid schedule behind ON CONFLICT.
    select c.code into v_outside
      from public.classes c join public.session_instructors si on si.id = c.session_instructor_id
      where c.session_id = p_session and c.active and si.active and (
        (v_date + c.start_time) at time zone v_zone < v_shift.starts_at or
        (v_date + c.end_time) at time zone v_zone > v_shift.ends_at)
      order by c.code limit 1;
    if found then
      raise exception 'class % lies outside the session times', v_outside using errcode = '22023';
    end if;
    -- Skip already materialised rows before invoking per-row insert triggers.
    insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
      select c.id, v_s.program_id, v_s.centre_id, v_shift.id, v_date,
             (v_date + c.start_time) at time zone v_zone, (v_date + c.end_time) at time zone v_zone
      from public.classes c join public.session_instructors si on si.id = c.session_instructor_id
      where c.session_id = p_session and c.active and si.active
        and not exists (select 1 from public.meetings m where m.class_id = c.id and m.lesson_date = v_date)
      order by c.code
      on conflict (class_id, lesson_date) do nothing;
    insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id)
      select distinct v_shift.id, 'instructor', si.id, v_uid
      from public.classes c join public.session_instructors si on si.id = c.session_instructor_id
      where c.session_id = p_session and c.active and si.active
        and not exists (select 1 from public.duties d where d.shift_id = v_shift.id
                        and d.session_instructor_id = si.id and d.cancelled_at is null)
      order by si.id
      on conflict (shift_id, session_instructor_id)
        where session_instructor_id is not null and cancelled_at is null do nothing;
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
