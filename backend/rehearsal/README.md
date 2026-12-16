# Identity-only cutover rehearsal (M5-8)

A local, synthetic, repeatable rehearsal of the transition rule (D11): the new system starts
**empty except for accounts and verified staff identity links**. No roles beyond Instructor, no
Teams, assignments, shares, sessions, rosters, results or reports are carried over.

```
bash scripts/identity-rehearsal.sh                  # everything, including the negative controls
bash scripts/identity-rehearsal.sh --skip-controls  # without the controls
```

Needs `initdb`, `pg_ctl`, `psql`, `pg_dump`, `python3` (standard library only), `pkill`. Takes a few
seconds. Exit status is 0 only if every check passed and every negative control was caught.

## Safety

* Two PostgreSQL instances started by the script itself: `initdb` in `/tmp/identity-rehearsal.XXXXXX`,
  trust auth, `listen_addresses=''` (no TCP listener at all), unix socket inside that directory,
  ports 55471 (old) and 55472 (new) only name the socket files. Port 5432 and every existing
  database are never touched; all `PG*` environment variables are dropped; every connection names its
  host (a socket directory) and port explicitly.
* One `trap` stops both servers and deletes the directory on every exit path (success, failure,
  Ctrl-C, SIGTERM).
* The new schema is built **only** through `scripts/db-build.sh` (explicit host, port not 5432,
  database name with the `swimtest_` prefix, `--with-auth-stub`).
* Synthetic data only: invented names, `@example.test` addresses, no secrets, no local paths.

## What it builds

1. **Old database** (`swimtest_old`): `backend/tests/schema/fixtures/legacy_00_auth_stub.sql` (roles
   and an `auth` stub, a superset of `rls_bootstrap.sql`), then the legacy `archive/backend/supabase_*.sql`
   files in the order of `scripts/instructor-qa.sh` / `scripts/test-rls.sh` (tables, RLS, RPCs,
   instructor, lesson plans, session instructors, results, recovery, roster print), then
   `legacy_10_accounts.sql` (12 accounts and legacy profiles) and `legacy_20_work.sql` (a Team with
   members and an invite, three sessions, shares, rosters, notes, reports, report cards, schematics,
   session-instructor links, results rows, a recovery grant; every legacy text carries `LEGACY-`).
2. **New databases**: `swimtest_new_a` (uninterrupted path) and `swimtest_new_b` (abrupt stop, real
   `kill -9`, rerun) built by `db-build.sh`, then loaded with the very same `auth.users` rows as the
   old database.
   *Unverified equivalence:* in production the accounts stay in place in the same Auth project (auth
   users are not copied). Loading the same rows into the new instance's stub models "the new schema
   sees the same accounts". It is a model, not proof of how the hosted `auth.users` behaves. The rows
   are loaded with `session_replication_role = replica` so the signup trigger does not fire: in
   production these accounts exist before the new schema (and its trigger) does.

| Account | Case |
| --- | --- |
| 01 Casey Marlow | former programmer (`full_time`), owns a Team with members, three sessions |
| 02 / 03 Alex Chen | two employees with the same display name (S-002, S-003) |
| 04 Priya Nair | email changed in auth since the old profile (`priya.nair@` -> `priya.nair.new@`) |
| 05 Dana Okafor | disabled (banned) |
| 06 Lee Whitford | unconfirmed |
| 07 Robin Tessier | three session-instructor links, results rows |
| 08 Morgan Ellis | in old auth, **absent from the links file**; name and email match the S-008 row |
| 09 Sam Idowu | shares, a Team invite |
| 10 Kit Navarro, 11 Pat Rowe | conflict cases (follow-up file, subject mismatch) |
| 12 Ada Kerr | in old auth, absent from the links file |
| ghost `...0099` | S-008's account in the links file: it does not exist anywhere |

## Input contract (Q3)

`backend/rehearsal/fixtures/links.csv` (and `links_followup.csv`, `links_duplicates.csv`): CSV with the
exact header `staff_ref,display_name,employment_status,provider,subject,account_id,verified_at`.

