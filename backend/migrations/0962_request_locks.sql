-- Manual and historical assignments can predate the registered timetable.
alter table public.request_assignments
  add column weekday smallint,
  add column start_time time,
  add column end_time time,
  add constraint request_assignment_window check (
    num_nonnulls(weekday,start_time,end_time) = 0 or
    (num_nonnulls(weekday,start_time,end_time) = 3 and weekday between 1 and 7 and start_time < end_time));

create function app_private.request_key(label text) returns text
  language sql immutable strict set search_path = ''
as $$ select lower(btrim(regexp_replace(label, '[[:space:]]+', ' ', 'g'))) $$;
revoke all on function app_private.request_key(text) from public, anon, authenticated, service_role;

-- All matching and enforcement runs under the same scope, including CSV
-- owners who can manage this session but cannot read centre-wide requests.
create function app_private.session_requests(s public.sessions)
  returns setof public.request_assignments language sql stable set search_path = ''
as $$
  select a.* from public.request_assignments a
  where a.program_id = s.program_id and a.centre_id = s.centre_id
    and app_private.request_key(a.term) = app_private.request_key(s.season || ' ' || s.year)
$$;
revoke all on function app_private.session_requests(public.sessions) from public, anon, authenticated, service_role;

-- Serialize the conflict check and write even when two staff members pick
-- different centres. Hash collisions only add contention. Half-open intervals
-- allow an instructor to teach two consecutive lessons.
create function app_private.check_request_window(a public.request_assignments,
  day_number smallint, starts time, ends time) returns void
  language plpgsql set search_path = ''
as $$
begin
  if exists (
    select from public.request_assignments b
    where b.program_id = a.program_id and b.id <> a.id
      and app_private.request_key(b.term) = app_private.request_key(a.term)
      and app_private.request_key(b.instructor_label) = app_private.request_key(a.instructor_label)
      and ((b.weekday = day_number and b.start_time < ends and starts < b.end_time)
        or exists (
          select from public.sessions s join public.classes c on c.session_id = s.id
          where s.program_id = b.program_id and s.centre_id = b.centre_id and s.archived_at is null
            and app_private.request_key(s.season || ' ' || s.year) = app_private.request_key(b.term)
            and c.active and btrim(c.code) = btrim(b.event_id)
            and s.weekday = day_number and c.start_time < ends and starts < c.end_time))
  ) then
    raise exception 'instructor already requested at this time' using errcode = '23505';
  end if;
end
$$;
revoke all on function app_private.check_request_window(public.request_assignments,smallint,time,time)
  from public, anon, authenticated, service_role;

create function app_private.request_window_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  lesson record;
begin
  -- AFTER insert/update so RLS has checked the caller's place first.
  perform pg_advisory_xact_lock(hashtextextended(new.program_id || app_private.request_key(new.term), 107));
  if exists (select from public.request_assignments a where a.id <> new.id
      and a.program_id = new.program_id and a.centre_id = new.centre_id
      and app_private.request_key(a.term) = app_private.request_key(new.term)
      and btrim(a.event_id) = btrim(new.event_id)) then
    raise exception 'class already requested' using errcode = '23505';
  end if;
  if new.weekday is not null then
    perform app_private.check_request_window(new, new.weekday, new.start_time, new.end_time);
  end if;
  for lesson in
    select s.weekday, c.start_time, c.end_time from public.sessions s join public.classes c on c.session_id = s.id
    where s.program_id = new.program_id and s.centre_id = new.centre_id and s.archived_at is null
      and app_private.request_key(s.season || ' ' || s.year) = app_private.request_key(new.term)
      and c.active and btrim(c.code) = btrim(new.event_id)
  loop
    perform app_private.check_request_window(new, lesson.weekday, lesson.start_time, lesson.end_time);
  end loop;
  return new;
end
$$;
revoke all on function app_private.request_window_guard() from public, anon, authenticated, service_role;
create trigger request_window_guard after insert or update on public.request_assignments
  for each row execute function app_private.request_window_guard();

-- A textual request never authorizes an account link by itself. If a
-- supervisor links an account, require exactly one confirmed full-name match.
create function app_private.request_identity_matches(label text, account uuid) returns boolean
  language sql stable set search_path = ''
