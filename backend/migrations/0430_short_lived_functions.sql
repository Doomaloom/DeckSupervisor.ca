-- 0430 short-lived data functions (M5-6). Authority is never copied: every function here asks
-- app_private.handoff_standing, which composes the schedule predicates (class_assigned,
-- can_open_class, session_responsible, can_open_supervisor, coverage_in_force) at app_private.clock().
-- A party is tested on the underlying work, never on being signed in. The public RPCs are definer
-- functions of the migration owner; they touch no key or ciphertext table themselves and call the
-- small helpers of the two custodian roles (0410, 0420), so no function reads both. Every denial is
-- one 42501 "not allowed". Lock order, everywhere: schedule rows (written by their own functions)
-- first, then the handoff row(s) by id, then the custodian rows. A function of this block never
-- locks a schedule row, and the invalidation triggers (0440) take handoff locks only at commit, so
-- the handoff lock is always the last one a transaction waits for and cannot take part in a cycle.
-- Expiry is judged on app_private.clock_now() read AFTER the row lock is held (S3).

-- Statement-independent wall time plus the same test offset as app_private.clock(). clock() is
-- now() (the start of the transaction) and would judge a call that waited on a row lock as of
-- before the wait. clock_now() is volatile and moves while a transaction runs.
-- Test freeze: when app_private.clock_freeze.frozen is true (a row only the owner can touch, like the
-- offset table) clock_now() returns clock() itself, a fixed instant per transaction, so a boundary
-- assertion in a long test transaction cannot drift by the seconds the test has been running.
create table app_private.clock_freeze (
  id integer primary key check (id = 1),
  frozen boolean not null default false
);
insert into app_private.clock_freeze (id, frozen) values (1, false);
alter table app_private.clock_freeze enable row level security;
alter table app_private.clock_freeze force row level security;
revoke all on app_private.clock_freeze from public, anon, authenticated, service_role;

create function app_private.clock_now() returns timestamptz
  language sql volatile security definer set search_path = ''
as $$
  select case when coalesce((select f.frozen from app_private.clock_freeze f where f.id = 1), false)
              then app_private.clock()
              else pg_catalog.clock_timestamp()
    + coalesce((select o.offset_seconds from app_private.clock_offset o where o.id = 1), 0) * interval '1 second' end
$$;

create function app_private.deny() returns void
  language plpgsql set search_path = ''
as $$ begin raise exception 'not allowed' using errcode = '42501'; end $$;

create function app_private.write_handoff_event(p_handoff uuid, p_actor uuid, p_action text, p_outcome text, p_session uuid)
  returns void
  language sql security definer set search_path = ''
as $$
  insert into public.handoff_events (handoff_id, at, actor_account_id, action, outcome, scope)
  values (p_handoff, app_private.clock(), p_actor, p_action, p_outcome,
          pg_catalog.jsonb_build_object('handoff_id', p_handoff::text, 'session_id', p_session::text))
$$;

-- Does the account hold the underlying work for these classes of the session at p_at, and until
-- when is that known to last (null = no known end)? No row when it does not.
--   supervisor path: the session's responsible supervisor, a supervisor duty in its window, or
--   supervisor-duty coverage in force (any class of the session);
--   class path: every class is assigned to the account or covered by instructor coverage in force.
-- A programmer overseeing the session has neither path (no names there).
create function app_private.handoff_standing(p_account uuid, p_session uuid, p_classes uuid[], p_at timestamptz default null)
  returns table (o_kind text, o_basis uuid, o_ends timestamptz)
  language plpgsql stable security definer set search_path = ''
as $$
declare
  v_at timestamptz := coalesce(p_at, app_private.clock());
  v_inf constant timestamptz := 'infinity';
  v_s public.sessions;
  v_sup boolean := false; v_sup_kind text; v_sup_id uuid; v_sup_end timestamptz;
  v_cls boolean := true; v_cls_kind text; v_cls_id uuid; v_cls_end timestamptz := 'infinity';
  v_c uuid; v_e timestamptz; v_id uuid;
