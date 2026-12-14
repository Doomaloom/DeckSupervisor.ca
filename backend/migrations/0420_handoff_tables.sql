-- 0420 handoff tables (M5-6): a one-use, 15 minute transfer of participant names between two
-- accounts (D31). handoffs holds metadata only (the reference is stored as a SHA-256 hash);
-- handoff_keys (key custodian) holds the content key; handoff_content (blob custodian) holds opaque
-- ciphertext; handoff_events is an audit trail of ids only. No role holds privileges on both
-- handoff_keys and handoff_content.

create table public.handoffs (
  id uuid not null default gen_random_uuid() primary key,
  ref_hash public.sha256_hex not null unique,
  kind text not null default 'names' check (kind = 'names'),
  sender_account_id uuid not null references public.profiles(id) on delete cascade,
  recipient_account_id uuid not null references public.profiles(id) on delete cascade,
  session_id uuid not null references public.sessions(id) on delete cascade,
  shift_id uuid references public.shifts(id) on delete cascade,
  field_scope text not null default 'roster_names' check (field_scope = 'roster_names'),
  sender_basis_kind text not null check (sender_basis_kind in ('class_link', 'coverage', 'supervisor_responsibility', 'supervisor_duty')),
  sender_basis_id uuid not null,
  recipient_basis_kind text not null check (recipient_basis_kind in ('class_link', 'coverage', 'supervisor_responsibility', 'supervisor_duty')),
  recipient_basis_id uuid not null,
  permission_deadline timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  key_issued_at timestamptz,
  content_stored_at timestamptz,
  claimed_at timestamptz,
  claimed_by_account_id uuid references public.profiles(id) on delete set null,
  content_delivered_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason in ('cancelled_by_sender', 'cancelled_by_recipient', 'sender_authority_ended',
    'recipient_authority_ended', 'coverage_cancelled', 'shift_cancelled', 'account_disabled', 'draft_cleared', 'expired')),
  -- a table constraint refuses a longer life than 15 minutes (16 is rejected)
  check (expires_at > created_at and expires_at <= created_at + interval '15 minutes'),
  check (permission_deadline is null or expires_at <= permission_deadline),
  check (sender_account_id <> recipient_account_id),
  check ((revoked_at is null) = (revoke_reason is null)),
  -- a claim is strictly before expiry, once, never together with a revocation
  check (claimed_at is null or (claimed_by_account_id is not null and claimed_at < expires_at and claimed_at >= created_at)),
  check (claimed_at is null or revoked_at is null),
  check (content_delivered_at is null or claimed_at is not null)
);
create index handoffs_sender_idx on public.handoffs (sender_account_id, created_at);
create index handoffs_recipient_idx on public.handoffs (recipient_account_id, created_at);
create index handoffs_purge_idx on public.handoffs (expires_at);
create index handoffs_open_idx on public.handoffs (expires_at) where claimed_at is null and revoked_at is null;

-- Once set, claimed_at, revoked_at and the progress stamps never move back or change: this is what
-- keeps a revoked handoff dead when access is reinstated. Identity columns are immutable.
create function app_private.handoffs_no_revival() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if (new.id, new.ref_hash, new.kind, new.sender_account_id, new.recipient_account_id, new.session_id,
      new.field_scope, new.sender_basis_kind, new.sender_basis_id, new.recipient_basis_kind,
      new.recipient_basis_id, new.permission_deadline, new.created_at, new.expires_at)
     is distinct from
     (old.id, old.ref_hash, old.kind, old.sender_account_id, old.recipient_account_id, old.session_id,
      old.field_scope, old.sender_basis_kind, old.sender_basis_id, old.recipient_basis_kind,
      old.recipient_basis_id, old.permission_deadline, old.created_at, old.expires_at) then
    raise exception 'the identity of a handoff never changes' using errcode = '42501';
  end if;
  if (old.claimed_at is not null and new.claimed_at is distinct from old.claimed_at)
     or (old.revoked_at is not null and (new.revoked_at is distinct from old.revoked_at or new.revoke_reason is distinct from old.revoke_reason))
     or (old.key_issued_at is not null and new.key_issued_at is distinct from old.key_issued_at)
     or (old.content_stored_at is not null and new.content_stored_at is distinct from old.content_stored_at)
     or (old.content_delivered_at is not null and new.content_delivered_at is distinct from old.content_delivered_at)
     or (old.claimed_by_account_id is not null and old.claimed_at is not null and new.claimed_by_account_id is distinct from old.claimed_by_account_id) then
    raise exception 'a handoff never goes back' using errcode = '55000';
  end if;
  return new;
end
$$;
revoke all on function app_private.handoffs_no_revival() from public, anon, authenticated, service_role;
create trigger handoffs_no_revival before update on public.handoffs
  for each row execute function app_private.handoffs_no_revival();

create function app_private.short_lived_no_truncate() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'short-lived tables cannot be truncated' using errcode = '42501';
end
$$;
revoke all on function app_private.short_lived_no_truncate() from public, anon, authenticated, service_role;
create trigger handoffs_no_truncate before truncate on public.handoffs
  for each statement execute function app_private.short_lived_no_truncate();

alter table public.handoffs enable row level security;
alter table public.handoffs force row level security;
revoke all on public.handoffs from public, anon, authenticated, service_role;

