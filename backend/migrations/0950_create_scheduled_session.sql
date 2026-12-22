-- New CSVs have no existing assignments to reconcile. Create the session,
-- its blank instructor slots and all lesson dates together. A failure in the
-- schedule must not leave a half-created session that blocks a second upload.
create function public.create_scheduled_session(
  p_fields jsonb, p_classes jsonb, p_new_slots integer, p_centre_name text
) returns jsonb
  language plpgsql security invoker set search_path = ''
as $$
declare
  sid uuid := public.create_csv_session(p_fields);
  rev integer;
  saved_name text;
  schedule jsonb;
begin
  select s.revision, c.name into strict rev, saved_name
    from public.sessions s join public.centres c on c.id = s.centre_id
    where s.id = sid;
  -- The selected centre may have been renamed since the user saw the CSV
  -- preview. Check its stored name before saving any assignments.
  if p_centre_name is null or lower(btrim(regexp_replace(saved_name, '[[:space:]]+', ' ', 'g')))
      is distinct from lower(btrim(regexp_replace(p_centre_name, '[[:space:]]+', ' ', 'g'))) then
    raise exception 'centre changed since preview' using errcode = '40001';
  end if;

  schedule := public.save_csv_schedule(sid, p_classes, p_new_slots, rev);
  return jsonb_build_object('session_id', sid, 'slot_ids', schedule->'slot_ids',
    'detail', public.my_session_snapshot(sid, null));
end
$$;

revoke all on function public.create_scheduled_session(jsonb,jsonb,integer,text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_scheduled_session(jsonb,jsonb,integer,text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.create_scheduled_session(jsonb,jsonb,integer,text)','authenticated','EXECUTE');