begin
  if p_account is null or p_classes is null or pg_catalog.cardinality(p_classes) = 0 then return; end if;
  select s.* into v_s from public.sessions s where s.id = p_session and s.archived_at is null;
  if not found then return; end if;
  if exists (select 1 from pg_catalog.unnest(p_classes) k
             where not exists (select 1 from public.classes c where c.id = k and c.session_id = p_session and c.active)) then
    return;
  end if;

  if app_private.session_responsible(p_account, p_session, v_at) then
    v_sup := true; v_sup_kind := 'supervisor_responsibility'; v_sup_id := v_s.supervisor_designation_id;
    select coalesce(r.effective_to, v_inf) into v_sup_end from public.staff_roles r where r.id = v_s.supervisor_designation_id;
  elsif app_private.can_open_supervisor(p_account, p_session, v_at) then
    v_sup := true;
    select d.id, least(sh.ends_at + interval '30 minutes', coalesce(r.effective_to, v_inf))
      into v_id, v_e
    from public.duties d
    join public.shifts sh on sh.id = d.shift_id and sh.cancelled_at is null
    join public.staff_roles r on r.id = d.designation_id
    where d.role_code = 'supervisor' and d.cancelled_at is null
      and d.designation_id = app_private.is_designated_supervisor(p_account, v_s.program_id, v_at)
      and v_s.supervisor_designation_id = d.designation_id
      and v_at <@ app_private.coverage_window(sh.starts_at, sh.ends_at, '-infinity'::timestamptz)
      and exists (select 1 from public.meetings m join public.classes c on c.id = m.class_id
                  where m.shift_id = sh.id and c.session_id = p_session)
    order by 2 desc limit 1;
    if found then
      v_sup_kind := 'supervisor_duty'; v_sup_id := v_id; v_sup_end := v_e;
    else
      select r.id, r.access_end into v_id, v_e
      from public.meetings m
      join public.classes c on c.id = m.class_id and c.session_id = p_session
      join public.coverage_meetings cm on cm.meeting_id = m.id and cm.holds
      join public.coverage_requests r on r.id = cm.request_id
      where app_private.coverage_in_force(p_account, m.id, 'supervisor', v_at)
      order by r.access_end desc limit 1;
      v_sup_kind := 'coverage'; v_sup_id := coalesce(v_id, p_session); v_sup_end := coalesce(v_e, v_inf);
    end if;
  end if;

  foreach v_c in array p_classes loop
    if not app_private.can_open_class(p_account, v_c, v_at) then v_cls := false; exit; end if;
    if app_private.class_assigned(p_account, v_c, v_at) then
      v_e := v_inf;
      if v_cls_kind is null then v_cls_kind := 'class_link'; v_cls_id := v_c; end if;
    else
      select r.id, r.access_end into v_id, v_e
      from public.meetings m
      join public.coverage_meetings cm on cm.meeting_id = m.id and cm.holds
      join public.coverage_requests r on r.id = cm.request_id
      where m.class_id = v_c and app_private.coverage_in_force(p_account, m.id, 'instructor', v_at)
      order by r.access_end desc limit 1;
      v_e := coalesce(v_e, v_at);
      v_cls_kind := 'coverage'; v_cls_id := coalesce(v_id, v_c);
    end if;
    v_cls_end := least(v_cls_end, v_e);
  end loop;

  if v_sup and v_cls then
    return query select v_sup_kind, v_sup_id, nullif(greatest(v_sup_end, v_cls_end), v_inf);
  elsif v_sup then
    return query select v_sup_kind, v_sup_id, nullif(v_sup_end, v_inf);
  elsif v_cls then
    return query select v_cls_kind, v_cls_id, nullif(v_cls_end, v_inf);
  end if;
end
$$;

-- The classes a piece of work covers: one class, or every active class of the session.
create function app_private.work_classes(p_session uuid, p_class uuid) returns uuid[]
  language sql stable security definer set search_path = ''
