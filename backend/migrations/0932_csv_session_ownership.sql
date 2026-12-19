-- Only the CSV RPC supplies the authenticated creator as owner. Existing sessions
-- and ordinary create_session calls retain their designation/oversight rules.
alter table public.sessions
  add column csv_owner_account_id uuid references public.profiles(id) on delete restrict,
  add constraint sessions_csv_owner_scope check (csv_owner_account_id is null or (
    csv_owner_account_id = created_by_account_id and supervisor_designation_id is null
    and program_id = '00000000-0000-0000-0000-000000005001'));

create or replace function app_private.sessions_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_designation uuid;
begin
  if tg_op = 'INSERT' then
    if not app_private.account_confirmed(new.created_by_account_id)
       or not exists (select 1 from public.centres c where c.id = new.centre_id and c.active) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if new.csv_owner_account_id is not null then
      if new.csv_owner_account_id is distinct from auth.uid()
         or app_private.is_designated_supervisor(new.created_by_account_id, new.program_id) is not null then
        raise exception 'not allowed' using errcode = '42501';
      end if;
    elsif app_private.manages(new.created_by_account_id, new.program_id, new.centre_id) then
      new.supervisor_designation_id := null;
    else
      v_designation := app_private.is_designated_supervisor(new.created_by_account_id, new.program_id);
      if v_designation is null then
        raise exception 'not allowed' using errcode = '42501';
      end if;
      new.supervisor_designation_id := v_designation;
    end if;
  else
    if new.id is distinct from old.id or new.program_id is distinct from old.program_id
       or new.created_by_account_id is distinct from old.created_by_account_id
       or new.csv_owner_account_id is distinct from old.csv_owner_account_id
       or new.created_at is distinct from old.created_at then
      raise exception 'identity columns of a session never change' using errcode = '42501';
    end if;
    -- A handover is permanent, even if the designation is later removed.
    if new.supervisor_designation_id is not null then
      new.csv_owner_account_id := null;
    end if;
  end if;
  if new.supervisor_designation_id is not null
     and (tg_op = 'INSERT' or new.supervisor_designation_id is distinct from old.supervisor_designation_id) then
    if not exists (
        select 1 from public.staff_roles r
        where r.id = new.supervisor_designation_id and r.role_code = 'supervisor'
          and r.program_id = new.program_id) then
      raise exception 'the designation does not belong to the program of the session' using errcode = '22023';
    end if;
  end if;
  return new;
end
$$;

create or replace function app_private.session_responsible(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sessions s
    where s.id = p_session and (
      (s.supervisor_designation_id is not null
       and s.supervisor_designation_id = app_private.is_designated_supervisor(p_account, s.program_id, p_at))
      or (s.csv_owner_account_id = p_account and app_private.account_confirmed(p_account))))
$$;

-- Centre-wide request assignments still require a designated supervisor
-- or the separate management policy, even where CSV lessons use the same shift.
create or replace function app_private.responsible_at(p_account uuid, p_program uuid, p_centre uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sessions s
    where s.program_id = p_program and s.centre_id = p_centre
      and s.supervisor_designation_id is not null
      and app_private.session_responsible(p_account, s.id, p_at))
$$;

-- Cancellation persists for the entire facility slot, including sessions that
-- materialise later. Require oversight or designated responsibility for every
-- session, even when the CSV import is currently the only occupant.
create or replace function app_private.can_manage_shift(p_account uuid, p_shift uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.shifts sh
    where sh.id = p_shift
      and (app_private.manages(p_account, sh.program_id, sh.centre_id, p_at)
        or (exists (select 1 from public.meetings m where m.shift_id = sh.id)
            and not exists (
              select 1 from public.meetings m join public.classes c on c.id = m.class_id
              join public.sessions s on s.id = c.session_id
              where m.shift_id = sh.id and (s.csv_owner_account_id is not null
                or not app_private.can_manage_session(p_account, c.session_id, p_at))))))
$$;

-- Share the strict field allowlist and team validation across both public RPCs.
create or replace function app_private.insert_session(p_fields jsonb, p_csv_owner uuid) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_team uuid;
  v_id uuid;
