-- Lock before authorise: the RPCs below lock the row they act on (select ... for update) and only
-- then check the caller's authority, because the check reads state that the lock keeps stable (the
-- row's own session, designation and links). A caller without authority leaves with the uniform
-- 42501 and releases the lock at once; the only thing a refused caller can observe is lock waiting
-- time, never data. Moving the check first would let a concurrent change slip between check and write.
-- 0120 schedule RPCs (M5-3): create and change a session, its instructor roster and classes, link and
-- unlink an instructor directly, materialise shifts from the weekly pattern in the centre's zone,
-- cancel shifts and duties, schematics and lesson plans, vacancies. Every function is definer, pins
-- search_path, checks its caller inside and answers every refusal of authority with the same
-- "42501 not allowed" (an unknown id looks exactly like an id the caller may not touch). Stale
-- revisions raise 40001. Row locks come before every check-then-write.

-- ---- a coverage request ends (shared by cancel, revoke, expire, replace, cancel_shift/duty) ---------
-- The caller holds the duty row lock. Moves a pending or accepted request to p_status, releases its
-- meetings, writes the history row and the audit row in the same transaction. A request already
-- ended is left alone (returns false).
create function app_private.end_coverage_request(
  p_request uuid, p_status text, p_action text, p_actor uuid, p_capacity text, p_audit text
) returns boolean
  language plpgsql security definer set search_path = ''
as $$
declare
  v_req public.coverage_requests;
  v_shift public.shifts;
begin
  update public.coverage_requests
    set status = p_status, version = version + 1, ended_at = app_private.clock()
    where id = p_request and status in ('pending', 'accepted')
    returning * into v_req;
  if not found then
    return false;
  end if;
  update public.coverage_meetings set holds = false where request_id = p_request and holds;
  insert into public.coverage_events (request_id, version, action, actor_account_id, actor_capacity, at)
    values (p_request, v_req.version, p_action, p_actor, p_capacity, app_private.clock());
  if p_audit is not null then
    select sh.* into v_shift from public.duties d join public.shifts sh on sh.id = d.shift_id where d.id = v_req.duty_id;
    perform app_private.write_audit(p_actor, p_audit, 'coverage_request', p_request,
      jsonb_build_object('program_id', v_shift.program_id, 'centre_id', v_shift.centre_id,
        'shift_id', v_shift.id, 'duty_id', v_req.duty_id, 'request_id', p_request), 'allowed');
  end if;
  return true;
end
$$;
revoke all on function app_private.end_coverage_request(uuid, text, text, uuid, text, text) from public, anon;

-- The holder of a duty stopped holding it (unlink, removal from the roster, a revoked designation):
-- every pending offer and every accepted coverage of that duty that can still matter (its shift ended
-- less than 30 minutes ago at most) ends at once, in the caller's transaction, with history and audit
-- rows. A manager can arrange new coverage afterwards. Locks: the duty first, then its requests.
create function app_private.end_duty_coverage(p_duty uuid, p_actor uuid, p_capacity text) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_req record;
  v_n integer := 0;
begin
  perform 1 from public.duties d where d.id = p_duty for update;
  for v_req in
    select r.id from public.coverage_requests r
    where r.duty_id = p_duty and r.status in ('pending', 'accepted')
      and r.shift_ends_at + interval '30 minutes' > app_private.clock()
    order by r.id for update
  loop
    if app_private.end_coverage_request(v_req.id, 'revoked', 'revoked', p_actor, p_capacity, 'coverage_revoked') then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end
$$;
revoke all on function app_private.end_duty_coverage(uuid, uuid, text) from public, anon;

-- ---- sessions -------------------------------------------------------------------------------------------
create function public.create_session(p_fields jsonb) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_team uuid;
  v_id uuid;
