-- Preserve the order and partial outcomes of individual assignment inserts.
-- The existing insert and select policies apply to every returned row.
create function public.create_request_assignments(p_assignments jsonb)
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
        (program_id, centre_id, event_id, term, instructor_label, created_by_account_id)
      values ((item->>'program_id')::uuid, (item->>'centre_id')::uuid,
        item->>'event_id', item->>'term', item->>'instructor_label', actor)
      returning * into saved;
      results := array_append(results, to_jsonb(saved));
    exception when insufficient_privilege or integrity_constraint_violation or data_exception then
      results := array_append(results, null::jsonb);
    end;
  end loop;
  return jsonb_build_object('assignments', results);
end
$$;

revoke all on function public.create_request_assignments(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_request_assignments(jsonb) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.create_request_assignments(jsonb)','authenticated','EXECUTE');