as $$
  select account is null or (count(*) = 1 and bool_and(p.id = account))
    from public.profiles p
    where app_private.request_key(concat_ws(' ',p.first_name,p.last_name)) = app_private.request_key(label)
      and app_private.account_confirmed(p.id)
$$;
revoke all on function app_private.request_identity_matches(text,uuid) from public, anon, authenticated, service_role;

create function app_private.request_class_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  s public.sessions;
  a public.request_assignments;
  slot public.session_instructors;
begin
  select * into strict s from public.sessions where id = new.session_id;
  perform pg_advisory_xact_lock(hashtextextended(s.program_id || app_private.request_key(s.season || ' ' || s.year), 107));
  begin
    select * into strict a from app_private.session_requests(s) r where btrim(r.event_id) = btrim(new.code);
  exception
    when no_data_found then return new;
    when too_many_rows then raise exception 'ambiguous instructor request' using errcode = '23514';
  end;
  if not new.active then
    raise exception 'locked class cannot be removed' using errcode = '23514';
  end if;
  perform app_private.check_request_window(a, s.weekday, new.start_time, new.end_time);
  select * into strict slot from public.session_instructors where id = new.session_instructor_id;
  if not slot.active or app_private.request_key(slot.display_name) <> app_private.request_key(a.instructor_label)
     or (slot.account_id is not null and not app_private.request_identity_matches(a.instructor_label,slot.account_id))
     or exists (select from public.session_instructors i where i.session_id = s.id and i.active and i.id <> slot.id
       and app_private.request_key(i.display_name) = app_private.request_key(a.instructor_label)) then
    raise exception 'locked instructor missing or ambiguous' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.request_class_guard() from public, anon, authenticated, service_role;
create trigger request_class_guard after insert or update on public.classes
  for each row execute function app_private.request_class_guard();

create function app_private.request_slot_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  s public.sessions;
  locked record;
begin
  if tg_op = 'UPDATE' and (new.active,new.display_name,new.account_id)
       is not distinct from (old.active,old.display_name,old.account_id) then return new; end if;
  select * into strict s from public.sessions where id = new.session_id;
  perform pg_advisory_xact_lock(hashtextextended(s.program_id || app_private.request_key(s.season || ' ' || s.year), 107));
  for locked in
    select c.session_instructor_id, app_private.request_key(a.instructor_label) as label
    from app_private.session_requests(s) a join public.classes c on btrim(c.code) = btrim(a.event_id)
    where c.session_id = s.id and c.active
  loop
    if locked.session_instructor_id = new.id then
      if not new.active or app_private.request_key(new.display_name) <> locked.label
         or (new.account_id is not null and not app_private.request_identity_matches(locked.label,new.account_id)) then
        raise exception 'locked instructor cannot be replaced' using errcode = '23514';
      end if;
    end if;
    if new.active and app_private.request_key(new.display_name) = locked.label and exists (
      select from public.session_instructors i where i.session_id = s.id and i.id <> new.id and i.active
      and app_private.request_key(i.display_name) = locked.label) then
      raise exception 'ambiguous locked instructor' using errcode = '23514';
    end if;
  end loop;
  return new;
end
$$;
revoke all on function app_private.request_slot_guard() from public, anon, authenticated, service_role;
create trigger request_slot_guard after insert or update on public.session_instructors
  for each row execute function app_private.request_slot_guard();