as $$
  select case when p_class is not null then pg_catalog.array_fill(p_class, array[1])
    else coalesce((select pg_catalog.array_agg(c.id) from public.classes c where c.session_id = p_session and c.active), '{}'::uuid[]) end
$$;

-- ---- workspace keys ----------------------------------------------------------------------------------
create function public.issue_workspace_key(p_kind text, p_session uuid, p_class uuid default null, p_original_at timestamptz default null)
  returns table (key_ref uuid, material bytea, expires_at timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_now timestamptz;
  v_orig timestamptz; v_exp timestamptz; v_st record; v_meta record;
begin
  if v_me is null or p_kind is null or p_kind not in ('roster', 'pending_edits') or p_session is null then
    perform app_private.deny();
  end if;
  -- lock the caller's live key for this work (if any) before the clock is read
  perform 1 from app_private.key_ws_meta(v_me, p_kind, coalesce(p_class, p_session)::text);
  v_now := app_private.clock_now();
  if p_kind = 'roster' then
    -- a roster key counts from the import or claim: a supplied time is ignored unless it is earlier
    -- than now, and can then only shorten the period
    v_orig := least(coalesce(p_original_at, v_now), v_now);
  else
    v_orig := coalesce(p_original_at, v_now);
  end if;
  if v_orig > v_now or v_orig < v_now - interval '24 hours' then
    raise exception 'invalid original time' using errcode = '22023';
  end if;
  v_exp := v_orig + case p_kind when 'roster' then interval '8 hours' else interval '24 hours' end;
  if v_exp <= v_now then perform app_private.deny(); end if;
  select * into v_st from app_private.handoff_standing(v_me, p_session, app_private.work_classes(p_session, p_class), v_now);
  if not found then perform app_private.deny(); end if;
  return query
    select k.o_ref, k.o_material, k.o_expires
    from app_private.key_ws_issue(v_me, p_kind, p_session, p_class, v_orig, v_exp,
                                  case when p_kind = 'roster' then v_st.o_ends end, v_now) k;
end
$$;

create function public.release_workspace_key(p_kind text, p_work_id text)
  returns table (key_ref uuid, material bytea, expires_at timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_now timestamptz;
  v_meta record; v_out record;
begin
  if v_me is null or p_kind is null or p_kind not in ('roster', 'pending_edits') or p_work_id is null
     or p_work_id !~ '^[0-9a-f-]{36}$' then
    perform app_private.deny();
  end if;
  select * into v_meta from app_private.key_ws_meta(v_me, p_kind, p_work_id);   -- takes the row lock
  if not found then perform app_private.deny(); end if;
  v_now := app_private.clock_now();                                              -- after the lock
  if v_now >= v_meta.o_end then perform app_private.deny(); end if;
  -- authority is re-checked live at release: expiry of a designation fires nothing
  if not exists (select 1 from app_private.handoff_standing(v_me, v_meta.o_session,
                   app_private.work_classes(v_meta.o_session, v_meta.o_class), v_now)) then
    perform app_private.deny();
  end if;
  select * into v_out from app_private.key_ws_release(v_me, p_kind, p_work_id, v_now);
  if not found then perform app_private.deny(); end if;
  return query select v_out.o_ref, v_out.o_material, v_out.o_expires;
end
$$;

-- Sign-out clears the roster keys of the caller (pending-edit keys survive a sign-out so that the
-- same person can recover them within 24 h: name the kind to discard those too).
create function public.revoke_workspace_keys(p_reason text, p_kind text default null, p_work_id text default null)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then perform app_private.deny(); end if;
  if p_reason is null or p_reason not in ('sign_out', 'authority_ended', 'coverage_ended')
     or (p_kind is not null and p_kind not in ('roster', 'pending_edits')) then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  return app_private.key_ws_revoke(v_me, p_reason, p_kind, p_work_id, app_private.clock());
end
$$;

-- ---- handoffs --------------------------------------------------------------------------------------------
create function public.prepare_handoff(p_session uuid, p_class_ids uuid[], p_recipient uuid)
  returns table (handoff_id uuid, ref text, expires_at timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_now timestamptz := app_private.clock();
  v_classes uuid[]; v_snd record; v_rcp record; v_shift uuid; v_id uuid := pg_catalog.gen_random_uuid();
  v_ref text; v_deadline timestamptz; v_exp timestamptz;
begin
  if v_me is null or p_session is null or p_recipient is null or p_recipient = v_me
     or p_class_ids is null or pg_catalog.cardinality(p_class_ids) = 0 then
    perform app_private.deny();
  end if;
  select pg_catalog.array_agg(distinct x order by x) into v_classes from pg_catalog.unnest(p_class_ids) x where x is not null;
  if v_classes is null or pg_catalog.cardinality(v_classes) > 50 then perform app_private.deny(); end if;
  select * into v_snd from app_private.handoff_standing(v_me, p_session, v_classes, v_now);
  if not found then perform app_private.deny(); end if;
  select * into v_rcp from app_private.handoff_standing(p_recipient, p_session, v_classes, v_now);
  if not found then perform app_private.deny(); end if;
  -- bounds on outstanding handoffs (unclaimed, unrevoked, unexpired)
  -- The recipient's bound answers like an ineligible recipient (the sender must not learn how many
  -- handoffs a colleague holds); the sender's own bound is the sender's own business.
  if (select pg_catalog.count(*) from public.handoffs h
      where h.recipient_account_id = p_recipient and h.claimed_at is null and h.revoked_at is null and h.expires_at > v_now) >= 10 then
    perform app_private.deny();
  end if;
  if (select pg_catalog.count(*) from public.handoffs h
      where h.sender_account_id = v_me and h.claimed_at is null and h.revoked_at is null and h.expires_at > v_now) >= 5 then
    raise exception 'limit reached' using errcode = '54000';
  end if;
  v_deadline := least(v_snd.o_ends, v_rcp.o_ends);
  v_exp := least(v_now + interval '15 minutes', coalesce(v_deadline, 'infinity'::timestamptz));
  if v_exp <= v_now then perform app_private.deny(); end if;
  select sh.id into v_shift
  from public.shifts sh join public.meetings m on m.shift_id = sh.id
  where m.class_id = any (v_classes) and sh.cancelled_at is null
    and v_now <@ app_private.coverage_window(sh.starts_at, sh.ends_at, '-infinity'::timestamptz)
  order by sh.starts_at limit 1;
  v_ref := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.gen_random_uuid()::text
             || pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  insert into public.handoffs (id, ref_hash, sender_account_id, recipient_account_id, session_id, shift_id,
      sender_basis_kind, sender_basis_id, recipient_basis_kind, recipient_basis_id, permission_deadline, created_at, expires_at)
  values (v_id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_ref, 'UTF8')), 'hex'), v_me, p_recipient, p_session, v_shift,
      v_snd.o_kind, v_snd.o_basis, v_rcp.o_kind, v_rcp.o_basis, v_deadline, v_now, v_exp);
  insert into public.handoff_classes (handoff_id, class_id) select v_id, x from pg_catalog.unnest(v_classes) x;
  perform app_private.write_handoff_event(v_id, v_me, 'prepared', 'allowed', p_session);
  perform app_private.write_audit(v_me, 'handoff_prepared', 'handoff', v_id,
    pg_catalog.jsonb_build_object('handoff_id', v_id::text, 'session_id', p_session::text), 'allowed');
  return query select v_id, v_ref, v_exp;
