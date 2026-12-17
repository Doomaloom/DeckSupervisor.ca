-- An identical resolution is retryable. Opposing choices need a fresh review.
create or replace function public.result_admin(p_session uuid, p_action text, p_body jsonb default '{}'::jsonb)
  returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_at timestamptz;
  c public.result_conflicts; rec jsonb; rev integer; success boolean; original jsonb; v_id uuid; v_n integer;
begin
  if v_uid is null or p_session is null or not app_private.result_supervisor(v_uid, p_session, app_private.clock()) then
    perform app_private.result_denied();
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session::text, 0));
  perform 1 from public.sessions s where s.id = p_session for share;
  v_at := app_private.clock();
  if not app_private.result_supervisor(v_uid, p_session, v_at) then
    perform app_private.result_denied();
  end if;
  if p_action = 'classes' then
    return jsonb_build_object('classes', (select coalesce(jsonb_agg(jsonb_build_object('id', cl.id, 'code', cl.code, 'instructorId', cl.session_instructor_id) order by cl.code), '[]'::jsonb)
      from public.classes cl join public.session_instructors si on si.session_id = cl.session_id and si.id = cl.session_instructor_id
      where cl.session_id = p_session and cl.active and si.active));
  elsif p_action = 'grants' then
    return jsonb_build_object('grants', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'instructorId', instructor_id, 'expiresAt', expires_at, 'revoked', revoked) order by created_at, id), '[]'::jsonb)
      from public.result_grants where session_id = p_session));
  elsif p_action = 'revoke' then
    v_id := app_private.uuid_or_null(p_body->>'id');
    update public.result_grants set revoked = true, revoked_at = v_at, revoke_reason = 'supervisor'
      where session_id = p_session and id = v_id and not revoked;
    get diagnostics v_n = row_count;
    if v_n > 0 then
      perform app_private.write_audit(v_uid, 'result_grant_revoked', 'result_grant', v_id, jsonb_build_object('session_id', p_session), 'allowed');
    end if;
    return '{}'::jsonb;
  elsif p_action = 'resolve' then
    if exists (select 1 from public.sessions s where s.id = p_session and s.archived_at is not null) then
      raise exception 'the session is archived' using errcode = '55000';
    end if;
    select * into c from public.result_conflicts where session_id = p_session and id = app_private.uuid_or_null(p_body->>'id') for update;
    if not found or p_body->>'choice' is null or p_body->>'choice' not in ('current','incoming') then raise exception 'Invalid conflict'; end if;
    if c.resolved then
      if c.resolution = p_body->>'choice' then return '{"resolved":true}'::jsonb; end if;
      raise exception 'Conflict changed; refresh review';
    end if;
    select rr.revision into rev from public.result_records rr where rr.session_id = p_session and rr.record_id = c.operation->>'recordId' for update;
    if coalesce(rev, 0) <> coalesce((p_body->>'expectedRevision')::integer, (c.current_record->>'revision')::integer, 0) then
      raise exception 'Conflict changed; refresh review';
    end if;
    if p_body->>'choice' = 'incoming' then
      -- Revalidate current roster, lesson date, catalog and immutable record identity.
      success := app_private.result_validate(c.operation, p_session);
      select revision, record into rev, rec from public.result_records where session_id = p_session and record_id = c.operation->>'recordId' for update;
      if rec is not null and (rec->>'classId' <> c.operation->>'classId' or rec->>'enrollmentId' <> c.operation->>'enrollmentId'
           or rec->>'kind' <> c.operation->>'kind' or rec->>'lessonDate' <> c.operation->>'lessonDate') then
        raise exception 'Record identity immutable';
      end if;
      select h.record into original from public.result_history h
        where h.session_id = p_session and h.record_id = c.operation->>'recordId' and not (h.record->>'deleted')::boolean order by h.revision limit 1;
      if original is not null and c.operation->>'kind' = 'attempt'
         and (original->>'curriculumVersion' is distinct from c.operation->>'curriculumVersion'
              or (c.operation->>'action' = 'upsert' and (original->'payload'->>'skillId' is distinct from c.operation->'payload'->>'skillId'
                   or original->'payload'->>'createdAt' is distinct from c.operation->'payload'->>'createdAt'))) then
        raise exception 'Attempt identity immutable';
      end if;
      if coalesce(rev, 0) >= 1200 then perform app_private.result_denied(); end if;   -- the supervisor's hard limit
      rev := coalesce(rev, 0) + 1;
      rec := c.operation || jsonb_build_object('revision', rev, 'deleted', c.operation->>'action' = 'delete', 'success', success, 'updatedAt', v_at);
      insert into public.result_records values (p_session, c.operation->>'recordId', c.class_id, (c.operation->>'enrollmentId')::uuid, rev, rec)
        on conflict (session_id, record_id) do update set revision = excluded.revision, record = excluded.record;
      insert into public.result_history (session_id, record_id, revision, record) values (p_session, c.operation->>'recordId', rev, rec);
    end if;
    update public.result_conflicts set resolved = true, resolution = p_body->>'choice', resolved_by = v_uid, resolved_at = v_at where id = c.id;
    perform app_private.write_audit(v_uid, 'result_conflict_resolved', 'result_conflict', c.id, jsonb_build_object('session_id', p_session), 'allowed');
    return '{"resolved":true}'::jsonb;
  end if;
  raise exception 'Invalid action';
end
$$;
