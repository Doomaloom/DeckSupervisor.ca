-- 0110 schedule predicates (M5-3): who may open a class, a meeting or the supervisor tools of a
-- session, who is responsible for a session, who may oversee or manage it. All are definer, stable,
-- with a pinned empty search_path; every time test goes through app_private.clock().
-- Same two kinds of function as 0009: the parameterised predicates (account id and timestamp
-- parameters) are executable by service_role and the owner only (Go calls can_open as the privileged
-- client; lookup_account calls session_responsible as the owner); the "me_" wrappers bind auth.uid()
-- and clock() and are what policies call.
-- Nothing here reads a Team, a regular list, an old grant or a staff role alone (D21, D27).

-- [greatest(accepted_at, shift_start - 30 min), shift_end + 30 min): absolute instants, upper bound
-- exclusive.
create function app_private.coverage_window(p_shift_start timestamptz, p_shift_end timestamptz, p_accepted_at timestamptz)
  returns tstzrange
  language sql immutable set search_path = ''
as $$
  select pg_catalog.tstzrange(
    greatest(p_accepted_at, p_shift_start - interval '30 minutes'),
    p_shift_end + interval '30 minutes', '[)')
$$;

-- The account that holds a duty right now, derived live and never copied: for an instructor duty the
-- account linked to the schedule entry (entry still active); for a supervisor duty the account of the
-- staff record behind the designation while that designation is active. Null when nobody does.
create function app_private.duty_holder(p_duty uuid, p_at timestamptz default null) returns uuid
  language sql stable security definer set search_path = ''
as $$
  select case d.role_code
    when 'instructor' then (
      select si.account_id from public.session_instructors si
      where si.id = d.session_instructor_id and si.active and si.account_id is not null
        and app_private.account_confirmed(si.account_id))
    else (
      select l.account_id
      from public.staff_roles r
      join public.staff s on s.id = r.staff_id and s.active
      join public.staff_identity_links l on l.staff_id = r.staff_id and l.retired_at is null
      where r.id = d.designation_id and r.revoked_at is null
        and r.effective_from <= coalesce(p_at, app_private.clock())
        and (r.effective_to is null or coalesce(p_at, app_private.clock()) < r.effective_to)
        and app_private.account_confirmed(l.account_id))
    end
  from public.duties d where d.id = p_duty
$$;

-- Own link to the class's schedule entry: active class, session not archived, entry active,
-- confirmed account. No Team, no staff record, no clock window (term-long). p_at is accepted for a
-- uniform signature and unused.
create function app_private.class_assigned(p_account uuid, p_class uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.classes c
    join public.sessions s on s.id = c.session_id
    join public.session_instructors si on si.session_id = c.session_id and si.id = c.session_instructor_id
    where c.id = p_class and c.active and s.archived_at is null
      and si.active and si.account_id = p_account)
    and app_private.account_confirmed(p_account)
$$;

-- Accepted, unended coverage for this meeting inside its access window (lower bound inclusive, upper
-- exclusive), holding the meeting, duty and shift not cancelled. A supervisor duty needs a current
-- Swimming designation of the substitute. p_role null means either role.
create function app_private.coverage_in_force(p_account uuid, p_meeting uuid, p_role text, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.coverage_meetings cm
    join public.coverage_requests r on r.id = cm.request_id
    join public.duties d on d.id = r.duty_id
    join public.shifts sh on sh.id = d.shift_id
    join public.meetings mt on mt.id = cm.meeting_id
    join public.classes cl on cl.id = mt.class_id
    join public.sessions se on se.id = cl.session_id
    where cm.meeting_id = p_meeting and cm.holds
      and cl.active and se.archived_at is null
      -- a LIVE holder: when the duty has no holder at p_at (designation ended, arranger banned or
      -- unconfirmed, entry unlinked) the substitute's access ends too, unless a manager offered the
      -- coverage (the way a vacant duty is covered). The request row may still read 'accepted'; only
      -- this predicate is authoritative.
      and (app_private.duty_holder(d.id, p_at) is not null
           or exists (select 1 from public.coverage_events ev
                      where ev.request_id = r.id and ev.actor_capacity = 'manager'
                        and ev.action in ('offered', 'replacement_offered')))
      and (d.role_code <> 'supervisor' or se.supervisor_designation_id = d.designation_id)
      and r.substitute_account_id = p_account and r.status = 'accepted' and r.ended_at is null
      and r.access_start <= coalesce(p_at, app_private.clock())
      and coalesce(p_at, app_private.clock()) < r.access_end
      and d.cancelled_at is null and sh.cancelled_at is null
      and (p_role is null or d.role_code = p_role)
      and (d.role_code <> 'supervisor'
           or app_private.is_designated_supervisor(p_account, sh.program_id, p_at) is not null))
    and app_private.account_confirmed(p_account)