-- Layout-only saves bypass replace_classes. Check the actual stored placements
-- under the same term lock, including boards opened before a request was made.
create function app_private.request_schematic_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  s public.sessions;
begin
  select * into strict s from public.sessions where id = new.session_id;
  perform pg_advisory_xact_lock(hashtextextended(s.program_id || app_private.request_key(s.season || ' ' || s.year), 107));
  if exists (
    with placements as (
      select class_id, count(*) as occurrences, min(col->>'instructorId') as instructor_id
      from jsonb_array_elements(new.data->'assignments') col
      cross join lateral jsonb_array_elements_text(col->'classIds') ids(class_id)
      group by class_id
    )
    select from app_private.session_requests(s) a
    join public.classes c on c.session_id = s.id and c.active and btrim(c.code) = btrim(a.event_id)
    left join placements p on p.class_id = c.id::text
    left join public.session_instructors i on i.session_id = s.id and i.id = c.session_instructor_id and i.active
    where p.occurrences is distinct from 1 or p.instructor_id is distinct from i.id::text
      or app_private.request_key(i.display_name) is distinct from app_private.request_key(a.instructor_label)
      or (i.account_id is not null and not app_private.request_identity_matches(a.instructor_label, i.account_id))
      or exists (select from public.session_instructors other
        where other.session_id = s.id and other.active and other.id <> i.id
          and app_private.request_key(other.display_name) = app_private.request_key(a.instructor_label))
  ) then
    raise exception 'locked class must appear once under its confirmed instructor' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.request_schematic_guard() from public, anon, authenticated, service_role;
create trigger request_schematic_guard after insert or update on public.schematics
  for each row execute function app_private.request_schematic_guard();

-- Apply the proposed schedule first so the guard sees the final class rows,
-- including corrections to placements made before a new lock. Both RPCs take
-- the same session lock and roll back together on a stale revision or refusal.
create or replace function public.save_schematic_schedule(
  p_session uuid, p_data jsonb, p_expected_revision integer,
  p_classes jsonb, p_expected_session_revision integer
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_board public.schematics;
  v_classes jsonb;
  v_revision integer;
begin
  select jsonb_agg(to_jsonb(c) order by c.code) into v_classes
    from public.replace_classes(p_session,p_classes,p_expected_session_revision) c where c.active;
  select revision into v_revision from public.sessions where id=p_session and archived_at is null;
  if not found then
    raise exception 'stale session' using errcode = '40001';
  end if;
  v_board := public.save_schematic(p_session,p_data,p_expected_revision);
  return jsonb_build_object('session_id',v_board.session_id, 'data',v_board.data,
    'revision',v_board.revision, 'updated_at',v_board.updated_at,
    'session_revision',v_revision, 'classes',coalesce(v_classes,'[]'::jsonb));
end
$$;

-- Programmers can lock a registered class before a supervisor creates its
-- session. A supervisor still needs an active session at the requested place.
create or replace function public.my_request_assignment_centres(p_program uuid, p_centre uuid)
  returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'account_id', auth.uid(),
    'centres', coalesce(jsonb_agg(jsonb_build_object(
      'centre_id', c.id, 'centre_name', c.name
    ) order by c.name, c.id), '[]'::jsonb))
  from public.centres c
  where c.active and (p_centre is null or c.id = p_centre)
    and (app_private.me_manages(p_program,c.id) or exists (
      select from public.sessions s where s.program_id = p_program and s.centre_id = c.id
        and s.archived_at is null and app_private.me_session_responsible(s.id)))
$$;

create function app_private.request_term_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if (old.season,old.year,old.weekday) is distinct from (new.season,new.year,new.weekday)
    and exists (select from public.classes c where c.session_id = new.id and c.active and (
      exists (select from app_private.session_requests(old) a where btrim(a.event_id) = btrim(c.code))
      or exists (select from app_private.session_requests(new) a where btrim(a.event_id) = btrim(c.code)))) then
    raise exception 'session has locked instructor requests' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.request_term_guard() from public, anon, authenticated, service_role;
create trigger request_term_guard after update of season, year, weekday on public.sessions
  for each row execute function app_private.request_term_guard();

-- Return only the locked labels of this editor's actual classes. Keep
-- assignment authors, sibling schedules and swimmer details private.
create function app_private.my_session_request_labels(p_session uuid) returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select jsonb_object_agg(c.id, a.instructor_label)
  from public.sessions s cross join lateral app_private.session_requests(s) a
  join public.classes c on c.session_id = s.id and c.active and btrim(c.code) = btrim(a.event_id)
  where s.id = p_session and app_private.can_manage_session(auth.uid(),s.id,app_private.clock())
