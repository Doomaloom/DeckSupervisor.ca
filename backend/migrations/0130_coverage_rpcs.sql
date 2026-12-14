-- Lock before authorise: the RPCs below lock the row they act on (select ... for update) and only
-- then check the caller's authority, because the check reads state that the lock keeps stable (the
-- row's own session, designation and links). A caller without authority leaves with the uniform
-- 42501 and releases the lock at once; the only thing a refused caller can observe is lock waiting
-- time, never data. Moving the check first would let a concurrent change slip between check and write.
-- 0130 coverage RPCs and views (M5-3): offer, accept, decline, cancel, revoke (manager
-- intervention), expire; the read views. Conditional, transactional and versioned: every call that
-- changes a request names the version it read, and a stale version is refused (40001). Locks are
-- always taken in the same order: the duty row, then the request rows. A request grants access only
-- after the named substitute accepts it (D25), and only inside its window.
--
-- Errors: 42501 not allowed (the same for an unknown id and for an id the caller may not touch);
-- 40001 stale version; 22023 an ineligible substitute or an invalid argument; 23P01 overlapping
-- coverage (the unique index coverage_meetings_one_holder); 55000 the request or the work is not in
-- the state the call needs (expired, cancelled, started, not pending).

create function public.offer_coverage(
  p_duty uuid, p_substitute uuid, p_meeting_ids uuid[] default null, p_replaces uuid default null
) returns public.coverage_requests
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := app_private.clock();
  v_duty public.duties;
  v_shift public.shifts;
  v_holder uuid;
  v_manager boolean;
  v_capacity text;
  v_arranger uuid;
  v_zone text;
  v_meetings uuid[];
  v_old public.coverage_requests;
  v_req public.coverage_requests;
begin
  select * into v_duty from public.duties d where d.id = p_duty for update;
  if v_uid is null or not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_shift from public.shifts sh where sh.id = v_duty.shift_id;
  v_holder := app_private.duty_holder(p_duty, v_now);
  v_manager := app_private.can_manage_duty(v_uid, p_duty, v_now);
  if v_holder is distinct from v_uid and not v_manager then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_duty.cancelled_at is not null or v_shift.cancelled_at is not null then
    raise exception 'the duty was cancelled' using errcode = '55000';
  end if;
  if v_now >= v_shift.ends_at then
    raise exception 'the shift has ended' using errcode = '55000';
  end if;
  if v_holder = v_uid and v_now < v_shift.starts_at then
    v_capacity := 'arranger';
  elsif v_manager then
    v_capacity := 'manager';
  else
    raise exception 'once the shift has started only a responsible supervisor or programmer can add a substitute'
      using errcode = '55000';
  end if;
  v_arranger := coalesce(v_holder, v_uid);
  if p_substitute is null or p_substitute = v_arranger or not app_private.account_confirmed(p_substitute)
     or (v_duty.role_code = 'supervisor'
         and app_private.is_designated_supervisor(p_substitute, v_shift.program_id, v_now) is null) then
    raise exception 'the substitute is not eligible' using errcode = '22023';
  end if;
  -- the meetings this request covers: all of the duty's, or the named ones (all must belong to it)
  select coalesce(array_agg(m.id order by m.starts_at, m.id), '{}') into v_meetings
    from public.meetings m join public.classes c on c.id = m.class_id
    where m.shift_id = v_duty.shift_id
      and (case when v_duty.role_code = 'supervisor'
                then c.session_id in (select app_private.duty_sessions(p_duty))
                else c.session_instructor_id = v_duty.session_instructor_id end)
      and (p_meeting_ids is null or m.id = any (p_meeting_ids));
  if cardinality(v_meetings) = 0
     or (p_meeting_ids is not null and cardinality(v_meetings) <> (select count(distinct x) from unnest(p_meeting_ids) x)) then
    raise exception 'there is nothing to cover or an unknown meeting was named' using errcode = '22023';
  end if;
  if p_replaces is not null then
    select * into v_old from public.coverage_requests r where r.id = p_replaces and r.duty_id = p_duty for update;
    if not found or v_old.status <> 'accepted' then
      raise exception 'there is no accepted coverage to replace' using errcode = '22023';
    end if;
  end if;
  if exists (select 1 from public.coverage_meetings cm
             where cm.duty_id = p_duty and cm.holds and cm.meeting_id = any (v_meetings)
               and cm.request_id is distinct from p_replaces) then
    raise exception 'overlapping coverage: accepted coverage already holds this work (offer a replacement)'
      using errcode = '23P01';
  end if;
  -- bounded offers: one pending offer per substitute and duty, at most 10 pending per duty
  if exists (select 1 from public.coverage_requests r
             where r.duty_id = p_duty and r.status = 'pending' and r.substitute_account_id = p_substitute)
     or (select count(*) from public.coverage_requests r where r.duty_id = p_duty and r.status = 'pending') >= 10 then
    raise exception 'there are too many open offers for this duty' using errcode = '55000';
  end if;
  select c.time_zone into v_zone from public.centres c where c.id = v_shift.centre_id;
  insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id,
      status, version, time_zone, shift_starts_at, shift_ends_at, offered_at, expires_at, replaces_id)
    values (p_duty, v_arranger, p_substitute, v_uid, 'pending', 1, v_zone, v_shift.starts_at, v_shift.ends_at,
      v_now, v_shift.ends_at, p_replaces)
    returning * into v_req;
  insert into public.coverage_meetings (request_id, duty_id, meeting_id)
    select v_req.id, p_duty, x from unnest(v_meetings) x;
  insert into public.coverage_events (request_id, version, action, actor_account_id, actor_capacity, at)
    values (v_req.id, 1, case when p_replaces is null then 'offered' else 'replacement_offered' end,
            v_uid, v_capacity, v_now);
  perform app_private.write_audit(v_uid, 'coverage_offered', 'coverage_request', v_req.id,
    jsonb_build_object('program_id', v_shift.program_id, 'centre_id', v_shift.centre_id, 'shift_id', v_shift.id,
      'duty_id', p_duty, 'request_id', v_req.id), 'allowed');
  return v_req;
