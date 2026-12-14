-- 0400 custodian roles (M5-6): two NOLOGIN, NOBYPASSRLS roles so that no single database role can
-- read both key material and ciphertext. app_key_custodian owns workspace_keys, handoff_keys and the
-- small helper functions that read them; app_blob_custodian owns handoff_content and its helpers.
-- Neither has any privilege on the other's tables, on handoffs, or on the schedule tables; the
-- public RPCs (owner) check authority with the predicates and then call a helper with plain values.
-- Roles are cluster-wide, so they are created only when missing.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_key_custodian') then
    create role app_key_custodian nologin nobypassrls noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_blob_custodian') then
    create role app_blob_custodian nologin nobypassrls noinherit;
  end if;
end
$$;

-- The migration role must be a member to hand objects over; on a hosted project it is not a
-- superuser. CREATE on the two schemas is needed only while objects change owner and is taken back
-- at the end of 0490.
do $$
begin
  execute format('grant app_key_custodian to %I', current_user);
  execute format('grant app_blob_custodian to %I', current_user);
end
$$;
grant usage on schema public, app_private to app_key_custodian, app_blob_custodian;
grant create on schema public, app_private to app_key_custodian, app_blob_custodian;
