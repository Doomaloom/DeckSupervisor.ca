-- 0006 audit (M5-1): the append-only audit table and its only writer.
-- Rows carry ids, a vocabulary word and an outcome: never names, emails, free text or payloads.
-- No foreign key to profiles, so deleting an account never deletes history.

create table public.audit_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_account_id uuid,
  action text not null check (action ~ '^[a-z_]{3,60}$'),
  subject_kind text not null check (subject_kind ~ '^[a-z_]{3,40}$'),
  subject_id uuid,
  scope jsonb not null default '{}'::jsonb check (app_private.audit_scope_ok(scope)),
  outcome text not null check (outcome in ('allowed','denied','failed'))
);
create index audit_events_subject_idx on public.audit_events (subject_kind, subject_id, at);
create index audit_events_actor_idx on public.audit_events (actor_account_id, at);

create function app_private.audit_events_append_only() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'audit_events is append-only' using errcode = '42501';
end
$$;
revoke all on function app_private.audit_events_append_only() from public;
create trigger audit_events_append_only before update or delete on public.audit_events
  for each row execute function app_private.audit_events_append_only();
-- Extra to the contract: TRUNCATE would bypass the row triggers.
create trigger audit_events_no_truncate before truncate on public.audit_events
  for each statement execute function app_private.audit_events_append_only();

-- The only writer. Call it from a definer function in the same transaction as the change.
-- Note: a function that then raises rolls this row back with everything else, so a "denied"
-- row survives only where the caller returns instead of raising.
create function app_private.write_audit(
  p_actor uuid, p_action text, p_kind text, p_subject uuid, p_scope jsonb, p_outcome text
) returns void
  language sql security definer set search_path = ''
as $$
  insert into public.audit_events (at, actor_account_id, action, subject_kind, subject_id, scope, outcome)
  values (app_private.clock(), p_actor, p_action, p_kind, p_subject, coalesce(p_scope, '{}'::jsonb), p_outcome)
$$;
revoke all on function app_private.write_audit(uuid, text, text, uuid, jsonb, text) from public;

alter table public.audit_events enable row level security;
alter table public.audit_events force row level security;
revoke all on public.audit_events from public, anon, authenticated, service_role;
