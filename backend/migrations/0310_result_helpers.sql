-- 0310 results helpers (M5-5): everything the five result RPCs of 0320 share. All in app_private and
-- executable by nobody but the owner and the definer RPCs (no EXECUTE grants at all).
--
-- Authority comes only from the schedule predicates (0110): supervisor tools of the session
-- (can_open_supervisor), or the class itself (can_open_class: own link or accepted coverage in force).
-- A device grant adds NOTHING to that: its token only names a grant, and every use re-checks, at
-- clock(), that the grant is unexpired and unrevoked, that the session is not archived, that its
-- creator still has authority, and that the HOLDER still holds every class of the grant.
--
-- Lock order of every writer (consistent with the schedule block: session, schedule entry, class,
-- coverage requests, then the grant, then the result tables): see result_lock_chain.

create function app_private.uuid_or_null(p text) returns uuid
  language plpgsql immutable set search_path = ''
as $$
begin
  return p::uuid;
exception when others then
  return null;
end
$$;

create function app_private.result_denied() returns void
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'not allowed' using errcode = '42501';
end
$$;

-- Only the privileged server client (service_role) may present a device token.
create function app_private.result_is_service() returns boolean
  language sql stable set search_path = ''
as $$ select pg_catalog.current_setting('role', true) = 'service_role' $$;

-- Takes the row locks that the enders of authority (unlink, class reassignment, coverage end,
-- archive) also take, in their order, BEFORE any predicate is evaluated, so that an apply and an
-- ender serialise: either the apply commits first or it sees the ended state.
create function app_private.result_lock_chain(p_session uuid, p_classes uuid[], p_holders uuid[])
  returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.sessions s where s.id = p_session for share;
  perform 1 from public.session_instructors si
    where si.session_id = p_session
      and si.id in (select c.session_instructor_id from public.classes c where c.id = any (p_classes))
    order by si.id for share;
  perform 1 from public.classes c where c.id = any (p_classes) order by c.id for share;
  perform 1 from public.coverage_requests r
    where r.substitute_account_id = any (p_holders) and r.status = 'accepted' and r.ended_at is null
    order by r.id for share;
end
$$;

-- Does the account have authority over the results of this class right now? Supervisor tools of the
-- session, or the class (own link / coverage in force).
create function app_private.result_supervisor(p_account uuid, p_session uuid, p_at timestamptz)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select p_account is not null and app_private.can_open_supervisor(p_account, p_session, p_at)
$$;

create function app_private.result_class_access(p_session uuid, p_class uuid, p_account uuid, p_at timestamptz)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select p_account is not null and p_class is not null and (
    app_private.can_open_supervisor(p_account, p_session, p_at)
    or exists (select 1 from public.classes c where c.id = p_class and c.session_id = p_session
               and app_private.can_open_class(p_account, p_class, p_at)))
$$;

-- The live test of a grant (see the header). p_at is clock().
create function app_private.result_grant_live(g public.result_grants, p_at timestamptz)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select not g.revoked and p_at < g.expires_at
    and exists (select 1 from public.sessions s where s.id = g.session_id and s.archived_at is null)
    and (g.creator_id = g.holder_account_id
         or (g.creator_coverage_request_id is null
             and app_private.can_open_supervisor(g.creator_id, g.session_id, p_at))
         -- a creator whose authority was accepted supervisor coverage keeps it only under THAT request
         or (g.creator_coverage_request_id is not null
             and exists (select 1 from public.meetings m
                         join public.classes cc on cc.id = m.class_id
                         join public.coverage_meetings cm on cm.meeting_id = m.id
                         join public.coverage_requests rq on rq.id = cm.request_id
                         join public.duties dd on dd.id = rq.duty_id and dd.role_code = 'supervisor'
                         where cc.session_id = g.session_id and cm.request_id = g.creator_coverage_request_id and cm.holds
                           and rq.substitute_account_id = g.creator_id and rq.status = 'accepted' and rq.ended_at is null
                           and rq.access_start <= p_at and p_at < rq.access_end
                           and app_private.coverage_in_force(g.creator_id, m.id, 'supervisor', p_at))))
    and app_private.account_confirmed(g.holder_account_id)
    and not exists (
      select 1 from unnest(g.class_ids) k(class_id)
      where not exists (
        select 1 from public.classes cl
        join public.session_instructors si on si.session_id = cl.session_id and si.id = cl.session_instructor_id
        where cl.id = k.class_id and cl.session_id = g.session_id and cl.active
          and cl.session_instructor_id = g.instructor_id and si.active
          and ((g.coverage_request_id is null
                and si.account_id = g.holder_account_id
                and si.linked_at is not distinct from g.link_stamp
                and app_private.class_assigned(g.holder_account_id, cl.id, p_at))
            or (g.coverage_request_id is not null
                and exists (select 1 from public.meetings m
                            join public.coverage_meetings cm on cm.meeting_id = m.id
                            join public.coverage_requests rq on rq.id = cm.request_id
                            join public.duties dd on dd.id = rq.duty_id and dd.role_code = 'instructor'
                            where m.class_id = cl.id and cm.request_id = g.coverage_request_id and cm.holds
                              and rq.substitute_account_id = g.holder_account_id and rq.status = 'accepted' and rq.ended_at is null
                              and rq.access_start <= p_at and p_at < rq.access_end
                              and app_private.coverage_in_force(g.holder_account_id, m.id, 'instructor', p_at))))))