$$;
revoke all on function app_private.my_session_request_labels(uuid) from public, anon, authenticated, service_role;
grant execute on function app_private.my_session_request_labels(uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('app_private.my_session_request_labels(uuid)','authenticated','EXECUTE');

-- One caller-scoped snapshot for Home, an individual session or the CSV
-- chooser. Invoker rights keep the policies on every table and public view.
-- Only Home needs the last lesson. Only the detail screen needs staff, full
-- class metadata and pools. CSV matching needs codes, never attendee data.
create or replace function public.my_session_snapshot(p_session uuid, p_blocks jsonb)
  returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  swimming constant uuid := '00000000-0000-0000-0000-000000005001';
  caps jsonb := public.my_capabilities();
  designated boolean := caps->'designations' @> jsonb_build_array(jsonb_build_object('programId',swimming));
  labels jsonb := case when p_session is not null then app_private.my_session_request_labels(p_session) end;
  result jsonb;
begin
  if p_blocks is not null and (p_session is not null or jsonb_typeof(p_blocks) <> 'array'
      or jsonb_array_length(p_blocks) not between 1 and 200) then
    raise exception 'invalid selection' using errcode = '22023';
  end if;
  with windows as (
    select * from jsonb_to_recordset(public.my_session_coverage_windows())
      w(session_id uuid, "supervisorWindowEnd" text, "instructorWindowEnd" text)
  ), visible as materialized (
    select s.id, s.program_id, s.centre_id, ct.name as centre_name, s.team_id, s.season, s.year,
           s.weekday, s.start_date, s.end_date, s.start_time, s.end_time, s.revision, s.archived_at,
           case when p_session is null and p_blocks is null then s.final_lesson_end end as "finalLessonEnd",
           priv.supervisor_designation_id,
           app_private.me_session_responsible(s.id) as responsible,
           app_private.me_manages(s.program_id,s.centre_id) as oversees,
           s.archived_at is null and exists (
             select 1 from public.session_instructors i join public.classes c
               on c.session_id=i.session_id and c.session_instructor_id=i.id
             where i.session_id=s.id and i.active and i.account_id=auth.uid() and c.active
           ) as linked,
           w."supervisorWindowEnd", w."instructorWindowEnd"
    from public.session_public_fields s
    left join public.sessions priv on priv.id=s.id
    left join public.centres ct on ct.id=s.centre_id
    left join windows w on w.session_id=s.id
    where (p_session is null or s.id=p_session)
      and (p_blocks is null or (s.program_id=swimming and s.archived_at is null))
  ), eligible as materialized (
    select * from visible where responsible or oversees or linked
      or "supervisorWindowEnd" is not null or "instructorWindowEnd" is not null
  ), selected as (
    select v.* from eligible v where p_blocks is null or exists (
      -- A same-centre class code conflict matters even outside the CSV hours.
      select 1 from jsonb_to_recordset(p_blocks) b(weekday int,start_date date,end_date date)
      where (b.weekday is null or b.weekday=v.weekday)
        and (b.start_date is null or b.start_date<=v.end_date)
        and (b.end_date is null or b.end_date>=v.start_date))
  )
  select jsonb_build_object(
    'account_id',auth.uid(),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) ||
      case when p_blocks is null then '{}'::jsonb else jsonb_build_object('classes',coalesce((
        select jsonb_agg(jsonb_build_object('id',c.id,'code',c.code) order by c.code,c.id)
        from public.classes c where c.session_id=s.id and c.active
      ),'[]'::jsonb)) end order by s.start_date desc,s.id) from selected s),'[]'::jsonb),
    'centres',coalesce((select jsonb_agg(jsonb_build_object('id',ct.id,'name',ct.name) order by ct.name,ct.id)
      from public.centres ct where p_session is null and ct.active
        and (designated or app_private.me_manages(swimming,ct.id))),'[]'::jsonb),
    -- Preserve exact centre/alias disambiguation even when the only other
    -- session at a facility is on a different weekday or in another term.
    'known_centres',coalesce((select jsonb_agg(distinct jsonb_build_object('id',e.centre_id,'name',e.centre_name))
      from eligible e where p_blocks is not null and e.centre_name is not null),'[]'::jsonb),
    'instructors',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'display_name',i.display_name,'position',i.position,'active',i.active,'account_id',i.account_id)
      order by i.position,i.id) from public.session_instructors i where i.session_id=p_session and i.active),'[]'::jsonb),
    'classes',coalesce((select jsonb_agg(jsonb_build_object(
      'requested_instructor_label',labels->c.id::text,
      'id',c.id,'session_id',c.session_id,'code',c.code,'level',c.level,'pool_id',c.pool_id,
      'session_instructor_id',c.session_instructor_id,'start_time',c.start_time,'end_time',c.end_time,'active',c.active,
      'assigned',case when exists (select 1 from eligible e where e.id=p_session and (e.linked or e."instructorWindowEnd" is not null))
        then app_private.me_can_open_class(c.id) else false end,
      'supervisor_covered',case when exists (select 1 from eligible e where e.id=p_session and e."supervisorWindowEnd" is not null)
        then app_private.me_covers_supervisor_class(c.id) else false end)
      order by c.code,c.id) from public.classes c where c.session_id=p_session and c.active),'[]'::jsonb),
    'pools',coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'centre_id',p.centre_id,'name',p.name,'active',p.active) order by p.name,p.id)
      from public.centre_pools p join eligible e on e.centre_id=p.centre_id where e.id=p_session and p.active),'[]'::jsonb)
  ) into result;
  return result;