end
$$;

-- The sender gets the content key once, to encrypt in the browser.
create function public.issue_handoff_key(p_handoff uuid) returns bytea
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid(); v_now timestamptz;
  h public.handoffs; v_key bytea;
begin
  if v_me is null or p_handoff is null then perform app_private.deny(); end if;
  select * into h from public.handoffs x where x.id = p_handoff for update;
  v_now := app_private.clock_now();                   -- after the row lock
  if not found or h.sender_account_id <> v_me or h.claimed_at is not null or h.revoked_at is not null
     or v_now >= h.expires_at or h.key_issued_at is not null then
    perform app_private.deny();
  end if;
  if not exists (select 1 from app_private.handoff_standing(h.sender_account_id, h.session_id,
        (select pg_catalog.array_agg(c.class_id) from public.handoff_classes c where c.handoff_id = h.id), v_now)) then
    perform app_private.deny();
  end if;
  v_key := app_private.key_hk_issue(h.id, v_now);
  update public.handoffs set key_issued_at = v_now where id = h.id;
  return v_key;
end
$$;

create function public.store_handoff_content(p_handoff uuid, p_ciphertext bytea) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid(); v_now timestamptz; h public.handoffs;
begin
  if v_me is null or p_handoff is null or p_ciphertext is null then perform app_private.deny(); end if;
  if pg_catalog.octet_length(p_ciphertext) not between 1 and 1048576 then
    raise exception 'content size out of bounds' using errcode = '22023';
  end if;
  select * into h from public.handoffs x where x.id = p_handoff for update;
  v_now := app_private.clock_now();                   -- after the row lock
  if not found or h.sender_account_id <> v_me or h.claimed_at is not null or h.revoked_at is not null
     or v_now >= h.expires_at or h.content_stored_at is not null then
    perform app_private.deny();
  end if;
  if not exists (select 1 from app_private.handoff_standing(h.sender_account_id, h.session_id,
        (select pg_catalog.array_agg(c.class_id) from public.handoff_classes c where c.handoff_id = h.id), v_now)) then
    perform app_private.deny();
  end if;
  perform app_private.blob_store(h.id, p_ciphertext, v_now, h.expires_at);
  update public.handoffs set content_stored_at = v_now where id = h.id;
  perform app_private.write_handoff_event(h.id, v_me, 'content_stored', 'allowed', h.session_id);
