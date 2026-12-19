-- Private navigation and print choices. Acceptance applies only to the layout
-- and assignments reviewed. Identical imports may bump the session revision.
create table app_private.guided_setup_progress (
  session_id uuid references public.sessions(id) on delete cascade,
  account_id uuid references public.profiles(id) on delete cascade,
  step text check (step in ('instructors','schematic')),
  accepted_revision integer check (accepted_revision > 0),
  accepted_schedule bytea,
  day_one_status text not null default 'pending' check (day_one_status in ('pending','printed','skipped')),
  primary key (session_id, account_id)
);
alter table app_private.guided_setup_progress enable row level security;
alter table app_private.guided_setup_progress force row level security;
revoke all on app_private.guided_setup_progress from public, anon, authenticated, service_role;

create function public.session_setup(p_session uuid, p_patch jsonb) returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_progress app_private.guided_setup_progress;
  v_revision integer;
  v_schedule bytea;
begin
  -- Serialize PATCH with save_schematic and replace_classes without
  -- modifying the shared session or consuming its optimistic revision.
  if p_patch is not null then
    perform 1 from public.sessions where id = p_session and archived_at is null for share;
    if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  end if;
  if v_uid is null or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_patch is not null then
    if jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb
       or p_patch - array['step','acceptedRevision','dayOneStatus'] <> '{}'::jsonb
       or p_patch->>'step' not in ('instructors','schematic')
       or (p_patch ? 'dayOneStatus' and coalesce(p_patch->>'dayOneStatus','') not in ('pending','printed','skipped'))
       or (p_patch->>'acceptedRevision' is not null and (jsonb_typeof(p_patch->'acceptedRevision') <> 'number'
           or p_patch->>'acceptedRevision' !~ '^[1-9][0-9]{0,9}$')) then
      raise exception 'invalid progress' using errcode = '22023';
    end if;
    insert into app_private.guided_setup_progress(session_id,account_id)
      values (p_session,v_uid) on conflict do nothing;
  end if;
  select * into v_progress from app_private.guided_setup_progress
    where session_id = p_session and account_id = v_uid;

  if v_progress.accepted_revision is not null or p_patch->>'acceptedRevision' is not null then
    select revision into v_revision from public.schematics where session_id = p_session;
    select sha256(convert_to(jsonb_build_array(
      (select jsonb_agg(jsonb_build_array(c.id,c.session_instructor_id,c.level,c.pool_id,c.start_time,c.end_time) order by c.id)
         from public.classes c where c.session_id = p_session and c.active),
      (select jsonb_agg(i.id order by i.id) from public.session_instructors i where i.session_id = p_session and i.active)
    )::text,'UTF8')) into v_schedule;
  end if;

  if p_patch is not null then
    if p_patch->>'acceptedRevision' is not null and p_patch->>'acceptedRevision' is distinct from v_revision::text then
      raise exception 'stale layout' using errcode = '40001';
    end if;
    update app_private.guided_setup_progress set
      step = case when p_patch ? 'step' then p_patch->>'step' else step end,
      accepted_revision = case when p_patch ? 'acceptedRevision' then (p_patch->>'acceptedRevision')::integer else accepted_revision end,
      accepted_schedule = case when p_patch ? 'acceptedRevision' then v_schedule else accepted_schedule end,
      day_one_status = coalesce(p_patch->>'dayOneStatus',day_one_status)
    where session_id = p_session and account_id = v_uid returning * into v_progress;
  end if;
  return jsonb_build_object('step',v_progress.step,
    'acceptedRevision',case when v_progress.accepted_revision = v_revision and v_progress.accepted_schedule = v_schedule then v_revision end,
    'dayOneStatus',coalesce(v_progress.day_one_status,'pending'));
end
$$;

-- Only Go supplies the actor and keyed aliases. One snapshot covers access,
-- confirmations and resolution. A historical alias alone grants no match.
create function public.match_enrolments(p_actor uuid, p_class uuid, p_match_keys text[])
  returns table (match_key text, enrolment_id uuid)
  language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_actor is null or not app_private.can_open_class(p_actor,p_class,app_private.clock())
     or not exists (select 1 from public.classes c join public.sessions s on s.id=c.session_id
                    where c.id=p_class and c.active and s.archived_at is null) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_match_keys is null or cardinality(p_match_keys) not between 1 and 200
     or exists (select 1 from unnest(p_match_keys) k where k is null or k !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid keys' using errcode = '22023';
  end if;
  return query
    select keys.k, case when count(*) over (partition by keys.k) = 1 then confirmed.id end
    from unnest(p_match_keys) with ordinality as keys(k,ord)
    left join (
      select a.match_key, e.id from public.enrolment_aliases a
      join public.enrolments e on e.id=a.enrolment_id and e.class_id=a.class_id and e.active
      join app_private.result_rosters r on r.class_id=a.class_id and e.id=any(r.enrolment_ids)
      where a.class_id=p_class
    ) confirmed on confirmed.match_key=keys.k
    order by keys.ord;
end
$$;

revoke all on function public.session_setup(uuid,jsonb), public.match_enrolments(uuid,uuid,text[]) from public, anon, authenticated, service_role;
grant execute on function public.session_setup(uuid,jsonb) to authenticated;
grant execute on function public.match_enrolments(uuid,uuid,text[]) to service_role;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.session_setup(uuid,jsonb)','authenticated','EXECUTE'),
  ('public.match_enrolments(uuid,uuid,text[])','service_role','EXECUTE');