begin
  if v_uid is null or not app_private.me_usable() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_fields) is distinct from 'object' then
    raise exception 'fields must be an object' using errcode = '22023';
  end if;
  for v_key in select k from jsonb_object_keys(p_fields) k loop
    if v_key <> all (array['program_id','centre_id','team_id','season','year','start_date','end_date',
                           'weekday','start_time','end_time']) then
      raise exception 'unsupported field %', v_key using errcode = '22023';
    end if;
  end loop;
  for v_key in select unnest(array['program_id','centre_id','start_date','end_date','weekday','start_time','end_time']) loop
    if p_fields ->> v_key is null then
      raise exception 'field % is required', v_key using errcode = '22023';
    end if;
  end loop;
  v_team := (p_fields ->> 'team_id')::uuid;
  if v_team is not null and not exists (
      select 1 from public.teams t
      where t.id = v_team and (t.owner_account_id = v_uid
        or exists (select 1 from public.team_members m where m.team_id = t.id and m.account_id = v_uid))) then
    raise exception 'the team is not available' using errcode = '22023';
  end if;
  insert into public.sessions (program_id, centre_id, created_by_account_id, team_id, season, year,
      start_date, end_date, weekday, start_time, end_time)
    values ((p_fields ->> 'program_id')::uuid, (p_fields ->> 'centre_id')::uuid, v_uid, v_team,
      p_fields ->> 'season', (p_fields ->> 'year')::integer,
      (p_fields ->> 'start_date')::date, (p_fields ->> 'end_date')::date,
      (p_fields ->> 'weekday')::smallint, (p_fields ->> 'start_time')::time, (p_fields ->> 'end_time')::time)
    returning id into v_id;
  return v_id;
end
$$;

create function public.update_session(p_session uuid, p_fields jsonb, p_expected_revision integer)
  returns public.sessions
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.sessions;
  v_key text;
  v_team uuid;
  v_centre uuid;
begin
  select * into v_row from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_row.revision is distinct from p_expected_revision then
    raise exception 'the session changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
  end if;
  if jsonb_typeof(p_fields) is distinct from 'object' then
    raise exception 'fields must be an object' using errcode = '22023';
  end if;
  for v_key in select k from jsonb_object_keys(p_fields) k loop
    if v_key <> all (array['centre_id','team_id','season','year','start_date','end_date','weekday',
                           'start_time','end_time']) then
      raise exception 'unsupported field %', v_key using errcode = '22023';
    end if;
  end loop;
  if p_fields ? 'season' then v_row.season := p_fields ->> 'season'; end if;
  if p_fields ? 'year' then v_row.year := (p_fields ->> 'year')::integer; end if;
  if p_fields ? 'start_date' then v_row.start_date := (p_fields ->> 'start_date')::date; end if;
  if p_fields ? 'end_date' then v_row.end_date := (p_fields ->> 'end_date')::date; end if;
  if p_fields ? 'weekday' then v_row.weekday := (p_fields ->> 'weekday')::smallint; end if;
  if p_fields ? 'start_time' then v_row.start_time := (p_fields ->> 'start_time')::time; end if;
  if p_fields ? 'end_time' then v_row.end_time := (p_fields ->> 'end_time')::time; end if;
  if p_fields ? 'team_id' then
    v_team := (p_fields ->> 'team_id')::uuid;
    if v_team is not null and v_team is distinct from v_row.team_id and not exists (
        select 1 from public.teams t
        where t.id = v_team and (t.owner_account_id = v_uid
          or exists (select 1 from public.team_members m where m.team_id = t.id and m.account_id = v_uid))) then
      raise exception 'the team is not available' using errcode = '22023';
    end if;
    v_row.team_id := v_team;
  end if;
  if p_fields ? 'centre_id' then
    v_centre := (p_fields ->> 'centre_id')::uuid;
    if v_centre is null then
      raise exception 'the centre cannot be cleared' using errcode = '22023';
    end if;
    if v_centre is distinct from v_row.centre_id then
      if exists (select 1 from public.classes c where c.session_id = p_session)
         or exists (select 1 from public.meetings m join public.classes c on c.id = m.class_id where c.session_id = p_session) then
        raise exception 'the centre can change only before classes and shifts exist' using errcode = '55000';
      end if;
      if not (app_private.manages(v_uid, v_row.program_id, v_centre)
              or app_private.session_responsible(v_uid, p_session, app_private.clock()))
         or not exists (select 1 from public.centres c where c.id = v_centre and c.active) then
        raise exception 'not allowed' using errcode = '42501';
      end if;
      v_row.centre_id := v_centre;
    end if;
  end if;
  update public.sessions set season = v_row.season, year = v_row.year, start_date = v_row.start_date,
      end_date = v_row.end_date, weekday = v_row.weekday, start_time = v_row.start_time,
      end_time = v_row.end_time, team_id = v_row.team_id, centre_id = v_row.centre_id
    where id = p_session
    returning * into v_row;
  return v_row;