$$;

-- A device token to a live grant, or the one uniform refusal. The token is looked up by its SHA-256
-- hash (upload hash for writing, read hash for reading); an unknown token, another session's token,
-- an expired, revoked or no longer held grant all read alike. With p_lock the session lock and the
-- chain locks are taken first (writers), then the grant row is locked and re-read.
create function app_private.result_use_grant(p_token text, p_reading boolean, p_session uuid, p_lock boolean)
  returns public.result_grants
  language plpgsql security definer set search_path = ''
as $$
declare
  g public.result_grants;
  v_hash text;
  v_at timestamptz := app_private.clock();
begin
  if p_token is null or p_token = '' then
    perform app_private.result_denied();
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_token, 'UTF8')), 'hex');
  select * into g from public.result_grants x
    where (case when p_reading then x.read_hash else x.upload_hash end) = v_hash;
  if not found or (p_session is not null and g.session_id <> p_session) then
    perform app_private.result_denied();
  end if;
  if p_lock then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(g.session_id::text, 0));
    perform app_private.result_lock_chain(g.session_id, g.class_ids, array[g.holder_account_id]);
    select * into g from public.result_grants x where x.id = g.id for share;
    v_at := app_private.clock();
  end if;
  if not found or (p_reading and v_at >= g.read_expires_at) or not app_private.result_grant_live(g, v_at) then
    perform app_private.result_denied();
  end if;
  return g;
end
$$;