end
$$;

-- Only the named substitute. One transaction: the duty and the request are locked, and the version,
-- the state, the expiry, the cancellation state of the work, the arranger's hold on the duty (unless
-- a manager made the offer) and the substitute's eligibility are checked before anything is written.
-- Access starts at the later of acceptance and 30 minutes before the shift and ends 30 minutes after
-- it (exclusive). The unique index decides competing acceptances; a replacement ends the request it
-- replaces in the same transaction.
create function public.accept_coverage(p_request uuid, p_expected_version integer)
  returns public.coverage_requests
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := app_private.clock();
  v_duty_id uuid;
  v_req public.coverage_requests;
  v_duty public.duties;
  v_shift public.shifts;
  v_window tstzrange;
begin
  select r.duty_id into v_duty_id from public.coverage_requests r where r.id = p_request;
  if v_duty_id is not null then
    perform 1 from public.duties d where d.id = v_duty_id for update;
  end if;
  select * into v_req from public.coverage_requests r where r.id = p_request for update;
  if v_uid is null or not found or v_req.substitute_account_id <> v_uid or not app_private.me_usable() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_req.version <> p_expected_version then
    raise exception 'the request changed; reload it (version % is stale)', p_expected_version using errcode = '40001';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'the request is not pending' using errcode = '55000';
  end if;
  if v_now >= v_req.expires_at or v_now >= v_req.shift_ends_at + interval '30 minutes' then
    raise exception 'the offer has expired' using errcode = '55000';
  end if;
  select * into v_duty from public.duties d where d.id = v_req.duty_id;
  select * into v_shift from public.shifts sh where sh.id = v_duty.shift_id;
  if v_duty.cancelled_at is not null or v_shift.cancelled_at is not null then
    raise exception 'the work was cancelled' using errcode = '55000';
  end if;
  if not exists (select 1 from public.coverage_events e
                 where e.request_id = p_request and e.actor_capacity = 'manager' and e.action in ('offered', 'replacement_offered'))
     and app_private.duty_holder(v_req.duty_id, v_now) is distinct from v_req.arranger_account_id then
    raise exception 'the arranger no longer holds this duty' using errcode = '55000';
  end if;
  if not app_private.account_confirmed(v_uid)
     or (v_duty.role_code = 'supervisor'
         and app_private.is_designated_supervisor(v_uid, v_shift.program_id, v_now) is null) then
    raise exception 'you are not eligible for this work' using errcode = '55000';
  end if;
  if v_req.replaces_id is not null then
    -- the coverage being replaced must still stand at this moment (a revoke, cancel or an earlier
    -- replacement in between makes this offer void)
    perform 1 from public.coverage_requests o where o.id = v_req.replaces_id for update;
    if not exists (select 1 from public.coverage_requests o
                   where o.id = v_req.replaces_id and o.status = 'accepted' and o.ended_at is null) then
      raise exception 'the coverage this offer replaces is no longer in force' using errcode = '55000';
    end if;
    perform app_private.end_coverage_request(v_req.replaces_id, 'replaced', 'replaced', v_uid, 'system', null);
  end if;
  v_window := app_private.coverage_window(v_req.shift_starts_at, v_req.shift_ends_at, v_now);
  update public.coverage_requests
    set status = 'accepted', version = version + 1, accepted_at = v_now,
        access_start = lower(v_window), access_end = upper(v_window)
    where id = p_request returning * into v_req;
  begin
    update public.coverage_meetings set holds = true where request_id = p_request;
  exception when unique_violation then
    raise exception 'overlapping coverage: another accepted request holds this work' using errcode = '23P01';
  end;
  insert into public.coverage_events (request_id, version, action, actor_account_id, actor_capacity, at)
    values (p_request, v_req.version, 'accepted', v_uid, 'substitute', v_now);
  perform app_private.write_audit(v_uid, 'coverage_accepted', 'coverage_request', p_request,
    jsonb_build_object('program_id', v_shift.program_id, 'centre_id', v_shift.centre_id, 'shift_id', v_shift.id,
      'duty_id', v_req.duty_id, 'request_id', p_request), 'allowed');
  return v_req;
