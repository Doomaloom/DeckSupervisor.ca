# New Swimming schema: migrations

The ordered history of the rebuilt schema (Milestone 5). It builds a separate, empty database
beside the old one; the old `archive/backend/supabase_*.sql` files are never edited and no old binary is
pointed at a database built from these files. Names, keys and rules come from
`docs/swimming-rebuild/schema-contract.md`; this file only says how to build, test and extend.

## Local build

Use the [hosted deployment guide](../../docs/hosted-deployment.md) for Supabase.
The guards below describe local mode. The deployment helper selects a separate
`--hosted` mode that permits only the pinned Supabase session pooler, port 5432,
`postgres.<project-ref>` user and `postgres` database. It checks for real Auth,
rejects the local stub and applies the default privilege seal during bootstrap.
Both modes share the same ledger, checksums, ordering, locks and transactions.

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
| Database name must start with the disposable prefix | `swimtest_` | `--db-prefix PREFIX` for another prefix; `--allow-non-disposable` for any name (deliberate, never in CI) |
| Port 5432 refused; a missing port is an error, never an implicit 5432 | on | `--allow-port-5432` |
| Only unix sockets (a host that is not a path starting with `/` is refused); a host is always required and always passed to psql | on | `--allow-tcp` |
| Port must be plain digits (at most five) and, read as a number, not 5432 (`05432` is refused too) | on | `--allow-port-5432` |
| `--db-prefix` of fewer than 6 characters is refused; the database name must have at least one more character after the prefix; `postgres`, `template0` and `template1` are never targets (not even with `--allow-non-disposable`) | on | none |
| libpq variables that redirect a connection (`PGHOSTADDR`, `PGSERVICE`, `PGSERVICEFILE`, `PGSYSCONFDIR`, `PGOPTIONS`, `PGTARGETSESSIONATTRS`, `PGLOADBALANCEHOSTS`) are cleared at the top | on | none |
| One run at a time per database: a session advisory lock (`hashtext('swimming-rebuild:db-build')`) is held for the whole run; a second run waits, then finds nothing to do | on | none (not taken by `--dry-run`) |

Each migration's own transaction also begins with `pg_advisory_xact_lock` (a second key) and a check that
its ledger row does not exist yet. The session lock dies with a killed runner, but the migration
backend keeps running; the in-transaction lock keeps the next runner out until it commits, and that
runner then stops with "already applied by a concurrent run" instead of applying the file twice
(runner check "the lock outlives a killed runner").

The auth stub is applied in one transaction (a stub that fails half way leaves no `auth` schema).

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
7. negative controls (`backend/tests/schema/t01_negative_controls.sh`): 43 deliberately weakened
   guards, each must make a named assertion fail.

A `t*.sql` file that prints no `PASS:` line counts as a failure (assertions must be seen to run).
Test helpers: `t_support.world()` builds admin, programmers, staff and links through the real RPCs;
`as_user/as_anon/as_service/as_owner` switch persona; `check`, `eq`,
`denies(sql, sqlstate, label [, message_fragment])`. Guard-specific cases pass the fragment too, so a
different 42501 (a missing grant, a row-level refusal) cannot satisfy them.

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

## Access rules in one place

### Helper predicates and who may call them

Policies and invoker code never take an account id or a timestamp from the caller. Two kinds of
function exist in `app_private`:

* parameterised predicates (`is_central_admin(account)`, `staff_for_account`, `has_staff_role`,
  `manages`, `manages_family`, `manages_place`, `has_scope_in_program`, `can_see_staff_role`, ...,
  and the `p_at` forms): executable by the owner and `service_role` only. An authenticated caller
  who could call them could ask about other people's roles, bans or scopes, or about other moments;
* zero-argument or object-only wrappers bound to `auth.uid()` and `clock()` (`me_usable`,
  `me_confirmed`, `me_is_admin`, `me_staff`, `me_programmer_role(program)`,
  `me_has_scope_in_program(program)`, `me_manages_place(centre, family)`, `me_owns_scope`,
  `me_can_see_staff_role`, `me_covers_staff`, `me_manages_team_centre`) plus `is_team_owner`,
  `is_team_member` and `can_read_audit`, which already bind `auth.uid()`.

`t01_60_review_fixes.sql` carries the catalog rule: no function executable by `authenticated` takes
an account-id or timestamp parameter unless it is on an explicit allow-list with a reason
(`admin_link_staff_account`, `add_management_scope`, `add_regular_list_member`,
`create_team_invite`, `remove_team_member`, `register_recovery_grant`, `can_read_audit`; each checks
its caller inside or only binds a future expiry).

### SELECT policies (every policy that reads another person's data)

| Table | Who sees which rows |
| --- | --- |
| `profiles`, `account_roles` | own row, while the account is usable |
| `staff` | own row (through the active link), and the row of ACTIVE PART-TIME staff who are on a regular list covered by an active scope of the caller (`covers_staff`). Columns are limited to `id, display_name, employment_status, active, created_at, updated_at`: `staff_ref` and `source` are never readable through the table; the caller's own full record is `my_staff_record()` |
| `staff_identity_links` | own ACTIVE link only. The admin lists all links of a record with `admin_list_staff_links` (ids, state, timestamps; no email) |
| `staff_identity_link_holds` | central admin only; resolved through the audited `resolve_identity_hold` (no direct update) |
| `staff_regular_lists` | the listed staff member's own entries, and entries whose place an active scope of the caller covers. Written only by `add_regular_list_member` / `remove_regular_list_member` |
| `staff_roles`, `supervisor_designations` | central admin; the holder (through the link); for a supervisor row, the programmer whose own scope made the designation. A regular list never makes an appointment visible |
| `management_scopes` | central admin; the holder of the scope's appointment |
| `audit_events` | own actions; central admin; a programmer whose active scope matches the row's program and centre or family |
| `teams`, `team_centres`, `team_members` | owner (still a programmer) and members |
| `team_invites` | the invitee, and the Team's owner |
| `password_recovery_grants` | own rows |

`covers_staff` is used in exactly one policy (`staff_select`) and only exposes the basic identity
columns above. Role, scope and designation visibility derives only from the reader's own scope over
the place where the appointment applies, or from being the subject.

### Regular lists