create function app_private.result_validate(op jsonb,p_session uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare rc public.result_courses; en public.result_enrollments; criteria jsonb; item jsonb; payload jsonb:=op->'payload'; success boolean:=false; limit_ms bigint;
begin
 -- total size of one operation: 16 KiB of JSON text; every free-text field of an operation is bounded
 if jsonb_typeof(op) = 'object' and pg_catalog.octet_length(op::text) > 16384 then raise exception 'Operation too large'; end if;
 if pg_catalog.length(op->>'recordId') > 80 or pg_catalog.length(op->>'curriculumVersion') > 64 or pg_catalog.length(payload->>'skillId') > 64 then raise exception 'Field too long'; end if;
 if jsonb_typeof(op) is distinct from 'object' or op-array['operationId','sessionId','datasetId','classId','enrollmentId','recordId','kind','action','baseRevision','lessonDate','curriculumVersion','payload']<>'{}'::jsonb or op->>'kind' is null or op->>'kind' not in ('attendance','attempt','outcome') or op->>'action' is null or op->>'action' not in ('upsert','delete') or (op->>'sessionId')::uuid is distinct from p_session or coalesce(op->>'baseRevision','') !~ '^\d{1,9}$' or op->>'recordId' is null or jsonb_typeof(payload) is distinct from 'object' then raise exception 'Invalid operation'; end if;
 perform (op->>'operationId')::uuid;
 if op->>'operationId' is null or op->>'lessonDate' is null or op->>'lessonDate' !~ '^\d{4}-\d{2}-\d{2}$' or (op->>'lessonDate')::date::text<>op->>'lessonDate' then raise exception 'Invalid identity'; end if;
 select * into rc from public.result_courses where session_id=p_session and class_id=(op->>'classId')::uuid;
 select * into en from public.result_enrollments where session_id=p_session and enrollment_id=(op->>'enrollmentId')::uuid and course_id=rc.source_id and (active or exists(select 1 from public.result_records rr where rr.session_id=p_session and rr.record_id=op->>'recordId' and rr.enrollment_id=result_enrollments.enrollment_id));
 if en.enrollment_id is null or (not (rc.lesson_dates ? (op->>'lessonDate')) and not exists(select 1 from public.result_records rr where rr.session_id=p_session and rr.record_id=op->>'recordId' and rr.record->>'lessonDate'=op->>'lessonDate')) or not exists(select 1 from public.result_datasets where session_id=p_session and dataset_id=op->>'datasetId') then raise exception 'Invalid scope'; end if;
 if op->>'kind'='attendance' then
 if op->>'recordId'<>'attendance:'||(op->>'enrollmentId')||':'||(op->>'lessonDate') then raise exception 'Invalid attendance identity'; end if;
 if op->>'action'='upsert' and (payload->>'status' is null or payload->>'status' not in ('present','absent','unmarked') or payload-'status'<>'{}'::jsonb) then raise exception 'Invalid attendance'; end if;
 -- Attendance does not depend on a skill catalog; forbid arbitrary version text.
 if coalesce(op->>'curriculumVersion','')<>'' and not exists(select 1 from public.result_curriculum where version=op->>'curriculumVersion') then raise exception 'Invalid version'; end if;
 elsif op->>'kind'='outcome' then
 -- An instructor's override for one enrollment: pass the level anyway and/or recommend a next level (a curriculum level id).
 -- Website only: result_apply refuses it from tablets and result_snapshot never sends it to them.
 if op->>'recordId'<>'outcome:'||(op->>'enrollmentId') then raise exception 'Invalid outcome identity'; end if;
 if op->>'action'='upsert' and (payload='{}'::jsonb or payload-array['pass','nextLevel','hideResult']<>'{}'::jsonb or (payload ? 'pass' and payload->'pass'<>'true'::jsonb) or (payload ? 'hideResult' and payload->'hideResult'<>'true'::jsonb) or (payload ? 'nextLevel' and (jsonb_typeof(payload->'nextLevel') is distinct from 'string' or not exists(select 1 from public.result_curriculum where level=payload->>'nextLevel')))) then raise exception 'Invalid outcome'; end if;
 if coalesce(op->>'curriculumVersion','')<>'' and not exists(select 1 from public.result_curriculum where version=op->>'curriculumVersion') then raise exception 'Invalid version'; end if;
 else
 perform (op->>'recordId')::uuid;
 if op->>'action'='upsert' then
 select cr.criteria into criteria from public.result_curriculum cr join public.classes ic on ic.id=rc.class_id where cr.version=op->>'curriculumVersion' and cr.skill_id=payload->>'skillId';
 if criteria is null or jsonb_typeof(payload->'results') is distinct from 'array' or jsonb_array_length(payload->'results')<>jsonb_array_length(criteria) or payload-array['skillId','createdAt','submittedAt','results','timed']<>'{}'::jsonb then raise exception 'Invalid curriculum'; end if;
 if payload->>'createdAt' is null or payload->>'submittedAt' is null or payload->>'createdAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$' or payload->>'submittedAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$' or (payload->>'createdAt')::timestamptz>(payload->>'submittedAt')::timestamptz then raise exception 'Invalid assessment times'; end if;
 if exists(select 1 from jsonb_array_elements_text(criteria) c where (select count(*) from jsonb_array_elements(payload->'results') r where r->>'subskillId'=c)<>1) then raise exception 'Incomplete criteria'; end if;
 for item in select value from jsonb_array_elements(payload->'results') loop
 if item->>'status' is null or item->>'status' not in ('successful','not_yet') or item-array['subskillId','status']<>'{}'::jsonb then raise exception 'Invalid criterion'; end if; end loop;
 success:=not exists(select 1 from jsonb_array_elements(payload->'results') r where r->>'status'<>'successful');
 limit_ms:=case payload->>'skillId' when 'Splash7:10' then 180000 when 'Splash8:9' then 360000 when 'Splash9:11' then 540000 end;
 if limit_ms is not null and not (payload ? 'timed') then raise exception 'Missing benchmark timing'; end if;
 if payload ? 'timed' then
 if limit_ms is null then raise exception 'Skill is not timed'; end if;
 item:=payload->'timed';
 if jsonb_typeof(item) is distinct from 'object' or item-array['lapsRequired','lapsCompleted','elapsedMs']<>'{}'::jsonb or coalesce(item->>'lapsRequired','') !~ '^\d{1,6}$' or (item->>'lapsRequired')::integer<1 or coalesce(item->>'lapsCompleted','') !~ '^\d{1,6}$' or coalesce(item->>'elapsedMs','') !~ '^\d{1,12}$' then raise exception 'Invalid timing'; end if;
 if (item->>'lapsCompleted')::integer > (item->>'lapsRequired')::integer then raise exception 'Invalid completed laps'; end if;
 success:=success and (item->>'lapsCompleted')::integer = (item->>'lapsRequired')::integer and (item->>'elapsedMs')::bigint<=limit_ms;
 end if;
 end if; end if;
 if op->>'action'='delete' and payload<>'{}'::jsonb then raise exception 'Invalid deletion'; end if;
 return success;
end $$;
revoke all on function app_private.uuid_or_null(text), app_private.result_denied(), app_private.result_is_service(),
  app_private.result_lock_chain(uuid, uuid[], uuid[]), app_private.result_supervisor(uuid, uuid, timestamptz),
  app_private.result_class_access(uuid, uuid, uuid, timestamptz), app_private.result_grant_live(public.result_grants, timestamptz),
  app_private.result_use_grant(text, boolean, uuid, boolean), app_private.result_validate(jsonb, uuid)
  from public, anon, authenticated, service_role;
