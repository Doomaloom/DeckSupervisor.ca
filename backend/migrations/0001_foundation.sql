-- 0001 foundation (M5-1): domains, the clock, the ledger completion, generic helpers.
-- Files carry no BEGIN/COMMIT: scripts/db-build.sh runs each file and its ledger row in one
-- transaction. Schema app_private and app_private.schema_migrations already exist (created by the
-- runner so it can record this very file); this file completes the ledger to the contract shape.
-- No extension is needed: gen_random_uuid() is built in.

revoke create on schema public from public;
revoke all on schema app_private from public;
grant usage on schema app_private to authenticated, service_role;

-- Text domains (contract 8.1). NULL passes a domain check, so NOT NULL stays on the columns.
create domain public.label_text as text
  constraint label_text_length check (char_length(value) <= 200);
create domain public.note_text as text
  constraint note_text_length check (char_length(value) <= 2000);
create domain public.sha256_hex as text
  constraint sha256_hex_format check (value ~ '^[0-9a-f]{64}$');

-- Ledger (written by the runner): contract shape, owner only.
alter table app_private.schema_migrations
  alter column checksum type public.sha256_hex;
alter table app_private.schema_migrations enable row level security;
alter table app_private.schema_migrations force row level security;
revoke all on app_private.schema_migrations from public, anon, authenticated, service_role;

-- Test-only clock shift. One row, 0 outside tests; no API role can write it and no session
-- variable influences it (U19).
create table app_private.clock_offset (
  id smallint primary key check (id = 1),
  offset_seconds bigint not null default 0
);
insert into app_private.clock_offset (id, offset_seconds) values (1, 0);
alter table app_private.clock_offset enable row level security;
alter table app_private.clock_offset force row level security;
revoke all on app_private.clock_offset from public, anon, authenticated, service_role;

-- Every time-window predicate calls clock(), never now().
-- Contract lists clock() as "invoker"; the offset table has no grants, so it must be definer.
create function app_private.clock() returns timestamptz
  language sql stable security definer set search_path = ''
as $$
  select pg_catalog.now()
    + coalesce((select o.offset_seconds from app_private.clock_offset o where o.id = 1), 0)
      * interval '1 second'
$$;
revoke all on function app_private.clock() from public;
grant execute on function app_private.clock() to authenticated, service_role;

-- Scope keys allowed in audit rows: ids only, never names or free text (D5).
-- Contract says execute "all"; anon has no execute anywhere (section 2), so authenticated and
-- service_role only. Inserts happen through the definer writer, which runs as the owner.
create function app_private.audit_scope_ok(p_scope jsonb) returns boolean
  language sql immutable set search_path = ''
as $$
  select p_scope is not null
    and pg_catalog.jsonb_typeof(p_scope) = 'object'
    and not exists (
      select 1 from pg_catalog.jsonb_each(p_scope) e
      where e.key <> all (array['program_id','centre_id','family_id','session_id','shift_id',
                                'duty_id','request_id','staff_role_id','team_id','handoff_id'])
         or pg_catalog.jsonb_typeof(e.value) <> 'string'
         or (e.value #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    )
$$;
revoke all on function app_private.audit_scope_ok(jsonb) from public;
grant execute on function app_private.audit_scope_ok(jsonb) to authenticated, service_role;

-- Generic updated_at trigger function (shared by profiles_touch, centres, staff, teams).
create function app_private.touch_updated_at() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end
$$;
revoke all on function app_private.touch_updated_at() from public;
