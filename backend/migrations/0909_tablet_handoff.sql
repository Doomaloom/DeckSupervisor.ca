-- A private mint core is callable only by the authenticated, atomic claim wrapper below.
-- Keep this body aligned with 0320_result_rpcs.sql when result_mint changes.
create function app_private.tablet_mint_bound(p_session uuid, p_creator uuid, p_body jsonb)
  returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  v_at timestamptz;
  v_entry uuid; si public.session_instructors; v_holder uuid; v_super boolean;
  classes uuid[] := array[]::uuid[]; enrollments uuid[] := array[]::uuid[];
  c jsonb; e jsonb; g public.result_grants; v_cls uuid; v_reqs uuid[] := array[]::uuid[]; v_req uuid; v_cover boolean; v_creq uuid;
begin
  if p_session is null or p_creator is null then
    perform app_private.result_denied();
  end if;
  if pg_catalog.octet_length(p_body::text) > 2097152 then raise exception 'Mint body too large'; end if;   -- a mint call is at most 2 MiB
  v_entry := app_private.uuid_or_null(case when jsonb_typeof(p_body) = 'object' then p_body->>'instructorId' end);
  v_super := app_private.result_supervisor(p_creator, p_session, app_private.clock());
  -- a creator that is no supervisor must be the holder (own link on that very entry, or named holder)
  if not v_super and coalesce(app_private.uuid_or_null(case when jsonb_typeof(p_body) = 'object' then p_body->>'holderId' end),
       (select x.account_id from public.session_instructors x where x.id = v_entry and x.session_id = p_session)) is distinct from p_creator then
    perform app_private.result_denied();
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session::text, 0));
  if jsonb_typeof(p_body) is distinct from 'object'
     or p_body - array['schemaVersion','sessionId','datasetId','instructorId','courses','uploadHash','readHash','holderId'] <> '{}'::jsonb
     or (p_body ? 'sessionId' and app_private.uuid_or_null(p_body->>'sessionId') is distinct from p_session)
     or not exists (select 1 from public.result_datasets where session_id = p_session and dataset_id = p_body->>'datasetId')
     or coalesce(p_body->>'uploadHash', '') !~ '^[a-f0-9]{64}$' or coalesce(p_body->>'readHash', '') !~ '^[a-f0-9]{64}$'
     or p_body->>'uploadHash' = p_body->>'readHash'
     or jsonb_typeof(p_body->'courses') is distinct from 'array'
     or jsonb_array_length(p_body->'courses') not between 1 and 50 then
    raise exception 'Invalid binding';
  end if;
  for c in select value from jsonb_array_elements(p_body->'courses') loop
    v_cls := app_private.uuid_or_null(c->>'classId');
    if v_cls is null then raise exception 'Invalid class binding'; end if;
    classes := array_append(classes, v_cls);
  end loop;
  v_holder := app_private.uuid_or_null(p_body->>'holderId');
  select * into si from public.session_instructors x where x.id = v_entry and x.session_id = p_session;
  v_holder := coalesce(v_holder, si.account_id);
  if v_holder is null then raise exception 'Invalid class binding'; end if;
  perform app_private.result_lock_chain(p_session, classes, array[v_holder, p_creator]);
  v_at := app_private.clock();
  select * into si from public.session_instructors x where x.id = v_entry and x.session_id = p_session for share;
  -- creator authority, evaluated under the locks: a supervisor of the session, or the holder
  if not (app_private.result_supervisor(p_creator, p_session, v_at) or p_creator = v_holder) then
    perform app_private.result_denied();
  end if;
  if exists (select 1 from public.sessions s where s.id = p_session and s.archived_at is not null) then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  -- When the creator is neither the holder nor the session's responsible supervisor, his authority is
  -- accepted supervisor coverage: the grant is bound to that request and honoured only under it.
  if p_creator <> v_holder and not app_private.session_responsible(p_creator, p_session, v_at) then
    select cm.request_id into v_creq
      from public.meetings m join public.classes cc on cc.id = m.class_id
      join public.coverage_meetings cm on cm.meeting_id = m.id
      join public.coverage_requests rq on rq.id = cm.request_id and rq.substitute_account_id = p_creator
      join public.duties dd on dd.id = rq.duty_id and dd.role_code = 'supervisor'
      where cc.session_id = p_session and cm.holds and app_private.coverage_in_force(p_creator, m.id, 'supervisor', v_at)
      order by rq.access_end desc, rq.id limit 1;
  end if;
  v_cover := si.account_id is distinct from v_holder;
  if si.id is null or not si.active or not app_private.account_confirmed(v_holder) then raise exception 'Invalid class binding'; end if;
  for c in select value from jsonb_array_elements(p_body->'courses') loop
    v_cls := (c->>'classId')::uuid;
    if not exists (select 1 from public.result_courses rc join public.classes cl on cl.session_id = rc.session_id and cl.id = rc.class_id
                   where rc.session_id = p_session and rc.source_id = c->>'sourceId' and rc.class_id = v_cls
                     and rc.instructor_id = v_entry and cl.session_instructor_id = v_entry and cl.active) then
      raise exception 'Invalid class binding';
    end if;
    if not v_cover then
      if not app_private.class_assigned(v_holder, v_cls, v_at) then raise exception 'Invalid class binding'; end if;
    else
      select coalesce(array_agg(distinct cm.request_id), array[]::uuid[]) into v_reqs
        from public.meetings m join public.coverage_meetings cm on cm.meeting_id = m.id
        join public.coverage_requests rq on rq.id = cm.request_id and rq.substitute_account_id = v_holder
        join public.duties dd on dd.id = rq.duty_id and dd.role_code = 'instructor'
        where m.class_id = v_cls and cm.holds and app_private.coverage_in_force(v_holder, m.id, 'instructor', v_at);
      if cardinality(v_reqs) <> 1 or (v_req is not null and v_req <> v_reqs[1]) then raise exception 'Invalid class binding'; end if;
      v_req := v_reqs[1];
    end if;
    if jsonb_typeof(c->'swimmers') is distinct from 'array' or jsonb_array_length(c->'swimmers') > 500 then raise exception 'Invalid roster'; end if;
    for e in select value from jsonb_array_elements(c->'swimmers') loop
      if not exists (select 1 from public.result_enrollments re where re.session_id = p_session and re.course_id = c->>'sourceId'
                       and re.source_id = e->>'sourceId' and re.enrollment_id = app_private.uuid_or_null(e->>'enrollmentId') and re.active) then
        raise exception 'Invalid enrollment binding';
      end if;
      enrollments := array_append(enrollments, (e->>'enrollmentId')::uuid);
    end loop;
  end loop;
  if cardinality(enrollments) > 1000 then raise exception 'Invalid roster'; end if;
  if (select count(*) from public.result_grants x where x.session_id = p_session and not x.revoked and x.expires_at > v_at) >= 1000 then
    raise exception 'too many active grants' using errcode = '22023';
  end if;
  insert into public.result_grants (session_id, creator_id, holder_account_id, instructor_id, link_stamp, coverage_request_id, creator_coverage_request_id, class_ids, enrollment_ids,
      upload_hash, read_hash, created_at, expires_at, read_expires_at)
    values (p_session, p_creator, v_holder, v_entry, case when v_cover then null else si.linked_at end, case when v_cover then v_req end, v_creq,
      classes, enrollments, p_body->>'uploadHash', p_body->>'readHash', v_at, v_at + interval '30 days', v_at + interval '12 hours')
    returning * into g;
  perform app_private.write_audit(p_creator, 'result_grant_minted', 'result_grant', g.id, jsonb_build_object('session_id', p_session), 'allowed');
  return jsonb_build_object('id', g.id, 'expiresAt', g.expires_at);
