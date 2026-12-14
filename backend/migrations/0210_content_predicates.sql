-- 0210 content predicates (M5-4): who manages a template, who may read it, who may open the
-- supervisor tools of a class, who may write a total. Same two kinds of function as 0110: the
-- parameterised predicates (account and time parameters) are executable by service_role and the
-- owner only; the "me_" wrappers bind auth.uid() and clock() and are what policies call.
-- Authority comes only from the schedule predicates and the management scope read live; never from
-- a template author, a Team, a duty row, a request status or an old grant.

create trigger report_submissions_scope before insert or update on public.report_submissions
  for each row execute function app_private.report_submissions_scope();

-- A centre is in a family now (same window rule as app_private.manages).
create function app_private.centre_in_family(p_family uuid, p_centre uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.family_centres fc
    where fc.family_id = p_family and fc.centre_id = p_centre
      and fc.effective_from <= coalesce(p_at, app_private.clock())
      and (fc.effective_to is null or coalesce(p_at, app_private.clock()) < fc.effective_to))
$$;

-- A programmer whose CURRENT scope covers the template's full scope: a centre template needs a scope
-- on that centre (or a family containing it), a family template needs a scope on that very family
-- (a single-centre scope never manages the family). Program and place are matched on one scope row.
create function app_private.can_manage_template(p_account uuid, p_template uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.report_templates t
    where t.id = p_template
      and case when t.centre_id is not null
               then app_private.manages(p_account, t.program_id, t.centre_id, p_at)
               else app_private.manages_family(p_account, t.program_id, t.family_id, p_at) end)
$$;

-- The template's program and place hold the session: same program and the session's centre is the
-- template's centre, or (family template) one of the family's centres now.
create function app_private.template_matches_session(p_template uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.report_templates t join public.sessions s on s.id = p_session
    where t.id = p_template and t.program_id = s.program_id
      and (t.centre_id = s.centre_id
           or (t.family_id is not null and app_private.centre_in_family(t.family_id, s.centre_id, p_at))))
$$;

-- Published versions (and the template row): whoever manages the template, and a supervisor who has
-- the supervisor tools of a session inside the template's scope. Never a Camps programmer for a
-- Swimming template (the scope row must match the program).
create function app_private.can_read_template(p_account uuid, p_template uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_manage_template(p_account, p_template, p_at)
    or exists (
      select 1 from public.sessions s
      where app_private.template_matches_session(p_template, s.id, p_at)
        and app_private.can_open_supervisor(p_account, s.id, p_at))
$$;

-- Supervisor authority over one class: the session's manager (responsible supervisor or overseeing
-- programmer), or supervisor-capacity coverage in force on a meeting of THAT class. Coverage of one
-- class gives nothing on its neighbour; an instructor-capacity substitute never has it.
create function app_private.can_supervise_class(p_account uuid, p_class uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.classes c
    where c.id = p_class
      and (app_private.can_manage_session(p_account, c.session_id, p_at)
           or exists (select 1 from public.meetings m
                      where m.class_id = c.id and app_private.coverage_in_force(p_account, m.id, 'supervisor', p_at))))
$$;

-- A single total: the session's manager, or supervisor-capacity coverage in force for EVERY active
-- class of that schedule entry (a total spans all of the entry's classes) and at least one class.
create function app_private.can_set_count(p_account uuid, p_session uuid, p_entry uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_manage_session(p_account, p_session, p_at)
    or (exists (select 1 from public.classes c
                where c.session_id = p_session and c.session_instructor_id = p_entry and c.active)
        and not exists (
          select 1 from public.classes c
          where c.session_id = p_session and c.session_instructor_id = p_entry and c.active
            and not exists (select 1 from public.meetings m
                            where m.class_id = c.id
                              and app_private.coverage_in_force(p_account, m.id, 'supervisor', p_at))))
$$;

-- Read a report: the supervisor tools of the session (responsible supervisor, covering supervisor
-- substitute inside the window) or an overseeing programmer. An author who has lost those tools
-- reads nothing of it any more (access ends with authority, D22).
create function app_private.can_read_reports(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_manage_session(p_account, p_session, p_at)
    or app_private.can_open_supervisor(p_account, p_session, p_at)
$$;

-- A linked instructor's own total row.
create function app_private.entry_linked_to(p_account uuid, p_session uuid, p_entry uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.session_instructors si
                 where si.id = p_entry and si.session_id = p_session and si.active and si.account_id = p_account)
    and app_private.linked_in_session(p_account, p_session)
$$;

-- Write a session note: the supervisor tools of the session, or a class of the session the account can
-- open (an instructor writes their own notes). A programmer who only oversees the session does not
-- write notes (they read them).
create function app_private.can_write_note(p_account uuid, p_session uuid, p_at timestamptz default null)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select app_private.can_open_supervisor(p_account, p_session, p_at)
    or exists (select 1 from public.classes c
               where c.session_id = p_session and app_private.can_open_class(p_account, c.id, p_at))
$$;

-- ---- "me" wrappers --------------------------------------------------------------------------------------------
create function app_private.me_can_manage_template(p_template uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_manage_template(auth.uid(), p_template), false) $$;

create function app_private.me_can_read_template(p_template uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_read_template(auth.uid(), p_template), false) $$;

create function app_private.me_can_supervise_class(p_class uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_supervise_class(auth.uid(), p_class), false) $$;

create function app_private.me_can_read_reports(p_session uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_read_reports(auth.uid(), p_session), false) $$;

create function app_private.me_can_open_supervisor(p_session uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.can_open_supervisor(auth.uid(), p_session), false) $$;

create function app_private.me_entry_linked(p_session uuid, p_entry uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select coalesce(app_private.entry_linked_to(auth.uid(), p_session, p_entry), false) $$;

revoke all on function
  app_private.centre_in_family(uuid, uuid, timestamptz),
  app_private.can_manage_template(uuid, uuid, timestamptz),
  app_private.template_matches_session(uuid, uuid, timestamptz),
  app_private.can_read_template(uuid, uuid, timestamptz),
  app_private.can_supervise_class(uuid, uuid, timestamptz),
  app_private.can_set_count(uuid, uuid, uuid, timestamptz),
  app_private.can_read_reports(uuid, uuid, timestamptz),
  app_private.can_write_note(uuid, uuid, timestamptz),
  app_private.entry_linked_to(uuid, uuid, uuid),
  app_private.me_can_manage_template(uuid), app_private.me_can_read_template(uuid),
  app_private.me_can_supervise_class(uuid), app_private.me_can_read_reports(uuid),
  app_private.me_can_open_supervisor(uuid), app_private.me_entry_linked(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  app_private.centre_in_family(uuid, uuid, timestamptz),
  app_private.can_manage_template(uuid, uuid, timestamptz),
  app_private.template_matches_session(uuid, uuid, timestamptz),
  app_private.can_read_template(uuid, uuid, timestamptz),
  app_private.can_supervise_class(uuid, uuid, timestamptz),
  app_private.can_set_count(uuid, uuid, uuid, timestamptz),
  app_private.can_read_reports(uuid, uuid, timestamptz),
  app_private.can_write_note(uuid, uuid, timestamptz),
  app_private.entry_linked_to(uuid, uuid, uuid)
  to service_role;
grant execute on function
  app_private.me_can_manage_template(uuid), app_private.me_can_read_template(uuid),
  app_private.me_can_supervise_class(uuid), app_private.me_can_read_reports(uuid),
  app_private.me_can_open_supervisor(uuid), app_private.me_entry_linked(uuid, uuid)
  to authenticated, service_role;