begin
  if v_uid is null or not app_private.me_usable() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_fields) is distinct from 'object' then
    raise exception 'fields must be an object' using errcode = '22023';
  end if;
  for v_key in select k from jsonb_object_keys(p_fields) k loop
    if v_key <> all (array['program_id','centre_id','team_id','season','year','start_date','end_date',
                           'weekday','start_time','end_time']) then
      raise exception 'unsupported field %', v_key using errcode = '22023';
    end if;
  end loop;
  for v_key in select unnest(array['program_id','centre_id','start_date','end_date','weekday','start_time','end_time']) loop
    if p_fields ->> v_key is null then
      raise exception 'field % is required', v_key using errcode = '22023';
    end if;
  end loop;
  v_team := (p_fields ->> 'team_id')::uuid;
  if v_team is not null and not exists (
      select 1 from public.teams t
      where t.id = v_team and (t.owner_account_id = v_uid
        or exists (select 1 from public.team_members m where m.team_id = t.id and m.account_id = v_uid))) then
    raise exception 'the team is not available' using errcode = '22023';
  end if;
  insert into public.sessions (program_id, centre_id, created_by_account_id, team_id, season, year,
      start_date, end_date, weekday, start_time, end_time, csv_owner_account_id)
    values ((p_fields ->> 'program_id')::uuid, (p_fields ->> 'centre_id')::uuid, v_uid, v_team,
      p_fields ->> 'season', (p_fields ->> 'year')::integer,
      (p_fields ->> 'start_date')::date, (p_fields ->> 'end_date')::date,
      (p_fields ->> 'weekday')::smallint, (p_fields ->> 'start_time')::time, (p_fields ->> 'end_time')::time, p_csv_owner)
    returning id into v_id;
  return v_id;
end
$$;
revoke all on function app_private.insert_session(jsonb, uuid) from public, anon, authenticated, service_role;

create or replace function public.create_session(p_fields jsonb) returns uuid
  language plpgsql security definer set search_path = ''
as $$
begin
  return app_private.insert_session(p_fields, null);
end
$$;

create or replace function public.create_csv_session(p_fields jsonb) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_program constant uuid := '00000000-0000-0000-0000-000000005001';
  v_designation uuid := app_private.is_designated_supervisor(auth.uid(), v_program);
  v_id uuid;
  v_s public.sessions;
  v_first date;
  v_name text;
  v_matches uuid[];
  v_centre uuid;
