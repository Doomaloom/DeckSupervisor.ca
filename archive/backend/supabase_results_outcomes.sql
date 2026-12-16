-- Instructor completion overrides (record kind 'outcome'). Run ONCE on a database that already has
-- supabase_results_sync.sql; repeatable (create or replace only). The same functions are in
-- supabase_results_sync.sql, which stays the complete definition; keep the two copies identical.
--
-- What it changes:
--  * result_validate accepts kind 'outcome': recordId 'outcome:<enrollmentId>', payload only
--    {"pass": true} and/or {"nextLevel": "<curriculum level id from result_curriculum>"} and/or {"hideResult": true}
--    (leave the result, next level and highlights off the completed attendance sheet); clearing all is an
--    action 'delete'. lessonDate follows the usual rules (a class lesson date, unchanged between revisions).
--  * result_apply refuses outcome writes from tablet (token) callers; signed-in instructors and supervisors keep
--    the usual access, revision and conflict rules.
--  * result_snapshot leaves outcome records, conflicts and history out of every tablet (token) response, because
--    the tablet aborts its whole read-back on a record kind it does not know.
-- No Go backend change: the server passes operations and snapshots through unchanged.
begin;
-- Returns only a derived boolean; malformed/full-text input never reaches stored records.
create or replace function public.result_validate(op jsonb,p_session uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare rc public.result_courses; en public.result_enrollments; criteria jsonb; item jsonb; payload jsonb:=op->'payload'; success boolean:=false; limit_ms bigint;
begin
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
 select cr.criteria into criteria from public.result_curriculum cr join public.instructor_classes ic on ic.id=rc.class_id where cr.version=op->>'curriculumVersion' and cr.skill_id=payload->>'skillId';
 if criteria is null or jsonb_typeof(payload->'results') is distinct from 'array' or jsonb_array_length(payload->'results')<>jsonb_array_length(criteria) or payload-array['skillId','createdAt','submittedAt','results','timed']<>'{}'::jsonb then raise exception 'Invalid curriculum'; end if;
 if payload->>'createdAt' is null or payload->>'submittedAt' is null or payload->>'createdAt' !~ '^\d{4}-\d{2}-\d{2}T' or payload->>'submittedAt' !~ '^\d{4}-\d{2}-\d{2}T' or (payload->>'createdAt')::timestamptz>(payload->>'submittedAt')::timestamptz then raise exception 'Invalid assessment times'; end if;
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
create or replace function public.result_apply(p_session uuid,op jsonb,p_token text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare g public.result_grants; prior public.result_operations; cur public.result_records; rev integer; rec jsonb; receipt jsonb; success boolean; original jsonb;
begin
 -- Serialize against registry, revoke, resolve and other edits in this session.
 perform pg_advisory_xact_lock(hashtextextended(p_session::text,0));
 if p_token is not null then
 if current_setting('role',true)<>'service_role' and auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
 g:=public.result_check_grant(p_token,false);
 -- Tablets reject any kind they do not know when reading back, so they may not write outcomes either.
 if op->>'kind' is not distinct from 'outcome' then raise insufficient_privilege; end if;
 if g.session_id<>p_session or not ((op->>'classId')::uuid=any(g.class_ids)) or not ((op->>'enrollmentId')::uuid=any(g.enrollment_ids)) then raise insufficient_privilege; end if;
 elsif not public.result_class_access(p_session,(op->>'classId')::uuid,auth.uid()) then raise insufficient_privilege; end if;
 if not exists(select 1 from public.result_enrollments where session_id=p_session and enrollment_id=(op->>'enrollmentId')::uuid and active) and (p_token is not null or not public.can_edit_session(p_session,auth.uid())) then raise insufficient_privilege; end if;
 -- Recheck authorization before even returning an old receipt.
 select * into prior from public.result_operations where session_id=p_session and operation_id=(op->>'operationId')::uuid;
 if found then
 if prior.operation_hash<>encode(sha256(convert_to(op::text,'UTF8')),'hex') then return jsonb_build_object('operationId',op->>'operationId','status','rejected','revision',0,'reason','operation_id_reused'); end if;
 return prior.receipt || case when prior.receipt->>'status'='accepted' then '{"status":"already_accepted"}'::jsonb else '{}'::jsonb end;
 end if;
 begin
 success:=public.result_validate(op,p_session);
 select * into cur from public.result_records where session_id=p_session and record_id=op->>'recordId' for update;
 if cur.record_id is not null and (cur.class_id<>(op->>'classId')::uuid or cur.enrollment_id<>(op->>'enrollmentId')::uuid or cur.record->>'kind'<>op->>'kind' or cur.record->>'lessonDate'<>op->>'lessonDate') then raise exception 'Record identity immutable'; end if;
 select h.record into original from public.result_history h where h.session_id=p_session and h.record_id=op->>'recordId' and not (h.record->>'deleted')::boolean order by h.revision limit 1;
 if op->>'action'='delete' and cur.record_id is null then raise exception 'Cannot delete unknown record'; end if;
 if original is not null and op->>'kind'='attempt' and (original->>'curriculumVersion' is distinct from op->>'curriculumVersion' or (op->>'action'='upsert' and (original->'payload'->>'skillId' is distinct from op->'payload'->>'skillId' or original->'payload'->>'createdAt' is distinct from op->'payload'->>'createdAt'))) then raise exception 'Attempt identity immutable'; end if;
 rev:=coalesce(cur.revision,0);
 if rev<>(op->>'baseRevision')::integer then
 insert into public.result_conflicts(session_id,class_id,operation,current_record,success) values(p_session,(op->>'classId')::uuid,op,cur.record,success);
 receipt:=jsonb_build_object('operationId',op->>'operationId','status','pending_review','revision',rev,'reason','revision_conflict');
 else
 rev:=rev+1; rec:=op||jsonb_build_object('revision',rev,'deleted',op->>'action'='delete','success',success,'updatedAt',now());
 insert into public.result_records values(p_session,op->>'recordId',(op->>'classId')::uuid,(op->>'enrollmentId')::uuid,rev,rec) on conflict(session_id,record_id) do update set revision=excluded.revision,record=excluded.record;
 insert into public.result_history values(p_session,op->>'recordId',rev,rec);
 receipt:=jsonb_build_object('operationId',op->>'operationId','status','accepted','revision',rev);
 end if;
 
 exception when others then
 -- Reject without retaining unvalidated input or exception details (which can contain PII).
 receipt:=jsonb_build_object('operationId',op->>'operationId','status','rejected','revision',0,'reason','invalid_operation');
 end;
 -- Only validated operations retain payload. Rejected inputs retain a canonical
 -- hash plus receipt, allowing immutable retries without persisting PII.
 if coalesce(op->>'operationId','') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
 insert into public.result_operations values(p_session,(op->>'operationId')::uuid,encode(sha256(convert_to(op::text,'UTF8')),'hex'),case when receipt->>'status'='rejected' then null else op end,receipt);
 end if;
 return receipt;
end $$;
-- Returns json, not jsonb: building a whole session as jsonb held about 20x its size in memory and ran past the
-- 8s statement limit for signed-in users. The return type change needs the old jsonb version dropped once.
do $$ begin if exists(select 1 from pg_proc where oid=to_regprocedure('public.result_snapshot(uuid,uuid,text)') and prorettype='jsonb'::regtype) then drop function public.result_snapshot(uuid,uuid,text); end if; end $$;
-- Tablet (token) callers never receive outcome records, their conflicts or their history: the tablet's read-back
-- aborts on any kind other than attendance and attempt.
create or replace function public.result_snapshot(p_session uuid default null,p_class uuid default null,p_token text default null) returns json language plpgsql security definer set search_path='' as $$
declare g public.result_grants; scope uuid[]; enrollments uuid[]; device boolean:=p_token is not null;
begin
 if p_token is not null then
 if current_setting('role',true)<>'service_role' and auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
 g:=public.result_check_grant(p_token,true); p_session:=g.session_id; scope:=g.class_ids; enrollments:=g.enrollment_ids;
 else select array_agg(class_id) into scope from public.result_courses where session_id=p_session and public.result_class_access(p_session,class_id,auth.uid());
 if scope is null and not public.can_edit_session(p_session,auth.uid()) then raise insufficient_privilege; end if; end if;
 return json_build_object('schemaVersion',1,'records',(select coalesce(json_agg(record order by record_id),'[]'::json) from public.result_records where session_id=p_session and class_id=any(scope) and (enrollments is null or enrollment_id=any(enrollments)) and (p_class is null or class_id=p_class) and not (device and record->>'kind'='outcome')),
 'conflicts',(select coalesce(json_agg(json_build_object('id',id,'operation',operation,'current',(select rr.record from public.result_records rr where rr.session_id=p_session and rr.record_id=result_conflicts.operation->>'recordId'),'resolved',resolved) order by id),'[]'::json) from public.result_conflicts where session_id=p_session and class_id=any(scope) and (enrollments is null or (operation->>'enrollmentId')::uuid=any(enrollments)) and (p_class is null or class_id=p_class) and not (device and operation->>'kind'='outcome')),
 'history',(select coalesce(json_agg(json_build_object('recordId',record_id,'revision',revision,'record',record) order by record_id,revision),'[]'::json) from public.result_history where session_id=p_session and (record->>'classId')::uuid=any(scope) and (enrollments is null or (record->>'enrollmentId')::uuid=any(enrollments)) and (p_class is null or (record->>'classId')::uuid=p_class) and not (device and record->>'kind'='outcome')));
end $$;
-- create or replace keeps grants, but the snapshot may have been recreated above.
revoke all on function public.result_validate(jsonb,uuid),public.result_apply(uuid,jsonb,text),public.result_snapshot(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.result_apply(uuid,jsonb,text),public.result_snapshot(uuid,uuid,text) to authenticated,service_role;
commit;
