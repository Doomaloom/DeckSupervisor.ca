-- 0221 print baseline, print update and session note RPCs (M5-4). Definer, search_path pinned, caller
-- from auth.uid(), uniform "42501 not allowed", lock (sessions row) before authorise, archived session
-- 55000, invalid argument 22023. Ported from backend/supabase_roster_print_updates.sql (keyed by class id
-- instead of course code). Audit rows hold ids only: never a hash, a name or a note body.

-- ---- sync_print_baselines ---------------------------------------------------------------------------------------
-- p_classes: array of {class_id, hash_version, roster_hash, class_details}. The first import of a session
-- only sets baselines. Later, a class whose hash differs (or that has no baseline yet) is queued in
-- print_updates; an UNCHANGED hash leaves a pending revision alone; a changed hash_version re-baselines
-- silently (the algorithm changed, not the roster). Row order is irrelevant. A class that has a baseline
-- but is absent from the list is now empty: its baseline becomes p_empty_hash (the client's hash of an
-- empty roster, required when any baseline is absent) and the change is queued. Everything is one
-- transaction under the session lock.
create function public.sync_print_baselines(p_session uuid, p_classes jsonb, p_empty_hash text default null)
  returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_el jsonb;
  v_class uuid;
  v_seen uuid[] := '{}';
  v_initialized boolean;
  v_prev public.print_baselines;
  v_hash text;
  v_version smallint;
  v_abs record;
  v_cls public.classes;
  v_det jsonb;
