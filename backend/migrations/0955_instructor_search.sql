alter table public.profiles add column instructor_search boolean not null default false;

create function public.update_my_profile_preferences(
  p_first_name text, p_last_name text, p_preferred_location text, p_search boolean
) returns public.profiles language plpgsql security definer set search_path = ''
as $$
declare
  saved public.profiles;
begin
  perform public.update_my_profile(p_first_name, p_last_name, p_preferred_location);
  update public.profiles set instructor_search = p_search
    where id = auth.uid() returning * into saved;
  return saved;
end
$$;

create function public.search_instructor_accounts(p_session uuid, p_query text)
  returns table (id uuid, display_name text)
  language plpgsql security definer set search_path = ''
as $$
declare
  needle text := lower(btrim(p_query));
begin
  if auth.uid() is null or not app_private.me_usable()
     or app_private.can_manage_session(auth.uid(), p_session, app_private.clock()) is not true
     or not exists (select from public.profiles p where p.id = auth.uid() and p.instructor_search) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if needle is null or length(needle) not between 2 and 120 then
    raise exception 'invalid name query' using errcode = '22023';
  end if;
  return query
    select p.id, concat_ws(' ',p.first_name,p.last_name)
    from public.profiles p
    where strpos(lower(concat_ws(' ',p.first_name,p.last_name)), needle) > 0
      and app_private.account_confirmed(p.id)
    order by 2, 1 limit 10;
end
$$;

revoke all on function public.update_my_profile_preferences(text,text,text,boolean),
  public.search_instructor_accounts(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.update_my_profile_preferences(text,text,text,boolean),
  public.search_instructor_accounts(uuid,text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.update_my_profile_preferences(text,text,text,boolean)','authenticated','EXECUTE'),
  ('public.search_instructor_accounts(uuid,text)','authenticated','EXECUTE');

create or replace function public.my_account_snapshot(p_home boolean)
  returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  caps jsonb := public.my_capabilities();
  actor uuid := auth.uid();
begin
  return jsonb_build_object(
    'capabilities', caps,
    'profile', (select jsonb_build_object(
      'id',p.id,'email',p.email,'first_name',p.first_name,'last_name',p.last_name,'preferred_location',p.preferred_location,
      'instructor_search',p.instructor_search)
      from public.profiles p where p.id = actor),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object(
      'team_id',m.team_id,'role',m.role,
      'teams',case when t.id is not null then jsonb_build_object('name',t.name) end) order by m.team_id)
      from public.team_members m left join public.teams t on t.id=m.team_id where m.account_id=actor),'[]'::jsonb),
    'invites', coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'team_id',i.team_id,'invitee_account_id',i.invitee_account_id,'status',i.status,
      'teams',case when n.team_id is not null then jsonb_build_object('name',n.name) end) order by i.created_at,i.id)
      from public.team_invites i left join public.my_pending_team_names() n on n.team_id=i.team_id
      where i.invitee_account_id=actor and i.status='pending'),'[]'::jsonb),
    'home',case when p_home and (caps->>'emailConfirmed')::boolean then
        public.my_swimming_home(caps->'roles' @> '[{"role":"instructor","programId":null}]'::jsonb) end);
end
$$;

create or replace function public.replace_session_instructors(p_session uuid, p_roster jsonb, p_expected_revision integer)
  returns setof public.session_instructors
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.sessions;
  v_el jsonb;
  v_id uuid;
  v_pos integer := 0;
  v_seen uuid[] := '{}';
  v_prior public.session_instructors;
begin
  select * into v_row from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_row.revision is distinct from p_expected_revision then
    raise exception 'the session changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
  end if;
  if jsonb_typeof(p_roster) is distinct from 'array' or jsonb_array_length(p_roster) > 100 then
    raise exception 'the roster must be a list of at most 100 entries' using errcode = '22023';
  end if;
  for v_el in select e.value from jsonb_array_elements(p_roster) e loop
    if jsonb_typeof(v_el) <> 'object' or exists (
         select 1 from jsonb_object_keys(v_el) k where k <> all (array['id','display_name','position','link_account_id']))
       or jsonb_typeof(v_el -> 'display_name') is distinct from 'string' then
      raise exception 'invalid roster entry' using errcode = '22023';
    end if;
    v_id := (v_el ->> 'id')::uuid;
    if v_id is not null then
      if v_id = any (v_seen) then
        raise exception 'duplicate roster entry' using errcode = '22023';
      end if;
      select * into v_prior from public.session_instructors si
        where si.id = v_id and si.session_id = p_session for update;
      if not found then
        raise exception 'unknown schedule entry' using errcode = '22023';
      end if;
      if not v_prior.active then
        raise exception 'the schedule entry was removed' using errcode = '22023';
      end if;
      update public.session_instructors
        set display_name = v_el ->> 'display_name', position = coalesce((v_el ->> 'position')::integer, v_pos)
        where id = v_id;
    else
      insert into public.session_instructors (session_id, display_name, position)
        values (p_session, v_el ->> 'display_name', coalesce((v_el ->> 'position')::integer, v_pos))
        returning id into v_id;
    end if;
    v_seen := v_seen || v_id;
    v_pos := v_pos + 1;
  end loop;
  perform app_private.end_duty_coverage(d.id, v_uid, 'manager')
    from public.duties d join public.session_instructors si on si.id = d.session_instructor_id
    where si.session_id = p_session and si.active and si.id <> all (v_seen) and d.cancelled_at is null;
  update public.session_instructors set active = false
    where session_id = p_session and active and id <> all (v_seen);
  -- Only an explicit selection creates a link. Run after removals so the same
  -- account can move to a newly added row without violating uniqueness.
  for v_el, v_pos in select value, ordinality from jsonb_array_elements(p_roster) with ordinality loop
    if v_el ? 'link_account_id' then
      v_id := v_seen[v_pos];
      if exists (select from public.session_instructors where id = v_id and account_id is not null) then
        raise exception 'already linked' using errcode = '40001';
      end if;
      perform public.link_session_instructor(p_session, v_id, (v_el ->> 'link_account_id')::uuid);
    end if;
  end loop;
  update public.sessions set updated_at = updated_at where id = p_session;
  return query select si.* from public.session_instructors si
    where si.session_id = p_session order by si.position, si.id;
end
$$;
