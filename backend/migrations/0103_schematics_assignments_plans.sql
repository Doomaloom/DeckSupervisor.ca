-- 0103 schematics, request assignments, lesson plans (M5-3). Policies: 0150; writers: 0120.

-- ---- schematics: the layout of classes, spaces and instructors, keyed to instructor ids ----------
create table public.schematics (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 1048576),
  revision integer not null default 1 check (revision >= 1),
  updated_by_account_id uuid not null references public.profiles(id) on delete restrict,
  updated_at timestamptz not null default now()
);

-- Every object member (key and value) of a jsonb value at any depth, arrays walked through.
create function app_private.jsonb_members(p_value jsonb) returns table (member_key text, member_value jsonb)
  language sql immutable set search_path = ''
as $$
  with recursive walk (k, v) as (
    select null::text, p_value
    union all
    select case when pg_catalog.jsonb_typeof(w.v) = 'object' then e.key end,
           case when pg_catalog.jsonb_typeof(w.v) = 'object' then e.value else a.value end
    from walk w
    left join lateral pg_catalog.jsonb_each(case when pg_catalog.jsonb_typeof(w.v) = 'object' then w.v end) e on true
    left join lateral pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(w.v) = 'array' then w.v end) a on true
    where pg_catalog.jsonb_typeof(w.v) in ('object', 'array')
      and (e.key is not null or a.value is not null)
  )
  select k, v from walk where k is not null
$$;
revoke all on function app_private.jsonb_members(jsonb) from public, anon;

-- schematics_no_names: the layout is an ALLOW-LIST, not a deny-list. A stored layout may contain only
--   root:        version (the number 1), cover (boolean), assignments (list, at most 200),
--                spaces (list, at most 200)
--   assignment:  instructorId (a schedule entry of THIS session), classIds (list of at most 50 class
--                ids of this session), lane (integer 0..999), order (integer 0..999)
--   space:       id (a lower-case uuid; the frontend makes ids with crypto.randomUUID()), kind (lane|area|deck|bench|board), x, y, w, h (numbers within
--                +-10000), classId (a class of this session), instructorId (an entry of this session)
-- A machine token is 1..40 characters of A-Z a-z 0-9 _ . : - (no spaces). No other key, no free text
-- label and no other value shape is accepted at any depth, so a name, email, phone or note cannot be
-- stored under any key, spelling or nesting. Instructors and classes are referenced by id only.
create function app_private.schematic_uuid_ok(p jsonb) returns boolean
  language sql immutable set search_path = ''
