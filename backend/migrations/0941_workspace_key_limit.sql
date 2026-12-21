-- The 100-key limit counts every workspace for the account. Use the same
-- transaction lock as roster_workspace_keys before any work-specific row
-- lock or clock read, including single roster and pending edit requests.
create or replace function public.issue_workspace_key(p_kind text, p_session uuid, p_class uuid default null, p_original_at timestamptz default null)
  returns table (key_ref uuid, material bytea, expires_at timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_now timestamptz;
  v_orig timestamptz; v_exp timestamptz; v_st record; v_meta record; v_out record;
begin
  if v_me is null or p_kind is null or p_kind not in ('roster', 'pending_edits') or p_session is null then
    perform app_private.deny();
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('roster-keys:' || v_me::text, 0));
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
  select * into v_out
    from app_private.key_ws_issue(v_me, p_kind, p_session, p_class, v_orig, v_exp,
                                  case when p_kind = 'roster' then v_st.o_ends end, v_now);
  -- Re-read the locked winner even when a concurrent first issue won the insert.
  select * into v_meta from app_private.key_ws_meta(v_me, p_kind, coalesce(p_class, p_session)::text);
  if not found or v_now >= v_meta.o_end then perform app_private.deny(); end if;
  return query select v_out.o_ref, v_out.o_material,
    least(v_out.o_expires, v_meta.o_end, case p_kind when 'roster' then v_st.o_ends end);
end
$$;
