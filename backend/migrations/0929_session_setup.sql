-- Private navigation and print choices. Acceptance applies only to the layout
-- and assignments reviewed. Identical imports may bump the session revision.
create table app_private.guided_setup_progress (
  session_id uuid references public.sessions(id) on delete cascade,
  account_id uuid references public.profiles(id) on delete cascade,
  step text check (step in ('instructors','schematic')),
  accepted_revision integer check (accepted_revision > 0),
  accepted_schedule bytea,
  day_one_status text not null default 'pending' check (day_one_status in ('pending','printed','skipped')),
  primary key (session_id, account_id)
);
alter table app_private.guided_setup_progress enable row level security;
alter table app_private.guided_setup_progress force row level security;
revoke all on app_private.guided_setup_progress from public, anon, authenticated, service_role;

create function public.session_setup(p_session uuid, p_patch jsonb) returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_progress app_private.guided_setup_progress;
  v_revision integer;
  v_session_revision integer;
  v_schedule bytea;
begin
  -- Serialize PATCH with save_schematic and replace_classes without
  -- modifying the shared session or consuming its optimistic revision.
  if p_patch is not null then
    select revision into v_session_revision from public.sessions where id = p_session and archived_at is null for share;
    if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  end if;
  if v_uid is null or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_patch is not null then
    if jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb
       or p_patch - array['step','acceptedRevision','dayOneStatus','expectedSessionRevision'] <> '{}'::jsonb
       or (p_patch ? 'expectedSessionRevision') <> (p_patch->>'acceptedRevision' is not null)
       or (p_patch ? 'expectedSessionRevision' and (jsonb_typeof(p_patch->'expectedSessionRevision') <> 'number'
           or p_patch->>'expectedSessionRevision' !~ '^[1-9][0-9]{0,9}$'))
       or p_patch->>'step' not in ('instructors','schematic')
       or (p_patch ? 'dayOneStatus' and coalesce(p_patch->>'dayOneStatus','') not in ('pending','printed','skipped'))
       or (p_patch->>'acceptedRevision' is not null and (jsonb_typeof(p_patch->'acceptedRevision') <> 'number'
           or p_patch->>'acceptedRevision' !~ '^[1-9][0-9]{0,9}$')) then
      raise exception 'invalid progress' using errcode = '22023';
    end if;
    insert into app_private.guided_setup_progress(session_id,account_id)
      values (p_session,v_uid) on conflict do nothing;
  end if;
  select * into v_progress from app_private.guided_setup_progress
    where session_id = p_session and account_id = v_uid;

  if v_progress.accepted_revision is not null or p_patch->>'acceptedRevision' is not null then
    select revision into v_revision from public.schematics where session_id = p_session;
    select sha256(convert_to(jsonb_build_array(
      (select jsonb_agg(jsonb_build_array(c.id,c.session_instructor_id,c.level,c.pool_id,c.start_time,c.end_time) order by c.id)
         from public.classes c where c.session_id = p_session and c.active),
      (select jsonb_agg(jsonb_build_array(i.id,coalesce(i.display_name,'') ~ '[^[:space:]]') order by i.id) from public.session_instructors i where i.session_id = p_session and i.active)
    )::text,'UTF8')) into v_schedule;
  end if;

  if p_patch is not null then
    if p_patch->>'acceptedRevision' is not null and (
       p_patch->>'acceptedRevision' is distinct from v_revision::text
       or p_patch->>'expectedSessionRevision' is distinct from v_session_revision::text) then
      raise exception 'stale layout' using errcode = '40001';
    end if;
    update app_private.guided_setup_progress set
      step = case when p_patch ? 'step' then p_patch->>'step' else step end,
      accepted_revision = case when p_patch ? 'acceptedRevision' then (p_patch->>'acceptedRevision')::integer else accepted_revision end,
      accepted_schedule = case when p_patch ? 'acceptedRevision' then v_schedule else accepted_schedule end,
      day_one_status = coalesce(p_patch->>'dayOneStatus',day_one_status)
    where session_id = p_session and account_id = v_uid returning * into v_progress;
  end if;
  return jsonb_build_object('step',v_progress.step,
    'acceptedRevision',case when v_progress.accepted_revision = v_revision and v_progress.accepted_schedule = v_schedule then v_revision end,
    'dayOneStatus',coalesce(v_progress.day_one_status,'pending'));
