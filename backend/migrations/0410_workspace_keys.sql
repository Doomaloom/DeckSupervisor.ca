-- 0410 workspace keys (M5-6): recovery keys for a roster (at most 8 h from the import or claim) and
-- for pending edits (at most 24 h from the ORIGINAL edit). Kept apart from any content.
--
-- What key_material holds: the raw 32-byte AES key itself (the browser library imports 32 raw bytes
-- that the server releases, see frontend/src/platform/private-workspace/keys.ts). It is NOT wrapped:
-- no extension (pgcrypto) and no key-management service exists in this database. It is protected by
-- access, not by encryption: no privilege on the table for anon, authenticated or service_role, RLS
-- forced with a policy for the custodian role only, and one reader, release_workspace_key, which checks
-- identity, live authority and expiry. The owner role, a database administrator and a backup can
-- read the bytes; zeroing on revoke and expiry limits what a later backup holds.

create table public.workspace_keys (
  id uuid not null default gen_random_uuid() primary key,
  account_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('roster', 'pending_edits')),
  work_id text not null check (work_id ~ '^[0-9a-f-]{36}$'),
  session_id uuid not null references public.sessions(id) on delete cascade,
  class_id uuid references public.classes(id) on delete cascade,
  key_material bytea not null check (octet_length(key_material) = 32),
  original_at timestamptz not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  not_after timestamptz,
  last_released_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason in ('sign_out', 'authority_ended', 'coverage_ended', 'expired', 'replaced')),
  check (expires_at > original_at),
  check (kind <> 'roster' or expires_at <= original_at + interval '8 hours'),
  check (kind <> 'pending_edits' or expires_at <= original_at + interval '24 hours'),
  check ((revoked_at is null) = (revoke_reason is null)),
  check (work_id = coalesce(class_id, session_id)::text)
);
create unique index workspace_keys_active on public.workspace_keys (account_id, kind, work_id) where revoked_at is null;
create index workspace_keys_expiry on public.workspace_keys (expires_at);

alter table public.workspace_keys enable row level security;
alter table public.workspace_keys force row level security;
revoke all on public.workspace_keys from public, anon, authenticated, service_role;
alter table public.workspace_keys owner to app_key_custodian;
create policy workspace_keys_custodian on public.workspace_keys for all to app_key_custodian
  using (current_user = 'app_key_custodian') with check (current_user = 'app_key_custodian');

-- ---- helpers owned by the key custodian: plain values in, plain values out, no predicate calls ----

-- Locks the caller's active key row and returns what the authority check needs (never the bytes):
-- the session, the class and the instant the key ends (the earlier of expires_at and not_after).
-- The lock comes first so that the caller reads the clock only once it holds it (S3). No row when
-- nothing is active.
create function app_private.key_ws_meta(p_account uuid, p_kind text, p_work text)
  returns table (o_session uuid, o_class uuid, o_end timestamptz)
  language sql volatile security definer set search_path = ''
as $$
  select k.session_id, k.class_id, least(k.expires_at, coalesce(k.not_after, 'infinity'::timestamptz))
  from public.workspace_keys k
  where k.account_id = p_account and k.kind = p_kind and k.work_id = p_work and k.revoked_at is null
  for update
$$;

-- Issue. While a live key exists for the work (either kind) the same key and the same deadline come
-- back: nothing is extended, nothing is replaced (a second tab, a retry). A new period starts only
-- after an explicit revoke, a loss of authority, or the end of the old one (then the old row is
-- retired as 'replaced').
create function app_private.key_ws_issue(
  p_account uuid, p_kind text, p_session uuid, p_class uuid, p_original timestamptz,
  p_expires timestamptz, p_not_after timestamptz, p_now timestamptz
) returns table (o_ref uuid, o_material bytea, o_expires timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_work text := coalesce(p_class, p_session)::text;
  v_row public.workspace_keys;
begin
  select k.* into v_row from public.workspace_keys k
  where k.account_id = p_account and k.kind = p_kind and k.work_id = v_work and k.revoked_at is null
  for update;
  if found then
    if p_now < least(v_row.expires_at, coalesce(v_row.not_after, 'infinity'::timestamptz)) then
      return query select v_row.id, v_row.key_material, v_row.expires_at;
      return;
    end if;
    update public.workspace_keys
      set key_material = pg_catalog.decode(pg_catalog.repeat('00', 32), 'hex'), revoked_at = p_now, revoke_reason = 'replaced'
      where id = v_row.id;
  end if;
  if (select pg_catalog.count(*) from public.workspace_keys k
      where k.account_id = p_account and k.revoked_at is null and k.expires_at > p_now) >= 100 then
    raise exception 'limit reached' using errcode = '54000';
  end if;
  begin
    return query
      insert into public.workspace_keys (account_id, kind, work_id, session_id, class_id, key_material, original_at, created_at, expires_at, not_after)
      values (p_account, p_kind, v_work, p_session, p_class,
              pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text
                                                      || pg_catalog.gen_random_uuid()::text, 'UTF8')),
              p_original, p_now, p_expires, p_not_after)
      returning id, key_material, expires_at;
  exception when unique_violation then
    -- two first issues at once: the second one gets the first one's key
    return query select k.id, k.key_material, k.expires_at from public.workspace_keys k
      where k.account_id = p_account and k.kind = p_kind and k.work_id = v_work and k.revoked_at is null;
  end;