end
$$;

create function public.decline_coverage(p_request uuid, p_expected_version integer) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_duty_id uuid;
  v_req public.coverage_requests;
begin
  select r.duty_id into v_duty_id from public.coverage_requests r where r.id = p_request;
  if v_duty_id is not null then
    perform 1 from public.duties d where d.id = v_duty_id for update;
  end if;
  select * into v_req from public.coverage_requests r where r.id = p_request for update;
  if v_uid is null or not found or v_req.substitute_account_id <> v_uid or not app_private.me_usable() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_req.version <> p_expected_version then
    raise exception 'the request changed; reload it (version % is stale)', p_expected_version using errcode = '40001';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'the request is not pending' using errcode = '55000';
  end if;
  perform app_private.end_coverage_request(p_request, 'declined', 'declined', v_uid, 'substitute', 'coverage_declined');
end
$$;

-- Either participant, only while the shift has not started (the 30-minute preparation window
-- included). An accepted request ends at once. From the start onward use revoke_coverage.
create function public.cancel_coverage(p_request uuid, p_expected_version integer) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_duty_id uuid;
  v_req public.coverage_requests;
begin
  select r.duty_id into v_duty_id from public.coverage_requests r where r.id = p_request;
  if v_duty_id is not null then
    perform 1 from public.duties d where d.id = v_duty_id for update;
  end if;
  select * into v_req from public.coverage_requests r where r.id = p_request for update;
  if v_uid is null or not found or v_uid not in (v_req.arranger_account_id, v_req.substitute_account_id)
     or not app_private.me_usable() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_req.version <> p_expected_version then
    raise exception 'the request changed; reload it (version % is stale)', p_expected_version using errcode = '40001';
  end if;
  if v_req.status not in ('pending', 'accepted') then
    raise exception 'the request is already closed' using errcode = '55000';
  end if;
  if app_private.clock() >= v_req.shift_starts_at then
    raise exception 'the shift has started; a responsible supervisor or programmer must revoke the coverage'
      using errcode = '55000';
  end if;
  perform app_private.end_coverage_request(p_request, 'cancelled', 'cancelled', v_uid,
    case when v_uid = v_req.arranger_account_id then 'arranger' else 'substitute' end, 'coverage_cancelled');
end
$$;

-- Manager intervention, at any time: the responsible supervisor or an overseeing programmer. The
-- central administrator has no operational access and is refused like anyone else.
create function public.revoke_coverage(p_request uuid, p_expected_version integer) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_duty_id uuid;
  v_req public.coverage_requests;
