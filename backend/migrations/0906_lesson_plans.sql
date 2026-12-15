-- Preserve structured lesson editor content while retaining database validation.
alter table public.lesson_plans add column curriculum_level text
  check (curriculum_level is null or curriculum_level in ('LittleSplash1','LittleSplash2','LittleSplash3','LittleSplash4','LittleSplash5','ParentandTot1','ParentandTot2','ParentandTot3','Splash1','Splash2A','Splash2B','Splash3','Splash4','Splash5','Splash6','Splash7','Splash8','Splash9','SplashFitness','TeenAdult1','TeenAdult2','TeenAdult3'));

create or replace function app_private.lesson_plans_valid() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  r jsonb;
  item jsonb;
  texts text[];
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
       or (r - array['skill','activity','location','duration','workout','equipment','activities']) <> '{}'::jsonb
       or jsonb_typeof(r->'skill') <> 'string' or jsonb_typeof(r->'activity') <> 'string'
       or jsonb_typeof(r->'location') <> 'string' or jsonb_typeof(r->'duration') <> 'number'
       or char_length(r->>'skill') > 2000 or octet_length(r->>'activity') > 10000
       or (r->>'location') !~ '^(Lane( [1-9][0-9]?)?|Shallow end|Deep end)$'
       or (r->>'duration') !~ '^[0-9]+$' or (r->>'duration')::numeric not between 1 and 240
       or app_private.text_has_contact(r->>'skill') or app_private.text_has_contact(r->>'activity')
       or (r ? 'workout' and not app_private.valid_lesson_workout(r->'workout')) then
      raise exception 'Invalid activity row' using errcode = '23514';
    end if;
    if r ? 'equipment' then
      if jsonb_typeof(r->'equipment') <> 'array' or jsonb_array_length(r->'equipment') > 50 then
        raise exception 'Invalid equipment' using errcode = '23514';
      end if;
      for item in select value from jsonb_array_elements(r->'equipment') loop
        if jsonb_typeof(item) <> 'string' or char_length(btrim(item #>> '{}')) not between 1 and 100
           or app_private.text_has_contact(item #>> '{}') then
          raise exception 'Invalid equipment' using errcode = '23514';
        end if;
      end loop;
    end if;
    if r ? 'activities' then
      if jsonb_typeof(r->'activities') <> 'array' or jsonb_array_length(r->'activities') > 100 or r ? 'workout' then
        raise exception 'Invalid activities' using errcode = '23514';
      end if;
      texts := array[]::text[];
      for item in select value from jsonb_array_elements(r->'activities') loop
        if jsonb_typeof(item) <> 'object' or not (item ?& array['kind','text'])
           or (item - array['kind','text']) <> '{}'::jsonb
           or jsonb_typeof(item->'kind') <> 'string' or item->>'kind' not in ('library','custom')
           or jsonb_typeof(item->'text') <> 'string' or char_length(btrim(item->>'text')) = 0
           or octet_length(item->>'text') > 10000 or app_private.text_has_contact(item->>'text') then
          raise exception 'Invalid activity' using errcode = '23514';
        end if;
        texts := array_append(texts, item->>'text');
      end loop;
      if cardinality(texts) > 0 and r->>'activity' <> array_to_string(texts, E'\n\n') then
        raise exception 'Activity text does not match' using errcode = '23514';
      end if;
    end if;
  end loop;
  new.updated_at := pg_catalog.now();
  return new;
end
$$;

-- The URL's session must match the class. Authorization and revision checks remain
-- inside the transaction, so a stale browser cannot overwrite another editor.
create function public.read_lesson_plan(p_session uuid, p_class uuid, p_week date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_plan public.lesson_plans;
begin
  if auth.uid() is null or not exists (select 1 from public.classes where id = p_class and session_id = p_session)
     or not (app_private.can_open_class(auth.uid(), p_class, app_private.clock())
             or app_private.session_responsible(auth.uid(), p_session, app_private.clock())) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_plan from public.lesson_plans where class_id = p_class and week = p_week;
  if not found then return jsonb_build_object('plan', null); end if;
  return jsonb_build_object('plan', to_jsonb(v_plan));
end $$;

create function public.write_lesson_plan(p_session uuid, p_class uuid, p_week date, p_rows jsonb,
                                         p_curriculum_level text, p_expected_revision integer)
returns public.lesson_plans language plpgsql security definer set search_path = '' as $$
declare v_plan public.lesson_plans;
begin
  if auth.uid() is null or not exists (select 1 from public.classes where id = p_class and session_id = p_session)
     or not app_private.can_open_class(auth.uid(), p_class, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_plan from public.save_lesson_plan(p_class, p_week, p_rows, p_expected_revision);
  update public.lesson_plans set curriculum_level = p_curriculum_level
    where class_id = p_class and week = p_week returning * into v_plan;
  return v_plan;
end $$;
revoke all on function public.read_lesson_plan(uuid, uuid, date),
  public.write_lesson_plan(uuid, uuid, date, jsonb, text, integer) from public, anon, service_role;
grant execute on function public.read_lesson_plan(uuid, uuid, date),
  public.write_lesson_plan(uuid, uuid, date, jsonb, text, integer) to authenticated;

-- Extend the sealed function-grant inventory without changing earlier migrations.
do $$
declare
  definition text := pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
  marker constant text := 'expected_fn_grants(object, grantee, privilege) as (' || chr(10) || '    values';
begin
  if strpos(definition, marker) = 0 then
    raise exception 'cannot locate lesson plan grant allow-list';
  end if;
  execute replace(definition, marker, marker ||
    $grants$
      ('public.read_lesson_plan', 'authenticated', 'EXECUTE'),
      ('public.write_lesson_plan', 'authenticated', 'EXECUTE'),$grants$);
end $$;