end
$$;

create function public.archive_session(p_session uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.sessions;
begin
  select * into v_row from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_row.archived_at is null then
    update public.sessions set archived_at = app_private.clock() where id = p_session;
  end if;
end
$$;

-- A programmer who oversees the session puts a designated supervisor in charge of it (U16: a
-- programmer-created session has none) or removes the supervisor (null). The designation must be an
-- active one of the session's program.
create function public.assign_session_supervisor(p_session uuid, p_designation uuid, p_expected_revision integer)
  returns public.sessions
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.sessions;
  v_old uuid;
  v_duty record;
  v_req record;
  v_shared boolean;
begin
  select * into v_row from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_oversee_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_row.revision is distinct from p_expected_revision then
    raise exception 'the session changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
  end if;
  if p_designation is not null and not exists (
      select 1 from public.staff_roles r join public.supervisor_designations d on d.staff_role_id = r.id
      where r.id = p_designation and r.program_id = v_row.program_id and r.revoked_at is null
        and r.effective_from <= app_private.clock()
        and (r.effective_to is null or app_private.clock() < r.effective_to)) then
    raise exception 'the designation is not available' using errcode = '22023';
  end if;
  v_old := v_row.supervisor_designation_id;
  update public.sessions set supervisor_designation_id = p_designation where id = p_session returning * into v_row;
  if v_old is not null and v_old is distinct from p_designation then
    -- D22: the old supervisor's work for this session ends at once. A current or future supervisor
    -- duty of the old designation is cancelled when no other session of that designation uses the
    -- shift; otherwise only the coverage that touches this session's meetings ends.
    for v_duty in
      select d.id, d.shift_id, sh.program_id, sh.centre_id
        from public.duties d join public.shifts sh on sh.id = d.shift_id
        where d.role_code = 'supervisor' and d.designation_id = v_old and d.cancelled_at is null
          and sh.ends_at > app_private.clock()
          and exists (select 1 from public.meetings m join public.classes c on c.id = m.class_id
                      where m.shift_id = d.shift_id and c.session_id = p_session)
        order by d.id for update of d
    loop
      v_shared := exists (select 1 from public.meetings m join public.classes c on c.id = m.class_id
                          join public.sessions s2 on s2.id = c.session_id
                          where m.shift_id = v_duty.shift_id and s2.id <> p_session
                            and s2.supervisor_designation_id = v_old);
      if not v_shared then
        update public.duties set cancelled_at = app_private.clock() where id = v_duty.id;
        perform app_private.write_audit(v_uid, 'duty_cancelled', 'duty', v_duty.id,
          jsonb_build_object('program_id', v_duty.program_id, 'centre_id', v_duty.centre_id,
            'shift_id', v_duty.shift_id, 'duty_id', v_duty.id, 'session_id', p_session), 'allowed');
      end if;
      for v_req in
        select r.id from public.coverage_requests r
        where r.duty_id = v_duty.id and r.status in ('pending', 'accepted')
          and (not v_shared or exists (
                select 1 from public.coverage_meetings cm
                join public.meetings m on m.id = cm.meeting_id join public.classes c on c.id = m.class_id
                where cm.request_id = r.id and c.session_id = p_session))
        order by r.id for update
      loop
        perform app_private.end_coverage_request(v_req.id, 'revoked', 'revoked', v_uid, 'manager', 'coverage_revoked');
      end loop;
    end loop;
  end if;
  if p_designation is not null and p_designation is distinct from v_old then
    for v_duty in
      insert into public.duties (shift_id, role_code, designation_id, created_by_account_id)
        select distinct m.shift_id, 'supervisor', p_designation, v_uid
        from public.meetings m join public.classes c on c.id = m.class_id join public.shifts sh on sh.id = m.shift_id
        where c.session_id = p_session and sh.cancelled_at is null and sh.ends_at > app_private.clock()
        on conflict (shift_id, designation_id) where designation_id is not null and cancelled_at is null do nothing
        returning id, shift_id, (select sh2.program_id from public.shifts sh2 where sh2.id = shift_id) as program_id,
                  (select sh2.centre_id from public.shifts sh2 where sh2.id = shift_id) as centre_id
    loop
      perform app_private.write_audit(v_uid, 'duty_created', 'duty', v_duty.id,
        jsonb_build_object('program_id', v_duty.program_id, 'centre_id', v_duty.centre_id,
          'shift_id', v_duty.shift_id, 'duty_id', v_duty.id, 'session_id', p_session), 'allowed');
    end loop;
  end if;
  perform app_private.write_audit(v_uid, 'session_supervisor_assigned', 'session', p_session,
    jsonb_build_object('program_id', v_row.program_id, 'centre_id', v_row.centre_id, 'session_id', p_session), 'allowed');
  return v_row;
end
$$;

-- ---- the roster of schedule entries and the classes ---------------------------------------------------
-- p_roster: array of {id?, display_name, position?}. A link is never set here (no account_id key):
-- links are kept by id and changed only by link_ and unlink_session_instructor. Entries missing from
-- the array become inactive (never deleted); a removed entry cannot be brought back by its id.
create function public.replace_session_instructors(p_session uuid, p_roster jsonb, p_expected_revision integer)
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
         select 1 from jsonb_object_keys(v_el) k where k <> all (array['id','display_name','position']))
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
  update public.sessions set updated_at = updated_at where id = p_session;
  return query select si.* from public.session_instructors si
    where si.session_id = p_session order by si.position, si.id;
