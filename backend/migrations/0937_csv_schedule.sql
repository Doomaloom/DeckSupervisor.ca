-- A changed CSV schedule is one write. The first replacement locks the
-- session and checks the preview revision. Each replacement advances it once.
-- csv_lessons checks responsibility and calendar compatibility under the
-- same lock. Any failure also rolls back new slots and class changes.
create function public.save_csv_schedule(p_session uuid, p_classes jsonb,
  p_new_slots integer, p_expected_revision integer) returns jsonb
  language plpgsql security invoker set search_path = ''
as $$
declare
  roster jsonb;
  first_position integer;
  slot_ids uuid[] := '{}';
  used_slots integer;
  saved_classes jsonb;
  rev integer := p_expected_revision;
begin
  if not app_private.me_session_responsible(p_session) or not exists (
      select from public.sessions s where s.id = p_session and s.archived_at is null
        and s.program_id = '00000000-0000-0000-0000-000000005001') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_classes) is distinct from 'array' or jsonb_array_length(p_classes) not between 1 and 200
     or p_new_slots is null or p_new_slots not between 0 and 100 then
    raise exception 'invalid schedule' using errcode = '22023';
  end if;
  if p_new_slots > 0 then
    -- Keep names, links and sparse positions on the server. Append blank
    -- slots after the last active position, never reuse a retired slot.
    select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'display_name',i.display_name,'position',i.position)
               order by i.position,i.id),'[]'::jsonb), coalesce(max(i.position),-1) + 1
      into roster, first_position from public.session_instructors i
      where i.session_id = p_session and i.active;
    select roster || jsonb_agg(jsonb_build_object('display_name','','position',first_position+n) order by n)
      into roster from generate_series(0,p_new_slots-1) n;
    select array_agg(i.id order by i.position) into slot_ids
      from public.replace_session_instructors(p_session,roster,rev) i
      where i.active and i.position >= first_position;
    rev := rev + 1;

    -- The planner uses zero-based new-N references. Classes can share a
    -- slot across consecutive lessons and arrive in any order.
    select jsonb_agg(case when slot.id is null then c.value
                         else jsonb_set(c.value,'{session_instructor_id}',to_jsonb(slot.id)) end
                       order by c.ordinality), count(distinct slot.id)
      into p_classes, used_slots
      from jsonb_array_elements(p_classes) with ordinality c
      left join unnest(slot_ids) with ordinality slot(id,n)
        on c.value->>'session_instructor_id' = 'new-' || (slot.n-1);
    if used_slots <> p_new_slots then
      raise exception 'unused instructor slot' using errcode = '22023';
    end if;
  end if;

  select jsonb_agg(to_jsonb(c) order by c.code) into saved_classes
    from public.replace_classes(p_session,p_classes,rev) c where c.active;
  rev := rev + 1;
  perform public.csv_lessons(p_session,rev);
  return jsonb_build_object('classes',saved_classes,'slot_ids',slot_ids,'revision',rev);
end
$$;
revoke all on function public.save_csv_schedule(uuid,jsonb,integer,integer) from public, anon, authenticated, service_role;
grant execute on function public.save_csv_schedule(uuid,jsonb,integer,integer) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.save_csv_schedule(uuid,jsonb,integer,integer)','authenticated','EXECUTE');