end
$$;

-- Preserve the order and partial outcomes of individual assignment inserts.
-- The existing insert and select policies apply to every returned row.
create or replace function public.create_request_assignments(p_assignments jsonb)
  returns jsonb language plpgsql volatile security invoker set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  item jsonb;
  saved public.request_assignments;
  results jsonb[] := '{}';
begin
  if actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_assignments) is distinct from 'array'
     or jsonb_array_length(p_assignments) not between 1 and 100 then
    raise exception 'invalid assignments' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(p_assignments) loop
    -- A null slot preserves the position of an invalid input. Never return
    -- an existing row or a database error for a conflict or a refused place.
    if jsonb_typeof(item) is distinct from 'object'
       or nullif(btrim(item->>'event_id'), '') is null
       or nullif(btrim(item->>'term'), '') is null
       or nullif(btrim(item->>'instructor_label'), '') is null then
      results := array_append(results, null::jsonb);
      continue;
    end if;
    begin
      insert into public.request_assignments
        (program_id, centre_id, event_id, term, instructor_label, created_by_account_id, weekday, start_time, end_time)
      values ((item->>'program_id')::uuid, (item->>'centre_id')::uuid,
        item->>'event_id', item->>'term', item->>'instructor_label', actor,
        (item->>'weekday')::smallint, (item->>'start_time')::time, (item->>'end_time')::time)
      returning * into saved;
      results := array_append(results, to_jsonb(saved));
    exception when insufficient_privilege or integrity_constraint_violation or data_exception then
      results := array_append(results, null::jsonb);
    end;
  end loop;
  return jsonb_build_object('assignments', results);
end
$$;

-- A changed CSV schedule is one write. The first replacement locks the
-- session and checks the preview revision. Each replacement advances it once.
-- csv_lessons checks responsibility and calendar compatibility under the
-- same lock. Any failure also rolls back new slots and class changes.
create or replace function public.save_csv_schedule(p_session uuid, p_classes jsonb,
  p_new_slots integer, p_expected_revision integer) returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  roster jsonb;
  current_session public.sessions;
  original_slots integer := p_new_slots;
  names jsonb := '{}';
  reserved jsonb := '{}';
  requested record;
  target text;
  labels jsonb;
  first_position integer;
  slot_ids uuid[] := '{}';
  used_slots integer;
  saved_classes jsonb;
  rev integer := p_expected_revision;