end
$$;

-- Roster keys that could be affected by a change (candidates for the authority re-test). Live keys
-- only; an ended key is left to the purge. Plain values in and out.
create function app_private.key_ws_candidates(p_sessions uuid[], p_accounts uuid[], p_all boolean, p_now timestamptz)
  returns table (o_id uuid, o_account uuid, o_session uuid, o_class uuid)
  language sql stable security definer set search_path = ''
as $$
  select k.id, k.account_id, k.session_id, k.class_id from public.workspace_keys k
  where k.kind = 'roster' and k.revoked_at is null
    and p_now < least(k.expires_at, coalesce(k.not_after, 'infinity'::timestamptz))
    and (p_all or k.session_id = any (p_sessions) or k.account_id = any (p_accounts))
  order by k.id
$$;

-- Revokes and zeroes the named keys (loss of authority). A revoked roster key is never revived.
create function app_private.key_ws_revoke_ids(p_ids uuid[], p_reason text, p_now timestamptz)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  update public.workspace_keys k
    set key_material = pg_catalog.decode(pg_catalog.repeat('00', 32), 'hex'), revoked_at = p_now, revoke_reason = p_reason
  where k.id = any (p_ids) and k.revoked_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

-- Releases the bytes of the caller's own active key while now is strictly before the earlier of
-- expires_at and not_after. Never extends anything.
create function app_private.key_ws_release(p_account uuid, p_kind text, p_work text, p_now timestamptz)
  returns table (o_ref uuid, o_material bytea, o_expires timestamptz)
  language sql security definer set search_path = ''
as $$
  update public.workspace_keys k set last_released_at = p_now
  where k.account_id = p_account and k.kind = p_kind and k.work_id = p_work and k.revoked_at is null
    and p_now < least(k.expires_at, coalesce(k.not_after, 'infinity'::timestamptz))
  returning k.id, k.key_material, k.expires_at
$$;

create function app_private.key_ws_revoke(p_account uuid, p_reason text, p_kind text, p_work text, p_now timestamptz)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  update public.workspace_keys k
    set key_material = pg_catalog.decode(pg_catalog.repeat('00', 32), 'hex'), revoked_at = p_now, revoke_reason = p_reason
  where k.account_id = p_account and k.revoked_at is null
    and (p_kind is null and k.kind = 'roster' or k.kind = p_kind)
    and (p_work is null or k.work_id = p_work);
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

-- Zero the bytes of everything past its end, then delete rows one hour after their end.
create function app_private.key_ws_purge(p_now timestamptz) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare v_a integer; v_b integer;
begin
  update public.workspace_keys k
    set key_material = pg_catalog.decode(pg_catalog.repeat('00', 32), 'hex'), revoked_at = p_now, revoke_reason = 'expired'
  where k.revoked_at is null and p_now >= least(k.expires_at, coalesce(k.not_after, 'infinity'::timestamptz));
  get diagnostics v_a = row_count;
  update public.workspace_keys k set key_material = pg_catalog.decode(pg_catalog.repeat('00', 32), 'hex')
  where k.revoked_at is not null and k.key_material <> pg_catalog.decode(pg_catalog.repeat('00', 32), 'hex');
  delete from public.workspace_keys k
  where k.revoked_at is not null
    and p_now >= least(k.revoked_at, k.expires_at, coalesce(k.not_after, 'infinity'::timestamptz)) + interval '1 hour';
  get diagnostics v_b = row_count;
  return v_a + v_b;
end
$$;

alter function app_private.key_ws_meta(uuid, text, text) owner to app_key_custodian;
alter function app_private.key_ws_candidates(uuid[], uuid[], boolean, timestamptz) owner to app_key_custodian;
alter function app_private.key_ws_revoke_ids(uuid[], text, timestamptz) owner to app_key_custodian;
alter function app_private.key_ws_issue(uuid, text, uuid, uuid, timestamptz, timestamptz, timestamptz, timestamptz) owner to app_key_custodian;
alter function app_private.key_ws_release(uuid, text, text, timestamptz) owner to app_key_custodian;
alter function app_private.key_ws_revoke(uuid, text, text, text, timestamptz) owner to app_key_custodian;
alter function app_private.key_ws_purge(timestamptz) owner to app_key_custodian;
revoke all on function
  app_private.key_ws_meta(uuid, text, text),
  app_private.key_ws_candidates(uuid[], uuid[], boolean, timestamptz),
  app_private.key_ws_revoke_ids(uuid[], text, timestamptz),
  app_private.key_ws_issue(uuid, text, uuid, uuid, timestamptz, timestamptz, timestamptz, timestamptz),
  app_private.key_ws_release(uuid, text, text, timestamptz),
  app_private.key_ws_revoke(uuid, text, text, text, timestamptz),
  app_private.key_ws_purge(timestamptz)
  from public, anon, authenticated, service_role;