create table public.handoff_classes (
  handoff_id uuid not null references public.handoffs(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  primary key (handoff_id, class_id)
);
alter table public.handoff_classes enable row level security;
alter table public.handoff_classes force row level security;
revoke all on public.handoff_classes from public, anon, authenticated, service_role;

-- Content key of a handoff: issued once to the sender (who encrypts), released once to the recipient
-- at claim, deleted at claim, cancel, revoke or expiry.
create table public.handoff_keys (
  handoff_id uuid primary key references public.handoffs(id) on delete cascade,
  key_material bytea not null check (octet_length(key_material) = 32),
  issued_at timestamptz not null default now()
);
alter table public.handoff_keys enable row level security;
alter table public.handoff_keys force row level security;
revoke all on public.handoff_keys from public, anon, authenticated, service_role;
alter table public.handoff_keys owner to app_key_custodian;
create policy handoff_keys_custodian on public.handoff_keys for all to app_key_custodian
  using (current_user = 'app_key_custodian') with check (current_user = 'app_key_custodian');

-- Opaque ciphertext. The size bound (1 MiB) is the contract's 10 MiB tightened: a roster of names is
-- small, and five outstanding handoffs per sender bound the total.
create table public.handoff_content (
  handoff_id uuid primary key references public.handoffs(id) on delete cascade,
  ciphertext bytea not null check (octet_length(ciphertext) between 1 and 1048576),
  stored_at timestamptz not null default now(),
  purge_after timestamptz not null,
  check (purge_after > stored_at)
);
alter table public.handoff_content enable row level security;
alter table public.handoff_content force row level security;
revoke all on public.handoff_content from public, anon, authenticated, service_role;
alter table public.handoff_content owner to app_blob_custodian;
create policy handoff_content_custodian on public.handoff_content for all to app_blob_custodian
  using (current_user = 'app_blob_custodian') with check (current_user = 'app_blob_custodian');

-- Audit of handoffs: ids only (no names, refs, secrets, payloads, class ids). No foreign key, so a
-- purge of the handoff never removes its trail.
create table public.handoff_events (
  id bigint generated always as identity primary key,
  handoff_id uuid not null,
  at timestamptz not null default now(),
  actor_account_id uuid,
  action text not null check (action in ('prepared', 'content_stored', 'claimed', 'claim_denied', 'content_delivered',
                                         'cancelled', 'revoked', 'expired', 'purged')),
  outcome text not null check (outcome in ('allowed', 'denied', 'failed')),
  scope jsonb not null default '{}'::jsonb check (app_private.audit_scope_ok(scope))
);
create index handoff_events_handoff_idx on public.handoff_events (handoff_id, id);
create index handoff_events_actor_idx on public.handoff_events (actor_account_id, id);
create function app_private.handoff_events_append_only() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'handoff_events is append-only' using errcode = '42501';
end
$$;
revoke all on function app_private.handoff_events_append_only() from public, anon, authenticated, service_role;
create trigger handoff_events_append_only before update or delete on public.handoff_events
  for each row execute function app_private.handoff_events_append_only();
create trigger handoff_events_no_truncate before truncate on public.handoff_events
  for each statement execute function app_private.handoff_events_append_only();
alter table public.handoff_events enable row level security;
alter table public.handoff_events force row level security;
revoke all on public.handoff_events from public, anon, authenticated, service_role;

-- ---- helpers of the two custodians ---------------------------------------------------------------
create function app_private.key_hk_issue(p_handoff uuid, p_now timestamptz) returns bytea
  language sql security definer set search_path = ''
as $$
  insert into public.handoff_keys (handoff_id, key_material, issued_at)
  values (p_handoff, pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text
                                                             || pg_catalog.gen_random_uuid()::text, 'UTF8')), p_now)
  returning key_material
$$;
-- The claim: hands the key out once by deleting it.
create function app_private.key_hk_take(p_handoff uuid) returns bytea
  language sql security definer set search_path = ''
as $$ delete from public.handoff_keys where handoff_id = p_handoff returning key_material $$;
create function app_private.key_hk_delete(p_handoffs uuid[]) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  delete from public.handoff_keys where handoff_id = any (p_handoffs);
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

create function app_private.blob_store(p_handoff uuid, p_ciphertext bytea, p_now timestamptz, p_purge_after timestamptz) returns void
  language sql security definer set search_path = ''
as $$
  insert into public.handoff_content (handoff_id, ciphertext, stored_at, purge_after)
  values (p_handoff, p_ciphertext, p_now, p_purge_after)
$$;
-- Delivery: returns the ciphertext once by deleting it.
create function app_private.blob_take(p_handoff uuid) returns bytea
  language sql security definer set search_path = ''
as $$ delete from public.handoff_content where handoff_id = p_handoff returning ciphertext $$;
create function app_private.blob_delete(p_handoffs uuid[]) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  delete from public.handoff_content where handoff_id = any (p_handoffs);
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
-- Independent of any claim: removes ciphertext whose own purge time has passed.
create function app_private.blob_purge(p_now timestamptz) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  delete from public.handoff_content where purge_after <= p_now;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

alter function app_private.key_hk_issue(uuid, timestamptz) owner to app_key_custodian;
alter function app_private.key_hk_take(uuid) owner to app_key_custodian;
alter function app_private.key_hk_delete(uuid[]) owner to app_key_custodian;
alter function app_private.blob_store(uuid, bytea, timestamptz, timestamptz) owner to app_blob_custodian;
alter function app_private.blob_take(uuid) owner to app_blob_custodian;
alter function app_private.blob_delete(uuid[]) owner to app_blob_custodian;
alter function app_private.blob_purge(timestamptz) owner to app_blob_custodian;
revoke all on function
  app_private.key_hk_issue(uuid, timestamptz), app_private.key_hk_take(uuid), app_private.key_hk_delete(uuid[]),
  app_private.blob_store(uuid, bytea, timestamptz, timestamptz), app_private.blob_take(uuid),
  app_private.blob_delete(uuid[]), app_private.blob_purge(timestamptz)
  from public, anon, authenticated, service_role;