end
$$;

-- p_classes: array of {code, level, pool_id?, session_instructor_id, start_time, end_time}. Upsert by
-- (session, code); classes missing from the array become inactive (never deleted).
create function public.replace_classes(p_session uuid, p_classes jsonb) returns setof public.classes
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.sessions;
  v_el jsonb;
  v_codes text[] := '{}';
  v_code text;
begin
  select * into v_row from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_classes) is distinct from 'array' or jsonb_array_length(p_classes) > 200 then
    raise exception 'classes must be a list of at most 200 entries' using errcode = '22023';
  end if;
  for v_el in select e.value from jsonb_array_elements(p_classes) e loop
    if jsonb_typeof(v_el) <> 'object' or exists (
         select 1 from jsonb_object_keys(v_el) k
         where k <> all (array['code','level','pool_id','session_instructor_id','start_time','end_time']))
       or jsonb_typeof(v_el -> 'code') is distinct from 'string'
       or jsonb_typeof(v_el -> 'level') is distinct from 'string' then
      raise exception 'invalid class entry' using errcode = '22023';
    end if;
    v_code := v_el ->> 'code';
    if v_code = any (v_codes) then
      raise exception 'duplicate class code' using errcode = '22023';
    end if;
    if not exists (select 1 from public.session_instructors si
                   where si.id = (v_el ->> 'session_instructor_id')::uuid and si.session_id = p_session and si.active) then
      raise exception 'unknown schedule entry' using errcode = '22023';
    end if;
    insert into public.classes (session_id, program_id, centre_id, code, level, pool_id, session_instructor_id, start_time, end_time)
      values (p_session, v_row.program_id, v_row.centre_id, v_code, v_el ->> 'level', (v_el ->> 'pool_id')::uuid,
        (v_el ->> 'session_instructor_id')::uuid, (v_el ->> 'start_time')::time, (v_el ->> 'end_time')::time)
      on conflict (session_id, code) do update
        set level = excluded.level, pool_id = excluded.pool_id, session_instructor_id = excluded.session_instructor_id,
            start_time = excluded.start_time, end_time = excluded.end_time, active = true;
    v_codes := v_codes || v_code;
  end loop;
  update public.classes set active = false where session_id = p_session and active and code <> all (v_codes);
  return query select c.* from public.classes c where c.session_id = p_session order by c.code;
end
$$;

-- ---- direct instructor links (no Team, no staff record) ------------------------------------------------
create function public.link_session_instructor(p_session uuid, p_session_instructor uuid, p_account uuid)
  returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_si public.session_instructors;
  v_session public.sessions;