begin
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_open_supervisor(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_classes is null or pg_catalog.jsonb_typeof(p_classes) <> 'array' or pg_catalog.jsonb_array_length(p_classes) > 200
     or (p_empty_hash is not null and p_empty_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid print baselines' using errcode = '22023';
  end if;
  for v_el in select e.value from pg_catalog.jsonb_array_elements(p_classes) e loop
    if pg_catalog.jsonb_typeof(v_el) <> 'object'
       or exists (select 1 from pg_catalog.jsonb_object_keys(v_el) k
                  where k <> all (array['class_id','hash_version','roster_hash','class_details']))
       or pg_catalog.jsonb_typeof(v_el -> 'class_id') is distinct from 'string'
       or (v_el ->> 'class_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or pg_catalog.jsonb_typeof(v_el -> 'hash_version') is distinct from 'number'
       or (v_el ->> 'hash_version') !~ '^[0-9]{1,4}$' or (v_el ->> 'hash_version')::integer < 1
       or pg_catalog.jsonb_typeof(v_el -> 'roster_hash') is distinct from 'string'
       or (v_el ->> 'roster_hash') !~ '^[0-9a-f]{64}$'
       or not app_private.class_details_ok(coalesce(v_el -> 'class_details', '{}'::jsonb)) then
      raise exception 'invalid print baseline entry' using errcode = '22023';
    end if;
    v_class := (v_el ->> 'class_id')::uuid;
    if v_class = any (v_seen) then
      raise exception 'duplicate class' using errcode = '22023';
    end if;
    v_seen := v_seen || v_class;
    -- a class of another session, or an unknown or inactive one: the uniform denial
    select * into v_cls from public.classes c where c.id = v_class and c.session_id = p_session and c.active;
    if not found then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    -- values that the class row already holds are never trusted from the caller: a differing value is refused
    v_det := coalesce(v_el -> 'class_details', '{}'::jsonb);
    if (v_det ? 'code' and v_det ->> 'code' is distinct from v_cls.code)
       or (v_det ? 'level' and v_det ->> 'level' is distinct from v_cls.level)
       or (v_det ? 'start_time' and v_det ->> 'start_time' is distinct from pg_catalog.to_char(v_cls.start_time, 'HH24:MI'))
       or (v_det ? 'end_time' and v_det ->> 'end_time' is distinct from pg_catalog.to_char(v_cls.end_time, 'HH24:MI'))
       or (v_det ? 'weekday' and (v_det ->> 'weekday')::integer is distinct from v_s.weekday)
       or (v_det ? 'pool' and v_det ->> 'pool' is distinct from (select p.name from public.centre_pools p where p.id = v_cls.pool_id)) then
      raise exception 'class details differ from the class' using errcode = '22023';
    end if;
  end loop;
  if p_empty_hash is null and exists (
       select 1 from public.print_baselines b where b.session_id = p_session and b.class_id <> all (v_seen)) then
    raise exception 'an empty-roster hash is required when a class is absent' using errcode = '22023';
  end if;
  v_initialized := exists (select 1 from public.print_baselines b where b.session_id = p_session);
  for v_el in select e.value from pg_catalog.jsonb_array_elements(p_classes) e loop
    v_class := (v_el ->> 'class_id')::uuid;
    v_hash := v_el ->> 'roster_hash';
    v_version := (v_el ->> 'hash_version')::smallint;
    select * into v_prev from public.print_baselines b where b.class_id = v_class for update;
    insert into public.print_baselines (class_id, session_id, hash_version, roster_hash, class_details, updated_at)
      values (v_class, p_session, v_version, v_hash, coalesce(v_el -> 'class_details', '{}'::jsonb), app_private.clock())
      on conflict (class_id) do update
        set hash_version = excluded.hash_version, roster_hash = excluded.roster_hash,
            class_details = excluded.class_details, updated_at = excluded.updated_at;
    if v_initialized and (v_prev.class_id is null
         or (v_prev.hash_version = v_version and v_prev.roster_hash is distinct from v_hash)) then
      insert into public.print_updates (class_id, roster_hash, changed_at)
        values (v_class, v_hash, app_private.clock())
        on conflict (class_id) do update
          set roster_hash = excluded.roster_hash, revision = pg_catalog.gen_random_uuid(), changed_at = excluded.changed_at;
    end if;
  end loop;
  for v_abs in select b.class_id, b.roster_hash from public.print_baselines b
               where b.session_id = p_session and b.class_id <> all (v_seen) order by b.class_id for update loop
    update public.print_baselines set roster_hash = p_empty_hash, updated_at = app_private.clock() where class_id = v_abs.class_id;
    if v_abs.roster_hash is distinct from p_empty_hash then
      insert into public.print_updates (class_id, roster_hash, changed_at)
        values (v_abs.class_id, p_empty_hash, app_private.clock())
        on conflict (class_id) do update
          set roster_hash = excluded.roster_hash, revision = pg_catalog.gen_random_uuid(), changed_at = excluded.changed_at;
    end if;
  end loop;
  perform app_private.write_audit(v_uid, 'print_baselines_synced', 'session', p_session,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', p_session), 'allowed');
end
$$;

-- ---- resolve_print_updates ----------------------------------------------------------------------------------------
-- p_updates: array of {class_id, revision}. A pending update is removed only when its revision is the
-- one the caller saw, so confirming revision 2 leaves a queued revision 3 in place. A class of another
-- session is the uniform denial; a revision that no longer matches is silently left (the client reloads).
create function public.resolve_print_updates(p_session uuid, p_updates jsonb) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_el jsonb;
  v_n integer := 0;
begin
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_open_supervisor(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_updates is null or pg_catalog.jsonb_typeof(p_updates) <> 'array' or pg_catalog.jsonb_array_length(p_updates) > 200 then
    raise exception 'invalid print updates' using errcode = '22023';
  end if;
  for v_el in select e.value from pg_catalog.jsonb_array_elements(p_updates) e loop
    if pg_catalog.jsonb_typeof(v_el) <> 'object'
       or exists (select 1 from pg_catalog.jsonb_object_keys(v_el) k where k <> all (array['class_id','revision']))
       or pg_catalog.jsonb_typeof(v_el -> 'class_id') is distinct from 'string'
       or (v_el ->> 'class_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or pg_catalog.jsonb_typeof(v_el -> 'revision') is distinct from 'string'
       or (v_el ->> 'revision') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'invalid print update entry' using errcode = '22023';
    end if;
    if not exists (select 1 from public.classes c where c.id = (v_el ->> 'class_id')::uuid and c.session_id = p_session) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
  end loop;
  for v_el in select e.value from pg_catalog.jsonb_array_elements(p_updates) e loop
    delete from public.print_updates u
      where u.class_id = (v_el ->> 'class_id')::uuid and u.revision = (v_el ->> 'revision')::uuid;
    v_n := v_n + 1;
  end loop;
  perform app_private.write_audit(v_uid, 'print_updates_resolved', 'session', p_session,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', p_session), 'allowed');
end
$$;

-- ---- session notes ----------------------------------------------------------------------------------------------
-- Staff notes about a session (recognition, feedback, coaching, todo, general). Insert: the supervisor
-- tools of the session, or an instructor of a class of it (their own notes). Update and delete: the
-- author only, and only while they still hold that access. At most 200 notes per session (counted under
-- the session lock). subject_staff_id, when given, must be a staff record that belongs to this session
-- (a linked instructor entry of it, or its responsible supervisor's designation); any other staff id is
-- the uniform denial. Free text: at most 2000 characters, no email or phone. Names cannot be detected:
-- staff must be told not to identify participants (owner decision, contract D27). An archived session
-- refuses every write.
create function public.add_session_note(p_session uuid, p_type text, p_body text, p_subject_staff uuid default null)
  returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_id uuid;
begin
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_write_note(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_type is null or p_type <> all (array['general','recognition','feedback','coaching','todo'])
     or p_body is null or pg_catalog.btrim(p_body) = '' or pg_catalog.char_length(p_body) > 2000
     or app_private.text_has_contact(p_body) then
    raise exception 'invalid note' using errcode = '22023';
  end if;
  if p_subject_staff is not null and not (
       exists (select 1 from public.session_instructors si
               join public.staff_identity_links l on l.account_id = si.account_id and l.retired_at is null
               where si.session_id = p_session and si.active and l.staff_id = p_subject_staff)
       or exists (select 1 from public.staff_roles r where r.id = v_s.supervisor_designation_id and r.staff_id = p_subject_staff)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if (select pg_catalog.count(*) from public.session_notes n where n.session_id = p_session) >= 200 then
    raise exception 'too many notes for this session' using errcode = '55000';
  end if;
  insert into public.session_notes (session_id, author_account_id, note_type, body, subject_staff_id, created_at, updated_at)
    values (p_session, v_uid, p_type, p_body, p_subject_staff, app_private.clock(), app_private.clock())
    returning id into v_id;
  perform app_private.write_audit(v_uid, 'session_note_added', 'session_note', v_id,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', p_session), 'allowed');
  return v_id;
end
$$;

create function public.update_session_note(p_note uuid, p_body text, p_done boolean) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session uuid;
  v_s public.sessions;
  v_n public.session_notes;
begin
  select n.session_id into v_session from public.session_notes n where n.id = p_note;
  if found then
    select * into v_s from public.sessions s where s.id = v_session for update;
    select * into v_n from public.session_notes n where n.id = p_note for update;
  end if;
  if v_uid is null or not found or v_n.author_account_id <> v_uid
     or not app_private.can_write_note(v_uid, v_n.session_id, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if (p_body is null and p_done is null)
     or (p_body is not null and (pg_catalog.btrim(p_body) = '' or pg_catalog.char_length(p_body) > 2000
                                 or app_private.text_has_contact(p_body))) then
    raise exception 'invalid note' using errcode = '22023';
  end if;
  update public.session_notes
    set body = coalesce(p_body, body), done = coalesce(p_done, done), updated_at = app_private.clock()
    where id = p_note;
  perform app_private.write_audit(v_uid, 'session_note_edited', 'session_note', p_note,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', v_n.session_id), 'allowed');
end
$$;

-- Delete: the author while still holding the writing access, or whoever passes can_manage_session for the
-- note's session at any time, including an archived session (privacy removal: a substitute's note could
-- otherwise never be removed once their window ended). Nobody but the author edits. An author who is not a
-- manager has no access once the session is archived, so that case is the uniform denial.
create function public.delete_session_note(p_note uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session uuid;
  v_s public.sessions;
  v_n public.session_notes;
  v_manager boolean;
  v_author boolean;
begin
  select n.session_id into v_session from public.session_notes n where n.id = p_note;
  if found then
    select * into v_s from public.sessions s where s.id = v_session for update;
    select * into v_n from public.session_notes n where n.id = p_note for update;
  end if;
  if v_uid is null or not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_manager := app_private.can_manage_session(v_uid, v_n.session_id, app_private.clock());
  v_author := v_n.author_account_id = v_uid
    and app_private.can_write_note(v_uid, v_n.session_id, app_private.clock());
  if not (v_manager or v_author) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.session_notes where id = p_note;
  perform app_private.write_audit(v_uid, 'session_note_removed', 'session_note', p_note,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', v_n.session_id), 'allowed');
end
$$;

revoke all on function
  public.sync_print_baselines(uuid, jsonb, text),
  public.resolve_print_updates(uuid, jsonb),
  public.add_session_note(uuid, text, text, uuid),
  public.update_session_note(uuid, text, boolean),
  public.delete_session_note(uuid)
  from public, anon, authenticated;
grant execute on function
  public.sync_print_baselines(uuid, jsonb, text),
  public.resolve_print_updates(uuid, jsonb),
  public.add_session_note(uuid, text, text, uuid),
  public.update_session_note(uuid, text, boolean),
  public.delete_session_note(uuid)
  to authenticated;