as $$
  select pg_catalog.jsonb_typeof(p) = 'string'
    and (p #>> '{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;
create function app_private.schematic_num_ok(p jsonb, p_lo numeric, p_hi numeric, p_int boolean) returns boolean
  language sql immutable set search_path = ''
as $$
  select pg_catalog.jsonb_typeof(p) = 'number'
    and (p #>> '{}')::numeric between p_lo and p_hi
    and (not p_int or (p #>> '{}') ~ '^-?[0-9]+$')
$$;
revoke all on function app_private.schematic_uuid_ok(jsonb) from public, anon;
revoke all on function app_private.schematic_num_ok(jsonb, numeric, numeric, boolean) from public, anon;

create function app_private.schematics_no_names() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  d jsonb := new.data;
  a jsonb;
  sp jsonb;
  c jsonb;
  k text;
begin
  if (d - array['version', 'cover', 'assignments', 'spaces']) <> '{}'::jsonb
     or (d ? 'version' and d -> 'version' is distinct from '1'::jsonb)
     or (d ? 'cover' and pg_catalog.jsonb_typeof(d -> 'cover') <> 'boolean')
     or (d ? 'assignments' and (pg_catalog.jsonb_typeof(d -> 'assignments') <> 'array' or pg_catalog.jsonb_array_length(d -> 'assignments') > 200))
     or (d ? 'spaces' and (pg_catalog.jsonb_typeof(d -> 'spaces') <> 'array' or pg_catalog.jsonb_array_length(d -> 'spaces') > 200)) then
    raise exception 'a schematic stores ids, numbers and fixed keys only, never names or free text (root)' using errcode = '23514';
  end if;
  for a in select e.value from pg_catalog.jsonb_array_elements(coalesce(d -> 'assignments', '[]'::jsonb)) e loop
    if pg_catalog.jsonb_typeof(a) <> 'object'
       or (a - array['instructorId', 'classIds', 'lane', 'order']) <> '{}'::jsonb
       or (a ? 'lane' and not app_private.schematic_num_ok(a -> 'lane', 0, 999, true))
       or (a ? 'order' and not app_private.schematic_num_ok(a -> 'order', 0, 999, true))
       or (a ? 'classIds' and (pg_catalog.jsonb_typeof(a -> 'classIds') <> 'array' or pg_catalog.jsonb_array_length(a -> 'classIds') > 50)) then
      raise exception 'a schematic stores ids, numbers and fixed keys only, never names or free text (assignment)' using errcode = '23514';
    end if;
    if a ? 'instructorId' and not (app_private.schematic_uuid_ok(a -> 'instructorId') and exists (
         select 1 from public.session_instructors si
         where si.id = (a ->> 'instructorId')::uuid and si.session_id = new.session_id)) then
      raise exception 'an instructor reference must be a schedule entry of this session' using errcode = '23514';
    end if;
    for c in select e.value from pg_catalog.jsonb_array_elements(coalesce(a -> 'classIds', '[]'::jsonb)) e loop
      if not (app_private.schematic_uuid_ok(c) and exists (
           select 1 from public.classes cl where cl.id = (c #>> '{}')::uuid and cl.session_id = new.session_id)) then
        raise exception 'a class reference must be a class of this session' using errcode = '23514';
      end if;
    end loop;
  end loop;
  for sp in select e.value from pg_catalog.jsonb_array_elements(coalesce(d -> 'spaces', '[]'::jsonb)) e loop
    if pg_catalog.jsonb_typeof(sp) <> 'object'
       or (sp - array['id', 'kind', 'x', 'y', 'w', 'h', 'classId', 'instructorId']) <> '{}'::jsonb
       or (sp ? 'id' and not app_private.schematic_uuid_ok(sp -> 'id'))
       or (sp ? 'kind' and not (pg_catalog.jsonb_typeof(sp -> 'kind') = 'string' and (sp ->> 'kind') in ('lane', 'area', 'deck', 'bench', 'board')))
       or (sp ? 'x' and not app_private.schematic_num_ok(sp -> 'x', -10000, 10000, false))
       or (sp ? 'y' and not app_private.schematic_num_ok(sp -> 'y', -10000, 10000, false))
       or (sp ? 'w' and not app_private.schematic_num_ok(sp -> 'w', -10000, 10000, false))
       or (sp ? 'h' and not app_private.schematic_num_ok(sp -> 'h', -10000, 10000, false)) then
      raise exception 'a schematic stores ids, numbers and fixed keys only, never names or free text (space)' using errcode = '23514';
    end if;
    if sp ? 'instructorId' and not (app_private.schematic_uuid_ok(sp -> 'instructorId') and exists (
         select 1 from public.session_instructors si
         where si.id = (sp ->> 'instructorId')::uuid and si.session_id = new.session_id)) then
      raise exception 'an instructor reference must be a schedule entry of this session' using errcode = '23514';
    end if;
    if sp ? 'classId' and not (app_private.schematic_uuid_ok(sp -> 'classId') and exists (
         select 1 from public.classes cl where cl.id = (sp ->> 'classId')::uuid and cl.session_id = new.session_id)) then
      raise exception 'a class reference must be a class of this session' using errcode = '23514';
    end if;
  end loop;
  return new;
end
$$;
revoke all on function app_private.schematics_no_names() from public, anon;
create trigger schematics_no_names before insert or update on public.schematics
  for each row execute function app_private.schematics_no_names();

-- ---- request_assignments: which instructor an event was requested for, by program and centre -------
create table public.request_assignments (
  id uuid not null default gen_random_uuid() primary key,
  program_id uuid not null references public.programs(id) on delete restrict,
  centre_id uuid not null references public.centres(id) on delete restrict,
  event_id public.label_text not null,
  term public.label_text not null,
  instructor_label public.label_text not null,
  created_by_account_id uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (program_id, centre_id, term, event_id)
);

-- The place and the author of a row never change (delete and add instead); updated_at is the
-- row's own.
create function app_private.request_assignments_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.program_id is distinct from old.program_id
     or new.centre_id is distinct from old.centre_id
     or new.created_by_account_id is distinct from old.created_by_account_id
     or new.created_at is distinct from old.created_at then
    raise exception 'the place and the author of a request assignment never change' using errcode = '42501';
  end if;
  new.updated_at := pg_catalog.now();
  return new;
end
$$;
revoke all on function app_private.request_assignments_guard() from public, anon;
create trigger request_assignments_guard before update on public.request_assignments
  for each row execute function app_private.request_assignments_guard();

-- ---- lesson_plans: weekly plan rows for a class; works without a Team ------------------------------
create table public.lesson_plans (
  session_id uuid not null,
  class_id uuid not null,
  week date not null,
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and pg_column_size(rows) <= 262144),
  revision integer not null default 1 check (revision >= 1),
  updated_by_account_id uuid not null references public.profiles(id) on delete restrict,
  updated_at timestamptz not null default now(),
  primary key (class_id, week),
  foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade
);

-- Port of valid_lesson_workout (backend/supabase_lesson_plan_workouts.sql).
create function app_private.valid_lesson_workout(w jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare
  v_section jsonb; s jsonb; v_timing jsonb; v_total integer := 0; v_key text;
begin
  if jsonb_typeof(w) is distinct from 'object' or not (w ?& array['version','title','sections'])
     or (w - array['version','title','sections']) <> '{}'::jsonb
     or w->>'version' is distinct from '1' or jsonb_typeof(w->'version') is distinct from 'number'
     or jsonb_typeof(w->'title') is distinct from 'string' or char_length(w->>'title') > 200
     or app_private.text_has_contact(w->>'title')
     or regexp_replace(w->>'title', '[[:space:]]', '', 'g') = ''
     or jsonb_typeof(w->'sections') is distinct from 'object'
     or not (w->'sections' ?& array['warmUp','mainSet','coolDown'])
     or ((w->'sections') - array['warmUp','mainSet','coolDown']) <> '{}'::jsonb then
    return false;
  end if;
  foreach v_key in array array['warmUp','mainSet','coolDown'] loop
    v_section := w->'sections'->v_key;
    if jsonb_typeof(v_section) is distinct from 'array' or jsonb_array_length(v_section) = 0 then return false; end if;
    v_total := v_total + jsonb_array_length(v_section);
    if v_total > 100 then return false; end if;
    for s in select e.value from jsonb_array_elements(v_section) e loop
      if jsonb_typeof(s) is distinct from 'object' or not (s ?& array['repetitions','distance','activity','notes'])
         or (s - array['repetitions','distance','activity','notes','timing']) <> '{}'::jsonb
         or jsonb_typeof(s->'repetitions') is distinct from 'number' or (s->>'repetitions') !~ '^[0-9]+$'
         or (s->>'repetitions')::numeric not between 1 and 1000
         or jsonb_typeof(s->'distance') is distinct from 'number' or (s->>'distance') !~ '^[0-9]+$'
         or (s->>'distance')::numeric not between 1 and 10000
         or jsonb_typeof(s->'activity') is distinct from 'string' or char_length(s->>'activity') > 200
         or regexp_replace(s->>'activity', '[[:space:]]', '', 'g') = ''
         or jsonb_typeof(s->'notes') is distinct from 'string' or char_length(s->>'notes') > 1000
         or app_private.text_has_contact(s->>'activity') or app_private.text_has_contact(s->>'notes') then
        return false;
      end if;
      if s ? 'timing' then
        v_timing := s->'timing';
        if jsonb_typeof(v_timing) is distinct from 'object' or not (v_timing ?& array['kind','seconds'])
           or (v_timing - array['kind','seconds']) <> '{}'::jsonb
           or jsonb_typeof(v_timing->'kind') is distinct from 'string' or v_timing->>'kind' not in ('rest','interval')
           or jsonb_typeof(v_timing->'seconds') is distinct from 'number' or (v_timing->>'seconds') !~ '^[0-9]+$'
           or (v_timing->>'seconds')::numeric not between 1 and 3600 then
          return false;
        end if;
      end if;
    end loop;
  end loop;
  return true;
exception when invalid_text_representation or numeric_value_out_of_range then
  return false;
end
$$;
revoke all on function app_private.valid_lesson_workout(jsonb) from public, anon;

-- lesson_plans_valid: port of validate_instructor_plan with workouts. The week must be a lesson
-- date of the session (its weekday, inside its dates); rows are a bounded, validated list.
-- Free text of a lesson plan (skill, activity, workout title, activity and notes) is instructor
-- written activity description, bounded in length. The privacy rules forbid participant names and
-- contact data there; names cannot be detected by a database, so the contract is: bounded keys and
-- lengths, a fixed location list, and no email-like or phone-like text (rejected below).
create function app_private.text_has_contact(p text) returns boolean
  language sql immutable set search_path = ''
as $$
  select p ~ '[^@[:space:]]+@[^@[:space:]]+'
    or p ~ '[0-9]{10}'                                        -- 4165550100
    or p ~ '\([0-9]{3}\)[[:space:]]?[0-9]{3}[-. ]?[0-9]{4}'    -- (416) 555-0100
    or p ~ '[0-9]{3}[-.][0-9]{3}[-.][0-9]{4}'                 -- 416-555-0100, 416.555.0100
    or p ~ '\+[0-9][0-9 .()-]{8,}'                           -- +1 416 555 0100
$$;
revoke all on function app_private.text_has_contact(text) from public, anon;

create function app_private.lesson_plans_valid() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  r jsonb;
  v_session public.sessions;
begin
  select * into v_session from public.sessions s where s.id = new.session_id;
  if not found or new.week < v_session.start_date or new.week > v_session.end_date
     or extract(isodow from new.week)::integer <> v_session.weekday then
    raise exception 'the week must be a lesson date of the session' using errcode = '23514';
  end if;
  if jsonb_typeof(new.rows) is distinct from 'array' then
    raise exception 'rows must be a list' using errcode = '23514';
  end if;
  if jsonb_array_length(new.rows) > 200 then
    raise exception 'Too many activities' using errcode = '23514';
  end if;
  for r in select e.value from jsonb_array_elements(new.rows) e loop
    if jsonb_typeof(r) <> 'object' or not (r ?& array['skill','activity','location','duration'])
       or (r - array['skill','activity','location','duration','workout']) <> '{}'::jsonb
       or jsonb_typeof(r->'skill') <> 'string' or jsonb_typeof(r->'activity') <> 'string'
       or jsonb_typeof(r->'location') <> 'string' or jsonb_typeof(r->'duration') <> 'number'
       or char_length(r->>'skill') > 2000 or octet_length(r->>'activity') > 10000
       or (r->>'location') !~ '^(Lane( [1-9][0-9]?)?|Shallow end|Deep end)$'
       or (r->>'duration') !~ '^[0-9]+$' or (r->>'duration')::numeric not between 1 and 240
       or app_private.text_has_contact(r->>'skill') or app_private.text_has_contact(r->>'activity')
       or (r ? 'workout' and not app_private.valid_lesson_workout(r->'workout')) then
      raise exception 'Invalid activity row' using errcode = '23514';
    end if;
  end loop;
  new.updated_at := pg_catalog.now();
  return new;
end
$$;
revoke all on function app_private.lesson_plans_valid() from public, anon;
create trigger lesson_plans_valid before insert or update on public.lesson_plans
  for each row execute function app_private.lesson_plans_valid();

alter table public.schematics enable row level security;
alter table public.schematics force row level security;
alter table public.request_assignments enable row level security;
alter table public.request_assignments force row level security;
alter table public.lesson_plans enable row level security;
alter table public.lesson_plans force row level security;
revoke all on public.schematics, public.request_assignments, public.lesson_plans
  from public, anon, authenticated, service_role;

-- Layouts, plans and assignment lists are never wiped by a TRUNCATE (also by cascade).
create trigger schematics_no_truncate before truncate on public.schematics
  for each statement execute function app_private.schedule_no_truncate();
create trigger lesson_plans_no_truncate before truncate on public.lesson_plans
  for each statement execute function app_private.schedule_no_truncate();
create trigger request_assignments_no_truncate before truncate on public.request_assignments
  for each statement execute function app_private.schedule_no_truncate();

-- Layouts and plans are never deleted by anyone (no retention path exists in this block; they go
-- with their session, which is itself never deleted).
create trigger schematics_no_delete before delete on public.schematics
  for each row execute function app_private.schedule_no_delete();
create trigger lesson_plans_no_delete before delete on public.lesson_plans
  for each row execute function app_private.schedule_no_delete();