end
$$;

-- One conditional transaction: the handoff row is locked, then every condition is tested on the
-- server clock and the live predicates; the claim is stamped and the key released (deleted) once.
create function public.claim_handoff(p_ref text)
  returns table (handoff_id uuid, content_key bytea, expires_at timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid(); v_now timestamptz;
  h public.handoffs; v_classes uuid[]; v_key bytea;
begin
  if v_me is null or p_ref is null or p_ref !~ '^[0-9a-f]{64}$' then perform app_private.deny(); end if;
  select * into h from public.handoffs x
    where x.ref_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_ref, 'UTF8')), 'hex') for update;
  v_now := app_private.clock_now();                   -- after the row lock: a claim that waited is judged when it got the lock
  if not found or h.claimed_at is not null or h.revoked_at is not null or v_now >= h.expires_at
     or h.recipient_account_id <> v_me or h.content_stored_at is null or h.key_issued_at is null then
    perform app_private.deny();
  end if;
  if h.shift_id is not null and exists (select 1 from public.shifts sh where sh.id = h.shift_id and sh.cancelled_at is not null) then
    perform app_private.deny();
  end if;
  select pg_catalog.array_agg(c.class_id) into v_classes from public.handoff_classes c where c.handoff_id = h.id;
  if not exists (select 1 from app_private.handoff_standing(h.sender_account_id, h.session_id, v_classes, v_now))
     or not exists (select 1 from app_private.handoff_standing(h.recipient_account_id, h.session_id, v_classes, v_now)) then
    perform app_private.deny();
  end if;
  update public.handoffs set claimed_at = v_now, claimed_by_account_id = v_me where id = h.id;
  v_key := app_private.key_hk_take(h.id);
  if v_key is null then perform app_private.deny(); end if;
  perform app_private.write_handoff_event(h.id, v_me, 'claimed', 'allowed', h.session_id);
  perform app_private.write_audit(v_me, 'handoff_claimed', 'handoff', h.id,
    pg_catalog.jsonb_build_object('handoff_id', h.id::text, 'session_id', h.session_id::text), 'allowed');
  return query select h.id, v_key, h.expires_at;