begin
  if not app_private.account_confirmed(auth.uid()) or (p_fields->>'program_id')::uuid is distinct from v_program then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_fields ? 'csv_facility' then
    if p_fields ? 'centre_id' or jsonb_typeof(p_fields->'csv_facility') <> 'string' then
      raise exception 'expected a facility name without centre_id' using errcode = '22023';
    end if;
    v_name := btrim(regexp_replace(p_fields->>'csv_facility', '[[:space:]]+', ' ', 'g'));
    if char_length(v_name) not between 1 and 200 then
      raise exception 'expected a facility name of 1 to 200 characters' using errcode = '22023';
    end if;

    -- Serialize imports for one normalized name. The unique index only folds case,
    -- so include legacy spacing variants and inactive rows before deciding to insert.
    perform pg_advisory_xact_lock(hashtextextended('csv_facility:' || lower(v_name), 0));
    select array_agg(c.id) into v_matches from public.centres c
      where lower(btrim(regexp_replace(c.name, '[[:space:]]+', ' ', 'g'))) = lower(v_name);
    if v_matches is null then
      insert into public.centres(name) values (v_name) returning id into v_centre;
    elsif cardinality(v_matches) > 1 then
      raise exception 'ambiguous facility name' using errcode = '22023';
    else
      -- sessions_guard requires an active centre, including for CSV uploads.
      v_centre := v_matches[1];
    end if;
    p_fields := (p_fields - 'csv_facility') || jsonb_build_object('centre_id',v_centre);
  end if;
  if v_designation is null then
    v_id := app_private.insert_session(p_fields, auth.uid());
  else
    v_id := public.create_session(p_fields);
  end if;
  select * into strict v_s from public.sessions where id = v_id;
  v_first := v_s.start_date + ((v_s.weekday - extract(isodow from v_s.start_date)::integer + 7) % 7);
  if v_s.end_date - v_first not between 0 and 839 then
    raise exception 'expected 1 to 120 lesson dates' using errcode = '22023';
  end if;
  if v_designation is not null and v_s.supervisor_designation_id is null then
    perform public.assign_session_supervisor(v_id,v_designation,v_s.revision);
  end if;
  if not app_private.session_responsible(auth.uid(),v_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return v_id;
end
$$;

-- A CSV responsibility is tied to the session itself and has no staff-role expiry.
create or replace function app_private.handoff_standing(p_account uuid, p_session uuid, p_classes uuid[], p_at timestamptz default null)
  returns table (o_kind text, o_basis uuid, o_ends timestamptz)
  language plpgsql stable security definer set search_path = ''
as $$
declare
  v_at timestamptz := coalesce(p_at, app_private.clock());
  v_inf constant timestamptz := 'infinity';
  v_s public.sessions;
  v_sup boolean := false; v_sup_kind text; v_sup_id uuid; v_sup_end timestamptz;
  v_cls boolean := true; v_cls_kind text; v_cls_id uuid; v_cls_end timestamptz := 'infinity';
  v_c uuid; v_e timestamptz; v_id uuid;
begin
  if p_account is null or p_classes is null or pg_catalog.cardinality(p_classes) = 0 then return; end if;
  select s.* into v_s from public.sessions s where s.id = p_session and s.archived_at is null;
  if not found then return; end if;
  if exists (select 1 from pg_catalog.unnest(p_classes) k
             where not exists (select 1 from public.classes c where c.id = k and c.session_id = p_session and c.active)) then
    return;
  end if;

  if app_private.session_responsible(p_account, p_session, v_at) then
    v_sup := true; v_sup_kind := 'supervisor_responsibility'; v_sup_id := coalesce(v_s.supervisor_designation_id, p_session);
    if v_s.csv_owner_account_id is not null then
      v_sup_end := v_inf;
    else
      select coalesce(r.effective_to, v_inf) into v_sup_end from public.staff_roles r where r.id = v_s.supervisor_designation_id;
    end if;
  elsif app_private.can_open_supervisor(p_account, p_session, v_at) then
    v_sup := true;
    select d.id, least(sh.ends_at + interval '30 minutes', coalesce(r.effective_to, v_inf))
      into v_id, v_e
    from public.duties d
    join public.shifts sh on sh.id = d.shift_id and sh.cancelled_at is null
    join public.staff_roles r on r.id = d.designation_id
    where d.role_code = 'supervisor' and d.cancelled_at is null
      and d.designation_id = app_private.is_designated_supervisor(p_account, v_s.program_id, v_at)
      and v_s.supervisor_designation_id = d.designation_id
      and v_at <@ app_private.coverage_window(sh.starts_at, sh.ends_at, '-infinity'::timestamptz)
      and exists (select 1 from public.meetings m join public.classes c on c.id = m.class_id
                  where m.shift_id = sh.id and c.session_id = p_session)
    order by 2 desc limit 1;
    if found then
      v_sup_kind := 'supervisor_duty'; v_sup_id := v_id; v_sup_end := v_e;
    else
      select r.id, r.access_end into v_id, v_e
      from public.meetings m
      join public.classes c on c.id = m.class_id and c.session_id = p_session
      join public.coverage_meetings cm on cm.meeting_id = m.id and cm.holds
      join public.coverage_requests r on r.id = cm.request_id
      where app_private.coverage_in_force(p_account, m.id, 'supervisor', v_at)
      order by r.access_end desc limit 1;
      v_sup_kind := 'coverage'; v_sup_id := coalesce(v_id, p_session); v_sup_end := coalesce(v_e, v_inf);
    end if;
  end if;

  foreach v_c in array p_classes loop
    if not app_private.can_open_class(p_account, v_c, v_at) then v_cls := false; exit; end if;
    if app_private.class_assigned(p_account, v_c, v_at) then
      v_e := v_inf;
      if v_cls_kind is null then v_cls_kind := 'class_link'; v_cls_id := v_c; end if;
    else
      select r.id, r.access_end into v_id, v_e
      from public.meetings m
      join public.coverage_meetings cm on cm.meeting_id = m.id and cm.holds
      join public.coverage_requests r on r.id = cm.request_id
      where m.class_id = v_c and app_private.coverage_in_force(p_account, m.id, 'instructor', v_at)
      order by r.access_end desc limit 1;
      v_e := coalesce(v_e, v_at);
      v_cls_kind := 'coverage'; v_cls_id := coalesce(v_id, v_c);
    end if;
    v_cls_end := least(v_cls_end, v_e);
  end loop;

  if v_sup and v_cls then
    return query select v_sup_kind, v_sup_id, nullif(greatest(v_sup_end, v_cls_end), v_inf);
  elsif v_sup then
    return query select v_sup_kind, v_sup_id, nullif(v_sup_end, v_inf);
  elsif v_cls then
    return query select v_cls_kind, v_cls_id, nullif(v_cls_end, v_inf);
  end if;
end
$$;