begin
  select r.duty_id into v_duty_id from public.coverage_requests r where r.id = p_request;
  if v_duty_id is not null then
    perform 1 from public.duties d where d.id = v_duty_id for update;
  end if;
  select * into v_req from public.coverage_requests r where r.id = p_request for update;
  if v_uid is null or not found or not app_private.can_manage_duty(v_uid, v_req.duty_id, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_req.version <> p_expected_version then
    raise exception 'the request changed; reload it (version % is stale)', p_expected_version using errcode = '40001';
  end if;
  if v_req.status not in ('pending', 'accepted') then
    raise exception 'the request is already closed' using errcode = '55000';
  end if;
  perform app_private.end_coverage_request(p_request, 'revoked', 'revoked', v_uid, 'manager', 'coverage_revoked');
end
$$;

-- Cleanup for the privileged server: pending offers past their expiry become expired. Expiry is also
-- enforced at accept time, so a paused cleanup never lets an expired offer work.
create function public.expire_coverage_offers() returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_row record;
  v_count integer := 0;
begin
  for v_row in select r.id, r.duty_id from public.coverage_requests r
               where r.status = 'pending' and r.expires_at <= app_private.clock()
               order by r.duty_id, r.id loop
    perform 1 from public.duties d where d.id = v_row.duty_id for update;
    if app_private.end_coverage_request(v_row.id, 'expired', 'expired', null, 'system', 'coverage_expired') then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end
$$;

-- ---- views ------------------------------------------------------------------------------------------------
-- session_public_fields: a session without its supervisor designation and its author, for an account
-- that opens a class of it, runs its supervisor tools or manages it. The view is owned by the
-- migration role and filters through the me_ wrapper (an invoker view would need the table policy to
-- show the full row to linked instructors, which would show them the designation).
create view public.session_public_fields with (security_barrier = true) as
  select s.id, s.program_id, s.centre_id, s.team_id, s.season, s.year, s.start_date, s.end_date, s.weekday,
         s.start_time, s.end_time, s.archived_at, s.revision, s.created_at, s.updated_at
  from public.sessions s
  where app_private.me_can_see_session_public(s.id);

-- coverage_history: one row per history event of every request the caller may see (its arranger,
-- its substitute, the responsible supervisor, an overseeing programmer of the shift's program and
-- centre). An invoker view, so the policies of every table underneath apply. Ids, role, centre,
-- program, times, status, version and the capacity of each actor: no names, no roster.
create view public.coverage_history with (security_invoker = true) as
  select r.id as request_id, r.duty_id, d.shift_id, d.role_code, sh.centre_id, sh.program_id,
         r.arranger_account_id, r.substitute_account_id, r.status, r.version, r.time_zone,
         r.shift_starts_at, r.shift_ends_at, r.expires_at, r.accepted_at, r.access_start, r.access_end,
         r.ended_at, r.replaces_id,
         e.id as event_id, e.version as event_version, e.action as event_action,
         e.actor_capacity, e.actor_account_id, e.at as event_at
  from public.coverage_requests r
  join public.duties d on d.id = r.duty_id
  join public.shifts sh on sh.id = d.shift_id
  join public.coverage_events e on e.request_id = r.id;

revoke all on function
  public.offer_coverage(uuid, uuid, uuid[], uuid),
  public.accept_coverage(uuid, integer),
  public.decline_coverage(uuid, integer),
  public.cancel_coverage(uuid, integer),
  public.revoke_coverage(uuid, integer),
  public.expire_coverage_offers()
  from public, anon;
grant execute on function
  public.offer_coverage(uuid, uuid, uuid[], uuid),
  public.accept_coverage(uuid, integer),
  public.decline_coverage(uuid, integer),
  public.cancel_coverage(uuid, integer),
  public.revoke_coverage(uuid, integer)
  to authenticated;
grant execute on function public.expire_coverage_offers() to service_role;
revoke all on public.session_public_fields, public.coverage_history from public, anon, authenticated, service_role;

-- A supervisor's designation is revoked: the supervisor duties of that
-- designation lose their holder, so coverage arranged for them ends at once (D22), with history and
-- audit rows. The trigger lives on the foundation table but belongs to this block.
create function app_private.designation_ended_coverage() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_duty record;
begin
  if new.role_code = 'supervisor'
     and new.revoked_at is not null and old.revoked_at is null then
    for v_duty in select d.id from public.duties d
                  where d.role_code = 'supervisor' and d.designation_id = new.id and d.cancelled_at is null
                  order by d.id loop
      perform app_private.end_duty_coverage(v_duty.id, auth.uid(), 'system');
    end loop;
  end if;
  return null;
end
$$;
revoke all on function app_private.designation_ended_coverage() from public, anon;
-- Only revocation is hooked: the foundation's immutability guard refuses any later change of
-- effective_to, so an end date can never be moved by an UPDATE (it is set when the role is created).
-- A designation that simply runs out leaves the duty without a live holder, which coverage_in_force
-- checks on every read (duty_holder at p_at); no write is needed at that moment.
create trigger designation_ended_coverage after update of revoked_at on public.staff_roles
  for each row execute function app_private.designation_ended_coverage();