$$;

create function app_private.meeting_covered(p_account uuid, p_meeting uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$ select app_private.coverage_in_force(p_account, p_meeting, null, p_at) $$;

create function app_private.can_open_class(p_account uuid, p_class uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.class_assigned(p_account, p_class, p_at)
    or exists (
      select 1 from public.meetings m
      where m.class_id = p_class and app_private.coverage_in_force(p_account, m.id, 'instructor', p_at))
$$;

-- The meeting's own class link or coverage of that very meeting; a neighbouring class is false.
create function app_private.can_open_meeting(p_account uuid, p_meeting uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
      select 1 from public.meetings m
      where m.id = p_meeting and app_private.class_assigned(p_account, m.class_id, p_at))
    or app_private.meeting_covered(p_account, p_meeting, p_at)
$$;

-- The session's responsible supervisor: the session names a designation, that designation is the
-- account's own active Swimming designation at p_at (staff role not revoked or expired, a verified
-- link to a usable staff record), and the account is confirmed. This is the meaning
-- lookup_account('session_link') relies on.
create function app_private.session_responsible(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sessions s
    where s.id = p_session and s.supervisor_designation_id is not null
      and s.supervisor_designation_id = app_private.is_designated_supervisor(p_account, s.program_id, p_at))
$$;

create function app_private.can_oversee_session(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sessions s
    where s.id = p_session and app_private.manages(p_account, s.program_id, s.centre_id, p_at))
$$;

-- Supervisor tools of a session (rosters, contacts, exports, linking instructors): the responsible
-- supervisor; or an account holding an active supervisor duty of its own designation on a shift that
-- contains a meeting of the session, inside shift +/- 30 minutes (U10); or accepted supervisor-duty
-- coverage in force on a meeting of the session.
create function app_private.can_open_supervisor(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.session_responsible(p_account, p_session, p_at)
    or exists (
      select 1
      from public.sessions s
      join public.duties d on d.role_code = 'supervisor' and d.cancelled_at is null
      join public.shifts sh on sh.id = d.shift_id and sh.cancelled_at is null
      where s.id = p_session
        and d.designation_id = app_private.is_designated_supervisor(p_account, s.program_id, p_at)
        and s.supervisor_designation_id = d.designation_id
        and coalesce(p_at, app_private.clock())
              <@ app_private.coverage_window(sh.starts_at, sh.ends_at, '-infinity'::timestamptz)
        and exists (select 1 from public.meetings m join public.classes c on c.id = m.class_id
                    where m.shift_id = sh.id and c.session_id = p_session))
    or exists (
      select 1 from public.meetings m join public.classes c on c.id = m.class_id
      where c.session_id = p_session and app_private.coverage_in_force(p_account, m.id, 'supervisor', p_at))
$$;

create function app_private.can_manage_session(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.session_responsible(p_account, p_session, p_at)
    or app_private.can_oversee_session(p_account, p_session, p_at)
$$;

-- The single entry point Go calls. Unknown kind: false.
create function app_private.can_open(p_account uuid, p_kind text, p_id uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select coalesce(case p_kind
    when 'class' then app_private.can_open_class(p_account, p_id, p_at)
    when 'meeting' then app_private.can_open_meeting(p_account, p_id, p_at)
    when 'session_supervisor' then app_private.can_open_supervisor(p_account, p_id, p_at)
    when 'session_manage' then app_private.can_manage_session(p_account, p_id, p_at)
    else false end, false)
$$;

-- ---- shift and duty level helpers ------------------------------------------------------------------
-- Manage a shift: oversee its centre and program, or be able to manage EVERY session that has a
-- meeting in it (one supervisor never cancels another session's work that shares the shift).
create function app_private.can_manage_shift(p_account uuid, p_shift uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.shifts sh
    where sh.id = p_shift
      and (app_private.manages(p_account, sh.program_id, sh.centre_id, p_at)
        or (exists (select 1 from public.meetings m where m.shift_id = sh.id)
            and not exists (
              select 1 from public.meetings m join public.classes c on c.id = m.class_id
              where m.shift_id = sh.id and not app_private.can_manage_session(p_account, c.session_id, p_at)))))
$$;

-- Review a shift (history, no action): oversee it, or manage ANY session that has a meeting in it.
create function app_private.can_review_shift(p_account uuid, p_shift uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.shifts sh
    where sh.id = p_shift
      and (app_private.manages(p_account, sh.program_id, sh.centre_id, p_at)
        or exists (
          select 1 from public.meetings m join public.classes c on c.id = m.class_id
          where m.shift_id = sh.id and app_private.can_manage_session(p_account, c.session_id, p_at))))
$$;

-- The sessions a duty works for. An instructor duty belongs to the one session of its schedule entry.
-- A supervisor duty belongs to the designation, so it works for the sessions that designation is
-- responsible for AND that have a meeting in the duty's shift: a shift is shared by every session at
-- the same centre, program and time, a duty is not (D15).
create function app_private.duty_sessions(p_duty uuid) returns setof uuid
  language sql stable security definer set search_path = ''
as $$
  select si.session_id from public.duties d join public.session_instructors si on si.id = d.session_instructor_id
    where d.id = p_duty and d.role_code = 'instructor'
  union
  select s.id from public.duties d
    join public.sessions s on s.supervisor_designation_id = d.designation_id
    where d.id = p_duty and d.role_code = 'supervisor'
      and exists (select 1 from public.meetings m join public.classes c on c.id = m.class_id
                  where m.shift_id = d.shift_id and c.session_id = s.id)
$$;

-- Manage a duty: oversee its shift's centre and program, or manage every session the duty works for
-- (and there is at least one).
create function app_private.can_manage_duty(p_account uuid, p_duty uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.duties d join public.shifts sh on sh.id = d.shift_id
    where d.id = p_duty
      and (app_private.manages(p_account, sh.program_id, sh.centre_id, p_at)
        or (exists (select 1 from app_private.duty_sessions(d.id))
            and not exists (select 1 from app_private.duty_sessions(d.id) x
                            where not app_private.can_manage_session(p_account, x, p_at)))))
$$;

-- Review a duty (history, no action): oversee it, or manage any session the duty works for.
create function app_private.can_review_duty(p_account uuid, p_duty uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.duties d join public.shifts sh on sh.id = d.shift_id
    where d.id = p_duty
      and (app_private.manages(p_account, sh.program_id, sh.centre_id, p_at)
        or exists (select 1 from app_private.duty_sessions(d.id) x
                   where app_private.can_manage_session(p_account, x, p_at))))
$$;

-- ---- visibility helpers (what a policy shows) --------------------------------------------------------
create function app_private.can_see_session(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_manage_session(p_account, p_session, p_at)
    or app_private.can_open_supervisor(p_account, p_session, p_at)
$$;

-- Columns without supervisor or author: also for an account that can open a class of the session.
create function app_private.can_see_session_public(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_see_session(p_account, p_session, p_at)
    or exists (select 1 from public.classes c
               where c.session_id = p_session and app_private.can_open_class(p_account, c.id, p_at))
$$;

-- A class row (code, level, pool, times: no roster): whoever opens it, the supervisor tools of its
-- session, or whoever manages the session.
create function app_private.can_see_class(p_account uuid, p_class uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_open_class(p_account, p_class, p_at)
    or exists (select 1 from public.classes c
               where c.id = p_class and app_private.can_see_session(p_account, c.session_id, p_at))
$$;

create function app_private.can_see_meeting(p_account uuid, p_meeting uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_open_meeting(p_account, p_meeting, p_at)
    or exists (select 1 from public.meetings m join public.classes c on c.id = m.class_id
               where m.id = p_meeting and app_private.can_see_session(p_account, c.session_id, p_at))
$$;

-- A named arranger or substitute (any status of the request) may see the duty and its shift: the
-- request row already discloses them. Holders see their own duty; managers see what they manage or review.
create function app_private.can_see_duty(p_account uuid, p_duty uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select (app_private.account_usable(p_account)
          and (app_private.duty_holder(p_duty, p_at) = p_account
               or exists (select 1 from public.coverage_requests r
                          where r.duty_id = p_duty and p_account in (r.arranger_account_id, r.substitute_account_id))))
    or app_private.can_review_duty(p_account, p_duty, p_at)
$$;

create function app_private.can_see_shift(p_account uuid, p_shift uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_review_shift(p_account, p_shift, p_at)
    or exists (select 1 from public.duties d
               where d.shift_id = p_shift and app_private.can_see_duty(p_account, d.id, p_at))
$$;

create function app_private.can_see_request(p_account uuid, p_request uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.coverage_requests r
    where r.id = p_request
      and ((app_private.account_usable(p_account)
            and p_account in (r.arranger_account_id, r.substitute_account_id))
        or app_private.can_review_duty(p_account, r.duty_id, p_at)))
$$;

-- Linked instructor of the session (active entry, session not archived, confirmed account).
create function app_private.linked_in_session(p_account uuid, p_session uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.session_instructors si join public.sessions s on s.id = si.session_id
    where si.session_id = p_session and si.active and si.account_id = p_account and s.archived_at is null)
    and app_private.account_confirmed(p_account)
$$;

-- A session responsible at a centre (request_assignments: select only for this supervisor).
create function app_private.responsible_at(p_account uuid, p_program uuid, p_centre uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sessions s
    where s.program_id = p_program and s.centre_id = p_centre
      and app_private.session_responsible(p_account, s.id, p_at))
$$;

-- ---- the link guard on session_instructors ----------------------------------------------------------
-- Only the responsible supervisor or an overseeing programmer of the session may set or clear an
-- account link; the target must be a usable account with a confirmed email (U18). No part-time
-- requirement, no Team, no staff record (D21). The link stamps its own author and time.
create function app_private.session_instructors_link_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.account_id is not distinct from old.account_id then
    return new;
  end if;
  if tg_op = 'INSERT' and new.account_id is null then
    new.linked_by_account_id := null;
    new.linked_at := null;
    return new;
  end if;
  if auth.uid() is null or not app_private.can_manage_session(auth.uid(), new.session_id, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new.account_id is null then
    new.linked_by_account_id := null;
    new.linked_at := null;
  else
    if not app_private.account_confirmed(new.account_id) then
      raise exception 'the account cannot be linked' using errcode = '22023';
    end if;
    new.linked_by_account_id := auth.uid();
    new.linked_at := app_private.clock();
  end if;
  return new;
end
$$;
revoke all on function app_private.session_instructors_link_guard() from public, anon;
create trigger session_instructors_link_guard before insert or update of account_id on public.session_instructors
  for each row execute function app_private.session_instructors_link_guard();

-- ---- "me" wrappers: the only schedule predicates an authenticated caller (and a policy) can reach ----
create function app_private.me_can_manage_session(p_session uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_manage_session(auth.uid(), p_session), false) $$;

create function app_private.me_session_responsible(p_session uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.session_responsible(auth.uid(), p_session), false) $$;

create function app_private.me_can_open_class(p_class uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_open_class(auth.uid(), p_class), false) $$;

create function app_private.me_can_open(p_kind text, p_id uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_open(auth.uid(), p_kind, p_id), false) $$;

create function app_private.me_can_see_session(p_session uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_see_session(auth.uid(), p_session), false) $$;

create function app_private.me_can_see_session_public(p_session uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_see_session_public(auth.uid(), p_session), false) $$;

create function app_private.me_can_see_class(p_class uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_see_class(auth.uid(), p_class), false) $$;

create function app_private.me_can_see_meeting(p_meeting uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_see_meeting(auth.uid(), p_meeting), false) $$;

create function app_private.me_can_see_shift(p_shift uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_see_shift(auth.uid(), p_shift), false) $$;

create function app_private.me_can_see_duty(p_duty uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_see_duty(auth.uid(), p_duty), false) $$;

create function app_private.me_can_see_request(p_request uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_see_request(auth.uid(), p_request), false) $$;

create function app_private.me_linked_in_session(p_session uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.linked_in_session(auth.uid(), p_session), false) $$;

-- Program AND place on the SAME scope row (Cedar Swimming plus Birch Camps denies Cedar Camps).
create function app_private.me_manages(p_program uuid, p_centre uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.manages(auth.uid(), p_program, p_centre), false) $$;

create function app_private.me_responsible_at(p_program uuid, p_centre uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.responsible_at(auth.uid(), p_program, p_centre), false) $$;

revoke all on function
  app_private.coverage_window(timestamptz, timestamptz, timestamptz),
  app_private.duty_holder(uuid, timestamptz),
  app_private.class_assigned(uuid, uuid, timestamptz),
  app_private.coverage_in_force(uuid, uuid, text, timestamptz),
  app_private.meeting_covered(uuid, uuid, timestamptz),
  app_private.can_open_class(uuid, uuid, timestamptz),
  app_private.can_open_meeting(uuid, uuid, timestamptz),
  app_private.session_responsible(uuid, uuid, timestamptz),
  app_private.can_oversee_session(uuid, uuid, timestamptz),
  app_private.can_open_supervisor(uuid, uuid, timestamptz),
  app_private.can_manage_session(uuid, uuid, timestamptz),
  app_private.can_open(uuid, text, uuid, timestamptz),
  app_private.can_manage_shift(uuid, uuid, timestamptz),
  app_private.can_review_shift(uuid, uuid, timestamptz),
  app_private.duty_sessions(uuid),
  app_private.can_manage_duty(uuid, uuid, timestamptz),
  app_private.can_review_duty(uuid, uuid, timestamptz),
  app_private.can_see_session(uuid, uuid, timestamptz),
  app_private.can_see_session_public(uuid, uuid, timestamptz),
  app_private.can_see_class(uuid, uuid, timestamptz),
  app_private.can_see_meeting(uuid, uuid, timestamptz),
  app_private.can_see_duty(uuid, uuid, timestamptz),
  app_private.can_see_shift(uuid, uuid, timestamptz),
  app_private.can_see_request(uuid, uuid, timestamptz),
  app_private.linked_in_session(uuid, uuid),
  app_private.responsible_at(uuid, uuid, uuid, timestamptz),
  app_private.me_can_manage_session(uuid), app_private.me_session_responsible(uuid),
  app_private.me_can_open_class(uuid), app_private.me_can_open(text, uuid),
  app_private.me_can_see_session(uuid), app_private.me_can_see_session_public(uuid),
  app_private.me_can_see_class(uuid), app_private.me_can_see_meeting(uuid),
  app_private.me_can_see_shift(uuid), app_private.me_can_see_duty(uuid),
  app_private.me_can_see_request(uuid), app_private.me_linked_in_session(uuid),
  app_private.me_manages(uuid, uuid), app_private.me_responsible_at(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  app_private.coverage_window(timestamptz, timestamptz, timestamptz),
  app_private.duty_holder(uuid, timestamptz),
  app_private.class_assigned(uuid, uuid, timestamptz),
  app_private.coverage_in_force(uuid, uuid, text, timestamptz),
  app_private.meeting_covered(uuid, uuid, timestamptz),
  app_private.can_open_class(uuid, uuid, timestamptz),
  app_private.can_open_meeting(uuid, uuid, timestamptz),
  app_private.session_responsible(uuid, uuid, timestamptz),
  app_private.can_oversee_session(uuid, uuid, timestamptz),
  app_private.can_open_supervisor(uuid, uuid, timestamptz),
  app_private.can_manage_session(uuid, uuid, timestamptz),
  app_private.can_open(uuid, text, uuid, timestamptz),
  app_private.can_manage_shift(uuid, uuid, timestamptz),
  app_private.can_review_shift(uuid, uuid, timestamptz),
  app_private.duty_sessions(uuid),
  app_private.can_manage_duty(uuid, uuid, timestamptz),
  app_private.can_review_duty(uuid, uuid, timestamptz),
  app_private.can_see_session(uuid, uuid, timestamptz),
  app_private.can_see_session_public(uuid, uuid, timestamptz),
  app_private.can_see_class(uuid, uuid, timestamptz),
  app_private.can_see_meeting(uuid, uuid, timestamptz),
  app_private.can_see_duty(uuid, uuid, timestamptz),
  app_private.can_see_shift(uuid, uuid, timestamptz),
  app_private.can_see_request(uuid, uuid, timestamptz),
  app_private.linked_in_session(uuid, uuid),
  app_private.responsible_at(uuid, uuid, uuid, timestamptz)
  to service_role;
grant execute on function
  app_private.me_can_manage_session(uuid), app_private.me_session_responsible(uuid),
  app_private.me_can_open_class(uuid), app_private.me_can_open(text, uuid),
  app_private.me_can_see_session(uuid), app_private.me_can_see_session_public(uuid),
  app_private.me_can_see_class(uuid), app_private.me_can_see_meeting(uuid),
  app_private.me_can_see_shift(uuid), app_private.me_can_see_duty(uuid),
  app_private.me_can_see_request(uuid), app_private.me_linked_in_session(uuid),
  app_private.me_manages(uuid, uuid), app_private.me_responsible_at(uuid, uuid)
  to authenticated, service_role;
