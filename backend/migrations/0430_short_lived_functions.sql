-- 0430 short-lived data functions (M5-6). Authority is never copied: every function here asks
-- app_private.handoff_standing, which composes the schedule predicates (class_assigned,
-- can_open_class, session_responsible, can_open_supervisor, coverage_in_force) at app_private.clock().
-- A party is tested on the underlying work, never on being signed in. The public RPCs are definer
-- functions of the migration owner; they touch no key or ciphertext table themselves and call the
-- small helpers of the two custodian roles (0410, 0420), so no function reads both. Every denial is
-- one 42501 "not allowed". Lock order: handoff row first, then the custodian rows.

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
  v_now timestamptz := app_private.clock();
  v_orig timestamptz; v_exp timestamptz; v_st record;
begin
  if v_me is null or p_kind is null or p_kind not in ('roster', 'pending_edits') or p_session is null then
    perform app_private.deny();
  end if;
  v_orig := coalesce(p_original_at, v_now);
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
  v_now timestamptz := app_private.clock();
  v_meta record; v_out record;
begin
  if v_me is null or p_kind is null or p_kind not in ('roster', 'pending_edits') or p_work_id is null
     or p_work_id !~ '^[0-9a-f-]{36}$' then
    perform app_private.deny();
  end if;
  select * into v_meta from app_private.key_ws_meta(v_me, p_kind, p_work_id, v_now);
  if not found then perform app_private.deny(); end if;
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
  if (select pg_catalog.count(*) from public.handoffs h
      where h.sender_account_id = v_me and h.claimed_at is null and h.revoked_at is null and h.expires_at > v_now) >= 5
     or (select pg_catalog.count(*) from public.handoffs h
      where h.recipient_account_id = p_recipient and h.claimed_at is null and h.revoked_at is null and h.expires_at > v_now) >= 10 then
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
  v_me uuid := auth.uid(); v_now timestamptz := app_private.clock();
  h public.handoffs; v_key bytea;
begin
  if v_me is null or p_handoff is null then perform app_private.deny(); end if;
  select * into h from public.handoffs x where x.id = p_handoff for update;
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
  v_me uuid := auth.uid(); v_now timestamptz := app_private.clock(); h public.handoffs;
begin
  if v_me is null or p_handoff is null or p_ciphertext is null then perform app_private.deny(); end if;
  if pg_catalog.octet_length(p_ciphertext) not between 1 and 1048576 then
    raise exception 'content size out of bounds' using errcode = '22023';
  end if;
  select * into h from public.handoffs x where x.id = p_handoff for update;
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
  v_me uuid := auth.uid(); v_now timestamptz := app_private.clock();
  h public.handoffs; v_classes uuid[]; v_key bytea;
begin
  if v_me is null or p_ref is null or p_ref !~ '^[0-9a-f]{64}$' then perform app_private.deny(); end if;
  select * into h from public.handoffs x
    where x.ref_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_ref, 'UTF8')), 'hex') for update;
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
  v_me uuid := auth.uid(); v_now timestamptz := app_private.clock(); h public.handoffs; v_ct bytea;
begin
  if v_me is null or p_handoff is null then perform app_private.deny(); end if;
  select * into h from public.handoffs x where x.id = p_handoff for update;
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
  v_me uuid := auth.uid(); v_now timestamptz := app_private.clock(); h public.handoffs;
begin
  if v_me is null or p_handoff is null then perform app_private.deny(); end if;
  select * into h from public.handoffs x where x.id = p_handoff for update;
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
-- Re-tests every outstanding handoff against the live predicates and revokes the ones that fail
-- (the row is locked first, so it serialises with claims and cancels). A revoked handoff stays
-- revoked: handoffs_no_revival. Called by the triggers of 0440, by purge and by the service role.
create function app_private.revalidate_handoffs() returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz := app_private.clock(); h record; v_classes uuid[]; v_reason text; v_n integer := 0;
begin
  for h in select x.* from public.handoffs x
           where x.claimed_at is null and x.revoked_at is null and x.expires_at > v_now
           order by x.id for update loop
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
      perform app_private.write_handoff_event(h.id, auth.uid(), 'revoked', 'allowed', h.session_id);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end
$$;

create function app_private.invalidate_handoffs() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.revalidate_handoffs();
  return null;
end
$$;

create function public.revoke_invalid_handoffs() returns integer
  language sql security definer set search_path = ''
as $$ select app_private.revalidate_handoffs() $$;

-- Removes expired ciphertext and keys independent of any claim; every read re-checks expiry, so
-- correctness never depends on this running. Idempotent.
create function public.purge_short_lived()
  returns table (keys integer, handoffs integer, ciphertexts integer)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz := app_private.clock(); h record; v_dead uuid[]; v_blob uuid[];
  v_keys integer := 0; v_cts integer := 0; v_rows integer := 0;
begin
  perform app_private.revalidate_handoffs();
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
