-- Coverage is per meeting. A session-wide oversight role or coverage of
-- another class does not authorize matching a swimmer in this class.
create function app_private.covers_supervisor_class(p_actor uuid, p_class uuid)
  returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.coverage_requests r
    join public.coverage_meetings cm on cm.request_id = r.id and cm.holds
    join public.meetings m on m.id = cm.meeting_id
    where r.substitute_account_id = p_actor and r.status = 'accepted' and r.ended_at is null
      and m.class_id = p_class and app_private.coverage_in_force(p_actor, m.id, 'supervisor', app_private.clock()))
$$;
create function app_private.me_covers_supervisor_class(p_class uuid)
  returns boolean language sql stable security definer set search_path = ''
as $$ select app_private.covers_supervisor_class(auth.uid(), p_class) $$;
revoke all on function app_private.covers_supervisor_class(uuid,uuid),
  app_private.me_covers_supervisor_class(uuid) from public, anon, authenticated, service_role;
grant execute on function app_private.me_covers_supervisor_class(uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('app_private.me_covers_supervisor_class(uuid)','authenticated','EXECUTE');

-- Go verifies caller visibility and supplies only class-scoped aliases.
-- Return IDs in request order. Never return a server alias to the browser.
create function public.resolve_roster_batch(p_actor uuid, p_session uuid, p_classes jsonb, p_match_only boolean,
  p_expected_revision integer)
  returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  item record;
  keys text[];
  ids uuid[];
  chunk_ids uuid[];
  first_key integer;
  revision integer;
  seen uuid[] := '{}';
  result jsonb[] := '{}';
begin
  if p_actor is null or p_session is null or p_match_only is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_classes) is distinct from 'array' or jsonb_array_length(p_classes) not between 1 and 200 then
    raise exception 'invalid batch' using errcode = '22023';
  end if;
  if not p_match_only then
    select s.revision into revision from public.sessions s where s.id = p_session and s.archived_at is null for update;
    if not found or not app_private.session_responsible(p_actor, p_session) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if revision is distinct from p_expected_revision then
      raise exception 'stale session' using errcode = '40001';
    end if;
  end if;
  for item in select * from jsonb_to_recordset(p_classes) as i(class_id uuid, match_keys text[]) loop
    if not exists (select 1 from public.classes c join public.sessions s on s.id = c.session_id
                   where c.id = item.class_id and c.session_id = p_session and c.active and s.archived_at is null)
       or (p_match_only and not (app_private.can_open_class(p_actor, item.class_id, app_private.clock())
           or app_private.covers_supervisor_class(p_actor, item.class_id)))
       or (not p_match_only and not app_private.can_supervise_class(p_actor, item.class_id, app_private.clock())) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    keys := item.match_keys;
    if item.class_id = any(seen) or keys is null or cardinality(keys) > 500 then
      raise exception 'invalid class' using errcode = '22023';
    end if;
    seen := array_append(seen, item.class_id);
    revision := null;
    if p_match_only then
      -- As in match_enrolments, never match historical or unconfirmed IDs.
      if exists (select 1 from unnest(keys) k where k is null or k !~ '^[0-9a-f]{64}$') then
        raise exception 'invalid keys' using errcode = '22023';
      end if;
      ids := array(
        select case when count(*) over (partition by k.key) = 1 then confirmed.id end
        from unnest(keys) with ordinality k(key,ord)
        left join (
          select a.match_key, e.id from public.enrolment_aliases a
          join public.enrolments e on e.id=a.enrolment_id and e.class_id=a.class_id and e.active
          join app_private.result_rosters r on r.class_id=a.class_id and e.id=any(r.enrolment_ids)
          where a.class_id=item.class_id
        ) confirmed on confirmed.match_key=k.key
        order by k.ord);
    else
      ids := '{}';
      -- Go withholds ambiguous aliases across the entire class before chunking.
      for first_key in 1..cardinality(keys) by 200 loop
        select array_agg(m.enrolment_id order by m.ordinality) into chunk_ids
          from public.register_enrolments(p_actor, item.class_id, keys[first_key:first_key+199]) with ordinality m;
        ids := ids || chunk_ids;
      end loop;
      select r.revision into revision from app_private.result_rosters r where r.class_id = item.class_id;
      revision := coalesce(revision, 0);
    end if;
    result := array_append(result, jsonb_build_object('class_id',item.class_id,'revision',revision,'enrolment_ids',ids));
  end loop;
  return to_jsonb(result);
end
$$;

-- One transaction across all booked rosters and print baselines. Follow the
-- same advisory-lock order as result writers, then hold the session row
-- through the last revision check. Reuse the single-class validation, audit,
-- and dropped-enrolment handling. Any exception rolls the entire batch back.
create function public.save_roster_batch(p_session uuid, p_expected_revision integer,
  p_rosters jsonb, p_baselines jsonb, p_empty_hash text) returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  item record;
  session_revision integer;
  seen uuid[] := '{}';
  revisions jsonb;
begin
  if auth.uid() is null or p_session is null or not app_private.session_responsible(auth.uid(), p_session) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rosters) is distinct from 'array' or jsonb_array_length(p_rosters) not between 1 and 200
     or jsonb_typeof(p_baselines) is distinct from 'array' or jsonb_array_length(p_baselines) <> jsonb_array_length(p_rosters)
     or p_empty_hash is null then
    raise exception 'invalid batch' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session::text,0));
  select s.revision into session_revision from public.sessions s where s.id = p_session and s.archived_at is null for update;
  if not found or not app_private.session_responsible(auth.uid(), p_session) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if session_revision is distinct from p_expected_revision then
    raise exception 'stale session' using errcode = '40001';
  end if;
  -- Baseline sync treats omitted classes as empty. Require a full snapshot.
  if (select count(*) from public.classes c where c.session_id = p_session and c.active)
     <> jsonb_array_length(p_rosters) then
    raise exception 'incomplete roster' using errcode = '22023';
  end if;
  for item in select * from jsonb_to_recordset(p_rosters) as r(class_id uuid, expected_revision integer, enrolment_ids uuid[]) loop
    if not exists (select 1 from public.classes c where c.session_id = p_session and c.id = item.class_id and c.active) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if item.class_id = any(seen) then
      raise exception 'duplicate class' using errcode = '22023';
    end if;
    seen := array_append(seen, item.class_id);
    perform public.replace_result_roster(item.class_id, item.expected_revision, item.enrolment_ids);
  end loop;
  if exists (select 1 from jsonb_array_elements(p_baselines) b where (b->>'class_id')::uuid <> all(seen)) then
    raise exception 'mismatched print classes' using errcode = '22023';
  end if;
  perform public.sync_print_baselines(p_session, p_baselines, p_empty_hash);
  select jsonb_object_agg(u.class_id, u.revision) into revisions
    from public.print_updates u join jsonb_to_recordset(p_baselines) b(class_id uuid, roster_hash text)
      on u.class_id = b.class_id and u.roster_hash = b.roster_hash;
  return jsonb_build_object('revisions',coalesce(revisions,'{}'::jsonb));
end
$$;

revoke all on function public.resolve_roster_batch(uuid,uuid,jsonb,boolean,integer),
  public.save_roster_batch(uuid,integer,jsonb,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.resolve_roster_batch(uuid,uuid,jsonb,boolean,integer) to service_role;
grant execute on function public.save_roster_batch(uuid,integer,jsonb,jsonb,text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.resolve_roster_batch(uuid,uuid,jsonb,boolean,integer)','service_role','EXECUTE'),
  ('public.save_roster_batch(uuid,integer,jsonb,jsonb,text)','authenticated','EXECUTE');
