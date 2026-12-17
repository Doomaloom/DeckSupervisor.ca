-- Check required columns in every supplied row, including rows in optional tables.
create or replace function app_private.report_value_ok(f jsonb, v jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare
  v_type text := f ->> 'type';
  v_ids text[];
  r jsonb;
begin
  select pg_catalog.array_agg(c.value ->> 'id') into v_ids
    from pg_catalog.jsonb_array_elements(coalesce(f -> 'choices', '[]'::jsonb)) c;
  if v_type in ('text','long_text') then
    return pg_catalog.jsonb_typeof(v) = 'string'
      and pg_catalog.char_length(v #>> '{}') <= coalesce((f ->> 'max_length')::integer, case when v_type = 'text' then 200 else 2000 end)
      and not app_private.text_has_contact(v #>> '{}');
  elsif v_type = 'number' then
    return pg_catalog.jsonb_typeof(v) = 'number'
      and (not f ? 'min' or (v #>> '{}')::numeric >= (f ->> 'min')::numeric)
      and (not f ? 'max' or (v #>> '{}')::numeric <= (f ->> 'max')::numeric);
  elsif v_type = 'choice' then
    return pg_catalog.jsonb_typeof(v) = 'string' and (v #>> '{}') = any (v_ids);
  elsif v_type = 'multi_choice' then
    return pg_catalog.jsonb_typeof(v) = 'array' and pg_catalog.jsonb_array_length(v) <= 30
      and not exists (select 1 from pg_catalog.jsonb_array_elements(v) e
                      where pg_catalog.jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') <> all (v_ids))
      and (select pg_catalog.count(distinct e.value) from pg_catalog.jsonb_array_elements(v) e) = pg_catalog.jsonb_array_length(v);
  elsif v_type = 'yes_no' then
    return pg_catalog.jsonb_typeof(v) = 'boolean';
  elsif v_type = 'date' then
    return pg_catalog.jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and pg_catalog.to_char((v #>> '{}')::date, 'YYYY-MM-DD') = (v #>> '{}');
  elsif v_type = 'table' then
    if pg_catalog.jsonb_typeof(v) <> 'array' or pg_catalog.jsonb_array_length(v) > (f ->> 'max_rows')::integer then return false; end if;
    for r in select e.value from pg_catalog.jsonb_array_elements(v) e loop
      if pg_catalog.jsonb_typeof(r) <> 'object' then return false; end if;
      if exists (
        select 1 from pg_catalog.jsonb_array_elements(f -> 'columns') col
        where (col.value ->> 'required')::boolean
          and coalesce(r ->> (col.value ->> 'id'), '') ~ '^[[:space:]]*$'
      ) then
        return false;
      end if;
      if exists (
        select 1 from pg_catalog.jsonb_each(r) cell
        where not exists (select 1 from pg_catalog.jsonb_array_elements(f -> 'columns') col
                          where col.value ->> 'id' = cell.key and app_private.report_value_ok(col.value, cell.value))) then
        return false;
      end if;
    end loop;
    return true;
  end if;
  return false;
exception when others then
  return false;
end
$$;
