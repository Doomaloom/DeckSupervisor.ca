-- When the wizard knows the next step, keep its private bookmark and the
-- shared instructor changes together. The original RPCs still enforce the
-- caller's permissions and lock the same session until both writes finish.
create function public.save_setup_instructors(
  p_session uuid, p_roster jsonb, p_expected_revision integer, p_step text
) returns jsonb
  language plpgsql security invoker set search_path = ''
as $$
declare
  instructors jsonb;
  progress jsonb;
begin
  if p_step is null or p_step not in ('instructors', 'schematic') then
    raise exception 'invalid setup step' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(i) order by i.position, i.id), '[]'::jsonb)
    into instructors
    from public.replace_session_instructors(p_session, p_roster, p_expected_revision) i
    where i.active;

  progress := public.session_setup(p_session, jsonb_build_object('step', p_step));
  return jsonb_build_object('instructors', instructors, 'progress', progress);
end
$$;

revoke all on function public.save_setup_instructors(uuid,jsonb,integer,text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_setup_instructors(uuid,jsonb,integer,text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.save_setup_instructors(uuid,jsonb,integer,text)','authenticated','EXECUTE');
