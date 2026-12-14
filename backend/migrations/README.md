# New Swimming schema: migrations

The ordered history of the rebuilt schema (Milestone 5). It builds a separate, empty database
beside the old one; the old `backend/supabase_*.sql` files are never edited and no old binary is
pointed at a database built from these files. Names, keys and rules come from
`docs/swimming-rebuild/schema-contract.md`; this file only says how to build, test and extend.

## Build

```
bash scripts/db-build.sh --host /path/to/socket-dir --port 55441 --user postgres \
  --dbname swimtest_local --with-auth-stub
```

* Applies every not-yet-applied `NNNN_snake_name.sql` in ascending order. Each file and its row in
  `app_private.schema_migrations` commit together in one transaction (`psql --single-transaction`);
  a failing file leaves nothing behind.
* Records the SHA-256 of each file. If an applied file later differs, or is missing, the runner
  refuses to continue. A file whose number is lower than the newest applied one is refused
  (out-of-order). A second run applies nothing and exits 0.
* `--to NNNN` stops after that version (upgrade tests); `--dry-run` verifies and lists, changes
  nothing; `--with-auth-stub` first applies `backend/tests/schema/bootstrap_auth.sql` (local and
  test databases only: on Supabase the `auth` schema exists). It is skipped silently on a
  database that already has a ledger and refused if an `auth` schema is already there.
* A database that has objects in `public` or `app_private` but no ledger is refused ("from empty").
* Connection settings come from `--host/--port/--user/--dbname` or `PGHOST/PGPORT/PGUSER/PGDATABASE`;
  the flags actually used are the ones that were validated. No password is read or stored.
* The runner creates `schema app_private` and the ledger table itself (it must record file 0001);
  `0001_foundation.sql` completes the ledger (checksum domain, RLS, no grants).

### Guards

| Guard | Default | Override |
| --- | --- | --- |
| Database name must start with the disposable prefix | `swimtest_` | `--db-prefix PREFIX` for another prefix; `--allow-non-disposable` for any name (hosted use; deliberate, never in CI) |
| Port 5432 refused; a missing port is an error, never an implicit 5432 | on | `--allow-port-5432` |
| Only unix sockets (a host that is not a path starting with `/` is refused) | on | `--allow-tcp` |

The first-admin step (`public.provision_central_admin`, owner only) has a matching rule that is NOT
implemented in SQL: the setup script that calls it must refuse to run unless the database name
starts with the disposable prefix (Q17). That script is not part of this task.

## Test

```
bash scripts/test-schema.sh [--upgrade-k K] [--skip-negative-controls]
```

Disposable PostgreSQL only (`initdb` in a temp dir, trust auth, `listen_addresses=''`, unix socket in
the temp dir, port 55441). The temp dir and server are removed on every exit path. Steps:

1. build from empty with the auth stub;
2. `backend/tests/schema/t*.sql` in name order (`t00_support.sql` first creates helper schema
   `t_support`; every other file runs in one transaction and rolls back), then `final_*.sql`
   (generic audits over the finished schema);
3. migration lint: no `BEGIN`/`COMMIT`, no `IF NOT EXISTS`, no extension;
4. runner checks: guards, dry run, failed file rolled back, ordering, `--to`;
5. upgrade test: first K files (default K = 4, `--upgrade-k`), synthetic rows
   (`upgrade_before.sql`), the remaining files, assertions (`upgrade_after.sql`);
6. replay test: second build is a no-op; a tampered ledger checksum and an edited file are refused;
7. negative controls (`backend/tests/schema/t01_negative_controls.sh`): 21 deliberately weakened
   guards, each must make a named assertion fail.

A `t*.sql` file that prints no `PASS:` line counts as a failure (assertions must be seen to run).
Test helpers: `t_support.world()` builds admin, programmers, staff and links through the real RPCs;
`as_user/as_anon/as_service/as_owner` switch persona; `check`, `eq`, `denies(sql, sqlstate, label)`.

## Number blocks and owners

| Block | Numbers | Owner |
| --- | --- | --- |
| Foundation and identity | 0001-0099 | M5-1 (this block) |
| Schedule, shifts, duties, coverage | 0100-0199 | M5-3 |
| Content, reports, counts, enrolments | 0200-0299 | M5-4 |
| Results and tablet | 0300-0399 | M5-5 |
| Short-lived data | 0400-0499 | M5-6 |
| Policy seal | 0900-0999 | integration |

Block 0001-0099 files: 0001 foundation (domains, clock, ledger completion), 0002 reference data
and seeds, 0003 accounts (profiles, account_roles, admin_setup, signup and email triggers, guards),
0004 staff and links, 0005 appointments, 0006 audit, 0007 teams, 0008 recovery grants, 0009
predicates, 0010 identity RPCs, 0011 appointment RPCs, 0012 Team and recovery RPCs, 0020 grants and
policies. Later blocks add `t02_*.sql` ... `t06_*.sql` test files; `test-schema.sh` picks them up
without edits and the `final_*` audits apply to their objects too.

## Rules for a migration

* Plain SQL, no `BEGIN`/`COMMIT` (the runner wraps the file), not idempotent, no `IF NOT EXISTS`
  to hide mistakes, no extension, no data beyond reference rows the contract specifies.
* Every table: `ENABLE` and `FORCE ROW LEVEL SECURITY` in the file that creates it, then
  `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role` (Supabase default privileges
  would otherwise grant), then only the grants and policies the contract's "Access" line states.
  Policies are `TO authenticated` (never `public`/`anon`), use `(select auth.uid())` and
  `app_private` predicates; no `USING (true)` / `WITH CHECK (true)` on a write command.
* Every function: `set search_path = ''` and schema-qualified names (also invoker functions),
  `REVOKE ALL ON FUNCTION ... FROM PUBLIC` and an explicit `GRANT EXECUTE` list. `security definer`
  only where the contract says and the function checks authority itself. Never `anon`.
* Time windows call `app_private.clock()`, never `now()`.
* Authority never comes from `raw_user_meta_data`, a Team, a name or an email.
* Never store participant names, contacts, medical data or birth dates; audit rows hold ids only.
* A trigger on another block's table is allowed (contract section 1, rule 1); altering another
  block's table is not.
* Roles are cluster-wide: create a role with a `DO` block that checks `pg_roles`, not by name clash.
* The migration owner must be a superuser or hold `BYPASSRLS` (as `postgres` does on Supabase): the
  definer functions and the runner write tables that have `FORCE ROW LEVEL SECURITY` and no policy
  for the owner. `service_role` is `BYPASSRLS` and is granted `SELECT` only where the contract says.

## Known behaviour worth knowing

* A definer function that raises rolls back everything it wrote, including an audit row; "denied"
  audit rows therefore exist only where a function returns instead of raising (none in this block).
* `app_private.clock_offset` shifts `app_private.clock()` for tests (owner only, no grants). It must
  be 0 outside tests; `final_10_catalog_audit.sql` checks it and the policy seal (0900) must too.

## Unverified here

* The real Supabase `auth` schema, its `auth.users` columns, and permission to create the two
  triggers on `auth.users` on a hosted project (the stub is a plain table owned by the test role).
* GoTrue behaviour: email confirmation timing, `banned_until` semantics, hooks.
* PostgREST exposure settings (`app_private` must not be an exposed schema; role switching and
  `request.jwt.claims` are emulated by `SET LOCAL ROLE` and a GUC).
* That `service_role` is `BYPASSRLS` and the migration role is `BYPASSRLS` on the hosted project.
* Availability of any extension (none is used; `gen_random_uuid()` is built in).
* Hosted placement of the new schema (new project, schema or database).