end
$$;

-- Only Go supplies the actor and keyed aliases. One snapshot covers access,
-- confirmations and resolution. A historical alias alone grants no match.
create function public.match_enrolments(p_actor uuid, p_class uuid, p_match_keys text[])
  returns table (match_key text, enrolment_id uuid)
  language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_actor is null or not app_private.can_open_class(p_actor,p_class,app_private.clock())
     or not exists (select 1 from public.classes c join public.sessions s on s.id=c.session_id
                    where c.id=p_class and c.active and s.archived_at is null) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_match_keys is null or cardinality(p_match_keys) not between 1 and 200
     or exists (select 1 from unnest(p_match_keys) k where k is null or k !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid keys' using errcode = '22023';
  end if;
  return query
    select keys.k, case when count(*) over (partition by keys.k) = 1 then confirmed.id end
    from unnest(p_match_keys) with ordinality as keys(k,ord)
    left join (
      select a.match_key, e.id from public.enrolment_aliases a
      join public.enrolments e on e.id=a.enrolment_id and e.class_id=a.class_id and e.active
      join app_private.result_rosters r on r.class_id=a.class_id and e.id=any(r.enrolment_ids)
      where a.class_id=p_class
    ) confirmed on confirmed.match_key=keys.k
    order by keys.ord;
end
$$;

revoke all on function public.session_setup(uuid,jsonb), public.match_enrolments(uuid,uuid,text[]) from public, anon, authenticated, service_role;
grant execute on function public.session_setup(uuid,jsonb) to authenticated;
grant execute on function public.match_enrolments(uuid,uuid,text[]) to service_role;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.session_setup(uuid,jsonb)','authenticated','EXECUTE'),
  ('public.match_enrolments(uuid,uuid,text[])','service_role','EXECUTE');

-- Guided creation requires private supervisor standing even for programmers.
-- Leave ordinary management-only creation unchanged.
create function public.create_csv_session(p_fields jsonb) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_program constant uuid := '00000000-0000-0000-0000-000000005001';
  v_designation uuid := app_private.is_designated_supervisor(auth.uid(), v_program);
  v_id uuid;
  v_s public.sessions;
  v_first date;
begin
  if v_designation is null or (p_fields->>'program_id')::uuid is distinct from v_program then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_id := public.create_session(p_fields);
  select * into strict v_s from public.sessions where id = v_id;
  v_first := v_s.start_date + ((v_s.weekday - extract(isodow from v_s.start_date)::integer + 7) % 7);
  if v_s.end_date - v_first not between 0 and 839 then
    raise exception 'expected 1 to 120 lesson dates' using errcode = '22023';
  end if;
  if v_s.supervisor_designation_id is null then
    perform public.assign_session_supervisor(v_id,v_designation,v_s.revision);
  end if;
  if not app_private.session_responsible(auth.uid(),v_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return v_id;
end
$$;

-- Existing meetings, including those of retired classes, establish the calendar.
-- Reuse the shared shift key so a cancelled shift stays cancelled on every retry.
create function public.csv_lessons(p_session uuid, p_expected_revision integer) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.sessions;
  v_dates date[];
  v_zone text;
  v_first date;
begin
  select * into v_s from public.sessions where id = p_session for update;
  if not found or v_s.archived_at is not null or auth.uid() is null
     or v_s.program_id <> '00000000-0000-0000-0000-000000005001'
     or not app_private.session_responsible(auth.uid(),p_session) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.revision is distinct from p_expected_revision then
    raise exception 'stale session' using errcode = '40001';
  end if;
  select time_zone into strict v_zone from public.centres where id = v_s.centre_id;
  if exists (
    select 1 from public.classes c join public.meetings m on m.class_id = c.id
      join public.shifts sh on sh.id = m.shift_id
    where c.session_id = p_session and (
      sh.starts_at <> (m.lesson_date + v_s.start_time) at time zone v_zone
      or sh.ends_at <> (m.lesson_date + v_s.end_time) at time zone v_zone
      or (c.active and (m.starts_at <> (m.lesson_date + c.start_time) at time zone v_zone
                     or m.ends_at <> (m.lesson_date + c.end_time) at time zone v_zone)))
  ) then
    raise exception 'existing lessons must be rescheduled separately' using errcode = '40001';
  end if;
  select array_agg(distinct m.lesson_date) into v_dates
    from public.classes c join public.meetings m on m.class_id = c.id where c.session_id = p_session;
  if v_dates is null then
    v_first := v_s.start_date + ((v_s.weekday - extract(isodow from v_s.start_date)::integer + 7) % 7);
    if v_s.end_date - v_first not between 0 and 839 then
      raise exception 'expected 1 to 120 lesson dates' using errcode = '22023';
    end if;
    select array_agg(v_first + n) into v_dates from generate_series(0,v_s.end_date - v_first,7) n;
  end if;
  return public.materialise_shifts(p_session,v_dates);
end
$$;

revoke all on function public.create_csv_session(jsonb), public.csv_lessons(uuid,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.create_csv_session(jsonb), public.csv_lessons(uuid,integer) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.create_csv_session(jsonb)','authenticated','EXECUTE'),
  ('public.csv_lessons(uuid,integer)','authenticated','EXECUTE');

-- Both Home sources use the same end instant without changing shared shift bounds.
create or replace view public.session_public_fields with (security_barrier = true) as
  select s.id, s.program_id, s.centre_id, s.team_id, s.season, s.year, s.start_date, s.end_date, s.weekday,
         s.start_time, s.end_time, s.archived_at, s.revision, s.created_at, s.updated_at,
         (select max((m.lesson_date + c.end_time) at time zone ct.time_zone)
          from public.classes c join public.meetings m on m.class_id = c.id
          join public.shifts sh on sh.id = m.shift_id
          join public.centres ct on ct.id = m.centre_id
          where c.session_id = s.id and c.active and sh.cancelled_at is null
            and m.lesson_date between s.start_date and s.end_date
            and extract(isodow from m.lesson_date) = s.weekday) as final_lesson_end
  from public.sessions s
  where app_private.me_can_see_session_public(s.id);

-- Save the reviewed board and teaching schedule together. Both RPCs lock the
-- session first. Any class conflict rolls the board back, including on insert.
create function public.save_schematic_schedule(
  p_session uuid, p_data jsonb, p_expected_revision integer,
  p_classes jsonb, p_expected_session_revision integer
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_board public.schematics;
  v_classes jsonb;
  v_revision integer;
begin
  v_board := public.save_schematic(p_session,p_data,p_expected_revision);
  select revision into v_revision from public.sessions where id=p_session and archived_at is null;
  if not found or p_expected_session_revision is distinct from v_revision then
    raise exception 'stale session' using errcode = '40001';
  end if;
  select jsonb_agg(to_jsonb(c) order by c.code) into v_classes
    from public.replace_classes(p_session,p_classes,p_expected_session_revision) c where c.active;
  return jsonb_build_object('session_id',v_board.session_id, 'data',v_board.data,
    'revision',v_board.revision, 'updated_at',v_board.updated_at,
    'session_revision',(select revision from public.sessions where id=p_session),
    'classes',coalesce(v_classes,'[]'::jsonb));
end
$$;

revoke all on function public.save_schematic_schedule(uuid,jsonb,integer,jsonb,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.save_schematic_schedule(uuid,jsonb,integer,jsonb,integer) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.save_schematic_schedule(uuid,jsonb,integer,jsonb,integer)','authenticated','EXECUTE');