end
$$;
revoke all on function app_private.tablet_mint_bound(uuid,uuid,jsonb) from public, anon, authenticated, service_role;

-- Claim, consume encrypted content, and issue a bound grant in one transaction.
-- The API generates both random token hashes; p_body is ID-only binding metadata.
create function public.approve_tablet_handoff(p_ref text, p_body jsonb, p_recipient uuid, p_handoff uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare h public.handoffs; classes uuid[]; body_classes uuid[]; claim record; ct bytea; grant_info jsonb; body jsonb;
begin
 if not app_private.result_is_service() or p_recipient is null or p_handoff is null or p_ref is null or p_ref !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_body) is distinct from 'object' then perform app_private.deny(); end if;
 perform pg_catalog.set_config('request.jwt.claims', jsonb_build_object('sub',p_recipient::text,'role','authenticated')::text, true);
 select * into h from public.handoffs where ref_hash=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_ref,'UTF8')),'hex');
 if not found or h.kind <> 'device_package' or h.id is distinct from p_handoff or h.recipient_account_id is distinct from auth.uid() then perform app_private.deny(); end if;
 select array_agg(class_id order by class_id) into classes from public.handoff_classes where handoff_id=h.id;
 if classes is null or jsonb_typeof(p_body->'courses') is distinct from 'array' then perform app_private.deny(); end if;
 select array_agg(distinct app_private.uuid_or_null(x->>'classId') order by app_private.uuid_or_null(x->>'classId')) into body_classes from jsonb_array_elements(p_body->'courses') x;
 if body_classes is distinct from classes or jsonb_array_length(p_body->'courses') <> cardinality(classes) then perform app_private.deny(); end if;
 body := p_body || jsonb_build_object('holderId',auth.uid()::text);
 -- Results writers acquire session/chain locks before touching handoff rows.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(h.session_id::text,0));
 perform app_private.result_lock_chain(h.session_id,classes,array[h.sender_account_id,h.recipient_account_id]);
 select * into claim from app_private.claim_device_handoff(p_ref);
 if claim.handoff_id is distinct from h.id then perform app_private.deny(); end if;
 ct := public.read_handoff_content(h.id);
 grant_info := app_private.tablet_mint_bound(h.session_id,h.sender_account_id,body);
 return jsonb_build_object('handoff_id',h.id,'content_key',pg_catalog.encode(claim.content_key,'base64'),
   'ciphertext',pg_catalog.encode(ct,'base64'),'expires_at',claim.expires_at,'grant',grant_info);
end $$;
revoke all on function public.approve_tablet_handoff(text,jsonb,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.approve_tablet_handoff(text,jsonb,uuid,uuid) to service_role;

do $$
declare definition text:=pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
 marker constant text:='expected_fn_grants(object, grantee, privilege) as ('||chr(10)||'    values';
begin
 if strpos(definition,marker)=0 then raise exception 'cannot locate grant allow-list'; end if;
 execute replace(definition,marker,marker||$grants$
 ('public.approve_tablet_handoff','service_role','EXECUTE'),$grants$);
end $$;
