-- 0320 results RPCs (M5-5): result_registry, result_apply, result_snapshot, result_admin, result_mint.
-- Same names, argument names, argument order and JSON shapes as the old backend/supabase_results_sync.sql
-- (the Go server and the tablet depend on them); only the authority behind them is new:
--   * website callers: supervisor tools of the session, or the class itself (own link or accepted
--     coverage in force), through the 0110 predicates, evaluated at clock() on every call;
--   * tablets (token callers): the privileged server client passes the token as p_token; the token
--     only NAMES a grant, which is honoured while unexpired, unrevoked, the session is unarchived,
--     its creator still has authority and its HOLDER still holds every class (0310 result_use_grant).
-- Every refusal of authority is the same 42501 'not allowed' (unknown or forbidden session, grant,
-- token, class). 40001 / 55000 are not used for authority. An accepted operation is never applied
-- twice (receipt per session and operation id, serialised by the session lock); a stale revision
-- records a conflict. Writers lock in the order: session lock, session, entry, class, coverage
-- requests, grant, result rows.

-- ---------------------------------------------------------------------------------------------
create function public.result_registry(p_session uuid, p_body jsonb default null, p_reconcile boolean default false)
  returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_at timestamptz;
  v_super boolean;
  c jsonb; e jsonb; old public.result_courses; ds text; result jsonb;
