-- Both pages read edits for a single session in class and enrolment order.
create index roster_class_level_edits_session_idx
  on public.roster_class_level_edits (session_id, class_id);
create index roster_enrolment_level_edits_session_idx
  on public.roster_enrolment_level_edits (session_id, class_id, enrolment_id);

-- Reuse the session and setup reads so one caller sees the same roles, layout
-- and private progress. Project only the fields used by the selected page.
create function public.my_roster_page(p_session uuid, p_include text)
  returns jsonb language plpgsql stable strict security invoker set search_path = ''
as $$
declare
  setup jsonb;
  detail jsonb;
  result jsonb;
begin
  if p_include = 'print' then
    setup := public.my_setup_snapshot(p_session);
    detail := setup->'detail';
  elsif p_include = 'rosters' then
    detail := public.my_session_snapshot(p_session, null);
  else
    raise exception 'invalid selection' using errcode = '22023';
  end if;
  result := jsonb_build_object('detail', detail);
  if detail#>>'{sessions,0,id}' is distinct from p_session::text then
    return result;
  end if;

  result := result || jsonb_build_object('edits', jsonb_build_object(
    'classes', coalesce((select jsonb_agg(jsonb_build_object(
      'class_id', e.class_id, 'level', e.level) order by e.class_id)
      from public.roster_class_level_edits e where e.session_id = p_session), '[]'::jsonb),
    'enrolments', coalesce((select jsonb_agg(jsonb_build_object(
      'class_id', e.class_id, 'enrolment_id', e.enrolment_id, 'level', e.level)
      order by e.class_id, e.enrolment_id)
      from public.roster_enrolment_level_edits e where e.session_id = p_session), '[]'::jsonb)));

  if p_include = 'rosters' then
    -- Responsible supervisors can see other owners' rows under RLS. The
    -- caller's custom roster list deliberately includes only their own.
    result := result || jsonb_build_object('groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'session_id', g.session_id, 'owner_account_id', g.owner_account_id,
        'label', g.label, 'weekday', g.weekday, 'session_instructor_id', g.session_instructor_id,
        'revision', g.revision,
        'class_ids', array(select c.class_id from public.custom_roster_group_classes c
          where c.group_id = g.id and c.session_id = p_session order by c.class_id),
        'enrolment_ids', array(select m.enrolment_id from public.custom_roster_members m
          where m.group_id = g.id and m.session_id = p_session order by m.enrolment_id))
        order by g.created_at, g.id)
      from public.custom_roster_groups g
      where g.session_id = p_session and g.owner_account_id = (select auth.uid())), '[]'::jsonb));
  elsif setup ? 'progress' then
    -- Match the queue's visible class join, including any retired classes.
    result := result || jsonb_build_object('print', jsonb_build_object(
      'progress', setup->'progress', 'record', setup->'record',
      'pending_updates', (select count(*) from public.print_updates u
        join public.classes c on c.id = u.class_id where c.session_id = p_session)));
  end if;
  return result;
end
$$;

revoke all on function public.my_roster_page(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.my_roster_page(uuid,text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.my_roster_page(uuid,text)','authenticated','EXECUTE');