* `staff_ref` 1-64 characters; `display_name` 1-100 characters; `employment_status` `full_time` or
  `part_time`; `provider` `[a-z_]{2,30}` (`supabase_auth`); `subject` 1-200 characters, for
  `supabase_auth` it must equal the account id; `account_id` a UUID; `verified_at` ISO 8601 **with** a
  time zone.
* Rows failing validation are rejected by the driver, counted (`rejected_invalid`, by line number only,
  never by content) and never sent. Links are matched **by stable id only** (provider + subject =
  account id). The driver never reads names or emails and never reads the old database. No other
  source of links exists (D11): not old tables, not names, not emails.

## The driver: `backend/rehearsal/identity_import.py`

Calls `begin_identity_import(digest)`, `import_staff_link(...)` per row, `finish_identity_import(...)`
as `service_role` (`SET ROLE`; it refuses to start unless `current_user` is a non-superuser
`service_role`, so the schema's own grants decide). The digest is the SHA-256 of the input bytes.
The state file is only a progress note: `begin_identity_import` resumes the open run of the same digest
and refuses another digest while a run is open (`--abandon-running` abandons it first, audited). After
the rows it runs `import_account_baselines` in batches, and only then `finish_identity_import`. Rows
already linked answer `unchanged`, held rows answer with their open hold's reason without a second hold
row. `--stop-after N` exits with 75 after N rows without closing the run (a
simulated kill); `--row-delay S` lets a test land a real `kill -9` mid-run. `--negative-control-variant
email-match` exists only for negative control C1 and is never used by default.

## Flow

A: import, follow-up file (conflicts), replay x2. B: `--stop-after 4` (exit 75), a run killed with
`kill -9` after three rows of the resumed run, a different input refused, the state file deleted, rerun to completion (resuming the same run), follow-up file, replay x2. Then the
assertions, a probe, the old-side pause/switch-back, and the negative controls.

## Assertions (every line is labelled `PASS`, `FAIL`, `SKIPPED (table not built yet)` or `FINDING`)

| Group | What it proves |
| --- | --- |
| replay | no database error in any run; summary counts identical on both replays (A, B); canonical state after import, replay 1, replay 2 identical (nothing changes); first-run `applied` equals replay `unchanged`; the follow-up file's conflicts are held the same way every time |
| convergence | the canonical dump (profiles, roles, staff, links, holds, audit counts, row counts of every table; no timestamps or generated ids) after abrupt stop + kill -9 + rerun equals the uninterrupted path; replay counts equal; the kill really landed mid-run (state file); no run is left `running`; every run carries an input digest |
| roles | `service_role` holds no write privilege on any identity table and cannot insert a staff row directly; authenticated and anon cannot run the importer |
| identity | name/email-only candidate (account 08) is NOT linked and has no staff row; the nonexistent account is held `account_missing`; the same-name pair is linked each to its own record by id; the email-changed account keeps its link; the former programmer is linked and has exactly the Instructor role, no `staff_roles`, no management scope, no Team, no designation; disabled -> `account_disabled`; unconfirmed -> `account_unconfirmed`; subject != account id -> `subject_conflict`; staff_ref taken -> `staff_conflict`; account already linked -> `subject_conflict`; first valid links survive the conflicting file; six staff records and six links in total; malformed rows rejected before the database |
| inherited nothing | `account_roles` only Instructor (`source import`), one per linked account, none revoked; central admin setup untouched; zero rows in `teams`, `team_centres`, `team_members`, `team_invites`, `staff_roles`, `management_scopes`, `supervisor_designations`, `staff_regular_lists`, `password_recovery_grants`; zero rows in every table outside the foundation set; the named tables of later blocks (sessions, classes, session_instructors, shifts, meetings, duties, coverage, schematics, request_assignments, lesson_plans, enrolments, roster tables, print tables, session_notes, result_*, report_*, workspace_keys, handoff_*) are checked with `to_regclass` and zero rows when they exist |
| audit | no synthetic name, email or legacy text in any audit row; no scope payload, no actor; one `staff_created` and one `staff_linked` per applied row, one `staff_link_held` per hold, none added by replays |
| privacy | every text/json column of every table in `public`, `app_private` and `auth` is scanned for all names, emails and `LEGACY-` text; found only in `staff.display_name`, `profiles.email`, `auth.users.email` (listed in an `INFO` line); the scan must find the markers there (it is not blind); rejected rows left no trace |
| old database | reads work while paused; writes refused while paused for a superuser (insert, update, delete, truncate), `authenticated` as the Team owner, `service_role`, and a `SECURITY DEFINER` function (`accept_team_invite`); new work accepted in the new system meanwhile; after switch-back no pause object remains and the same writes are accepted (rolled back); `pg_dump` before == after, byte for byte (the random `\restrict` token lines pg_dump 17+ writes are dropped); the new work is still in the new database and absent from the old one |

`SKIPPED` lines (the later-block tables not yet built: currently 44) are counted separately and are
never a pass; when a later block lands the same line turns into a real zero-rows check.

There are no open findings: the baseline gap and the replay flip of duplicate rows found by the first
version of this rehearsal are fixed in the schema and are real assertions now (every account has a
profile and exactly one Instructor role; the duplicate-row file gives one hold and one audit row across a
run and two replays; the killed run is resumed from the input digest after the state file is deleted, and a
different input is refused while it is open).

## Negative controls (run by the script; weakened variants are temp copies or flags, never default)

| Control | Variant | Must fail |
| --- | --- | --- |
| C1 | driver resolves the account by email derived from the display name | name/email-only, same-name pair, email change |
| C2 | temp copy of migration 0010 without the confirmed-account branch, built with `db-build.sh --migrations-dir` | unconfirmed account |
| C3 | temp copy of 0010 that re-inserts instead of answering `unchanged` | replay checks |
| C4 | the pause step is not applied | every "write refused while paused" check |
| C5 | the baseline step creates nothing | the baseline assertion |
| C6 | the conflict reason depends on the run again | the duplicate-row replay assertion |

Each patch must apply exactly once or the script stops (an ineffective control is an error). After
the controls the script checks the committed migrations are unchanged and that the old database is
still byte-for-byte identical.

## Pause writes and switch back (old database; own SQL, no legacy file edited)

* `sql/old_pause_writes.sql`: creates schema `rehearsal_pause` and a statement-level
  `BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE` trigger on every ordinary table of `public`, raising
  `55000 legacy database is paused for cutover`. It stops every role, including `SECURITY DEFINER`
  functions (a plain `REVOKE` would not). Reads are unaffected. The owner or a superuser can still
  disable triggers or use `session_replication_role = replica`; these are not API roles' tools.
* `sql/old_switch_back.sql`: drops exactly those triggers and the schema.

Procedure (what the script rehearses): 1. take a dump of the old database; 2. pause; 3. confirm writes
are refused and reads work; 4. the new system runs (here: a central admin and a new staff record);
5. to go back, apply the switch-back; 6. confirm writes are accepted and the dump is identical to
step 1.

**What switch-back cannot do:** anything created in the new system (staff, appointments, sessions,
rosters, results, shares) is not carried back; the old system never learns of it and it must be
re-entered by hand. Auth users stay one set in both systems, so a password change or ban made while
the new system was live applies to both. A cutover decision is therefore a one-way door once new work
exists.

## Not done (needs the Go service; deferred to M7)

Old browser data, old sessions and recovery links rejected by the new service; old tablet grants and
queued uploads rejected by the new service; stale tab, shared browser with legacy roster data, a
disconnected tablet returning under another instructor.

## Unverified

Real data volumes (12 accounts here); real provider ids (only `supabase_auth` where subject = account
id); real `auth.users` semantics on the hosted project (accounts stay in place; the same rows are only
loaded into a stub here); hosted roles (the stub creates `anon`, `authenticated`, `service_role`,
`authenticator`); the timing and locking of a real cutover (the pause here is a trigger on a local
database; a hosted pause needs its own mechanism, for example stopping the old API or a maintenance
mode); cross-run conflicts beyond the two in the follow-up file; the `staff_has_appointments` hold
(the new database starts with no appointments); who verifies real links and where staff records come
from.