begin
  if v_uid is null or p_session is null then
    perform app_private.result_denied();
  end if;
  if p_body is not null then
    if not app_private.result_supervisor(v_uid, p_session, app_private.clock()) then
      perform app_private.result_denied();
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session::text, 0));
    perform 1 from public.sessions s where s.id = p_session for share;
    v_at := app_private.clock();
    if not app_private.result_supervisor(v_uid, p_session, v_at) then
      perform app_private.result_denied();
    end if;
    if exists (select 1 from public.sessions s where s.id = p_session and s.archived_at is not null) then
      raise exception 'the session is archived' using errcode = '55000';
    end if;
    -- Total size caps of one call: a registry 16 MiB of JSON text, an alias reconciliation 1 KiB.
    if (p_reconcile and pg_catalog.octet_length(p_body::text) > 1024)
       or pg_catalog.octet_length(p_body::text) > 16777216 then
      raise exception 'Registry too large';
    end if;
    if p_reconcile then
      if jsonb_typeof(p_body) is distinct from 'object'
         or p_body - array['courseId','swimmerId','enrollmentId','matchKey'] <> '{}'::jsonb
         or not exists (select 1 from public.result_enrollments where session_id = p_session and course_id = p_body->>'courseId'
                          and source_id = p_body->>'swimmerId' and enrollment_id = app_private.uuid_or_null(p_body->>'enrollmentId')) then
        raise exception 'Invalid alias';
      end if;
      insert into public.result_aliases values (p_session, (p_body->>'enrollmentId')::uuid, p_body->>'matchKey')
        on conflict (session_id, enrollment_id, match_key) do nothing;
      perform app_private.write_audit(v_uid, 'result_alias_reconciled', 'session', p_session,
        jsonb_build_object('session_id', p_session), 'allowed');
    else
      if jsonb_typeof(p_body) is distinct from 'object'
         or p_body - array['schemaVersion','sessionId','datasetId','courses'] <> '{}'::jsonb
         or (p_body->>'sessionId')::uuid is distinct from p_session
         or coalesce(p_body->>'datasetId','') !~ '^decksupervisor:[a-fA-F0-9-]{36}$'
         or p_body->>'schemaVersion' is distinct from '1'
         or jsonb_typeof(p_body->'courses') is distinct from 'array'
         or jsonb_array_length(p_body->'courses') > 200 then
        raise exception 'Invalid registry';
      end if;
      insert into public.result_datasets (session_id, dataset_id, created_at) values (p_session, p_body->>'datasetId', v_at)
        on conflict do nothing;
      select dataset_id into ds from public.result_datasets where session_id = p_session;
      if ds <> p_body->>'datasetId' then raise exception 'Dataset identity immutable'; end if;
      update public.result_enrollments set active = false where session_id = p_session;
      for c in select value from jsonb_array_elements(p_body->'courses') loop
        if c - array['sourceId','classId','instructorId','lessonDates','swimmers'] <> '{}'::jsonb
           or not app_private.result_source_id_ok(c->>'sourceId', true)
           or not exists (select 1 from public.classes cl
                          join public.session_instructors si on si.session_id = cl.session_id and si.id = cl.session_instructor_id
                          where cl.session_id = p_session and cl.id = (c->>'classId')::uuid and cl.active and si.active
                            and cl.session_instructor_id = (c->>'instructorId')::uuid) then
          raise exception 'Invalid class binding';
        end if;
        if jsonb_typeof(c->'lessonDates') is distinct from 'array' or jsonb_array_length(c->'lessonDates') not between 1 and 366 then
          raise exception 'Invalid lesson dates';
        end if;
        for e in select value from jsonb_array_elements(c->'lessonDates') loop
          if e#>>'{}' !~ '^\d{4}-\d{2}-\d{2}$' or (e#>>'{}')::date::text <> e#>>'{}' then raise exception 'Invalid date'; end if;
        end loop;
        select * into old from public.result_courses where session_id = p_session and source_id = c->>'sourceId';
        if found and old.class_id <> (c->>'classId')::uuid then raise exception 'Course identity immutable'; end if;
        insert into public.result_courses values (p_session, c->>'sourceId', (c->>'classId')::uuid, (c->>'instructorId')::uuid, c->'lessonDates')
          on conflict (session_id, source_id) do update set instructor_id = excluded.instructor_id, lesson_dates = excluded.lesson_dates;
        if jsonb_typeof(c->'swimmers') is distinct from 'array' or jsonb_array_length(c->'swimmers') > 500 then
          raise exception 'Invalid swimmers';
        end if;
        for e in select value from jsonb_array_elements(c->'swimmers') loop
          if e - array['sourceId','enrollmentId','matchKey','matchKeys','active'] <> '{}'::jsonb
             or not app_private.result_source_id_ok(e->>'sourceId', false)
             or (e ? 'matchKeys' and (jsonb_typeof(e->'matchKeys') is distinct from 'array' or jsonb_array_length(e->'matchKeys') > 20)) then
            raise exception 'Invalid swimmer identity';
          end if;
          if exists (select 1 from public.result_enrollments where session_id = p_session and course_id = c->>'sourceId'
                       and source_id = e->>'sourceId' and enrollment_id <> (e->>'enrollmentId')::uuid) then
            raise exception 'Enrollment identity immutable';
          end if;
          insert into public.result_enrollments values (p_session, c->>'sourceId', e->>'sourceId', (e->>'enrollmentId')::uuid, coalesce((e->>'active')::boolean, true))
            on conflict (session_id, course_id, source_id) do update set active = excluded.active;
          if exists (select 1 from public.result_aliases where session_id = p_session and enrollment_id = (e->>'enrollmentId')::uuid)
             and not exists (select 1 from public.result_aliases where session_id = p_session and enrollment_id = (e->>'enrollmentId')::uuid
                               and match_key = e->>'matchKey') then
            raise exception 'Explicit alias reconciliation required';
          end if;
          insert into public.result_aliases values (p_session, (e->>'enrollmentId')::uuid, e->>'matchKey')
            on conflict (session_id, enrollment_id, match_key) do nothing;
        end loop;
      end loop;
      -- growth over many calls: the registry of one session is bounded as a whole
      if (select count(*) from public.result_enrollments where session_id = p_session) > 100000 then
        raise exception 'Registry grew too large';
      end if;
      perform app_private.write_audit(v_uid, 'result_registry_saved', 'session', p_session,
        jsonb_build_object('session_id', p_session), 'allowed');
    end if;
  end if;
  v_at := app_private.clock();
  v_super := app_private.result_supervisor(v_uid, p_session, v_at);
  select dataset_id into ds from public.result_datasets where session_id = p_session;
  if not v_super and not exists (select 1 from public.result_courses rc where rc.session_id = p_session
                                   and app_private.result_class_access(p_session, rc.class_id, v_uid, v_at)) then
    perform app_private.result_denied();
  end if;
  if ds is null then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sourceId', rc.source_id, 'classId', rc.class_id, 'instructorId', rc.instructor_id,
      'lessonDates', rc.lesson_dates,
      'swimmers', (select coalesce(jsonb_agg(jsonb_build_object('sourceId', re.source_id, 'enrollmentId', re.enrollment_id, 'active', re.active,
          'matchKey', (select min(match_key) from public.result_aliases where session_id = p_session and enrollment_id = re.enrollment_id),
          'matchKeys', (select jsonb_agg(match_key) from public.result_aliases where session_id = p_session and enrollment_id = re.enrollment_id))), '[]'::jsonb)
        from public.result_enrollments re where re.session_id = p_session and re.course_id = rc.source_id))), '[]'::jsonb)
    into result from public.result_courses rc
    where rc.session_id = p_session and app_private.result_class_access(p_session, rc.class_id, v_uid, v_at);
  return jsonb_build_object('schemaVersion', 1, 'sessionId', p_session, 'datasetId', ds, 'courses', result);