`add_regular_list_member(staff, centre, family, effective_to)` accepts only ACTIVE PART-TIME staff, requires an
active scope of the caller over the centre or family, and answers every refusal (unknown staff,
full-time staff, inactive staff, a place outside the caller's scopes, an unknown centre) with the
same `42501 not allowed`, so it is no existence probe. Additions and removals are audited
(`regular_list_added`, `regular_list_removed`, scope = program and place).

### Offboarding is never deletion

`staff_identity_links.account_id` is `ON DELETE RESTRICT` and the profile and auth rows cannot be
deleted once an account was ever linked (pinned by `t01_account_deletion_restricted`). To offboard
someone: ban the account (`banned_until`) and retire the link with `employment_ended` or
`account_closed`. Retiring with either reason ends that staff record's appointments, scopes and
designations in the same transaction, with audit rows. A staff record that was linked before and
still holds an appointment is never relinked: `admin_link_staff_account` raises 55000 and the
importer records a hold with reason `staff_has_appointments`.

### Rate limiting and lookups

* `search_part_time_staff` needs an active programmer appointment AND an active scope in the program,
  matches the whole display name or one whole word of it (case-insensitive, at least 3 characters)
  and returns at most 25 rows. `create_team` and `lookup_account('team_invite')` need the same.
  Rate limiting of these calls is the Go layer's job; nothing in SQL counts calls.
* `lookup_account('session_link')` calls `app_private.session_responsible(uuid, uuid, timestamptz)`
  with three arguments, the third being `app_private.clock()`, to match the signature the schedule
  block registers. Until that function and `public.sessions` exist it denies.
* Recovery grants: at most 5 pending per account; registering an id that already exists (for any
  account) returns exactly like a fresh registration and writes nothing; `claim` and `finish` need a
  usable account.

### Notes for API authors

* `select *` on `public.staff` is denied (`permission denied for table staff`): the table grants only six
  columns, so clients must name them: `id, display_name, employment_status, active, created_at,
  updated_at`. The caller's own full record, `staff_ref` included, is `my_staff_record()`.
* Rate limiting of `search_part_time_staff`, `lookup_account` and the recovery RPCs is the Go layer's job.
* `register_recovery_grant` returns nothing that tells a fresh id from a duplicate (a duplicate is a
  silent no-op, and the per-account cap of 5 live grants of any state counts only the caller's rows).
  The one remaining signal is that the caller can read their own grant row afterwards, which needs a
  guess of someone else's 256-bit id.

### Importer runs, baseline and replays

* One run is open at a time. `begin_identity_import(digest)` resumes the open run of the same digest and
  refuses another; `abandon_identity_import()` closes an open run explicitly (nothing applied is undone).
* `import_account_baselines(run, batch)` gives every Auth account its profile and Instructor role
  (service_role only, resumable, not a migration backfill); `finish_identity_import('complete')` refuses a
  run whose baseline step is not done. Banned and unconfirmed accounts get the same baseline as at
  sign-up; the predicates still refuse them.
* A replayed conflict row (`subject_conflict`, `staff_conflict`, `duplicate_input`) answers with its
  open hold's reason and writes nothing.

### Concurrency

`admin_link_staff_account`, `import_staff_link`, `appoint_programmer`, `designate_supervisor` and
`admin_retire_staff_link` lock the `staff` row (`select ... for update`) before they read links or
appointments, in the same order everywhere (staff row, then link). By reasoning: an appointment
inserts a role row that takes a key-share lock on the staff row, so it cannot interleave with a link
or retire that holds the row lock. A deterministic two-session test (`concurrency:` check in
`scripts/test-schema.sh`) holds an appointment open while a relink of the same record starts; the
relink waits, then is refused. Other interleavings (two designations of one record, for example)
rely on the unique indexes and the same row lock and are not exercised by a two-session test.

## Deviations from the contract (kept complete)

Everything below differed from or went beyond `docs/swimming-rebuild/schema-contract.md`. The contract
was amended after the security review to match (its section 15 summarises); this list is kept as the
record of what changed.

1. `admin_setup` and its closing trigger live in 0003 (the account-role guard must find it at first insert).
2. Helper functions beyond the contract's list: `manages_place`, `owns_scope`, `covers_staff`,
   `can_see_staff_role`, `can_read_audit`, `program_managing_place`, `has_scope_in_program`,
   `staff_has_active_appointment` and the `me_*` wrappers (see above).
3. `can_read_profile` (contract D21 list) was removed: nothing used it and Team owners read members
   only through the Team RPCs.
4. New RPCs not in the contract: `my_staff_record`, `add_regular_list_member`,
   `remove_regular_list_member`, `resolve_identity_hold`, `admin_list_staff_links`.
5. `staff`: authenticated has column-level SELECT only (no `staff_ref`, no `source`); the contract
   allows reading the staff row of anyone in the caller's scopes and the own row.
6. `staff_regular_lists`: no direct insert, update or delete grant for authenticated; two audited RPCs.
7. `staff_identity_link_holds`: no direct update grant; `resolve_identity_hold` is audited. A hold
   cannot have `resolved_by_account_id` without `resolved_at`.
8. `is_central_admin` also requires a confirmed email (like every shared-access predicate), and
   `my_capabilities` lists `central_admin` only for such an account.
9. `search_part_time_staff`, `create_team` and `lookup_account('team_invite')` need an active scope
   in the program, not just the programmer appointment; search is exact-term.
10. Team centres (`create_team` and direct inserts into `team_centres`) must lie inside the owner's
    active scopes of the Team's program.
11. Hold reason `staff_has_appointments` was added; retiring a link with `employment_ended` or
    `account_closed` ends the staff record's appointments.
12. `staff_roles` and `management_scopes`: update guards (identity columns immutable, a revoked row is
    final) and delete guards (never deleted), equal in strictness to the insert guards.
13. `end_management_scope` validates its reason but does not store it (no column);
    `revoke_designation` validates and always stores `citywide_revocation`.
14. `lookup_account('session_link')` uses the three-argument `session_responsible`.
15. `register_recovery_grant` caps pending grants at 5 and treats a duplicate id as a no-op;
    `claim`/`finish` require a usable account.
16. Parameterised helper predicates are not executable by `authenticated`.
17. The runner takes a build lock, clears libpq redirect variables and refuses a short prefix, a
    zero-padded 5432 and a missing host (all guards beyond the contract's runner description).
19. Truncate guards on `staff_roles`, `management_scopes` and `supervisor_designations`; recovery
    grant cap counts every live grant; staff rows are locked before link and appointment checks.
18. `my_capabilities`, `update_my_profile` and `my_staff_record` read through the caller's own policies
    or their own checks; `my_capabilities` is an invoker function.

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

## Schedule and coverage block (0100–0199)

Sessions, classes and their instructor links; shifts, meetings and duties; coverage requests, their
meetings and history; schematics, lesson plans and request assignments; the `can_open` predicate
family. Everything is time-checked through `app_private.clock()` and every instant is an absolute
`timestamptz` (a shift's instants come from the local time of day in the centre's zone, never from
adding 24 hours).

| File | Contents |
| --- | --- |
| `0100_sessions_classes.sql` | `sessions`, `session_instructors`, `classes`; creation guard, immutability, revision counter, truncate guard |
| `0101_shifts_duties.sql` | `shifts`, `meetings`, `duties`; cancel-once guards, meetings inside their shift |
| `0102_coverage_tables.sql` | `coverage_requests` (state machine, version +1), `coverage_meetings` (one holder index), `coverage_events` (append-only) |
| `0103_schematics_assignments_plans.sql` | `schematics` (keyed to instructor ids, no names), `request_assignments`, `lesson_plans` |
| `0110_schedule_predicates.sql` | `session_responsible`, `can_open` family, `me_*` wrappers, the instructor link guard |
| `0120_schedule_rpcs.sql` | session, roster, class, link, shift, duty, schematic, lesson plan and vacancy RPCs |
| `0130_coverage_rpcs.sql` | offer, accept, decline, cancel, revoke, expire; `session_public_fields` and `coverage_history` views |
| `0150_schedule_grants_policies.sql` | select-only grants and the 15 policies |

Rules the block follows: no `BEGIN`/`COMMIT`, no `IF NOT EXISTS`, no extension; RLS enabled and
forced on every table; every privilege revoked then granted narrowly (no column grants); policies for
`authenticated` only; definer functions pin `search_path = ''`; parameterised predicates are
executable by `service_role` only and the `me_*` wrappers bind `auth.uid()` and `clock()`; refusals of
authority are one uniform `42501 not allowed` (a stale revision or version is `40001`, an overlap
`23P01`, an ineligible or invalid argument `22023`, a wrong state `55000`); audit rows carry ids only.

Coverage rules: an accepted request's access window is `[max(accepted_at, shift_start - 30 min),
shift_end + 30 min)`, upper bound exclusive. Accept locks the duty row and then the request row;
the partial unique index `coverage_meetings_one_holder (duty_id, meeting_id) where holds` decides
competing acceptances (accept deliberately has no overlap pre-check). Cancel is for the participants
before the shift starts; `revoke_coverage` is for the responsible supervisor or an overseeing
programmer at any time; a replacement is a new offer that needs its own acceptance and ends the
request it replaces in that transaction.

Tests: `t03_10` .. `t03_50` (run by the standard runner), `t03_negative_controls.sh` (43 weakened
guards) and `t03_concurrency.sh` (two real sessions); the persona world is
`tests/schema/fixtures/schedule_world.sql`. Fixture dates are in 2040 so they never depend on the
real date.

Deviations from `docs/swimming-rebuild/schema-contract.md`, each with its reason:

1. `assign_session_supervisor(session, designation, expected_revision)` and the audit action
   `session_supervisor_assigned` were added: a programmer-created session needs a way to name its
   supervisor (acceptance item U16), and `update_session` must not accept the designation as a field.
2. `session_public_fields` is an owner view filtered by `me_can_see_session_public`, not a
   `security_invoker` view: a linked instructor must read the public columns without being allowed
   the full `sessions` row (the supervisor designation).
3. A named substitute and an arranger can read the duty and shift of their request (the coverage
   history view needs them).
4. `update_session` changes the centre only while the session has no classes or meetings.
5. Meetings are visible only through a class the caller can open, session management, or the
   supervisor tools.
6. Extra helper functions beyond the contract list: `duty_holder`, `coverage_in_force`,
   `can_manage_shift`, `can_review_shift`, `can_manage_duty`, `can_review_duty`, the `can_see_*`
   family, `linked_in_session`, `responsible_at`, fourteen `me_*` wrappers, `end_coverage_request`,
   `jsonb_members`, `valid_lesson_workout` and the guard trigger functions.
7. `coverage_window` is executable by `service_role` only (the contract says all roles); a window
   is computed inside definer functions.
8. The coverage tables carry extra guards: the request state machine and version +1 rule, and
   `coverage_meetings_guard` (a meeting must belong to the duty; `holds` only for an accepted,
   unended request).
9. The `save_*` functions take expected revision 0 for the first save.
10. `link_session_instructor` keeps the contract's `p_account` parameter name, which puts it on the
    reviewed account-parameter allow-list of `t01_60` (see "Foundation changes needed" below).
11. The schedule truncate guard message is "schedule tables cannot be truncated": the wording
    "never truncated" would let the foundation `t01_appointment_no_truncate` tests pass even with the
    appointment truncate guards dropped, because a `TRUNCATE ... CASCADE` of `staff_roles` reaches
    `sessions` (foreign key `supervisor_designation_id`).

Foundation edits made for this block (allowed after the security review): `t01_10_catalog.sql` (the exact
EXECUTE list and the function count, and the framework-table regex excludes `sessions` and
`session_instructors`), `t01_60_review_fixes.sql` (allow-list entries `link_session_instructor`,
`list_vacancies`) and `scripts/test-schema.sh` (runs `t03_negative_controls.sh` and `t03_concurrency.sh`).

### Security review fixes (A to D, should-fix 1 to 10)

Shared shift versus session. A shift is keyed by (centre, program, start, end), so sessions of different
supervisors can share one. The rule for every place where "same shift" could stand in for "same session":

* Supervisor duty: belongs to its designation; works only for sessions whose responsible designation is
  that designation and that have a meeting in the shift (`duty_sessions`). Used by `can_open_supervisor`,
  `coverage_in_force`, offers, the `coverage_meetings` guard, `can_manage_duty`, `can_review_duty`.
* Instructor duty: belongs to the one session of its schedule entry.
* Meetings and classes: always belong to one session; visibility goes through the session or the class link.
* Coverage meetings: only meetings the duty works for; a supervisor request never names another
  supervisor's meetings, and at read time the session's designation must still be the duty's.
* Shifts: times only; visible to anyone who manages a session with a meeting in them (and to holders and
  named substitutes of a duty on them). Cancelling a whole shift needs authority over every session in it
  (or the overseeing programmer); cancelling one duty needs authority over the sessions that duty works for.
* Duties and coverage requests: visible to the holder, the named arranger or substitute, the overseeing
  programmer, and managers of the sessions the duty works for, never to managers of other sessions on the shift.

Last review round: `coverage_in_force` requires a LIVE holder (`duty_holder(duty, p_at)` is not null),
except for coverage a manager offered (the way a vacant duty is covered). A designation that runs out by
`effective_to`, or an arranger who is banned or unconfirmed after acceptance, therefore ends the
substitute's access at that instant; **a request row can still read `accepted` while no access exists, and
only the predicates are authoritative**. `designation_ended_coverage` hooks revocation only (the
foundation refuses an UPDATE of `effective_to`, so that branch could never fire and was removed).
Schematic space ids are lower-case uuids (the frontend makes ids with `crypto.randomUUID()`, so no
mapping is needed). Layouts and plans are never deleted (no retention path exists in this block).
Plan text refuses 10-digit phone forms (`4165550100`, `(416) 555-0100`, `416-555-0100`, `416.555.0100`,
`+1 ...`) but passes space-separated drill numbers such as `100 200 1000` (a phone typed as plain
space-separated groups is not detected; names are never detected, an application rule and an owner
decision). Relinking an entry to another account ends the first account's coverage; duties created by
`assign_session_supervisor` are audited (`duty_created`).

Other fixes: the supervisor's replacement ends the old work in the same transaction; `session_public_fields`
is `security_barrier`; coverage requires an active class and an unarchived session; a replacement needs
the replaced request still in force; offers are bounded (one pending per duty and substitute, 10 per duty);
coverage of a duty ends when its holder stops holding it (unlink, roster removal, cancel, designation
ended, supervisor replaced); schematics are an allow-list (keys `version`, `cover`, `assignments`
[`instructorId`, `classIds`, `lane`, `order`], `spaces` [`id`, `kind`, `x`, `y`, `w`, `h`, `classId`,
`instructorId`], ids of this session, numbers, enumerations and machine tokens only, no free text). Lesson
plans keep free text (skill, activity, workout title, activity, notes) because instructors write activity
descriptions; bounds are fixed row keys, fixed locations, length limits, at most 200 rows and refusal of
email-like and phone-like text; participant names cannot be detected by the database and stay a rule of
the privacy document. Truncate is refused on every table of the block; delete is refused on `sessions`,
`session_instructors` and `classes`. Lock before authorise is deliberate and commented at the top of
`0120` and `0130`. The link audit rows record the account as the subject of a second row because
`audit_scope_ok` has no account key (a foundation change would be needed to put it in the scope).
There is no RPC to assign a supervisor duty to a shift: a duty exists because a session names its
designation (`materialise_shifts`, `assign_session_supervisor`).

Unverified here: tzdata beyond the local copy (the DST tests pin 2040 transitions), how an hosted
Postgres older than 18 treats a nonexistent local time in `at time zone` (here a time inside the
spring-forward gap resolves forward), and whether the hosted owner role bypasses forced RLS the way
the local owner does.

## Content, reports and totals block (0200–0299)

Versioned curriculum, report card forms and maps; session report templates with drafts and immutable
versions; report submissions; per-session report card totals; opaque enrolments, custom roster groups and
level edits; print baselines and pending print updates; session notes. 20 tables, 17 RPCs. Every time test
goes through `app_private.clock()`; every refusal of authority is the uniform `42501 not allowed` (an unknown
id looks exactly like an id the caller may not touch); `40001` is a stale revision, `55000` a state that no
longer allows it (archived session, empty template, a limit, an inactive class), `22023` an invalid argument
of an authorised caller. Authority is only ever derived live from the schedule predicates and the management
scope; the author of a template or report confers nothing. Locks are taken before authority is read
(sessions row first, then the rows of this block), and every bound is counted under a lock that serialises.

| File | Contents |
| --- | --- |
| `0200_curriculum_forms.sql` | `curriculum_versions`, `curriculum_skills`, `report_card_forms`, `report_card_form_maps` (owner-written, immutable, map and criteria allow-lists) |
| `0201_report_templates.sql` | field and answer validators, `report_templates`, `report_template_drafts`, `report_template_versions` (immutable), `report_submissions` (deleted only through `delete_report_submission`) |
| `0202_counts_enrolments.sql` | `report_card_count_sets`, `report_card_counts`, `enrolments`, `enrolment_aliases` (keyed, per class), custom roster groups (3 tables), two level-edit tables, `level_text_ok` |
| `0203_print_notes_tables.sql` | `class_details_ok`, `print_baselines`, `print_updates`, `session_notes` and their guards |
| `0210_content_predicates.sql` | `can_manage_template`, `can_read_template`, `template_matches_session`, `can_supervise_class`, `can_set_count`, `can_read_reports`, `can_write_note` and the `me_*` wrappers |
| `0220_content_rpcs.sql` | `create_report_template`, `save_report_template_draft`, `publish_report_template`, `submit_report`, `delete_report_submission`, `replace_report_card_counts`, `set_report_card_count`, `register_enrolments` (service role), `save_custom_roster_group`, `delete_custom_roster_group`, `set_class_level`, `set_enrolment_level` |
| `0221_print_notes_rpcs.sql` | `sync_print_baselines`, `resolve_print_updates`, `add_session_note`, `update_session_note`, `delete_session_note` |
| `0250_content_grants_policies.sql` | SELECT-only grants and 19 policies; no grant and no policy at all on `enrolment_aliases` |

### Enrolments and the match key (what the Go API must do)

`register_enrolments(p_actor uuid, p_class uuid, p_match_keys text[])` is executable by `service_role` ONLY.
It takes the acting account explicitly and checks that account's LIVE authority inside
(`can_supervise_class`: the session's manager, or supervisor-capacity coverage in force on a meeting of that
class); every refusal is the uniform `42501 not allowed`, and an audit row `enrolments_registered` is written
with the actor as subject (scope: program, centre, session ids only; never a key).

* The stored `match_key` is a KEYED value. The Go API MUST compute it as
  `hex(HMAC-SHA256(secret, session_id || class_id || client_key))` with a secret held OUTSIDE the database and
  its backups, and pass only that value. The function must NEVER be called with a raw client key, a name, or an
  unkeyed hash of one (such a value would be dictionary-reversible from a dump). `enrolment_aliases` holds
  keyed values only; it has no grant and no policy, so only definer code reads it, and nothing returns a stored
  key except to the caller who just sent it. A database or backup alone can neither reverse nor correlate keys.
* One key is one enrolment per CLASS (`unique (class_id, match_key)`): the same key in two classes of one
  session gives two independent enrolments, so a substitute covering class A learns nothing about class B and a
  child who moves class is registered again. A key already registered in the SAME class returns its existing
  id (repeating a call is idempotent). A key repeated inside ONE call is returned with a null id for review
  (nothing is created for it). At most 200 keys per call and 300 enrolments per class; the bound is counted
  once, so 200 keys into an empty class, then 100 more, succeed and the 301st is refused.
* The class is read again after the session row is locked, so a concurrent `replace_classes` cannot let a
  write land in a just-deactivated class (`set_class_level` and `set_enrolment_level` do the same).

### Decisions (each a place where a product owner might choose differently)

* Templates. A centre template needs a CURRENT scope on that centre or a family containing it; a family
  template needs a scope on that very family. Checked on create, every draft save and every publish, after the
  template row is locked. Drafts are readable only by programmers who manage the template now. The template
  row (title) and its published versions are also read by a supervisor who holds the supervisor tools of a
  session inside the template's scope, but only once the template has a published version; `submit_report` on
  an unpublished template is the uniform denial. Publishing does not consume the draft: two programmers who
  publish at the same moment each get their own number, none skipped. At most 200 versions per template and
  100 templates per scope (the centre or family row is locked while counting). Number fields: min and max of at
  most 20 characters and 1e9 in size.
* Reports. Authored and updated only by the supervisor tools (`can_open_supervisor`); only the author edits;
  the bound version never changes; at most 20 per session (the session row is locked FOR UPDATE).
  Who reads a report: the supervisor tools of its session and an overseeing programmer in scope
  (`can_manage_session`); an author who loses the tools reads and edits nothing at once.
  `delete_report_submission(p_report, p_revision)` hard-deletes a report: the author within 24 hours of
  creation while still holding the supervisor tools, and at any time whoever passes `can_manage_session` for the
  session (even when the session is archived, as a privacy removal); a report whose author lost the tools can
  be read and deleted, never edited, by the session's manager. Audit rows hold ids only (`report_submitted`,
  `report_edited`, `report_deleted`). An author who is not a manager cannot reach an archived session's report at
  all (the tools end with the archive), so the delete function has no separate archived refusal. A report is never deleted by anything else (a trigger refuses it).
* Totals. `replace_report_card_counts` and `set_report_card_count` as in the contract; a covering SUPERVISOR
  substitute may set one entry's total only while supervisor coverage is in force for EVERY active class of the
  entry; an entry of another session is the uniform denial.
* Level edits, enrolment registration and groups need SUPERVISOR authority over EVERY covered class;
  instructors and instructor substitutes are refused. A level is at most 40 characters of letters, digits,
  spaces and `+ - / .`, no date-like text, no digit run of 5 or more, at most six digits in all, no email or
  phone-like text. Validation against the curriculum's level names arrives when the curriculum is seeded.
  Group labels are at most 60 characters. A database cannot detect a participant name: labels, template text,
  report answers and notes stay an owner decision, and staff must be told not to identify participants.
* `delete_custom_roster_group` is allowed in an archived session (removing roster-derived data is cleanup, not
  a new write); saving is refused. A bad payload on any group id answers `22023` whether or not the id exists;
  a valid payload on another owner's group is the uniform denial. Residual signal, accepted: with a valid
  payload, another owner's group id answers `42501` while a random id creates a new group, so an id's existence
  can be probed; it is only reachable by a caller who already holds authority in that session.
* Print baselines. `roster_hash` is a client-computed hash of a class's roster CONTENTS; it is derived from
  participant names, so it is sensitive (never logged, never in an audit row) and awaits the same owner decision
  as every other name-derived hash: until then it is a change indicator only, never a key, joined on nothing.
  `class_details` holds only code, level, pool, weekday, start and end time, capacity, registered and waitlist
  (`class_details_ok`, no names; values use the narrow set `A-Za-z0-9 +/.-`, at most 40 characters, and no
  seven-digit run). The database cannot tell a code from a name, so `sync_print_baselines` refuses (`22023`) a
  `code`, `level`, `pool`, `weekday`, `start_time` or `end_time` that differs from the class row (or the session's
  weekday); `capacity`, `registered` and `waitlist` have no column and keep only their shape check. The Go API
  must send class values taken from `classes`, never from an import file. `sync_print_baselines(p_session, p_classes, p_empty_hash default null)` is the
  contract's two-argument RPC plus one trailing argument: the client's hash of an empty roster, required when a
  class that has a baseline is absent from the upload (it becomes empty and is queued). `resolve_print_updates`
  removes a pending update only when the revision matches. Both need the supervisor tools of the session, are
  refused in an archived session, and write one audit row without any hash. The old browser flow let any
  reader of a session confirm updates; here only the supervisor tools may.
  Read: whoever opens the class (instructors) and whoever has supervisor authority over it.
* Session notes. Types general, recognition, feedback, coaching, todo; body at most 2000 characters without
  email or phone text; at most 200 per session. Insert: the supervisor tools, or an instructor of a class of the
  session (their own notes; an overseeing programmer who only oversees does not write). Read: the author, and the
  session's manager. Update: the author only, while still holding that access. Delete: the author while still holding it, or
  whoever manages the session, at any time including an archived session (privacy removal). An archived
  session refuses every other write. `subject_staff_id` must be a staff record that belongs to the session (a linked
  instructor entry, or the responsible supervisor's designation); any other staff id is the uniform denial.
* Foreign keys into earlier blocks are `ON DELETE RESTRICT` except where the contract says cascade (print
  baselines with their class, print updates with their baseline, notes with their session); the only other
  cascades are the two group child tables. Staff deletion sets `subject_staff_id` null. No table is truncated.
* No data is seeded. The curriculum seed (generator output) and the report card form rows are written by the
  owner; no RPC writes them. NOTE for the coordinator: the 0300 block currently seeds `result_curriculum` and
  keeps `result_enrollments` and `result_aliases`, while the contract makes `curriculum_versions` and
  `curriculum_skills`, and `enrolments` and `enrolment_aliases`, the single model; a unification step is planned
  after both blocks merge. This block does not touch or seed any of them.

### Amendments to the contract text

`register_enrolments` takes `p_actor` first and is service-role only (keyed, per-class keys); the alias key is
`(class_id, match_key)`, not `(session_id, match_key)`; `save_custom_roster_group` has an optional trailing
`p_session_instructor`; `sync_print_baselines` has an optional trailing `p_empty_hash`; extra RPCs
`set_report_card_count`, `add_session_note`, `update_session_note`, `delete_session_note`;
`delete_report_submission` is built (U9: author 24 hours, manager any time); `enrolment_aliases` gains `class_id`;
level edits are plain text of at most 40 characters instead of `label_text`.

Tests: `t04_10_catalog` (exact tables, privileges, policies, EXECUTE grants, triggers, foreign key actions),
`t04_15_curriculum`, `t04_20_templates`, `t04_30_submissions`, `t04_40_counts`, `t04_50_enrolments`,
`t04_60_review_fixes`, `t04_65_print_notes`; `t04_negative_controls.sh` (every weakened guard must make a NAMED
assertion fail, five of them run against the real concurrency script), `t04_concurrency.sh` (two real sessions;
overlap is proven by `pg_stat_activity` showing the second session waiting on a lock, not by timing) and
`t04_upgrade.sh`. The persona world is `tests/schema/fixtures/content_world.sql` on top of `schedule_world.sql`.

Foundation edits needed (kept as a patch, not committed): `t01_10_catalog.sql` (57 more EXECUTE lines,
function count 167 to 224, `session_notes` excluded from the framework-table regex) and `scripts/test-schema.sh`
(runner lines for the three new shell scripts).

## Results and tablet block (0300–0399)

Owner: M5-5. Re-creates the old `result_*` model on the new sessions, classes, coverage and predicates. The wire shapes of the five RPCs are kept; the authority behind them is stricter.

| File | Contents |
| --- | --- |
| 0300_result_tables | ten tables (`result_datasets`, `_courses`, `_enrollments`, `_aliases`, `_grants`, `_records`, `_history`, `_operations`, `_conflicts`, `_curriculum`), RLS enabled and forced, every privilege revoked, no policy, no delete or truncate, append-only history, receipts and curriculum, a grant guard (never changes, a revoked grant is final) |
| 0301_result_curriculum | the two frozen catalog versions (716 rows) |
| 0310_result_helpers | `app_private` helpers: live grant check, token lookup, lock chain, supervisor and class access, validation |
| 0320_result_rpcs | `result_registry`, `result_apply`, `result_snapshot`, `result_admin`, `result_mint` |
| 0330_result_invalidation | triggers on `session_instructors`, `classes`, `coverage_requests`, `sessions` that revoke the grants that rested on the changed work |
| 0350_result_grants | EXECUTE: registry and admin to authenticated; apply and snapshot to authenticated and service_role; mint to service_role only |

### How the Go API calls it

A tablet authenticates with a grant token, not with a login. The Go API, as service_role, calls `public.result_apply(session, op, upload_token)`, `public.result_snapshot(session, class, read_token)` and, for a signed-in minter, `public.result_mint(session, creator_account, body)`. Signed-in website users call registry, admin, apply and snapshot as themselves, with no token. A token never opens anything alone. At every use the grant must be unexpired, unrevoked, and its holder must still hold the work through `class_assigned`, `coverage_in_force` or `can_open` (link stamp, coverage request, archive, ban and confirmation included), and its creator must still be a supervisor of the session or the holder. Tokens are stored as SHA-256 hex and never appear in plain text or audit rows. A presented token from a signed-in caller is refused.

Every refusal of authority is `42501 'not allowed'`, whatever was unknown or forbidden. A stale revision is NOT an error: the call succeeds and returns `status: pending_review, reason: revision_conflict` and stores a conflict. Writes to an archived session fail with `55000`. Transient errors (40001, 40P01, 55P03, 57014, 53xx, 57Pxx, XXxxx) inside an apply are re-raised so the client can retry; they are never stored as a rejection.

`result_is_service()` reads `current_setting('role')`. The Go API must therefore call the token RPCs (`result_apply`, `result_snapshot` with a token, `result_mint`) as the database role `service_role`: through PostgREST with the service key, or with `SET LOCAL ROLE service_role` inside the transaction of each call. It must never attach a user's `sub` claim to such a call (a call that carries a user identity is a website call, and a presented token from a signed-in caller is refused).

### Creator authority through coverage

A grant minted by a supervisor who holds that authority through accepted supervisor coverage (and who is neither the holder nor the session's responsible supervisor) records that request in `creator_coverage_request_id`. It is honoured only while THAT request keeps the creator a supervisor of the session (the live check calls `coverage_in_force` for exactly that request), so a later coverage of his never revives it. The end, cancellation or revocation of the request revokes the grant by trigger. A designation that merely expires fires nothing: the live check refuses. A renewal is a NEW designation row, and replacing the session's supervisor revokes the grants by trigger, so a renewed designation does not revive a grant. For a grant minted by the responsible supervisor, the live check is `can_open_supervisor`; if that person's staff record is deactivated and later reactivated, the grant is refused meanwhile and works again afterwards, unless the replacement or an archive revoked it in between (OPEN point, owner decision: whether a deactivation should revoke such grants for good).

### Bounds and stored growth

| What | Bound | Over the bound |
| --- | --- | --- |
| stored invalid-operation receipts | 200 per grant, 200 per website account and session, 2000 per session | uniform `42501`, nothing stored (valid operations are unaffected) |
| revisions of one record | 1000 for devices and instructors; the session's supervisor (correction, resolve, tombstone) may go to a hard 1200; one grant adds at most 300 revisions to one record | uniform `42501` |
| UNRESOLVED conflicts | 5000 per session, 500 per grant, 500 per website account and session (resolving frees room) | uniform `42501` for the caller at its own cap only; other callers still work |

A `42501` on an apply therefore does not mean the grant is dead: it can also be the caller's own cap (conflicts, rejections, revisions of one record). A client should check the grant with a snapshot read before it discards the token. A supervisor resolves conflicts to free room.
| active grants of one session | 1000 | `22023 too many active grants` |
| one operation | 16 KiB of JSON; `recordId` 80, `curriculumVersion` 64, `skillId` 64 characters; `createdAt` and `submittedAt` match an anchored ISO-8601 pattern | stored as a rejected receipt (hash only, counts toward the cap above) |
| one registry call | 16 MiB of JSON text; 200 courses, 500 swimmers per course; at most 100000 enrollments per session over all calls | `Registry too large` / `Registry grew too large` / `Invalid registry` |
| one alias reconciliation | 1 KiB | `Registry too large` |
| one mint call | 2 MiB; 50 courses, 1000 enrollments | `Mint body too large` / `Invalid roster` |

Retention is an OPEN owner decision: nothing is ever deleted (history, receipts, conflicts, grants), so the rows above only grow within these bounds. A retention rule (archive then purge after N years) needs an owner decision and a contract amendment.

### Source ids and the tablet match key

`source_id` accepts only the real shapes (CHECK constraints on `result_courses`, `result_enrollments`, and the same function in `result_registry`: `app_private.result_source_id_ok`). A swimmer id is a uuid (either case). A course id is `session:<uuid>:course:<code>` with a code of `[A-Za-z0-9-]`, 1 to 48 characters; a code with 7 or more digits (separators removed) is refused unless it is digits only and at most 8 long (so `004201` passes, `416-555-0100` and `A1234567` do not). Names, emails and phone numbers cannot get in by shape. What the real producers send: the website builds a course id as `session:<session id>:course:<code>` with a database session uuid (`resultRegistry.ts`, `exportPackage.ts`; codes such as `004201`) and a swimmer id as `crypto.randomUUID()`; the tablet only echoes both. Both fit. Only TEST fixtures use a non-uuid session part (`session:s1:course:004201` in the website's `deviceIdentity.characterization.test.ts`, `session:export-test-session:course:004201` in the website's `deviceExportFixtures.ts` and the tablet's `testdata/decksupervisor/*.json`): such ids would be refused by this schema, but no production path produces them.

`result_aliases.match_key` is a carried-over tablet-contract field: the client builds it as an unsalted SHA-256 of course source id, name and phone. It is a dictionary-reversible pseudonym of a name and a phone number, which conflicts with the privacy rule; it is left as the contract has it and awaits an owner decision.

### Other notes

- `operation_id_reused` confirms that an operation id exists in the session. It is returned only to a caller who is authorised for the class of the stored receipt (website outcomes included, for the supervisor); for any other class the answer is the uniform denial.
- All result RPCs of one session serialise on one advisory lock (`hashtextextended(session)`): one slow result call delays every other result call of that session, and a session cannot be written to by two devices at once. This is what makes races with revocation, unlink and the end of coverage serialise.
- A responsible supervisor can still read the snapshot, the grants and the class list of an ARCHIVED session (read-only history); instructors and devices cannot. No write is possible once archived (apply, registry, resolve, mint refuse with 55000 or the uniform denial; all grants are revoked by the archive).
- The `result_*` tables are the tablet-contract id space (course and enrollment ids as the tablet knows them). Another block defines `curriculum_versions`/`curriculum_skills` and `enrolments`/`enrolment_aliases`; how they relate to `result_curriculum`, `result_enrollments` and `result_aliases` is an open design point for the coordinator.
- The identity rehearsal lists `result_curriculum` (seeded, 716 rows) as a table that must hold zero rows; it is reference data and the coordinator adds it to the reference list in `backend/rehearsal/checks.py` at merge.

### Wire shapes that changed

- Denials are the uniform `42501 'not allowed'` instead of the bare insufficient_privilege text.
- `result_mint` accepts an optional `holderId` (a covering account); unknown mint keys are refused.
- Writes to an archived session fail with `55000`.
- Source ids must have the real shapes (see above); an instructor sending another class's enrollment gets the uniform denial instead of a stored rejection.
- Stored `updatedAt` comes from `app_private.clock()`.
- Apply re-raises transient errors (above).
- A grant is bound to a holder; reinstating the old binding never revives a grant.

### Decisions a product owner might disagree with

- A grant is final once revoked, including by an automatic revocation: relinking the same instructor needs a new grant.
- A banned or unconfirmed creator or holder suspends the grant; lifting the ban makes it work again.
- Programmer oversight alone gives no results access (supervisor tools only).

### Tests

`t05_10_catalog`, `t05_20_basic_port`, `t05_30_audit_port`, `t05_40_outcomes_port`, `t05_50_live_authority`, `t05_60_review_fixes`, plus `t05_negative_controls.sh`, `t05_concurrency.sh` and `t05_upgrade.sh`. The old file's assertions are mapped one by one in the M5-5 assertion map.

## Short-lived data block (0400–0499)

Workspace keys for the browser's recovery copies, and one-use 15 minute handoffs of participant names
between two accounts. Nothing here stores a participant name: the only transient exception is the opaque
ciphertext of a handoff.

| File | Contents |
| --- | --- |
| `0400_custodian_roles.sql` | roles `app_key_custodian` and `app_blob_custodian` (NOLOGIN, NOBYPASSRLS, NOINHERIT) |
| `0410_workspace_keys.sql` | `workspace_keys` and the key custodian's workspace-key helpers |
| `0420_handoff_tables.sql` | `handoffs`, `handoff_classes`, `handoff_keys`, `handoff_content`, `handoff_events`, custodian helpers, guard triggers |
| `0430_short_lived_functions.sql` | `clock_now`, `handoff_standing`, the RPCs, scoped revalidation of handoffs and roster keys, `purge_short_lived` |
| `0440_handoff_invalidation.sql` | ten deferred row constraint triggers (affected scope only) |
| `0490_short_lived_grants_policies.sql` | grants, three policies for `authenticated`, function grants, CREATE taken back from the custodians |

### What the key columns hold and who can read them

`workspace_keys.key_material` and `handoff_keys.key_material` hold the RAW 32-byte AES key, not a
wrapped key and not a reference. This is deliberate: the browser library
(`frontend/src/platform/private-workspace/keys.ts`) imports 32 raw bytes that the server releases, and
this database has no extension (no pgcrypto) and no key-management service to wrap them with. They are
protected by access, not by encryption: no table privilege for `anon`, `authenticated` or `service_role`;
RLS forced with a policy for the custodian role only; read through exactly one function each
(`release_workspace_key`, `claim_handoff`, plus the one-time `issue_workspace_key` / `issue_handoff_key`
that hand a NEW key to its creator). Keys are generated by the database from `gen_random_uuid()` (a
CSPRNG) through SHA-256 over three of them. A superuser, the migration owner and a database backup can
read the bytes; mitigation inside the database is zeroing: revoke and expiry overwrite the bytes with 32
zero bytes, the claim deletes the handoff key, purge deletes rows. A wrapping key held outside the
database is the stronger design and needs a decision (Q for the owner).

Separation: `app_key_custodian` owns `workspace_keys`, `handoff_keys` and 8 helper functions;
`app_blob_custodian` owns `handoff_content` and 4 helpers. Neither role has any privilege on the
other's table, on `handoffs` or on any schedule table; the helpers take plain values (a time, an id)
from the public RPC, which runs under the owner and asks the predicates. No function body mentions both
key and ciphertext tables (tested). No non-superuser role has SELECT on both.

### Authority

`app_private.handoff_standing(account, session, classes, at)` is the single question "does this account
hold the underlying work": the responsible supervisor, a supervisor duty in its window, supervisor
coverage in force (any class of the session), or every named class assigned or covered (instructor
coverage in force). It returns the basis kind (`class_link`, `coverage`, `supervisor_responsibility`,
`supervisor_duty`) and the known end of that access. A programmer overseeing the session has none. The
sender is tested on this, never on being signed in. It is `service_role`/owner only; clients use the RPCs.

### Workspace keys

* `issue_workspace_key(kind, session, class default null, original_at default null)` returns
  `(key_ref, material, expires_at)`. `work_id` is derived: the class id, or the session id for a
  session-level roster; stored with the account. `original_at` is the import or claim time; it may not be
  in the future nor older than 24 h for a pending-edit key; for a roster key a supplied time is ignored
  unless it is earlier than now and then can only shorten the period. Expiry is original + 8 h (roster) or
  + 24 h (pending edits) and must still be in the future. A roster key also records `not_after`, the known
  end of the caller's access (coverage end). Issuing is IDEMPOTENT while a live key exists for that
  account, kind and work, for both kinds: the same key and the same deadline come back, nothing is
  extended and nothing is replaced (a second tab, a retry, a reload). A new 8 hour period starts only
  after an explicit `revoke_workspace_keys` for that work, after the loss of authority (below) or after the
  old key's end. The library must call roster `create` only on an import or a claim, never on open.
* `release_workspace_key(kind, work_id)`: own account only, `now < least(expires_at, not_after)` on the
  server clock read AFTER the key row is locked (`clock_now()`, below), not revoked, and the caller holds the
  work LIVE (checked again at release, since expiry of a designation fires nothing). Every refusal is
  `42501 not allowed`. Release never extends anything. Expiry is enforced here, so a paused cleanup changes
  nothing.
* `revoke_workspace_keys(reason, kind default null, work_id default null)`: reasons `sign_out`,
  `authority_ended`, `coverage_ended`. With no kind it revokes the caller's ROSTER keys only: a pending
  edit key must survive sign-out so the same person can recover it within 24 h (D30). Bytes are zeroed.
* Loss of authority REVOKES the roster keys for that work permanently: the same affected-scope triggers
  as the handoffs (below) revoke and zero them (unlink or reassignment, a class or session that ends, a
  replaced or revoked designation, ended coverage, a retired link, an inactive staff record, a ban or an
  unconfirmed email). Regaining the work needs a NEW issue (a new import or handoff). Pending-edit keys are
  not touched: release is refused while authority is absent, works again for the same account if it is
  regained within the original 24 h, and sign-out keeps them. Where nothing fires (a designation that
  merely reaches its `effective_to`), the live check at release refuses at once and the row is revoked at
  the next run of `revoke_invalid_handoffs()` or `purge_short_lived()`; until then it reads as live but is
  unreadable. A key issued by a transaction that began before the loss of authority committed can survive
  until that run in the same way (it is equally unreadable).

### Handoffs

`prepare_handoff(session, class_ids, recipient)` (sender = caller) -> `(handoff_id, ref, expires_at)`;
`issue_handoff_key(handoff)` (sender, once) returns the content key to encrypt with;
`store_handoff_content(handoff, ciphertext)` (sender, once, at most 1 MiB); `claim_handoff(ref)`
(recipient) -> `(handoff_id, content_key, expires_at)`; `read_handoff_content(handoff)` (claimant, once,
before expiry, deletes what it returns); `cancel_handoff(handoff)` (sender or recipient, unclaimed).

* The reference is 64 random hex characters shown once; only its SHA-256 is stored. Every refusal
  (unknown, malformed, expired, claimed, revoked, wrong recipient, no content yet, authority gone, shift
  cancelled) is the same `42501 not allowed`.
* `expires_at = least(created + 15 min, the earlier known end of either party's access)`; a table check
  refuses more than 15 minutes (16 is rejected) and a claim stamped at or after `expires_at`.
* `claim_handoff` is one transaction: lock the handoff row (`for update`), test unclaimed, unrevoked,
  `expires_at` not reached, recipient = caller, content and key exist, the handoff's shift not cancelled, and
  `handoff_standing` for BOTH parties, all at `app_private.clock_now()` read after the row lock is held;
  then stamp the claim, delete the key (returned once)
  and write the event and audit rows. Two simultaneous claims: the second waits on the row lock and then
  finds it claimed. Defence in depth: the key row is deleted by the claim and `handoffs_no_revival`
  refuses to change `claimed_at`.
* Test clock: `app_private.clock_freeze` (one row, forced RLS, no grant to anyone but the owner, like the
  offset table) makes `clock_now()` return `clock()`, a fixed instant for the transaction, so boundary
  assertions in a long test cannot drift. Every t06 SQL test freezes it; the real-session checks never do.
* Time: `app_private.clock()` is `now()` (the start of the transaction) plus the test offset; a call that
  waited on a row lock would be judged as of before the wait. `app_private.clock_now()` (this block) is
  `clock_timestamp()` plus the same offset and is read after the lock in `claim_handoff`,
  `read_handoff_content`, `issue_handoff_key`, `store_handoff_content`, `release_workspace_key`,
  `cancel_handoff`, the revalidation and `purge_short_lived`: a claim that began before the expiry and got
  the lock after it is refused.
* Invalidation: ten DEFERRED row constraint triggers (coverage_requests status/ended_at,
  session_instructors account/active/session, staff_roles revoked, shifts and duties cancelled, sessions
  supervisor/archived, classes active/instructor, staff_identity_links retired, staff active, auth.users
  ban/confirmation) fire at commit, only when a watched column really changed (`WHEN old distinct from
  new`; an ORM update of every column does nothing). Each derives the sessions, shifts and accounts the
  change can affect and calls `revalidate_handoffs(sessions, accounts, all)`, which locks only the
  outstanding handoffs of that scope, by id, and revokes (with a reason, and with no actor on the event: a
  rule did it) those whose parties no longer hold the work or whose shift is cancelled, deleting their key
  and ciphertext; and `revalidate_roster_keys` for the roster keys. Lock order: schedule rows first (taken
  by their own functions), the handoff rows last, by id, the custodian rows after. Because the handoff
  locks come at commit, after every schedule lock of the transaction, a schedule write can never wait on a
  handoff while holding something a handoff holder needs: the deadlock of `assign_session_supervisor`
  against `cancel_duty` is gone, and a write in one centre never waits on another centre's handoff (both
  tested with two real sessions). Inside one transaction that needs the effect at once, use
  `SET CONSTRAINTS ALL IMMEDIATE`. The scope of each table is only what the comparison test
  (`t06_70_scope_compare`) showed necessary: after every authority-ending event of a 30-event list the
  full pass revokes nothing further, for handoffs and for roster keys. `staff`, `staff_identity_links`
  and `auth.users` run the FULL pass (rare events), because a duty holder's ban, unconfirmed email, retired
  link or inactive record ends the coverage of the substitute who holds the duty's work, and a narrow
  scope by account would leave the substitute's handoffs and roster keys open and usable again on
  reinstatement (tested: ban the holder, unban, the substitute stays dead). No standing predicate reads
  `staff_identity_links`, so that trigger is conservative and no test can show it necessary. The
  `auth.users` trigger is a different function that swallows any failure so that it can never fail the
  auth service's own update (the live checks and the scheduled run cover what it missed); the swallowed
  failure is recorded as one `audit_events` row (action `handoff_invalidation_failed`, outcome `failed`,
  the account id only, no error text; if that write fails too it is swallowed as well). A revoked row never goes back (`handoffs_no_revival`), so reinstatement revives
  nothing. The live checks at claim and read remain authoritative (a designation that merely expires fires
  nothing).
* Bounds: at most 5 outstanding handoffs per sender (`54000`, the sender's own count) and 10 per
  recipient (answered with the same uniform `42501 not allowed` as an ineligible recipient, so the sender
  cannot learn a colleague's count), at most 50 classes, ciphertext 1..1 MiB (RPC and table check),
  100 active workspace keys per account.
* `handoff_events` (ids only, scope `handoff_id` and `session_id`, append-only, readable only by the
  sender and the recipient of that handoff) and the audit rows `handoff_prepared`, `handoff_claimed`,
  `handoff_cancelled` hold no names, reference or payload. Events a trigger or the purge writes carry no
  actor. A denied claim raises and therefore leaves NO trace (a raising definer function rolls its writes
  back), and the uniform denial is kept; the `claim_denied` word was removed from the vocabulary.
  **The Go API must therefore log and rate-limit denied claims itself, by account** (never logging the
  reference), to see and slow guessing.
* `purge_short_lived()` (service_role): revalidates every handoff and roster key, revokes expired unclaimed handoffs ('expired') and
  drafts without content after 5 minutes, deletes keys and ciphertext of dead handoffs and any ciphertext
  past its `purge_after`, zeroes and then deletes workspace keys (1 hour after their end), and deletes handoff
  rows 24 hours after the earlier of expiry, claim and revocation. It is independent of claims and every
  read re-checks expiry, so correctness never depends on it running.

Tests: `t06_10_catalog` .. `t06_60_review_fixes` (run by the standard runner), `t06_negative_controls.sh`
(66 controls, each making a named assertion fail), `t06_concurrency.sh` (real sessions with the lock-queue
method: 50 simultaneous claims at minute 14; a claim against each of four revocations in both orders;
the deadlock probe in both orders; an unrelated centre's write; purge against a claim; expiry judged
after the lock for five functions). Fixture: `tests/schema/fixtures/shortlived_world.sql` on top of
`schedule_world.sql`.

### What the Go API and the frontend wiring must do

* NEVER connect as the migration owner: it is a member of both custodian roles and so can read keys and
  ciphertext together. Connect as `service_role` / `authenticated` through the usual path.
* Schedule `purge_short_lived()` and `revoke_invalid_handoffs()` EVERY MINUTE (correctness does not
  depend on it, but designation expiry and abandoned drafts are cleaned only by them).
* The deferred triggers fire at COMMIT of a schedule write: a commit can fail with `55P03` (lock timeout)
  or `40P01` (deadlock victim) when a handoff row it must revoke is locked, and then the whole schedule
  write rolls back. The Go API sets a `lock_timeout` (for example 2 s) on schedule writes, keeps handoff
  transactions short (one RPC each), and retries `40P01` and `55P03` at commit.
* A migration that updates a watched column and then runs DDL (ALTER, TRUNCATE, ...) on the same table in
  the same file must `SET CONSTRAINTS ALL IMMEDIATE;` first: the pending trigger events otherwise make
  the DDL fail with `55006 cannot ALTER TABLE ... because it has pending trigger events` (reproduced).
* One fresh transaction per RPC call (the handoff lock is held to commit), and retry once on `40P01` and
  `40001`.
* Never log the reference, key material or content, and keep them out of `pg_stat_statements` and the
  server log by passing them as bind parameters (and keep statement and parameter logging off for this
  connection).
* Log and rate-limit denied claims by account; the database leaves no trace of them (see above).
* Roster `create` must be called only on an import or a claim (the key is idempotent while it lives and a
  new period starts only after sign-out, loss of authority or expiry). A handoff `create` maps to
  `prepare_handoff` then `issue_handoff_key`; `release` maps to `claim_handoff(ref)`, so the wiring must
  carry the reference to the recipient. No server-side epoch is needed.
* Residual: the owner role, a superuser, backups, WAL and unvacuumed tuples hold raw keys (zeroed rows
  leave earlier tuple versions until vacuum). Wrapping the key with a key held outside the database is the
  stronger design: an open decision for the owner.

Deviations from `docs/swimming-rebuild/schema-contract.md` (section "Block M5-6"):

1. The public RPCs are owned by the migration owner and call tiny custodian-owned helpers in `app_private`
   (the contract says the public RPCs themselves are owned by the custodians). Reason: the custodians
   need not be given EXECUTE on the schedule predicates and no privilege on `handoffs`.
2. `issue_workspace_key(kind, session, class, original_at)` returns the key bytes with its reference and
   expiry; `release_workspace_key(kind, work_id)` is keyed by kind and work (the library has no key id);
   `revoke_workspace_keys(reason, kind, work_id)` takes a kind. `work_id` is a class or session uuid.
3. `workspace_keys` has `class_id` and no `coverage_request_id`; `not_after` is filled from the known end
   of access.
4. `issue_handoff_key` (server-issued key) replaces the contract's `store_handoff_key` (client-supplied
   key), to match the library's `KeyProvider.create`. `handoff_keys` has `issued_at`, not `released_at`.
5. `handoffs`: `kind` allows only `names`; `result_grant_id`, `claim_secret_hash` and `device_package` are
   NOT built (they depend on `result_grants` of block 0300); `shift_id`, `key_issued_at`,
   `content_stored_at` were added; revoke reasons `cancelled_by_recipient`, `draft_cleared`, `expired`
   were added.
6. Ciphertext bound is 1 MiB, not the contract's 10 MiB.
7. Extra invalidation triggers: sessions, classes, staff_identity_links, staff, auth.users; they are
   deferred constraint triggers (see above), and roster keys are also revoked by them.
8. `revoke_invalid_handoffs()` (service_role) exposes `revalidate_handoffs`.

Unverified here: that the hosted owner may create a trigger on `auth.users` and `ALTER ... OWNER` to the
custodian roles (a temporary `grant create` is used and taken back); that GoTrue changes `banned_until`
through an UPDATE the trigger sees.

Changed in the review round (before merge, so the files were edited in place rather than added as new
migrations): invalidation became scoped and deferred, expiry reads `clock_now()` after the lock, roster
issue is idempotent, loss of authority revokes roster keys, trigger-written events have no actor, and
events are readable by both parties of the handoff.

Final round: the full pass for `staff`, `staff_identity_links` and `auth.users`; scope components that no
test could show necessary were removed (the coverage and designation session lookups, the shift ids, the
account lookups of duties and roster lines); `t06_70_scope_compare`; a test freeze for `clock_now()`; the
audit row of a swallowed `auth.users` failure; `t06_concurrency.sh` section 6.

## Swimming curriculum seed (0500)

`0500_seed_swimming_curriculum.sql` seeds `public.curriculum_versions` and `public.curriculum_skills` for program `'swimming'` (`00000000-0000-0000-0000-000000005001`) directly from the frozen catalog rows in `public.result_curriculum` (`0301_result_curriculum.sql`), preserving exact versions (`templates-b50c7f987e101b7e` and `reportcards-1235f5a7e24f`), levels, `skill_id`s and `criteria` row-for-row without modifying `0301`.

### Curriculum and enrolment separation

* `public.curriculum_versions` and `public.curriculum_skills` are the website/content curriculum tables and agree row-for-row with `public.result_curriculum` (tablet frozen catalog).
* `public.result_enrollments` and `public.result_aliases` remain intentionally separate from `public.enrolments` and `public.enrolment_aliases`: `enrolment_aliases` stores Go-computed keyed HMAC-SHA256 values (never stored unkeyed or readable directly), whereas `result_aliases` preserves the read-only tablet sync contract's unsalted SHA-256 `match_key`.

## Policy seal and cross-scope deny matrix (0900)

`0900_policy_seal.sql` seals the schema at the end of the migration chain:

* `app_private.matrix_manifest(table_name, block, has_select_policy, note)` lists all 73 `public` tables across blocks `0001–0500` with RLS enabled and forced and all privileges revoked from `public, anon, authenticated, service_role`.
* Four owner-only `SECURITY INVOKER` audit functions (`set search_path = ''`, execute revoked from `public, anon, authenticated, service_role`):
  * `app_private.policy_audit()`: flags tables in `public`/`app_private` without forced RLS, policies open to `public`/`anon`, permissive `using (true)` / `with check (true)` policies for non-service roles (outside the seven static reference-data `SELECT` policies), `anon`/`PUBLIC` table or column grants, and any mismatch between `pg_class` and `app_private.matrix_manifest`.
  * `app_private.grants_audit()`: compares all `public` and `app_private` table, view, column, schema and function privileges for `PUBLIC`, `anon`, `authenticated`, `service_role`, `app_key_custodian` and `app_blob_custodian` against the sealed contract allow-list, including verifying `anon`/`PUBLIC` hold zero privileges, `app_key_custodian` has zero access on `handoff_content`, and `app_blob_custodian` has zero access on `workspace_keys`/`handoff_keys`.
  * `app_private.definer_exposure_audit()`: flags any `SECURITY DEFINER` function in `public`/`app_private` executable by `anon` or `PUBLIC`, or missing `search_path = ''` in `proconfig`.
  * `app_private.migration_order_check()`: verifies ascending migration order, valid 64-hex SHA-256 checksums in `app_private.schema_migrations`, presence of all 43 migration versions through `0900`, `app_private.clock_offset.offset_seconds = 0`, and `app_private.clock_freeze.frozen = false`.
* The migration role revokes default grants for tables, sequences and functions in `public` and `app_private` from `public, anon, authenticated, service_role`. PostgreSQL gives `PUBLIC` global function execution by default, so the migration also revokes default function execution for those roles across this database. Future migrations must explicitly grant access to new functions. Disposable tests grant access separately in helper schemas.

Tests: `backend/tests/schema/fixtures/personas.sql` (all 10 personas plus `camp_group_leader` D14 fixture), `t07_10_policy_seal.sql`, `t07_20_deny_matrix.sql` (table-driven cross-scope matrix over 100% of `matrix_manifest`), and `t07_negative_controls.sh` (14 controls including an interrupted migration rollback).