end
$$;

create function public.read_handoff_content(p_handoff uuid) returns bytea
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid(); v_now timestamptz; h public.handoffs; v_ct bytea;
begin
  if v_me is null or p_handoff is null then perform app_private.deny(); end if;
  select * into h from public.handoffs x where x.id = p_handoff for update;
  v_now := app_private.clock_now();                   -- after the row lock
  if not found or h.claimed_by_account_id is distinct from v_me or h.claimed_at is null
     or h.content_delivered_at is not null or h.revoked_at is not null or v_now >= h.expires_at then
    perform app_private.deny();
  end if;
  -- the received roster follows the recipient's own permission
  if not exists (select 1 from app_private.handoff_standing(h.recipient_account_id, h.session_id,
        (select pg_catalog.array_agg(c.class_id) from public.handoff_classes c where c.handoff_id = h.id), v_now)) then
    perform app_private.deny();
  end if;
  v_ct := app_private.blob_take(h.id);
  if v_ct is null then perform app_private.deny(); end if;
  update public.handoffs set content_delivered_at = v_now where id = h.id;
  perform app_private.write_handoff_event(h.id, v_me, 'content_delivered', 'allowed', h.session_id);
  return v_ct;
end
$$;

create function public.cancel_handoff(p_handoff uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid(); v_now timestamptz; h public.handoffs;
begin
  if v_me is null or p_handoff is null then perform app_private.deny(); end if;
  select * into h from public.handoffs x where x.id = p_handoff for update;
  v_now := app_private.clock_now();                   -- after the row lock
  if not found or v_me not in (h.sender_account_id, h.recipient_account_id)
     or h.claimed_at is not null or h.revoked_at is not null then
    perform app_private.deny();
  end if;
  update public.handoffs set revoked_at = v_now,
    revoke_reason = case when v_me = h.sender_account_id then 'cancelled_by_sender' else 'cancelled_by_recipient' end
    where id = h.id;
  perform app_private.key_hk_delete(array[h.id]);
  perform app_private.blob_delete(array[h.id]);
  perform app_private.write_handoff_event(h.id, v_me, 'cancelled', 'allowed', h.session_id);
  perform app_private.write_audit(v_me, 'handoff_cancelled', 'handoff', h.id,
    pg_catalog.jsonb_build_object('handoff_id', h.id::text, 'session_id', h.session_id::text), 'allowed');
end
$$;

-- ---- invalidation and purge ---------------------------------------------------------------------------------
-- Re-tests the outstanding handoffs that a change can affect against the live predicates and
-- revokes the ones that fail. Scope: handoffs of the given sessions, or with a
-- sender or recipient among the given accounts (p_all: every one, for the scheduled run). The rows
-- are locked by id, which serialises with claims and cancels. A revoked handoff stays revoked
-- (handoffs_no_revival). The event of a revocation carries no actor: nobody "did" it, a rule did.
create function app_private.revalidate_handoffs(p_sessions uuid[], p_accounts uuid[], p_all boolean default false)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz; h record; v_classes uuid[]; v_reason text; v_n integer := 0;
begin
  for h in select x.* from public.handoffs x
           where x.claimed_at is null and x.revoked_at is null
             and (p_all or x.session_id = any (p_sessions)
                  or x.sender_account_id = any (p_accounts) or x.recipient_account_id = any (p_accounts))
           order by x.id for update loop
    v_now := app_private.clock_now();                 -- after the lock
    if h.claimed_at is not null or h.revoked_at is not null or h.expires_at <= v_now then continue; end if;
    select pg_catalog.array_agg(c.class_id) into v_classes from public.handoff_classes c where c.handoff_id = h.id;
    v_reason := null;
    if h.shift_id is not null and exists (select 1 from public.shifts sh where sh.id = h.shift_id and sh.cancelled_at is not null) then
      v_reason := 'shift_cancelled';
    elsif not app_private.account_confirmed(h.sender_account_id) or not app_private.account_confirmed(h.recipient_account_id) then
      v_reason := 'account_disabled';
    elsif not exists (select 1 from app_private.handoff_standing(h.sender_account_id, h.session_id, v_classes, v_now)) then
      v_reason := case when h.sender_basis_kind = 'coverage' then 'coverage_cancelled' else 'sender_authority_ended' end;
    elsif not exists (select 1 from app_private.handoff_standing(h.recipient_account_id, h.session_id, v_classes, v_now)) then
      v_reason := case when h.recipient_basis_kind = 'coverage' then 'coverage_cancelled' else 'recipient_authority_ended' end;
    end if;
    if v_reason is not null then
      update public.handoffs set revoked_at = v_now, revoke_reason = v_reason where id = h.id;
      perform app_private.key_hk_delete(array[h.id]);
      perform app_private.blob_delete(array[h.id]);
      perform app_private.write_handoff_event(h.id, null, 'revoked', 'allowed', h.session_id);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end
$$;

-- The same for roster keys: a roster key whose holder no longer has the work is revoked and zeroed
-- for good (regaining the work needs a new issue). Pending-edit keys are left alone: they are refused
-- while the authority is absent and usable again, within their 24 h, if it returns.
create function app_private.revalidate_roster_keys(p_sessions uuid[], p_accounts uuid[], p_all boolean default false)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz := app_private.clock_now(); k record; v_dead uuid[] := '{}'::uuid[];
begin
  for k in select * from app_private.key_ws_candidates(p_sessions, p_accounts, p_all, v_now) loop
    if not exists (select 1 from app_private.handoff_standing(k.o_account, k.o_session,
                     app_private.work_classes(k.o_session, k.o_class), v_now)) then
      v_dead := v_dead || k.o_id;
    end if;
  end loop;
  if pg_catalog.cardinality(v_dead) = 0 then return 0; end if;
  return app_private.key_ws_revoke_ids(v_dead, 'authority_ended', v_now);
end
$$;

-- What a change touches, per table (an over-approximation is safe, a miss is not): the sessions and
-- shifts it concerns and the accounts whose standing it can change. Only schedule rows are READ here;
-- the handoff rows are locked afterwards, by id. The triggers (0440) are deferred constraint triggers:
-- this runs at commit, when the transaction holds every schedule lock it will ever take.
create function app_private.invalidate_handoffs() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_s uuid[] := '{}'::uuid[]; v_a uuid[] := '{}'::uuid[]; v_all boolean := false;
begin
  case tg_table_name
    when 'sessions' then
      v_s := array[new.id];
    when 'classes' then
      v_s := array[new.session_id];
    when 'session_instructors' then
      v_s := array[new.session_id, old.session_id];
    when 'staff_identity_links' then
      -- a duty holder's account decides what the SUBSTITUTE's coverage is worth, so the scope of an
      -- account change is not just that account: the full pass (rare events)
      v_all := true;
    when 'staff' then
      v_all := true;   -- see staff_identity_links
    when 'staff_roles' then
      select coalesce(pg_catalog.array_agg(l.account_id), '{}') into v_a from public.staff_identity_links l where l.staff_id = new.staff_id;
    when 'shifts' then
      select coalesce(pg_catalog.array_agg(distinct c.session_id), '{}') into v_s
        from public.meetings m join public.classes c on c.id = m.class_id where m.shift_id = new.id;
    when 'duties' then
      select coalesce(pg_catalog.array_agg(distinct c.session_id), '{}') into v_s
        from public.meetings m join public.classes c on c.id = m.class_id where m.shift_id = new.shift_id;
    when 'coverage_requests' then
      v_a := array[new.arranger_account_id, new.substitute_account_id];
    else
      perform app_private.deny();
  end case;
  perform app_private.revalidate_handoffs(v_s, v_a, v_all);
  perform app_private.revalidate_roster_keys(v_s, v_a, v_all);
  return null;
end
$$;

-- The same for auth.users, which another service owns: it must never fail that service's own update,
-- so a failure here (a lock timeout, a deadlock victim) is swallowed. The live checks still refuse
-- the banned or unconfirmed account at every claim and key release, and the scheduled run revokes
-- what this left.
create function app_private.invalidate_handoffs_auth() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  begin
    -- the full pass: a banned or unconfirmed duty holder also ends the substitute's coverage
    perform app_private.revalidate_handoffs('{}'::uuid[], '{}'::uuid[], true);
    perform app_private.revalidate_roster_keys('{}'::uuid[], '{}'::uuid[], true);
  exception when others then
    -- recorded, ids only (the account id, never the error text); if that fails too, still swallowed
    begin
      perform app_private.write_audit(null, 'handoff_invalidation_failed', 'account', new.id, '{}'::jsonb, 'failed');
    exception when others then
      null;
    end;
  end;
  return null;
end
$$;

create function public.revoke_invalid_handoffs() returns integer
  language sql security definer set search_path = ''
as $$
  select r.n from (select app_private.revalidate_roster_keys('{}'::uuid[], '{}'::uuid[], true) as k,
                          app_private.revalidate_handoffs('{}'::uuid[], '{}'::uuid[], true) as n) r
$$;

-- Removes expired ciphertext and keys independent of any claim; every read re-checks expiry, so
-- correctness never depends on this running. Idempotent.
create function public.purge_short_lived()
  returns table (keys integer, handoffs integer, ciphertexts integer)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz; h record; v_dead uuid[]; v_blob uuid[];
  v_keys integer := 0; v_cts integer := 0; v_rows integer := 0;
begin
  perform app_private.revalidate_roster_keys('{}'::uuid[], '{}'::uuid[], true);
  perform app_private.revalidate_handoffs('{}'::uuid[], '{}'::uuid[], true);
  v_now := app_private.clock_now();   -- after the handoff locks of the pass above: a purge that waited behind a claim judges expiry when it got them
  -- drafts: no content within 5 minutes; expired and never claimed
  for h in select x.id, x.session_id, x.content_stored_at, x.expires_at from public.handoffs x
           where x.claimed_at is null and x.revoked_at is null
             and ((x.content_stored_at is null and x.created_at + interval '5 minutes' <= v_now) or x.expires_at <= v_now)
           order by x.id for update loop
    update public.handoffs set revoked_at = v_now,
      revoke_reason = case when h.expires_at <= v_now then 'expired' else 'draft_cleared' end where id = h.id;
    perform app_private.write_handoff_event(h.id, null, case when h.expires_at <= v_now then 'expired' else 'revoked' end, 'allowed', h.session_id);
  end loop;
  select pg_catalog.array_agg(x.id) into v_dead from (select y.id from public.handoffs y
    where y.revoked_at is not null or y.claimed_at is not null or y.expires_at <= v_now order by y.id for update) x;
  select pg_catalog.array_agg(x.id) into v_blob from (select y.id from public.handoffs y
    where y.revoked_at is not null or y.expires_at <= v_now or y.content_delivered_at is not null order by y.id for update) x;
  if v_dead is not null then v_keys := app_private.key_hk_delete(v_dead); end if;
  if v_blob is not null then v_cts := app_private.blob_delete(v_blob); end if;
  v_cts := v_cts + app_private.blob_purge(v_now);
  v_keys := v_keys + app_private.key_ws_purge(v_now);
  with gone as (
    delete from public.handoffs y
    where least(y.expires_at, coalesce(y.claimed_at, 'infinity'::timestamptz), coalesce(y.revoked_at, 'infinity'::timestamptz))
          + interval '24 hours' <= v_now
    returning y.id, y.session_id),
  ev as (
    insert into public.handoff_events (handoff_id, at, actor_account_id, action, outcome, scope)
    select g.id, v_now, null, 'purged', 'allowed',
           pg_catalog.jsonb_build_object('handoff_id', g.id::text, 'session_id', g.session_id::text) from gone g)
  select pg_catalog.count(*) into v_rows from gone;
  return query select v_keys, v_rows, v_cts;
end
$$;