begin
  select si.* into v_si from public.session_instructors si
    where si.id = p_session_instructor and si.session_id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not v_si.active or p_account is null or not app_private.account_confirmed(p_account) then
    raise exception 'the account cannot be linked' using errcode = '22023';
  end if;
  if v_si.account_id = p_account then
    return;
  end if;
  if exists (select 1 from public.session_instructors o
             where o.session_id = p_session and o.account_id = p_account and o.active and o.id <> v_si.id) then
    raise exception 'the account is already linked in this session' using errcode = '23505';
  end if;
  select * into v_session from public.sessions where id = p_session;
  if v_si.account_id is not null then
    -- the entry changes hands: the previous holder's coverage ends first
    perform app_private.end_duty_coverage(d.id, v_uid, 'manager')
      from public.duties d where d.session_instructor_id = v_si.id and d.cancelled_at is null;
    perform app_private.write_audit(v_uid, 'instructor_unlinked', 'session_instructor', v_si.id,
      jsonb_build_object('program_id', v_session.program_id, 'centre_id', v_session.centre_id, 'session_id', p_session), 'allowed');
    perform app_private.write_audit(v_uid, 'instructor_unlinked', 'account', v_si.account_id,
      jsonb_build_object('program_id', v_session.program_id, 'centre_id', v_session.centre_id, 'session_id', p_session), 'allowed');
  end if;
  update public.session_instructors set account_id = p_account where id = v_si.id;
  perform app_private.write_audit(v_uid, 'instructor_linked', 'session_instructor', v_si.id,
    jsonb_build_object('program_id', v_session.program_id, 'centre_id', v_session.centre_id, 'session_id', p_session), 'allowed');
  -- audit_scope_ok has no account key, so the linked account is the SUBJECT of a second row
  perform app_private.write_audit(v_uid, 'instructor_linked', 'account', p_account,
    jsonb_build_object('program_id', v_session.program_id, 'centre_id', v_session.centre_id, 'session_id', p_session), 'allowed');
end
$$;

create function public.unlink_session_instructor(p_session uuid, p_session_instructor uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_si public.session_instructors;
  v_session public.sessions;
begin
  select si.* into v_si from public.session_instructors si
    where si.id = p_session_instructor and si.session_id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_si.account_id is null then
    return;
  end if;
  select * into v_session from public.sessions where id = p_session;
  update public.session_instructors set account_id = null where id = v_si.id;
  perform app_private.end_duty_coverage(d.id, v_uid, 'manager')
    from public.duties d where d.session_instructor_id = v_si.id and d.cancelled_at is null;
  perform app_private.write_audit(v_uid, 'instructor_unlinked', 'session_instructor', v_si.id,
    jsonb_build_object('program_id', v_session.program_id, 'centre_id', v_session.centre_id, 'session_id', p_session), 'allowed');
  perform app_private.write_audit(v_uid, 'instructor_unlinked', 'account', v_si.account_id,
    jsonb_build_object('program_id', v_session.program_id, 'centre_id', v_session.centre_id, 'session_id', p_session), 'allowed');
end
$$;

-- ---- shifts, meetings and duties from the weekly pattern ---------------------------------------------------
-- p_dates: local calendar days in the centre's zone, each the session's weekday and inside its dates.
-- Instants come from the local time of day in the centre's zone ("(date + time) at time zone"), never
-- from adding 24 hours, so a spring-forward or fall-back day is exact. Idempotent: a shift that
-- exists for the same centre, program and instants is reused (a cancelled one stays cancelled and is
-- skipped); meetings and duties never duplicate. Returns the number of shifts created.
create function public.materialise_shifts(p_session uuid, p_dates date[]) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_zone text;
  v_date date;
  v_start timestamptz;
  v_end timestamptz;
  v_shift public.shifts;
  v_created integer := 0;
  v_class record;
  v_m_start timestamptz;
  v_m_end timestamptz;
begin
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_dates is null or cardinality(p_dates) = 0 then
    return 0;
  end if;
  if cardinality(p_dates) > 120 then
    raise exception 'at most 120 dates at a time' using errcode = '22023';
  end if;
  select c.time_zone into v_zone from public.centres c where c.id = v_s.centre_id;
  for v_date in select distinct d from unnest(p_dates) d where d is not null order by d loop
    if extract(isodow from v_date)::integer <> v_s.weekday or v_date < v_s.start_date or v_date > v_s.end_date then
      raise exception 'the date is not a lesson date of the session' using errcode = '22023';
    end if;
    v_start := (v_date + v_s.start_time) at time zone v_zone;
    v_end := (v_date + v_s.end_time) at time zone v_zone;
    select * into v_shift from public.shifts sh
      where sh.centre_id = v_s.centre_id and sh.program_id = v_s.program_id
        and sh.starts_at = v_start and sh.ends_at = v_end
      order by sh.created_at limit 1 for update;
    if found then
      continue when v_shift.cancelled_at is not null;
    else
      insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id)
        values (v_s.centre_id, v_s.program_id, v_start, v_end, v_uid)
        returning * into v_shift;
      v_created := v_created + 1;
    end if;
    for v_class in
      select c.* from public.classes c join public.session_instructors si on si.id = c.session_instructor_id
      where c.session_id = p_session and c.active and si.active order by c.code
    loop
      v_m_start := (v_date + v_class.start_time) at time zone v_zone;
      v_m_end := (v_date + v_class.end_time) at time zone v_zone;
      if v_m_start < v_shift.starts_at or v_m_end > v_shift.ends_at then
        raise exception 'class % lies outside the session times', v_class.code using errcode = '22023';
      end if;
      insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
        values (v_class.id, v_s.program_id, v_s.centre_id, v_shift.id, v_date, v_m_start, v_m_end)
        on conflict (class_id, lesson_date) do nothing;
      insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id)
        values (v_shift.id, 'instructor', v_class.session_instructor_id, v_uid)
        on conflict (shift_id, session_instructor_id)
          where session_instructor_id is not null and cancelled_at is null do nothing;
    end loop;
    if v_s.supervisor_designation_id is not null then
      insert into public.duties (shift_id, role_code, designation_id, created_by_account_id)
        values (v_shift.id, 'supervisor', v_s.supervisor_designation_id, v_uid)
        on conflict (shift_id, designation_id)
          where designation_id is not null and cancelled_at is null do nothing;
    end if;
  end loop;
  return v_created;
