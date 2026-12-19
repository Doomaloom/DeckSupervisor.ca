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
  if v_designation is null or (p_fields->>'program_id')::uuid is distinct from v_program then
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
