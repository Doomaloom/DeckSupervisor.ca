-- These predicates run for individual rows in the session and class policies.
-- Start with the substitute's accepted requests. Materialize just the held
-- meetings for this class or session before doing the live authorization check.
-- A request alone cannot establish access. coverage_in_force still checks the
-- role, live holder, designation, cancellation, active class and account.
create or replace function app_private.can_open_class(p_account uuid, p_class uuid, p_at timestamptz default null)
  returns boolean
  language plpgsql stable security definer set search_path = ''
as $$
begin
  if app_private.class_assigned(p_account, p_class, p_at) then
    return true;
  end if;
  return exists (
    with candidates as materialized (
      select m.id
      from public.coverage_requests r
      join public.coverage_meetings cm on cm.request_id = r.id and cm.holds
      join public.meetings m on m.id = cm.meeting_id
      where r.substitute_account_id = p_account and r.status = 'accepted' and r.ended_at is null
        and r.access_start <= coalesce(p_at, app_private.clock())
        and coalesce(p_at, app_private.clock()) < r.access_end
        and m.class_id = p_class
    )
    select 1 from candidates m
    where app_private.coverage_in_force(p_account, m.id, 'instructor', p_at));
end
$$;

create or replace function app_private.can_open_supervisor(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language plpgsql stable security definer set search_path = ''
as $$
begin
  if app_private.session_responsible(p_account, p_session, p_at) then
    return true;
  end if;
  if exists (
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
                  where m.shift_id = sh.id and c.session_id = p_session)) then
    return true;
  end if;
  return exists (
    with candidates as materialized (
      select m.id
      from public.coverage_requests r
      join public.coverage_meetings cm on cm.request_id = r.id and cm.holds
      join public.meetings m on m.id = cm.meeting_id
      join public.classes c on c.id = m.class_id
      where r.substitute_account_id = p_account and r.status = 'accepted' and r.ended_at is null
        and r.access_start <= coalesce(p_at, app_private.clock())
        and coalesce(p_at, app_private.clock()) < r.access_end
        and c.session_id = p_session
    )
    select 1 from candidates m
    where app_private.coverage_in_force(p_account, m.id, 'supervisor', p_at));
end
$$;