end
$$;

-- Cancelling ends every pending or accepted coverage request on the shift's duties at once (status
-- revoked, history row, audit row), in the same transaction.
create function public.cancel_shift(p_shift uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_shift public.shifts;
  v_duty record;
  v_req record;
begin
  select * into v_shift from public.shifts sh where sh.id = p_shift for update;
  if v_uid is null or not found or not app_private.can_manage_shift(v_uid, p_shift, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_shift.cancelled_at is not null then
    return;
  end if;
  update public.shifts set cancelled_at = app_private.clock(), cancelled_by_account_id = v_uid where id = p_shift;
  for v_duty in select d.id from public.duties d where d.shift_id = p_shift order by d.id for update loop
    for v_req in select r.id from public.coverage_requests r
                 where r.duty_id = v_duty.id and r.status in ('pending', 'accepted') order by r.id for update loop
      perform app_private.end_coverage_request(v_req.id, 'revoked', 'revoked', v_uid, 'manager', 'coverage_revoked');
    end loop;
  end loop;
end
$$;

create function public.cancel_duty(p_duty uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_duty public.duties;
  v_req record;
begin
  select * into v_duty from public.duties d where d.id = p_duty for update;
  if v_uid is null or not found or not app_private.can_manage_duty(v_uid, p_duty, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_duty.cancelled_at is not null then
    return;
  end if;
  update public.duties set cancelled_at = app_private.clock() where id = p_duty;
  for v_req in select r.id from public.coverage_requests r
               where r.duty_id = p_duty and r.status in ('pending', 'accepted') order by r.id for update loop
    perform app_private.end_coverage_request(v_req.id, 'revoked', 'revoked', v_uid, 'manager', 'coverage_revoked');
  end loop;
end
$$;

-- ---- schematics and lesson plans ----------------------------------------------------------------------------
-- p_expected_revision is 0 for the first save and the stored revision afterwards.
create function public.save_schematic(p_session uuid, p_data jsonb, p_expected_revision integer)
  returns public.schematics
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.schematics;
begin
  perform 1 from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_data) is distinct from 'object' then
    raise exception 'the layout must be an object' using errcode = '22023';
  end if;
  select * into v_row from public.schematics where session_id = p_session for update;
  if not found then
    if coalesce(p_expected_revision, 0) <> 0 then
      raise exception 'the layout changed; reload it' using errcode = '40001';
    end if;
    insert into public.schematics (session_id, data, revision, updated_by_account_id)
      values (p_session, p_data, 1, v_uid) returning * into v_row;
  else
    if v_row.revision is distinct from p_expected_revision then
      raise exception 'the layout changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
    end if;
    update public.schematics
      set data = p_data, revision = v_row.revision + 1, updated_by_account_id = v_uid, updated_at = pg_catalog.now()
      where session_id = p_session returning * into v_row;
  end if;
  return v_row;
end
$$;

create function public.save_lesson_plan(p_class uuid, p_week date, p_rows jsonb, p_expected_revision integer)
  returns public.lesson_plans
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_class public.classes;
  v_row public.lesson_plans;
begin
  select * into v_class from public.classes c where c.id = p_class for update;
  if v_uid is null or not found or not app_private.can_open_class(v_uid, p_class, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'rows must be a list' using errcode = '22023';
  end if;
  select * into v_row from public.lesson_plans lp where lp.class_id = p_class and lp.week = p_week for update;
  if not found then
    if coalesce(p_expected_revision, 0) <> 0 then
      raise exception 'the plan changed; reload it' using errcode = '40001';
    end if;
    insert into public.lesson_plans (session_id, class_id, week, rows, revision, updated_by_account_id)
      values (v_class.session_id, p_class, p_week, p_rows, 1, v_uid) returning * into v_row;
  else
    if v_row.revision is distinct from p_expected_revision then
      raise exception 'the plan changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
    end if;
    update public.lesson_plans set rows = p_rows, revision = v_row.revision + 1, updated_by_account_id = v_uid
      where class_id = p_class and week = p_week returning * into v_row;
  end if;
  return v_row;
end
$$;

-- ---- vacancies ----------------------------------------------------------------------------------------------
-- Upcoming duties (not cancelled, shift not started or not ended, inside [p_from, p_to)) at the
-- centres the caller oversees in the program that have no currently eligible holder: the entry is
-- unlinked or removed, or the designation was revoked, or its staff link ended. A duty covered by an
-- accepted, unended request is not listed.
create function public.list_vacancies(p_program uuid, p_from timestamptz, p_to timestamptz)
  returns table (duty_id uuid, shift_id uuid, reason text)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app_private.has_scope_in_program(v_uid, p_program) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select d.id, sh.id,
      case when d.role_code = 'instructor' then
             case when si.active is not true then 'entry_removed' else 'instructor_unlinked' end
           when exists (select 1 from public.staff_roles r where r.id = d.designation_id and r.revoked_at is not null) then 'designation_revoked'
           else 'supervisor_unavailable' end
    from public.duties d
    join public.shifts sh on sh.id = d.shift_id
    left join public.session_instructors si on si.id = d.session_instructor_id
    where sh.program_id = p_program and sh.cancelled_at is null and d.cancelled_at is null
      and sh.ends_at > app_private.clock() and sh.starts_at >= p_from and sh.starts_at < p_to
      and app_private.manages(v_uid, sh.program_id, sh.centre_id)
      and app_private.duty_holder(d.id) is null
      and not exists (select 1 from public.coverage_requests r
                      where r.duty_id = d.id and r.status = 'accepted' and r.ended_at is null)
    order by sh.starts_at, d.id;
end
$$;

revoke all on function
  public.create_session(jsonb),
  public.update_session(uuid, jsonb, integer),
  public.archive_session(uuid),
  public.assign_session_supervisor(uuid, uuid, integer),
  public.replace_session_instructors(uuid, jsonb, integer),
  public.replace_classes(uuid, jsonb),
  public.link_session_instructor(uuid, uuid, uuid),
  public.unlink_session_instructor(uuid, uuid),
  public.materialise_shifts(uuid, date[]),
  public.cancel_shift(uuid),
  public.cancel_duty(uuid),
  public.save_schematic(uuid, jsonb, integer),
  public.save_lesson_plan(uuid, date, jsonb, integer),
  public.list_vacancies(uuid, timestamptz, timestamptz)
  from public, anon;
grant execute on function
  public.create_session(jsonb),
  public.update_session(uuid, jsonb, integer),
  public.archive_session(uuid),
  public.assign_session_supervisor(uuid, uuid, integer),
  public.replace_session_instructors(uuid, jsonb, integer),
  public.replace_classes(uuid, jsonb),
  public.link_session_instructor(uuid, uuid, uuid),
  public.unlink_session_instructor(uuid, uuid),
  public.materialise_shifts(uuid, date[]),
  public.cancel_shift(uuid),
  public.cancel_duty(uuid),
  public.save_schematic(uuid, jsonb, integer),
  public.save_lesson_plan(uuid, date, jsonb, integer),
  public.list_vacancies(uuid, timestamptz, timestamptz)
  to authenticated;