begin
  if auth.uid() is null or app_private.me_session_responsible(p_session) is not true or not exists (
      select from public.sessions s where s.id = p_session and s.archived_at is null
        and s.program_id = '00000000-0000-0000-0000-000000005001') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_classes) is distinct from 'array' or jsonb_array_length(p_classes) not between 1 and 200
     or p_new_slots is null or p_new_slots not between 0 and 100 then
    raise exception 'invalid schedule' using errcode = '22023';
  end if;
  -- A responsible CSV owner can resolve the submitted classes, but cannot
  -- list all requests for this centre. Serialize before looking up any label.
  select * into strict current_session from public.sessions where id = p_session for update;
  perform pg_advisory_xact_lock(hashtextextended(current_session.program_id ||
    app_private.request_key(current_session.season || ' ' || current_session.year), 107));
  select count(distinct slot.n) into used_slots
    from jsonb_array_elements(p_classes) c
    join generate_series(0,p_new_slots-1) slot(n) on c.value->>'session_instructor_id' = 'new-' || slot.n;
  if used_slots <> p_new_slots then
    raise exception 'unused instructor slot' using errcode = '22023';
  end if;

  -- Keep unlocked lessons on their original slots. Give each requested
  -- instructor one dedicated slot, splitting shared placeholders as needed.
  for requested in
    select c.ordinality, c.value->>'session_instructor_id' as proposed, a.instructor_label,
      app_private.request_key(a.instructor_label) as key
    from jsonb_array_elements(p_classes) with ordinality c
    left join app_private.session_requests(current_session) a on btrim(a.event_id) = btrim(c.value->>'code')
    order by a.id is not null, c.ordinality
  loop
    if requested.instructor_label is null then
      reserved := reserved || jsonb_build_object(coalesce(requested.proposed,''),true);
      continue;
    end if;
    select min(i.id::text) into target from public.session_instructors i
      where i.session_id = p_session and i.active and app_private.request_key(i.display_name) = requested.key;
    if target is null then
      select n.key into target from jsonb_each_text(names) n where app_private.request_key(n.value) = requested.key;
    end if;
    if target is null then
      if requested.proposed ~ '^new-[0-9]+$' and substring(requested.proposed from 5)::int < original_slots
         and not reserved ? requested.proposed and not names ? requested.proposed then
        target := requested.proposed;
      else
        target := 'new-' || p_new_slots;
        p_new_slots := p_new_slots + 1;
      end if;
      names := names || jsonb_build_object(target,requested.instructor_label);
    end if;
    p_classes := jsonb_set(p_classes,array[(requested.ordinality-1)::text,'session_instructor_id'],to_jsonb(target));
  end loop;
  if p_new_slots > 0 then
    -- Keep names, links and sparse positions on the server. Append blank
    -- slots after the last active position, never reuse a retired slot.
    select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'display_name',i.display_name,'position',i.position)
               order by i.position,i.id),'[]'::jsonb), coalesce(max(i.position),-1) + 1
      into roster, first_position from public.session_instructors i
      where i.session_id = p_session and i.active;
    select roster || jsonb_agg(jsonb_build_object('display_name',coalesce(names->>('new-' || n),''),'position',first_position+n) order by n)
      into roster from generate_series(0,p_new_slots-1) n;
    select array_agg(i.id order by i.position) into slot_ids
      from public.replace_session_instructors(p_session,roster,rev) i
      where i.active and i.position >= first_position;
    rev := rev + 1;

    -- The planner uses zero-based new-N references. Classes can share a
    -- slot across consecutive lessons and arrive in any order.
    select jsonb_agg(case when slot.id is null then c.value
                         else jsonb_set(c.value,'{session_instructor_id}',to_jsonb(slot.id)) end
                       order by c.ordinality)
      into p_classes
      from jsonb_array_elements(p_classes) with ordinality c
      left join unnest(slot_ids) with ordinality slot(id,n)
        on c.value->>'session_instructor_id' = 'new-' || (slot.n-1);
  end if;

  select jsonb_agg(to_jsonb(c) order by c.code) into saved_classes
    from public.replace_classes(p_session,p_classes,rev) c where c.active;
  rev := rev + 1;
  perform public.csv_lessons(p_session,rev);
  labels := app_private.my_session_request_labels(p_session);
  if labels is not null then
    select jsonb_agg(c.value || jsonb_build_object('requested_instructor_label',labels->(c.value->>'id'))
        order by c.ordinality) into saved_classes from jsonb_array_elements(saved_classes) with ordinality c;
  end if;
  return jsonb_build_object('classes',saved_classes,'slot_ids',slot_ids[1:original_slots],'revision',rev);
end
$$;