end
$$;

-- ---------------------------------------------------------------------------------------------
create function public.result_apply(p_session uuid, op jsonb, p_token text default null)
  returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_at timestamptz;
  v_super boolean := false;
  v_class uuid := app_private.uuid_or_null(op->>'classId');
  v_enr uuid := app_private.uuid_or_null(op->>'enrollmentId');
  g public.result_grants;
  prior public.result_operations; cur public.result_records;
  rev integer; rec jsonb; receipt jsonb; success boolean; original jsonb; v_rev_cap integer;
begin
  if p_token is not null then
    if not app_private.result_is_service() or p_session is null then perform app_private.result_denied(); end if;
    g := app_private.result_use_grant(p_token, false, p_session, true);
    -- Tablets reject any kind they do not know when reading back, so they may not write outcomes either.
    if op->>'kind' is not distinct from 'outcome' or v_class is null or v_enr is null
       or not (v_class = any (g.class_ids)) or not (v_enr = any (g.enrollment_ids))
       or not exists (select 1 from public.result_enrollments where session_id = g.session_id and enrollment_id = v_enr and active) then
      perform app_private.result_denied();
    end if;
  else
    if v_uid is null or p_session is null or v_class is null
       or not app_private.result_class_access(p_session, v_class, v_uid, app_private.clock()) then
      perform app_private.result_denied();
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session::text, 0));
    perform app_private.result_lock_chain(p_session, array[v_class], array[v_uid]);
    v_at := app_private.clock();
    if not app_private.result_class_access(p_session, v_class, v_uid, v_at) then
      perform app_private.result_denied();
    end if;
    v_super := app_private.result_supervisor(v_uid, p_session, v_at);
    if exists (select 1 from public.sessions s where s.id = p_session and s.archived_at is not null) then
      raise exception 'the session is archived' using errcode = '55000';
    end if;
    -- an instructor's enrollment must belong to THAT class (an enrollment of another class is a uniform denial)
    if not v_super and not exists (select 1 from public.result_enrollments re
                                   join public.result_courses rc on rc.session_id = re.session_id and rc.source_id = re.course_id
                                   where re.session_id = p_session and re.enrollment_id = v_enr and re.active and rc.class_id = v_class) then
      perform app_private.result_denied();
    end if;
  end if;
  v_at := app_private.clock();
  -- Authority is re-checked above before even an old receipt is returned.
  select * into prior from public.result_operations where session_id = p_session and operation_id = app_private.uuid_or_null(op->>'operationId');
  if found then
    -- a receipt of a class the caller cannot open is not confirmed: the same uniform denial
    if not (case when g.id is not null then prior.class_id = any (g.class_ids)
                 else v_super or app_private.result_class_access(p_session, prior.class_id, v_uid, v_at) end) then
      perform app_private.result_denied();
    end if;
    if prior.operation_hash <> encode(sha256(convert_to(op::text, 'UTF8')), 'hex') then
      return jsonb_build_object('operationId', op->>'operationId', 'status', 'rejected', 'revision', 0, 'reason', 'operation_id_reused');
    end if;
    return prior.receipt || case when prior.receipt->>'status' = 'accepted' then '{"status":"already_accepted"}'::jsonb else '{}'::jsonb end;
  end if;
  begin
    -- one record keeps at most 1000 revisions for devices and instructors; the session's supervisor may go to a
    -- hard 1200 so that a frozen record can always be corrected or tombstoned. One grant adds at most 300 revisions to one record.
    v_rev_cap := case when v_super then 1200 else 1000 end;
    if coalesce((select r.revision from public.result_records r where r.session_id = p_session and r.record_id = op->>'recordId'), 0) >= v_rev_cap
       or (g.id is not null and (select count(*) from public.result_history h
             where h.session_id = p_session and h.record_id = op->>'recordId' and h.grant_id = g.id) >= 300) then
      raise exception 'cap' using errcode = '53400';
    end if;
    success := app_private.result_validate(op, p_session);
    select * into cur from public.result_records where session_id = p_session and record_id = op->>'recordId' for update;
    if cur.record_id is not null and (cur.class_id <> (op->>'classId')::uuid or cur.enrollment_id <> (op->>'enrollmentId')::uuid
         or cur.record->>'kind' <> op->>'kind' or cur.record->>'lessonDate' <> op->>'lessonDate') then
      raise exception 'Record identity immutable';
    end if;
    select h.record into original from public.result_history h
      where h.session_id = p_session and h.record_id = op->>'recordId' and not (h.record->>'deleted')::boolean order by h.revision limit 1;
    if op->>'action' = 'delete' and cur.record_id is null then raise exception 'Cannot delete unknown record'; end if;
    if original is not null and op->>'kind' = 'attempt'
       and (original->>'curriculumVersion' is distinct from op->>'curriculumVersion'
            or (op->>'action' = 'upsert' and (original->'payload'->>'skillId' is distinct from op->'payload'->>'skillId'
                 or original->'payload'->>'createdAt' is distinct from op->'payload'->>'createdAt'))) then
      raise exception 'Attempt identity immutable';
    end if;
    rev := coalesce(cur.revision, 0);
    if rev <> (op->>'baseRevision')::integer then
      -- unresolved conflicts: 5000 per session, 500 per grant, 500 per website account and session (resolving frees room)
      if (select count(*) from public.result_conflicts x where x.session_id = p_session and not x.resolved) >= 5000
         or (g.id is not null and (select count(*) from public.result_conflicts x where x.grant_id = g.id and not x.resolved) >= 500)
         or (g.id is null and v_uid is not null and (select count(*) from public.result_conflicts x
               where x.session_id = p_session and x.created_by = v_uid and not x.resolved) >= 500) then
        raise exception 'cap' using errcode = '53400';
      end if;
      insert into public.result_conflicts (session_id, class_id, operation, current_record, success, grant_id, created_by)
        values (p_session, (op->>'classId')::uuid, op, cur.record, success, g.id, case when g.id is null then v_uid end);
      receipt := jsonb_build_object('operationId', op->>'operationId', 'status', 'pending_review', 'revision', rev, 'reason', 'revision_conflict');
    else
      rev := rev + 1;
      rec := op || jsonb_build_object('revision', rev, 'deleted', op->>'action' = 'delete', 'success', success, 'updatedAt', v_at);
      insert into public.result_records values (p_session, op->>'recordId', (op->>'classId')::uuid, (op->>'enrollmentId')::uuid, rev, rec)
        on conflict (session_id, record_id) do update set revision = excluded.revision, record = excluded.record;
      insert into public.result_history (session_id, record_id, revision, record, grant_id) values (p_session, op->>'recordId', rev, rec, g.id);
      receipt := jsonb_build_object('operationId', op->>'operationId', 'status', 'accepted', 'revision', rev);
    end if;
  exception when others then
    -- A transient failure (lock, serialization, resource, shutdown) must never become a durable rejection.
    if sqlstate = '53400' and sqlerrm = 'cap' then perform app_private.result_denied(); end if;
    if sqlstate in ('40001','40P01','55P03','57014') or sqlstate like '53%' or sqlstate like '57P%' or sqlstate like 'XX%' then
      raise;
    end if;
    -- Reject without retaining unvalidated input or exception details (which can contain PII).
    receipt := jsonb_build_object('operationId', op->>'operationId', 'status', 'rejected', 'revision', 0, 'reason', 'invalid_operation');
  end;
  -- Only validated operations retain payload; rejected inputs retain a canonical hash plus receipt.
  if coalesce(op->>'operationId', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    -- stored invalid-operation receipts are capped, per grant (200) and per session (2000): after that, a uniform refusal, nothing stored
    if receipt->>'status' = 'rejected'
       and ((g.id is not null and (select count(*) from public.result_operations x where x.grant_id = g.id and x.rejected) >= 200)
            or (g.id is null and v_uid is not null and (select count(*) from public.result_operations x
                  where x.session_id = p_session and x.account_id = v_uid and x.rejected) >= 200)
            or (select count(*) from public.result_operations x where x.session_id = p_session and x.rejected) >= 2000) then
      perform app_private.result_denied();
    end if;
    insert into public.result_operations (session_id, operation_id, operation_hash, operation, receipt, class_id, grant_id, rejected, account_id)
      values (p_session, (op->>'operationId')::uuid,
        encode(sha256(convert_to(op::text, 'UTF8')), 'hex'), case when receipt->>'status' = 'rejected' then null else op end, receipt,
        v_class, g.id, receipt->>'status' = 'rejected', case when g.id is null then v_uid end);
  end if;
  return receipt;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Returns json, not jsonb (memory on large sessions). Tablet (token) callers never receive outcome
-- records, their conflicts or their history: the tablet's read-back aborts on any other kind.
create function public.result_snapshot(p_session uuid default null, p_class uuid default null, p_token text default null)
  returns json
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_at timestamptz := app_private.clock();
  g public.result_grants; scope uuid[]; enrollments uuid[]; device boolean := p_token is not null;
begin
  if device then
    if not app_private.result_is_service() then perform app_private.result_denied(); end if;
    g := app_private.result_use_grant(p_token, true, null, false);
    p_session := g.session_id; scope := g.class_ids; enrollments := g.enrollment_ids;
  else
    if v_uid is null or p_session is null then perform app_private.result_denied(); end if;
    select array_agg(rc.class_id) into scope from public.result_courses rc
      where rc.session_id = p_session and app_private.result_class_access(p_session, rc.class_id, v_uid, v_at);
    if scope is null and not app_private.result_supervisor(v_uid, p_session, v_at) then
      perform app_private.result_denied();
    end if;
  end if;
  return json_build_object('schemaVersion', 1,
    'records', (select coalesce(json_agg(record order by record_id), '[]'::json) from public.result_records
                where session_id = p_session and class_id = any (scope) and (enrollments is null or enrollment_id = any (enrollments))
                  and (p_class is null or class_id = p_class) and not (device and record->>'kind' = 'outcome')),
    'conflicts', (select coalesce(json_agg(json_build_object('id', id, 'operation', operation,
                    'current', (select rr.record from public.result_records rr where rr.session_id = p_session and rr.record_id = result_conflicts.operation->>'recordId'),
                    'resolved', resolved) order by id), '[]'::json)
                  from public.result_conflicts where session_id = p_session and class_id = any (scope)
                    and (enrollments is null or (operation->>'enrollmentId')::uuid = any (enrollments))
                    and (p_class is null or class_id = p_class) and not (device and operation->>'kind' = 'outcome')),
    'history', (select coalesce(json_agg(json_build_object('recordId', record_id, 'revision', revision, 'record', record) order by record_id, revision), '[]'::json)
                from public.result_history where session_id = p_session and (record->>'classId')::uuid = any (scope)
                  and (enrollments is null or (record->>'enrollmentId')::uuid = any (enrollments))
                  and (p_class is null or (record->>'classId')::uuid = p_class) and not (device and record->>'kind' = 'outcome')));
end
$$;

-- ---------------------------------------------------------------------------------------------
create function public.result_admin(p_session uuid, p_action text, p_body jsonb default '{}'::jsonb)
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
    if c.resolved then return '{"resolved":true}'::jsonb; end if;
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

-- ---------------------------------------------------------------------------------------------
-- Only the privileged server client mints, and only for a creator who still has authority. Optional
-- body key holderId (an addition; the old Go server does not send it) names the account that holds
-- the work through accepted coverage; absent, the holder is the account linked to the entry.
create function public.result_mint(p_session uuid, p_creator uuid, p_body jsonb)
  returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  v_at timestamptz;
  v_entry uuid; si public.session_instructors; v_holder uuid; v_super boolean;
  classes uuid[] := array[]::uuid[]; enrollments uuid[] := array[]::uuid[];
  c jsonb; e jsonb; g public.result_grants; v_cls uuid; v_reqs uuid[] := array[]::uuid[]; v_req uuid; v_cover boolean; v_creq uuid;
begin
  if not app_private.result_is_service() or p_session is null or p_creator is null then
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
