# Schema contract for the new Swimming schema (Milestone 5, task M5-0)

Status: frozen contract for review. Written against the repository at the commit that this file's branch starts from. It contains names, keys, rules and ownership only. It does not contain migration code; the five database workers (M5-1, M5-3, M5-4, M5-5, M5-6) write the real files from it. Where the source documents leave something undefined, the section "Undefined points and the conservative choice made" lists the choice and the reason. Citations use `file:line`; `DEC` = `docs/architecture/decisions.md`, `DB` = `database.md`, `AUTH` = `authentication.md`, `PRIV` = `privacy.md`, `STAFF` = `staffing.md`, `BE` = `backend.md`, `DEL` = `delivery.md`, `FE` = `frontend.md`, `H` = `handoff.md`, `WL` = `docs/swimming-rebuild/work-log.md` (all architecture files under `docs/architecture/`). Decision IDs D1 to D34 refer to `DEC`. Companion document: `docs/swimming-rebuild/interface-disposition.md`.

All examples are synthetic: `example.test` emails, 555-01xx phones, zero-padded fixed UUIDs.

## 1. Scope, environment and rules that bind every migration

**Where the new schema lives (Q1, accepted).** A separate local PostgreSQL database (not the old one), objects in schema `public`, helper objects in schema `app_private`, plus the `auth` stub of section 2. Old and new never share a database and no old binary is pointed at the new one (H:171). There is no expand/contract, no dual-write and no copy of old rows: only account identity and verified staff links are carried (D11, DB:5-24). Hosted placement (new project or schema) is a rollout decision and is not verified here.

**One ordered history (D19, DB:22).** Files are `backend/migrations/NNNN_name.sql`, applied in ascending order by `scripts/db-build.sh` (M5-1), which records each file in `app_private.schema_migrations`. A clean database is built in one command; an upgrade test applies the first K files, inserts synthetic rows and applies the rest. Old SQL under `archive/backend/supabase_*.sql` is never edited. Files are idempotent only where stated; the default is "run once, in order, in one transaction".

**Number blocks (coordinator decision).** Each block belongs to one worker; no two workers write the same file or the same number.

| Block | Numbers | Owner task | Owns |
| --- | --- | --- | --- |
| Foundation and identity | 0001-0099 | M5-1 | schemas, domains, reference data, accounts, staff, links, appointments, audit, Teams, recovery grants, helpers, identity RPCs, the policies and grants for these tables |
| Schedule, shifts, duties, coverage | 0100-0199 | M5-3 | sessions through lesson plans, `can_open` family, coverage RPCs, policies and grants for these tables |
| Content, reports, counts, enrolments | 0200-0299 | M5-4 | curriculum, forms, templates, submissions, counts, enrolment IDs, edits, notes, policies and grants for these tables |
| Results and tablet | 0300-0399 | M5-5 | `result_*` tables and RPCs, grant checks, grant-revocation triggers |
| Short-lived data | 0400-0499 | M5-6 | custodian roles, workspace keys, handoffs, purge, handoff invalidation triggers |
| Policy seal | 0900-0999 | integration (M5-7 with the coordinator) | audit functions, default-privilege revocation, matrix manifest |

Rules for the blocks:

1. A block may create a trigger on a table owned by an earlier block, but the trigger function and the trigger belong to the creating block and its name carries a block prefix in the migration file only (the object name is the one in this contract). M5-5 attaches `revoke_grants_for_link` to `session_instructors` and `coverage_requests`. M5-6 attaches `invalidate_handoffs` to `coverage_requests`, `session_instructors`, `staff_roles`, `shifts` and `duties`.
2. A block never alters a table that another block created (no `alter table` on foreign tables, except adding its own trigger or its own policy-free index named in this contract). Columns that a later block needs from an earlier table are already in this contract.
3. Every table in a block is created with row level security enabled in the same migration that creates it; policies and grants for it are written by the same block (suggested file numbers below). The policy seal block only audits and revokes.
4. Foreign keys point only to the same or an earlier block (checked, section 4). No cycle exists (proof, section 4).
5. Table owner is the migration role; `SECURITY DEFINER` functions use `set search_path = ''` and schema-qualified names, as `archive/backend/supabase_rls_reset.sql` does.

Suggested file split inside each block (the owner may merge or split; numbers stay inside the block):

| Block | Suggested files |
| --- | --- |
| M5-1 | 0001 foundation (schemas, extension, domains, `app_meta`, `app_private.schema_migrations`, `app_private.clock_offset`, `clock()`); 0002 reference data and seeds; 0003 accounts (`profiles`, `account_roles`, signup trigger); 0004 staff and links; 0005 appointments (`staff_roles`, `management_scopes`, `supervisor_designations`, `admin_setup`); 0006 audit; 0007 Teams; 0008 recovery grants; 0009 helper predicates; 0010 identity, appointment, Team RPCs; 0011 identity import functions; 0020 grants and policies |
| M5-3 | 0100 sessions, session instructors, classes; 0101 shifts, meetings, duties; 0102 coverage tables; 0103 schematics, request assignments, lesson plans; 0110 predicates; 0120 schedule RPCs; 0130 coverage RPCs and views; 0150 grants and policies |
| M5-4 | 0200 curriculum and forms; 0210 templates and submissions; 0220 counts; 0230 enrolments, aliases, groups, edits, print tables; 0240 notes; 0250 RPCs; 0290 grants and policies |
| M5-5 | 0300 result tables; 0310 functions; 0320 revocation triggers; 0390 grants and policies |
| M5-6 | 0400 custodian roles; 0410 workspace keys; 0420 handoff tables; 0430 functions; 0440 triggers; 0490 grants and policies |

### 1.1 Naming and type conventions

- Identifiers are `snake_case`, singular column names, plural table names. Account references are named `<role>_account_id` and point to `public.profiles(id)`. Staff references are `<role>_staff_id`. No column is named `user_id` except in the unchanged `password_recovery_grants`.
- Primary keys are `id uuid not null default gen_random_uuid()` unless a table says otherwise (composite natural keys, session-scoped keys, singleton). Client-generated IDs are accepted only for `custom_roster_groups.id` and operation IDs.
- Every instant is `timestamptz`. Dates that mean a local calendar day (`start_date`, `lesson_date`) are `date` interpreted in the centre's `time_zone`. Times of day are `time` (local). Nothing stores a local timestamp without zone. Coverage and handoff windows use absolute instants (D25).
- Spelling: new table and column names use British `enrolment`; JSON field names in the tablet contract keep `enrollmentId`/`enrollment_id` (frozen by `docs/results-sync-contract.md`).
- Text domains: `public.label_text` (max 200 characters), `public.note_text` (max 2000), `public.sha256_hex` (64 lowercase hex). JSON columns have explicit size bounds in their definition. Every free-text column is bounded (replaces WL:152 "no limits").
- Revision columns are `integer not null default 1`, bumped by the RPC that changes the row; RPCs that take `p_expected_revision` refuse stale values.
- Soft delete policy: accounts are disabled (`auth.users.banned_until`), never deleted. Sessions are archived (`archived_at`), duties and shifts are cancelled (`cancelled_at`), links and appointments are retired or revoked (`retired_at`, `revoked_at`), schedule entries are deactivated (`active=false`). Hard `DELETE` is allowed only for: Team memberships and pending invitations, custom group members, draft rows, level edits, and the short-lived data of section 9. Foreign keys that carry history are `on delete restrict`; pure children use `cascade`; optional authorship uses `set null`.
- Row policies use `(select auth.uid())` form and call `app_private` predicates, as `archive/backend/supabase_rls_reset.sql` does.
- Tenancy keys are `program_id`, `centre_id`, `family_id`, `session_id`, `class_id`, and the account.

## 2. Roles, schemas and the `auth` stub surface the tests rely on


- **`anon`**: Provided by Supabase/bootstrap. No privilege on any public table and no EXECUTE on any function in public or app_private (sign-up goes through the auth provider, not this schema).
- **`authenticated`**: Provided. SELECT/INSERT/UPDATE/DELETE only where a table section says so, always under RLS. EXECUTE on listed RPCs. USAGE on schema app_private (needed by policies; the schema is not exposed to the REST layer).
- **`service_role`**: Provided; BYPASSRLS in Supabase, so the contract grants it nothing by default: SELECT on profiles, staff, account_roles, staff_roles and reference tables; EXECUTE on the functions marked service_role. No table privilege on workspace_keys, handoff_keys, handoff_content, enrolment_aliases.
- **`app_key_custodian`**: NOLOGIN, NOBYPASSRLS. Created by M5-6. Owns workspace_keys, handoff_keys and the functions that read them. No privilege on handoff_content.
- **`app_blob_custodian`**: NOLOGIN, NOBYPASSRLS. Created by M5-6. Owns handoff_content and its two functions. No privilege on keys.
- **`owner (postgres)`**: Runs migrations; owns everything else; never used by the API.

Schemas: `public` (tables and RPCs), `app_private` (predicates, audit writer, ledger; `usage` granted to `authenticated` and `service_role` because policies call into it; never exposed as an API schema, Q16), `auth` (stub, never created by a migration).

The stub (M5-1 `backend/tests/schema/bootstrap_auth.sql`, extending `backend/tests/rls/rls_bootstrap.sql:1-17`) must provide exactly this surface; migrations and tests rely on nothing more:

| Object | Definition |
| --- | --- |
| roles | `anon`, `authenticated` (nologin), `service_role` (nologin, bypassrls) |
| `auth.users` | `id uuid primary key`, `email text`, `email_confirmed_at timestamptz`, `raw_user_meta_data jsonb not null default '{}'`, `banned_until timestamptz`, `created_at timestamptz not null default now()` |
| `auth.uid()` | `sub` claim of GUC `request.jwt.claims`, as uuid |
| `auth.role()` | `role` claim of the same GUC |
| grants | `usage` on `auth` and `public` to the three roles |

Tests act as a persona with `set local role authenticated; set local "request.jwt.claims" = '{"sub":"<uuid>","role":"authenticated"}'`, and move time only through `app_private.clock_offset` (superuser). The two triggers on `auth.users` are created by migration 0003 and work on the stub because it is a real table. Real GoTrue behaviour, hooks and the hosted `auth.users` trigger permission are unverified.

## 3. Policy vocabulary and personas

Every access statement below uses these terms. They map one to one to `app_private` predicates (section 8).

| Term | Meaning | Predicate |
| --- | --- | --- |
| anon | no session | no grants at all |
| SELF | `auth.uid()` equals the row's account | - |
| usable / confirmed | account exists, not disabled / email confirmed (Q4) | `account_usable`, `account_confirmed` |
| LINKED(class) | usable and confirmed account that is the active `session_instructors.account_id` of the class's schedule entry; no Team, no staff link | `class_assigned` |
| COVERING(meeting) | accepted, un-ended coverage inside its access window, for that meeting | `meeting_covered` |
| OPEN(class) | LINKED or COVERING | `can_open_class` |
| RESPONSIBLE(session) | holder of the session's active supervisor designation or the confirmed CSV owner of that session | `session_responsible` |
| SUPERVISOR-OPEN(session) | RESPONSIBLE, or assigned/covered supervisor duty inside its window | `can_open_supervisor` |
| OVERSEER(program, centre) | active programmer role with a management scope on one row matching program and centre (or the centre's family) | `manages` |
| ADMIN | account with the `central_admin` role | `is_central_admin` |
| service_role | the Go server's privileged client; granted only what a table says | - |

Persona summary (what each can do through the database; names of participants are never in the database, so "roster" means enrolment IDs, marks, counts, edits):

| Capability | anon | New Instructor (no link) | Linked instructor | Supervisor (designated, responsible) | Programmer (scope) | Central admin | Substitute (accepted, in window) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Own profile, Teams, personal tools | no | yes | yes | yes | yes | yes | yes |
| Staff directory | no | no | no | no | part-time search in own program, max 25 | create staff, link accounts | no |
| Open a class | no | no | linked classes only | classes of own sessions | schedules and totals only | no | covered meetings only |
| Supervisor tools of a session | no | no | no | own sessions and assigned/covered shifts | oversight (schedule, totals, coverage history) | no | only when covering the supervisor duty |
| Create a session | no | no | no | yes (bound to that session only) | yes | no | no |
| Link or unlink an instructor | no | no | no | own sessions | overseen sessions | no | no |
| Offer coverage | no | for a duty they hold | for own duty | for own duty | manager offer to a named substitute | no | no |
| Accept coverage | no | only if named | only if named | only if named | only if named | no | n/a |
| Appoint programmer | no | no | no | no | no | yes | no |
| Designate supervisor | no | no | no | no | yes (needs active scope) | no | no |
| Revoke designation | no | no | no | no | only the appointing one while responsible | yes | no |
| Publish report template | no | no | no | no | only with scope over the template's full scope | no | no |
| Prepare/claim a handoff | no | no | as named party, on assigned classes | as named party | no (no names there) | no | as named party, covered classes |

## 4. Dependency-ordered build list and the skeleton proof

The list is the order in which the skeleton was created in a scratch PostgreSQL; level is the longest FK chain below the table (0 = no FK to another new table). The full list was built in exactly this order with `ON_ERROR_STOP`, so no table references one created later.


| # | Table | Block | Level | FK parents |
| --- | --- | --- | --- | --- |
| 1 | `public.app_meta` | M5-1 | 0 | - |
| 2 | `public.roles` | M5-1 | 0 | - |
| 3 | `public.programs` | M5-1 | 0 | - |
| 4 | `public.program_roles` | M5-1 | 1 | `programs`, `roles` |
| 5 | `public.centres` | M5-1 | 0 | - |
| 6 | `public.centre_pools` | M5-1 | 1 | `centres` |
| 7 | `public.families` | M5-1 | 0 | - |
| 8 | `public.family_centres` | M5-1 | 1 | `centres`, `families` |
| 9 | `public.profiles` | M5-1 | 0 | - |
| 10 | `public.account_roles` | M5-1 | 1 | `profiles`, `roles` |
| 11 | `public.identity_import_runs` | M5-1 | 0 | - |
| 12 | `public.staff` | M5-1 | 0 | - |
| 13 | `public.staff_identity_links` | M5-1 | 1 | `identity_import_runs`, `profiles`, `staff` |
| 14 | `public.staff_identity_link_holds` | M5-1 | 1 | `identity_import_runs`, `profiles` |
| 15 | `public.staff_regular_lists` | M5-1 | 1 | `centres`, `families`, `staff` |
| 16 | `public.staff_roles` | M5-1 | 2 | `profiles`, `program_roles`, `staff` |
| 17 | `public.management_scopes` | M5-1 | 3 | `centres`, `families`, `profiles`, `staff_roles` |
| 18 | `public.supervisor_designations` | M5-1 | 4 | `management_scopes`, `profiles`, `staff`, `staff_roles` |
| 19 | `public.admin_setup` | M5-1 | 1 | `profiles` |
| 20 | `public.audit_events` | M5-1 | 0 | - |
| 21 | `public.teams` | M5-1 | 1 | `profiles`, `programs` |
| 22 | `public.team_centres` | M5-1 | 2 | `centres`, `teams` |
| 23 | `public.team_members` | M5-1 | 2 | `profiles`, `teams` |
| 24 | `public.team_invites` | M5-1 | 2 | `profiles`, `teams` |
| 25 | `public.password_recovery_grants` | M5-1 | 0 | - |
| 26 | `app_private.schema_migrations` | M5-1 | 0 | - |
| 27 | `app_private.clock_offset` | M5-1 | 0 | - |
| 28 | `public.sessions` | M5-3 | 5 | `centres`, `profiles`, `programs`, `supervisor_designations`, `teams` |
| 29 | `public.session_instructors` | M5-3 | 6 | `profiles`, `sessions` |
| 30 | `public.classes` | M5-3 | 7 | `centre_pools`, `session_instructors`, `sessions` |
| 31 | `public.shifts` | M5-3 | 1 | `centres`, `profiles`, `programs` |
| 32 | `public.meetings` | M5-3 | 8 | `classes`, `shifts` |
| 33 | `public.duties` | M5-3 | 7 | `profiles`, `roles`, `session_instructors`, `shifts`, `supervisor_designations` |
| 34 | `public.coverage_requests` | M5-3 | 8 | `duties`, `profiles` |
| 35 | `public.coverage_meetings` | M5-3 | 9 | `coverage_requests`, `meetings` |
| 36 | `public.coverage_events` | M5-3 | 9 | `coverage_requests` |
| 37 | `public.schematics` | M5-3 | 6 | `profiles`, `sessions` |
| 38 | `public.request_assignments` | M5-3 | 1 | `centres`, `profiles`, `programs` |
| 39 | `public.lesson_plans` | M5-3 | 8 | `classes`, `profiles` |
| 40 | `public.curriculum_versions` | M5-4 | 1 | `programs` |
| 41 | `public.curriculum_skills` | M5-4 | 2 | `curriculum_versions` |
| 42 | `public.report_card_forms` | M5-4 | 2 | `curriculum_versions`, `programs` |
| 43 | `public.report_card_form_maps` | M5-4 | 3 | `report_card_forms` |
| 44 | `public.report_templates` | M5-4 | 1 | `centres`, `families`, `profiles`, `programs` |
| 45 | `public.report_template_drafts` | M5-4 | 2 | `profiles`, `report_templates` |
| 46 | `public.report_template_versions` | M5-4 | 2 | `profiles`, `report_templates` |
| 47 | `public.report_submissions` | M5-4 | 6 | `profiles`, `report_template_versions`, `sessions` |
| 48 | `public.report_card_count_sets` | M5-4 | 6 | `profiles`, `sessions` |
| 49 | `public.report_card_counts` | M5-4 | 7 | `profiles`, `report_card_count_sets`, `session_instructors` |
| 50 | `public.enrolments` | M5-4 | 8 | `classes`, `profiles` |
| 51 | `public.enrolment_aliases` | M5-4 | 9 | `enrolments` |
| 52 | `public.custom_roster_groups` | M5-4 | 7 | `profiles`, `session_instructors`, `sessions` |
| 53 | `public.custom_roster_group_classes` | M5-4 | 8 | `classes`, `custom_roster_groups` |
| 54 | `public.custom_roster_members` | M5-4 | 9 | `custom_roster_groups`, `enrolments` |
| 55 | `public.roster_class_level_edits` | M5-4 | 8 | `classes`, `profiles` |
| 56 | `public.roster_enrolment_level_edits` | M5-4 | 9 | `classes`, `enrolments`, `profiles` |
| 57 | `public.print_baselines` | M5-4 | 8 | `classes` |
| 58 | `public.print_updates` | M5-4 | 9 | `print_baselines` |
| 59 | `public.session_notes` | M5-4 | 6 | `profiles`, `sessions`, `staff` |
| 60 | `public.result_datasets` | M5-5 | 6 | `sessions` |
| 61 | `public.result_courses` | M5-5 | 8 | `classes`, `result_datasets`, `session_instructors` |
| 62 | `public.result_enrollments` | M5-5 | 9 | `enrolments`, `result_courses` |
| 63 | `public.result_grants` | M5-5 | 9 | `coverage_requests`, `profiles`, `session_instructors`, `sessions` |
| 64 | `public.result_records` | M5-5 | 9 | `classes`, `enrolments`, `sessions` |
| 65 | `public.result_history` | M5-5 | 6 | `sessions` |
| 66 | `public.result_operations` | M5-5 | 6 | `sessions` |
| 67 | `public.result_conflicts` | M5-5 | 8 | `classes`, `profiles`, `sessions` |
| 68 | `public.workspace_keys` | M5-6 | 9 | `coverage_requests`, `profiles`, `sessions` |
| 69 | `public.handoffs` | M5-6 | 10 | `profiles`, `result_grants`, `sessions` |
| 70 | `public.handoff_classes` | M5-6 | 11 | `classes`, `handoffs` |
| 71 | `public.handoff_keys` | M5-6 | 11 | `handoffs` |
| 72 | `public.handoff_content` | M5-6 | 11 | `handoffs` |
| 73 | `public.handoff_events` | M5-6 | 0 | - |

**Skeleton build result** (PostgreSQL 18.7, `initdb` with trust auth, `listen_addresses=''`, socket directory inside the evidence folder, port 55444; the instance was stopped and its data directory removed afterwards; the skeleton SQL is kept only in the evidence folder and is not a migration). The skeleton has tables, primary keys, unique keys, foreign keys, check constraints, partial indexes and three domains; no policies, grants or functions except two always-true stubs for `audit_scope_ok` and `class_details_ok` needed by check constraints:

| Result | Value |
| --- | --- |
| Build | all statements applied without error, first run |
| Tables | 73 (71 in `public`, 2 in `app_private`) |
| Foreign keys | 153 (one self reference: `coverage_requests.replaces_id`) |
| Primary keys / unique constraints / check constraints | 73 / 37 / 113 |
| Indexes (incl. those backing keys) | 148 |
| Domains | 3 |
| Cycle detector (recursive query over `pg_constraint`, ignoring the one self reference) | `tables=73 deepest_level=11 tables_reached=73` |
| Negative control (a deliberate two-table FK cycle added) | `tables=73 reached=71`: the detector reports the cycle |
| Semantic smoke test | a class whose pool belongs to another centre, and a class pinned to a different centre than its session, are both refused by composite foreign keys |

Per block (tables / foreign keys / primary+unique constraints / check constraints):

| Block | Tables | FKs | PK+unique | Checks |
| --- | --- | --- | --- | --- |

| M5-1 (0001-0099) | 27 | 43 | 39 | 40 |
| M5-3 (0100-0199) | 12 | 37 | 23 | 25 |
| M5-4 (0200-0299) | 20 | 43 | 29 | 16 |
| M5-5 (0300-0399) | 8 | 18 | 12 | 5 |
| M5-6 (0400-0499) | 6 | 12 | 7 | 24 |

**Object counts per migration block** (contract level; the skeleton proves only the table rows):

| Block | Tables | Domains | Public RPCs | `app_private` functions | Views | Trigger functions (named) | Triggers listed in this contract | Roles |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M5-1 | 27 | 3 | 25 | 16 | 0 | 3 | 11 | 0 |
| M5-3 | 12 | 0 | 19 | 10 | 2 | 0 | 7 | 0 |
| M5-4 | 20 | 0 | 11 | 1 | 0 | 0 | 2 | 0 |
| M5-5 | 8 | 0 | 6 | 2 | 0 | 1 | 3 | 0 |
| M5-6 | 6 | 0 | 10 | 1 | 0 | 1 | 7 | 2 |
| 0900 (seal) | 0 | 0 | 0 | 4 | 0 | 0 | 0 | 0 |

The two triggers on `auth.users` (signup, email sync) are counted in M5-1; "extra" triggers for M5-5 and M5-6 are the cross-block attachments of rule 1.

## 5. Value sets

| Column | Allowed values |
| --- | --- |
| `roles.grant_path` | automatic, setup, appointment, program_defined |
| `account_roles.source` | signup, import, setup |
| `identity_import_runs.status` | running, complete, interrupted, abandoned (amended after security review) |
| `staff.employment_status` | full_time, part_time |
| `staff.source` | import, admin_tool |
| `staff_identity_links.verified_via` | import, admin |
| `staff_identity_links.retired_reason` | employment_ended, relinked, error, account_closed |
| `staff_identity_link_holds.reason` (`staff_has_appointments` added after security review) | subject_conflict, staff_conflict, account_missing, account_unconfirmed, account_disabled, duplicate_input, staff_has_appointments |
| `staff_roles.revoke_reason` | ended, local_change, citywide_revocation, appointment_ended |
| `audit_events.outcome` | allowed, denied, failed |
| `team_invites.status` | pending, accepted, declined, revoked |
| `password_recovery_grants.state` | pending, claimed, used |
| `duties.role_code` | instructor, supervisor |
| `coverage_requests.status` | pending, accepted, declined, cancelled, expired, replaced, revoked |
| `coverage_events.action` | offered, accepted, declined, cancelled, expired, replaced, revoked, replacement_offered |
| `coverage_events.actor_capacity` | arranger, substitute, manager, system |
| `session_notes.note_type` | general, recognition, feedback, coaching, todo |
| `result_conflicts.resolution` | current, incoming |
| `workspace_keys.kind` | roster, pending_edits |
| `workspace_keys.revoke_reason` | sign_out, authority_ended, coverage_ended, expired, replaced |
| `handoffs.kind` | names, device_package |
| `handoffs.field_scope` | roster_names |
| `handoffs.sender_basis_kind` | class_link, coverage, supervisor_responsibility, supervisor_duty |
| `handoffs.recipient_basis_kind` | class_link, coverage, supervisor_responsibility, supervisor_duty |
| `handoffs.revoke_reason` | cancelled_by_sender, sender_authority_ended, recipient_authority_ended, coverage_cancelled, shift_cancelled, account_disabled |
| `handoff_events.action` | prepared, content_stored, claimed, claim_denied, content_delivered, cancelled, revoked, expired, purged |
| `handoff_events.outcome` | allowed, denied, failed |

Roles seeded in `roles`: `instructor` (automatic), `supervisor` (appointment), `programmer` (appointment), `central_admin` (setup). Programs seeded: `swimming` only. `program_roles` seeded: swimming with instructor, supervisor, programmer. A fixture program (id 5002) and an unmapped role `camp_group_leader` (grant_path `program_defined`) exist only inside test fixtures (DB:55, DEL:45).

## 6. Time rules (D25, D26, Q14)

All rules compare absolute instants against `app_private.clock()` (equals `now()` outside tests). The centre time zone (`centres.time_zone`, default `America/Toronto`, validated against `pg_timezone_names`) is used only to turn "Saturday 9:00 local" into the instants stored in `shifts`/`meetings` and is copied to `coverage_requests.time_zone` so history survives a zone change. Spring-forward and fall-back days are covered by constructing instants with `make_timestamptz(...)`/`at time zone`, never by adding 24 hours.

| Rule | Exact semantics |
| --- | --- |
| Coverage window | `[greatest(accepted_at, shift_starts_at - 30 min), shift_ends_at + 30 min)`; upper bound exclusive. A 9:00 to 12:00 shift accepted at 7:00 opens at 8:30 and closes at 12:30:00; at 12:30:00 access is gone. Accepted at 9:20, opens 9:20 |
| Offer expiry | `expires_at <= shift_ends_at`. Accept refuses when `clock() >= expires_at` or `clock() >= shift_ends_at + 30 min` or the shift or duty is cancelled; expiry is enforced at accept time so a paused cleanup job never lets an expired offer work |
| Cancel by arranger or substitute | allowed while `clock() < shift_starts_at` (including the 30-minute preparation window); accepted request ends at once (`ended_at = clock()`), window closes |
| Manager intervention | any time, `revoke_coverage` or a replacement offer; the old access ends before the replacement is accepted |
| Replacement | a new `coverage_requests` row with `replaces_id`; must be accepted; on acceptance the old one becomes `replaced`, same transaction |
| Competing replacements | two accepted requests cannot both set `coverage_meetings.holds` for one `(duty_id, meeting_id)`; the second acceptance fails on the partial unique index |
| Assigned supervisor duty (not covered) | same window `shift +/- 30 min` (U10) |
| Class link (own assignment) | no clock window; ends at unlink, deactivation, session archive or account disable |
| Roster recovery key | `expires_at <= original_at + 8 h`; refused at 8 h + 1 s; never extended by refresh, unlock, reconnection; `not_after` = known coverage end (going offline at 12:26 with coverage ending 12:30 leaves four minutes) |
| Pending-edit key | `expires_at <= original_at + 24 h`, original_at = time of the original edit |
| Handoff | `expires_at <= created_at + 15 min` (check constraint rejects 16); claim fails at exactly `expires_at`; also `<= permission_deadline` when either party's access ends sooner |
| Recovery grant | at most 15 minutes after registration (unchanged) |
| Result grants | `expires_at` default 30 days (upload), `read_expires_at` 12 hours; clamped to coverage `access_end` when bound to coverage |

## 7. Identity, appointments, audit

### 7.1 Instructor on signup (exactly once, ignores metadata)

Trigger `on_auth_user_created` (AFTER INSERT ON `auth.users`, FOR EACH ROW) calls `app_private.handle_new_auth_user()`, which calls `app_private.ensure_account_baseline(new.id, 'signup')`: insert `profiles(id, email)` and `account_roles(account_id, 'instructor', 'signup')`, both `ON CONFLICT DO NOTHING`. It never reads `raw_user_meta_data` or `raw_app_meta_data`. `unique (account_id, role_code)` makes a retried signup, a replayed import or a repeated trigger produce exactly one `instructor` row. The importer calls the same function with source `import` for retained accounts (they already exist in `auth.users`, so the trigger would not fire). A client cannot insert into `account_roles` or `profiles`: no grant. `account_roles_guard` refuses any role whose `roles.grant_path` is not `automatic` or `setup`.

### 7.2 First central admin

`public.provision_central_admin(p_account_id, p_not_created_after, p_note)`, executable by the owner only (no API role, not `service_role`). It locks `admin_setup` row 1; refuses if `consumed_at` is set, if the account does not exist or is not confirmed or disabled, or if `auth.users.created_at > p_not_created_after` (so an account created after the setup reference cannot be named); inserts the `central_admin` role (`source 'setup'`); sets `consumed_at`, `consumed_by_account`, `reference_cutoff`; writes an audit row. `admin_setup_closed` makes row 1 immutable once consumed and undeletable. The setup script refuses to run unless the target database name starts with the disposable prefix (Q17). The first public signup never receives it. A second central admin has no path in this milestone (U7). Only a synthetic account is ever used; no real administrator is appointed (H:181).

### 7.3 Appointment, designation and revocation matrix (D13, D15, D22)

| Operation | Function | Allowed | Denied (each needs a test) |
| --- | --- | --- | --- |
| Appoint programmer | `appoint_programmer` | ADMIN, target is full-time staff | programmer appointing a programmer, supervisor, instructor, self, part-time target |
| Add or end a management scope | `add_management_scope`, `end_management_scope` | ADMIN | programmer widening own scope (U3), anyone else |
| End programmer appointment | `end_staff_role` | ADMIN | programmer, supervisor |
| Designate supervisor | `designate_supervisor` | programmer with an active scope in the program, `p_part_time_confirmed = true`, part-time target, Swimming | supervisor designating a peer, ADMIN (not a programmer), designation without confirmation, full-time target, self, former programmer, programmer with an ended scope, other programs (Q13) |
| Revoke designation (citywide) | `revoke_designation` | ADMIN at any time; the appointing programmer only while `appointing_scope_id` and their programmer row are still active | other programmers, a former programmer, a programmer whose scope ended, the supervisor themself (U13), instructors |
| End a local assignment (unlink, cancel duty) | `unlink_session_instructor`, `cancel_duty` | RESPONSIBLE(session), OVERSEER(session) | everyone else; ADMIN has no operational access |
| Leave a Team / remove a member | `remove_team_member` | the member, the Team owner | other members; has no effect on class links |

Revocation never touches Teams, class links or instructor duties, and preserves history (STAFF:34, DB:51). Recovery of a password never recreates a removed grant: grants live in tables that recovery does not touch.

### 7.4 Audit event shape

`audit_events(id, at, actor_account_id, action, subject_kind, subject_id, scope, outcome)`. `action` vocabulary (snake_case): `staff_created`, `staff_linked`, `staff_link_retired`, `staff_link_held`, `central_admin_provisioned`, `programmer_appointed`, `programmer_appointment_ended`, `scope_added`, `scope_ended`, `supervisor_designated`, `designation_revoked`, `staff_link_hold_resolved`, `regular_list_added`, `regular_list_removed`, `team_created`, `team_invite_sent`, `instructor_linked`, `instructor_unlinked`, `coverage_offered`, `coverage_accepted`, `coverage_declined`, `coverage_cancelled`, `coverage_revoked`, `coverage_expired`, `template_published`, `report_counts_replaced`, `result_grant_minted`, `result_grant_revoked`, `handoff_prepared`, `handoff_claimed`, `handoff_cancelled`. `subject_kind` is one of `account`, `staff`, `staff_link`, `staff_regular_list`, `staff_role`, `management_scope`, `team`, `session_instructor`, `coverage_request`, `report_template`, `session`, `result_grant`, `handoff`. `scope` holds only the id keys permitted by `audit_scope_ok`. Denied attempts are recorded with `outcome 'denied'` where the function can write before raising. One row per state change, written in the same transaction as the change (a grant and its audit entry are saved together, BE:51). Audit rows never carry names, emails, free text, payloads, refs or secrets.

### 7.5 Instructor-linked data and the "no names" rule

The database stores staff display names (`staff.display_name`, `session_instructors.display_name`, `request_assignments.instructor_label`) because schedules need them. It never stores participant names, phones, emails, medical data or birth dates anywhere, in any column, audit row, event, key table or JSON (D5, PRIV:3). The only transient exception is the encrypted `handoff_content.ciphertext`, which is opaque bytes, expires within 15 minutes and is deleted at delivery.

## 8. Object reference

### 8.1 Domains

| Domain | Definition | Block |
| --- | --- | --- |
| `public.label_text` | `text` with `char_length(value) <= 200` | M5-1 |
| `public.note_text` | `text` with `char_length(value) <= 2000` | M5-1 |
| `public.sha256_hex` | `text` with `value ~ '^[0-9a-f]{64}$'` | M5-1 |

### 8.2 Tables by block


##### Block M5-1 (0001-0099): 27 tables

#### `public.app_meta`

Key/value constants the clients read (schema epoch, sealed marker).

- **Block:** M5-1 (0001-0099). **Decisions:** D11, PRIV:131-135. **Replaces:** new (FE:63-65 storage scoping).
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `key` | `text primary key check (key ~ '^[a-z][a-z_]{1,40}$')` |
| `value` | `text not null` |
| `updated_at` | `timestamptz not null default now()` |

- **Tenancy:** Global.
- **Access:** anon: none. authenticated: select only the row key='schema_epoch'. service_role: select. Writes: owner only (migrations).
- **Retention:** Permanent.
- **Never store:** No secrets, no per-account values.

#### `public.roles`

Role catalogue with stable codes (DB:40).

- **Block:** M5-1 (0001-0099). **Decisions:** D12, D13, D14. **Replaces:** `profiles.account_type` check (`archive/backend/supabase_tables.sql:7`).
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `code` | `text primary key check (code ~ '^[a-z][a-z0-9_]{1,40}$')` |
| `label` | `public.label_text not null` |
| `grant_path` | `text not null check (grant_path in ('automatic','setup','appointment','program_defined'))` |
| `created_at` | `timestamptz not null default now()` |

- **Tenancy:** Global.
- **Access:** anon: none. authenticated: select. service_role: select. Writes: owner only. Seeds: instructor(automatic), supervisor(appointment), programmer(appointment), central_admin(setup). A role added later (fixture `camp_group_leader`, grant_path program_defined) grants nothing until a reviewed function names it.
- **Retention:** Permanent.
- **Never store:** No permission flags: authorization logic lives in reviewed functions, not in catalogue columns.

#### `public.programs`

Programs. Seed only Swimming.

- **Block:** M5-1 (0001-0099). **Decisions:** D1, D2, D16. **Replaces:** new.
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `code` | `text not null unique check (code ~ '^[a-z][a-z0-9_]{1,40}$')` |
| `name` | `public.label_text not null` |
| `created_at` | `timestamptz not null default now()` |

- **Tenancy:** Global; seed id `00000000-0000-0000-0000-000000005001` = swimming. Fixtures use 5002 and up and never ship as seeds.
- **Access:** anon: none. authenticated: select. service_role: select. Writes: owner only.
- **Retention:** Permanent.

#### `public.program_roles`

Which roles a program uses (DB:40). A staff_roles row can only name a (program, role) pair listed here.

- **Block:** M5-1 (0001-0099). **Decisions:** D14, D15. **Replaces:** new.
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `program_id` | `uuid not null references public.programs(id) on delete restrict` |
| `role_code` | `text not null references public.roles(code) on delete restrict` |

Constraints:

- `primary key (program_id, role_code)`

- **Tenancy:** Global; seed rows for swimming: instructor, supervisor, programmer (not central_admin).
- **Access:** Same as roles. Writes: owner only.
- **Retention:** Permanent.
- **Never store:** No row maps central_admin: central administration is not a program duty (DB:40).

#### `public.centres`

A recreation centre. Owns its time zone (D25).

- **Block:** M5-1 (0001-0099). **Decisions:** D25, Q14. **Replaces:** Hard-coded zone in policies (`archive/backend/supabase_rls_reset.sql:124,141`).
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `name` | `public.label_text not null` |
| `time_zone` | `text not null default 'America/Toronto'` |
| `active` | `boolean not null default true` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Indexes:

- `create unique index centres_name_key on public.centres (lower(name))`

Triggers on this table:

- centres_time_zone_valid (before insert or update of time_zone): raise unless the name exists in pg_timezone_names

- **Tenancy:** Global reference; a centre is the tenancy key for sessions, shifts, scopes.
- **Access:** anon: none. authenticated: select (names are not private). service_role: select. Writes: owner/central admin tooling only (no user-facing write in M5).
- **Retention:** Permanent; deactivate with active=false.

#### `public.centre_pools`

Rooms and pools belong to a centre (DB:69).

- **Block:** M5-1 (0001-0099). **Decisions:** D3. **Replaces:** `sessions.location` / `source_locations` labels (`archive/backend/supabase_tables_update.sql:7-30`).
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `centre_id` | `uuid not null references public.centres(id) on delete restrict` |
| `name` | `public.label_text not null` |
| `active` | `boolean not null default true` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `unique (centre_id, name)`
- `unique (id, centre_id)`

- **Tenancy:** centre_id.
- **Access:** As centres.
- **Retention:** Permanent.

#### `public.families`

A family is a named group of centres sharing a regular staff list (STAFF:38).

- **Block:** M5-1 (0001-0099). **Decisions:** D3. **Replaces:** new.
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `name` | `public.label_text not null unique` |
| `created_at` | `timestamptz not null default now()` |

- **Tenancy:** Global reference.
- **Access:** As centres.
- **Retention:** Permanent.

#### `public.family_centres`

Dated membership of a centre in a family.

- **Block:** M5-1 (0001-0099). **Decisions:** D3. **Replaces:** new.
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `family_id` | `uuid not null references public.families(id) on delete restrict` |
| `centre_id` | `uuid not null references public.centres(id) on delete restrict` |
| `effective_from` | `timestamptz not null default now()` |
| `effective_to` | `timestamptz` |

Constraints:

- `check (effective_to is null or effective_to > effective_from)`
- `unique (family_id, centre_id, effective_from)`

Indexes:

- `create index family_centres_centre_idx on public.family_centres (centre_id, effective_from)`

- **Tenancy:** family_id, centre_id.
- **Access:** As centres. A centre may sit in more than one family (undefined in the sources; allowed, see U12).
- **Retention:** Permanent.

#### `public.profiles`

One row per account. Created only by the signup trigger or the importer helper, never by a client.

- **Block:** M5-1 (0001-0099). **Decisions:** D10, D12, D19. **Replaces:** `profiles` (`archive/backend/supabase_tables.sql:3-10`): `account_type` and `location` removed, `preferred_location` added; guard replaces `app_private.guard_profile_account_type` (`archive/backend/supabase_rls_reset.sql:198`).
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `uuid primary key references auth.users(id) on delete cascade` |
| `email` | `text not null` |
| `first_name` | `public.label_text` |
| `last_name` | `public.label_text` |
| `preferred_location` | `public.label_text` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Indexes:

- `create unique index profiles_email_key on public.profiles (lower(email))`

Triggers on this table:

- profiles_guard (before update): only first_name, last_name, preferred_location may change when the caller is not the owner role; id, email, created_at immutable
- profiles_touch (before update): set updated_at

- **Tenancy:** Account (id). Preferred location confers no authority (BE:51).
- **Access:** anon: none. authenticated: select own row; select another account's id, first_name, last_name only through the lookup RPCs and through the team/link joins named in those RPCs (no direct table read of others, no listing). Insert: nobody (trigger/definer only). Update: own row, column grant limited to (first_name, last_name, preferred_location). Delete: nobody. service_role: select (for the Go server), no insert/update/delete.
- **Retention:** Lives while the account lives. Accounts are disabled (auth.users.banned_until), not deleted (soft-delete policy).
- **Never store:** No role, employment status, staff link or Team data. Email only mirrored from auth.users.

#### `public.account_roles`

Account-level roles: `instructor` (automatic, exactly once) and `central_admin` (setup path only).

- **Block:** M5-1 (0001-0099). **Decisions:** D12, D13, AUTH:13. **Replaces:** `profiles.account_type`.
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `account_id` | `uuid not null references public.profiles(id) on delete cascade` |
| `role_code` | `text not null references public.roles(code) on delete restrict` |
| `source` | `text not null check (source in ('signup','import','setup'))` |
| `granted_by_account_id` | `uuid references public.profiles(id) on delete set null` |
| `granted_at` | `timestamptz not null default now()` |
| `revoked_at` | `timestamptz` |

Constraints:

- `unique (account_id, role_code)`

Triggers on this table:

- account_roles_guard (before insert or update): role_code must have roles.grant_path in ('automatic','setup'); role_code='central_admin' requires admin_setup.consumed_by_account = account_id

- **Tenancy:** Account.
- **Access:** anon: none. authenticated: select own rows. Insert/update/delete: nobody directly (only `app_private.ensure_account_baseline` and `provision_central_admin`). service_role: select.
- **Retention:** Permanent; revoked_at set, never deleted.
- **Never store:** Never derived from `auth.users.raw_user_meta_data` or any client-supplied value.

#### `public.identity_import_runs`

One row per execution of the identity importer, for idempotency evidence.

- **Block:** M5-1 (0001-0099). **Decisions:** D11, Q3. **Replaces:** new.
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `input_digest` | `public.sha256_hex not null` |
| `status` | `text not null default 'running' check (status in ('running','complete','interrupted'))` |
| `counts` | `jsonb not null default '{}'::jsonb` |
| `started_at` | `timestamptz not null default now()` |
| `finished_at` | `timestamptz` |

- **Tenancy:** Global.
- **Access:** Owner/service role only. anon, authenticated: none.
- **Retention:** Permanent (rehearsal evidence).
- **Never store:** No names, emails or subjects; counts only.

#### `public.staff`

One citywide employee record. Rows come only from the identity importer or the central-admin tool.

- **Block:** M5-1 (0001-0099). **Decisions:** D3, D11, D13, Q3. **Replaces:** `profiles.account_type` (part/full time).
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `staff_ref` | `text not null unique check (char_length(staff_ref) between 1 and 64)` |
| `display_name` | `public.label_text not null` |
| `employment_status` | `text not null check (employment_status in ('full_time','part_time'))` |
| `active` | `boolean not null default true` |
| `source` | `text not null check (source in ('import','admin_tool'))` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Triggers on this table:

- staff_guard (before update): staff_ref and source immutable; employment_status change allowed only through admin_upsert_staff

- **Tenancy:** Citywide. Not tied to a centre; regular lists give soft affinity.
- **Access (amended after security review):** anon: none. authenticated: column-level SELECT only on `id, display_name, employment_status, active, created_at, updated_at` (never `staff_ref` or `source`, so `select *` is denied; clients name the six columns). Rows visible: the caller's own row (through the active link) and the row of an ACTIVE PART-TIME staff member who is on a regular list that an active scope of the caller covers (basic identity only). The caller's own full record is `public.my_staff_record()`. A programmer with an active programmer appointment AND an active scope in the program may find part-time staff through `search_part_time_staff` (RPC, exact term, max 25). Writes: central_admin through `admin_upsert_staff` only. service_role: select (all columns).
- **Retention:** Permanent; active=false when employment ends.
- **Never store:** No email, phone, address, date of birth. display_name is a staff name (allowed); participant names are never stored here.

#### `public.staff_identity_links`

Verified link between one account and one staff record (DB:65).

- **Block:** M5-1 (0001-0099). **Decisions:** D11, Q3. **Replaces:** new (the old schema has no verified link: `archive/backend/supabase_instructor.sql:110` guard only checked account_type).
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `staff_id` | `uuid not null references public.staff(id) on delete restrict` |
| `provider` | `text not null default 'supabase_auth' check (provider ~ '^[a-z_]{2,30}$')` |
| `subject` | `text not null check (char_length(subject) between 1 and 200)` |
| `account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `verified_at` | `timestamptz not null` |
| `verified_via` | `text not null check (verified_via in ('import','admin'))` |
| `verified_by_account_id` | `uuid references public.profiles(id) on delete set null` |
| `import_run_id` | `uuid references public.identity_import_runs(id) on delete set null` |
| `created_at` | `timestamptz not null default now()` |
| `retired_at` | `timestamptz` |
| `retired_reason` | `text check (retired_reason in ('employment_ended','relinked','error','account_closed'))` |

Constraints:

- `unique (provider, subject)`
- `check ((retired_at is null) = (retired_reason is null))`
- `check (provider <> 'supabase_auth' or subject = account_id::text)`

Indexes:

- `create unique index staff_identity_links_active_staff on public.staff_identity_links (staff_id) where retired_at is null`
- `create unique index staff_identity_links_active_account on public.staff_identity_links (account_id) where retired_at is null`

- **Tenancy:** Staff and account.
- **Access:** anon: none. authenticated: select own active link only. Insert/update: central_admin through `admin_link_staff_account` / `admin_retire_staff_link`, and the importer (service role calls `import_staff_link`). Delete: nobody (retire, preserving duty history). The central admin lists every link of a record (retired included; ids, state and timestamps, no email) through `admin_list_staff_links(p_staff)` (amended after security review). Relink rule (amended after security review): a staff record that was linked before and still holds an active appointment is not linked again (`admin_link_staff_account` raises 55000; the importer records a hold `staff_has_appointments`). Retiring a link with `employment_ended` or `account_closed` ends the record's appointments, scopes and designations in the same transaction, with audit rows. An account that was ever linked is never deleted (`on delete restrict`): offboarding is ban plus retire link.
- **Retention:** Permanent.
- **Never store:** Never created from a name, email or old table match (D11 implementation rule, DEC:225).

#### `public.staff_identity_link_holds`

Disputed or incomplete links held for review. A hold never authorizes anything.

- **Block:** M5-1 (0001-0099). **Decisions:** D11, DEC:112, DEL:29. **Replaces:** new.
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `staff_ref` | `text not null check (char_length(staff_ref) between 1 and 64)` |
| `provider` | `text not null` |
| `subject` | `text not null` |
| `account_id` | `uuid` |
| `reason` | `text not null check (reason in ('subject_conflict','staff_conflict','account_missing','account_unconfirmed','account_disabled','duplicate_input','staff_has_appointments'))` (amended after security review) |
| `import_run_id` | `uuid references public.identity_import_runs(id) on delete set null` |
| `created_at` | `timestamptz not null default now()` |
| `resolved_at` | `timestamptz` |
| `resolved_by_account_id` | `uuid references public.profiles(id) on delete set null` |

Constraints (amended after security review):

- `check (resolved_by_account_id is null or resolved_at is not null)`

Indexes:

- `create unique index staff_identity_link_holds_open on public.staff_identity_link_holds (provider, subject, reason) where resolved_at is null`

- **Tenancy:** Global.
- **Access (amended after security review):** central_admin: select; resolution only through the audited `resolve_identity_hold(p_hold)` (no direct update grant). Everyone else including service_role writes through the importer function only: none directly.
- **Retention:** Kept until resolved, then 12 months (U6: no source figure; conservative).
- **Never store:** No names or emails.

#### `public.staff_regular_lists`

A staff member's regular centre or family. Grants no shift access (DB:67).

- **Block:** M5-1 (0001-0099). **Decisions:** D3. **Replaces:** new.
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `staff_id` | `uuid not null references public.staff(id) on delete cascade` |
| `centre_id` | `uuid references public.centres(id) on delete restrict` |
| `family_id` | `uuid references public.families(id) on delete restrict` |
| `effective_from` | `timestamptz not null default now()` |
| `effective_to` | `timestamptz` |

Constraints:

- `check ((centre_id is null) <> (family_id is null))`
- `check (effective_to is null or effective_to > effective_from)`

Indexes:

- `create unique index staff_regular_lists_centre_key on public.staff_regular_lists (staff_id, centre_id, effective_from) where centre_id is not null`
- `create unique index staff_regular_lists_family_key on public.staff_regular_lists (staff_id, family_id, effective_from) where family_id is not null`

- **Tenancy:** staff_id + centre or family.
- **Access (amended after security review):** select: the staff member's own entries and entries whose place an active scope of the caller covers. No direct insert, update or delete for any API role: a programmer with an active scope over the centre or family writes only through `add_regular_list_member(p_staff, p_centre, p_family, p_effective_to default null)` and `remove_regular_list_member(p_list)` (definer, audited as `regular_list_added` / `regular_list_removed`). Only ACTIVE PART-TIME staff are accepted, citywide (any such staff member, not only those of the caller's centres); every refusal (unknown staff, full-time or inactive staff, a place outside the caller's scopes, an unknown centre) is the same `42501 not allowed`. A listed row makes visible only the basic identity columns of the staff row; it never makes a role, scope or designation visible and never feeds can_open.
- **Retention:** Permanent history.

#### `public.staff_roles`

Appointment of a staff member to programmer or supervisor in one program (DB:51).

- **Block:** M5-1 (0001-0099). **Decisions:** D13, D14, D15, D22. **Replaces:** `profiles.account_type` and `teams.owner_id` as authority.
- **Build level:** 2.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `staff_id` | `uuid not null references public.staff(id) on delete restrict` |
| `role_code` | `text not null check (role_code not in ('instructor','central_admin'))` |
| `program_id` | `uuid not null` |
| `grantor_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `grantor_staff_id` | `uuid references public.staff(id) on delete restrict` |
| `effective_from` | `timestamptz not null default now()` |
| `effective_to` | `timestamptz` |
| `revoked_at` | `timestamptz` |
| `revoked_by_account_id` | `uuid references public.profiles(id) on delete restrict` |
| `revoke_reason` | `text check (revoke_reason in ('ended','local_change','citywide_revocation','appointment_ended'))` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (program_id, role_code) references public.program_roles(program_id, role_code) on delete restrict`
- `unique (id, program_id)`
- `unique (id, role_code)`
- `check (effective_to is null or effective_to > effective_from)`
- `check ((revoked_at is null) = (revoked_by_account_id is null) and (revoked_at is null) = (revoke_reason is null))`

Indexes:

- `create unique index staff_roles_active_key on public.staff_roles (staff_id, program_id, role_code) where revoked_at is null`

Triggers on this table:

- staff_roles_guard (before insert): programmer requires staff.employment_status='full_time'; supervisor requires 'part_time'; grantor_account_id must not be the account linked to staff_id (no self-appointment)
- staff_roles_immutable_guard (before update or delete) (amended after security review): only revoked_at, revoked_by_account_id and revoke_reason may change; a revoked row is final; delete always refused
- staff_roles_no_truncate (before truncate) (amended after security review): always refused (also by cascade from staff)

- **Tenancy:** staff_id + program_id (+ management_scopes for place).
- **Access (amended after security review):** anon: none. authenticated: select own rows (via active link); a programmer selects supervisor rows whose designation's appointing scope is theirs (a regular list never makes an appointment visible; a programmer who did not appoint a supervisor cannot see or revoke that designation, even with a later scope at the same centre: the central admin does that, D22); central_admin selects all. Insert/update: only definer RPCs (`appoint_programmer`, `designate_supervisor`, `end_staff_role`, `revoke_designation`). service_role: select.
- **Retention:** Permanent; revoked rows kept.
- **Never store:** No central_admin or instructor rows here.

#### `public.management_scopes`

One place and one program on one row (DB:68). Cedar Swimming plus Birch Camps must deny Cedar Camps.

- **Block:** M5-1 (0001-0099). **Decisions:** D3, D13. **Replaces:** new.
- **Build level:** 3.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `staff_role_id` | `uuid not null` |
| `program_id` | `uuid not null` |
| `centre_id` | `uuid references public.centres(id) on delete restrict` |
| `family_id` | `uuid references public.families(id) on delete restrict` |
| `effective_from` | `timestamptz not null default now()` |
| `effective_to` | `timestamptz` |
| `revoked_at` | `timestamptz` |
| `created_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `revoked_by_account_id` | `uuid references public.profiles(id) on delete restrict` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (staff_role_id, program_id) references public.staff_roles(id, program_id) on delete restrict`
- `check ((centre_id is null) <> (family_id is null))`
- `check (effective_to is null or effective_to > effective_from)`
- `check ((revoked_at is null) = (revoked_by_account_id is null))`

Indexes:

- `create unique index management_scopes_active_centre on public.management_scopes (staff_role_id, centre_id) where centre_id is not null and revoked_at is null`
- `create unique index management_scopes_active_family on public.management_scopes (staff_role_id, family_id) where family_id is not null and revoked_at is null`
- `create index management_scopes_place on public.management_scopes (program_id, centre_id, family_id)`

Triggers on this table:

- management_scopes_guard (before insert): the staff_roles row must have role_code='programmer'
- management_scopes_immutable_guard (before update or delete) (amended after security review): only revoked_at and revoked_by_account_id may change; a revoked row is final; delete always refused
- management_scopes_no_truncate (before truncate) (amended after security review): always refused

- **Tenancy:** program_id + exactly one of centre_id, family_id.
- **Access:** Created, ended and revoked by central_admin only (U3). Select: the owning programmer (own scopes), central_admin, and a supervisor/instructor sees only through `my_capabilities`. No programmer may add or widen their own scope.
- **Retention:** Permanent.

#### `public.supervisor_designations`

Extension of a supervisor staff_roles row: who designated, under which scope (D22).

- **Block:** M5-1 (0001-0099). **Decisions:** D13, D15, D22, DEC:124. **Replaces:** new.
- **Build level:** 4.

| Column | Definition |
| --- | --- |
| `staff_role_id` | `uuid primary key` |
| `role_code` | `text not null default 'supervisor' check (role_code = 'supervisor')` |
| `appointed_by_staff_id` | `uuid not null references public.staff(id) on delete restrict` |
| `appointing_scope_id` | `uuid not null references public.management_scopes(id) on delete restrict` |
| `part_time_confirmed_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `part_time_confirmed_at` | `timestamptz not null` |

Constraints:

- `foreign key (staff_role_id, role_code) references public.staff_roles(id, role_code) on delete restrict`

Indexes:

- `create index supervisor_designations_scope_idx on public.supervisor_designations (appointing_scope_id)`

- **Triggers (amended after security review):** supervisor_designations_no_truncate (before truncate): always refused.
- **Tenancy:** Same as its staff_roles row; appointing_scope_id keeps the original programmer scope.
- **Access:** Same as staff_roles. Only `designate_supervisor` inserts. Revocation is on staff_roles (revoked_at) via `revoke_designation`.
- **Retention:** Permanent.

#### `public.admin_setup`

Singleton that closes the one-time central admin setup path (DEC:124).

- **Block:** M5-1 (0001-0099). **Decisions:** D13, Q17. **Replaces:** new.
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `smallint primary key check (id = 1)` |
| `consumed_at` | `timestamptz` |
| `consumed_by_account` | `uuid references public.profiles(id) on delete restrict` |
| `reference_cutoff` | `timestamptz` |
| `note` | `public.label_text` |

Constraints:

- `check ((consumed_at is null) = (consumed_by_account is null))`

Triggers on this table:

- admin_setup_closed (before update or delete): reject when consumed_at is not null; reject delete always

- **Tenancy:** Global singleton, row id=1 seeded unconsumed.
- **Access:** No grants to anon, authenticated or service_role. Written only by `provision_central_admin`.
- **Retention:** Permanent.

#### `public.audit_events`

Append-only record of role, appointment, revocation, coverage and handoff changes. No names, payloads or secrets (PRIV:107).

- **Block:** M5-1 (0001-0099). **Decisions:** D13, D22, D31, AUTH:53. **Replaces:** new.
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `bigint generated always as identity primary key` |
| `at` | `timestamptz not null default now()` |
| `actor_account_id` | `uuid` |
| `action` | `text not null check (action ~ '^[a-z_]{3,60}$')` |
| `subject_kind` | `text not null check (subject_kind ~ '^[a-z_]{3,40}$')` |
| `subject_id` | `uuid` |
| `scope` | `jsonb not null default '{}'::jsonb check (app_private.audit_scope_ok(scope))` |
| `outcome` | `text not null check (outcome in ('allowed','denied','failed'))` |

Indexes:

- `create index audit_events_subject_idx on public.audit_events (subject_kind, subject_id, at)`
- `create index audit_events_actor_idx on public.audit_events (actor_account_id, at)`

Triggers on this table:

- audit_events_append_only (before update or delete): always raise

- **Tenancy:** scope jsonb holds ids only (program_id, centre_id, family_id, session_id, shift_id, duty_id, request_id, staff_role_id, team_id, handoff_id), enforced by `app_private.audit_scope_ok`.
- **Access:** anon: none. authenticated: select rows where actor_account_id = self; a programmer selects rows whose scope.program_id and (scope.centre_id or scope.family_id) match an active scope of theirs; central_admin selects all. Nobody inserts directly: `app_private.write_audit` (definer) only. service_role: select.
- **Retention:** No source states a figure and PRIV:74-75 says no city policy exists: keep indefinitely, review at rollout (U6).
- **Never store:** No names, emails, free text, payloads, tokens, claim secrets, refs, hashes. No FK to profiles so a deleted account never deletes history.

#### `public.teams`

A Team: convenience grouping only. Never authorizes (D21, STAFF:163).

- **Block:** M5-1 (0001-0099). **Decisions:** D21, D24. **Replaces:** `teams` (`archive/backend/supabase_tables.sql:12-17`); `owner_id` renamed, `available_locations` moved to team_centres.
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `owner_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `program_id` | `uuid not null references public.programs(id) on delete restrict` |
| `name` | `public.label_text not null` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `unique (id, program_id)`

- **Tenancy:** owner_account_id (the programmer who created it); program_id.
- **Access:** Insert: an account holding an active programmer role in program_id. Select: owner, members (accepted), pending invitees (name and id only through account RPC). Update: owner while still holding an active programmer role in that program (fields name only). Delete: nobody (retire with team_members cleared; undefined, U8). service_role: none.
- **Retention:** Permanent.
- **Never store:** No session or class authority is derived from a Team row.

#### `public.team_centres`

Centres a Team lists as its places (replaces teams.available_locations text[]).

- **Block:** M5-1 (0001-0099). **Decisions:** D21. **Replaces:** `teams.available_locations` (`archive/backend/supabase_tables_update.sql:4-5`).
- **Build level:** 2.

| Column | Definition |
| --- | --- |
| `team_id` | `uuid not null references public.teams(id) on delete cascade` |
| `centre_id` | `uuid not null references public.centres(id) on delete restrict` |

Constraints:

- `primary key (team_id, centre_id)`

- **Tenancy:** team_id.
- **Access (amended after security review):** Select: owner and members. Insert/delete: owner; an inserted centre must lie inside the owner's active scopes of the Team's program (`create_team` checks the same).
- **Retention:** Lives with the Team.

#### `public.team_members`

Accepted membership.

- **Block:** M5-1 (0001-0099). **Decisions:** D21. **Replaces:** `team_members` (`archive/backend/supabase_tables.sql:19-25`).
- **Build level:** 2.

| Column | Definition |
| --- | --- |
| `team_id` | `uuid not null references public.teams(id) on delete cascade` |
| `account_id` | `uuid not null references public.profiles(id) on delete cascade` |
| `role` | `text not null default 'member' check (role = 'member')` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `primary key (team_id, account_id)`

- **Tenancy:** team_id.
- **Access:** Select: owner and any member of that Team. Insert: only `accept_team_invite`. Delete: owner (remove member) or the member (leave). Update: nobody. A removal has no effect on session_instructors links (D21, STAFF:106).
- **Retention:** Until removed.

#### `public.team_invites`

Invitation from a Team owner to an account.

- **Block:** M5-1 (0001-0099). **Decisions:** D21. **Replaces:** `team_invites` (`archive/backend/supabase_tables.sql:27-34`).
- **Build level:** 2.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `team_id` | `uuid not null references public.teams(id) on delete cascade` |
| `invitee_account_id` | `uuid not null references public.profiles(id) on delete cascade` |
| `invited_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `status` | `text not null default 'pending' check (status in ('pending','accepted','declined','revoked'))` |
| `created_at` | `timestamptz not null default now()` |
| `responded_at` | `timestamptz` |

Constraints:

- `unique (team_id, invitee_account_id)`

- **Tenancy:** team_id.
- **Access:** Select: owner and the invitee. Insert: only `create_team_invite`. Update: only accept/decline (invitee) and revoke (owner) RPCs, pending to final only. Delete: nobody. Invitee must have a confirmed email (Q4).
- **Retention:** Permanent.

#### `public.password_recovery_grants`

One-use recovery grant, unchanged (AUTH:43).

- **Block:** M5-1 (0001-0099). **Decisions:** D10, AUTH:43. **Replaces:** `password_recovery_grants` (`archive/backend/supabase_recovery.sql:3-6`): identical shape.
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `text primary key check (length(id) = 64)` |
| `user_id` | `uuid not null references auth.users(id) on delete cascade` |
| `expires_at` | `timestamptz not null` |
| `state` | `text not null default 'pending' check (state in ('pending','claimed','used'))` |

- **Tenancy:** user_id.
- **Access (amended after security review):** Select own row (authenticated). Writes only through `register_recovery_grant`, `claim_recovery_grant`, `use_recovery_grant` (existing signatures). At most 5 live (non-expired, any state) grants per account; registering an id that already exists (for any account) is a silent no-op that returns exactly like a fresh registration (the only remaining signal is own-row visibility, which needs a 256-bit id guess); `claim` and `finish` require a usable account.
- **Retention:** Rows deleted when expired on next registration (existing behaviour); max 15 minutes.
- **Never store:** No passwords or provider tokens.

#### `app_private.schema_migrations`

Applied-migration ledger written by scripts/db-build.sh (one row per file).

- **Block:** M5-1 (0001-0099). **Decisions:** D19. **Replaces:** new (DB:22).
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `version` | `text primary key check (version ~ '^[0-9]{4}$')` |
| `name` | `text not null` |
| `checksum` | `public.sha256_hex not null` |
| `applied_at` | `timestamptz not null default now()` |

- **Tenancy:** Global.
- **Access:** Owner only; no grants.
- **Retention:** Permanent.

#### `app_private.clock_offset`

Test-only clock shift read by app_private.clock(). Single row, 0 outside tests.

- **Block:** M5-1 (0001-0099). **Decisions:** D25, D29. **Replaces:** new.
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `smallint primary key check (id = 1)` |
| `offset_seconds` | `bigint not null default 0` |

- **Tenancy:** Global.
- **Access:** Owner only; no grants (functions are definer). The 0900 seal check fails if offset_seconds <> 0 in a non-test database.
- **Retention:** Permanent.
- **Never store:** Never settable by any API role or session variable.


##### Block M5-3 (0100-0199): 12 tables

#### `public.sessions`

A term schedule with a centre, a program, optional Team (DB:69).

- **Block:** M5-3 (0100-0199). **Decisions:** D1, D15, D24. **Replaces:** `sessions` (`archive/backend/supabase_schema_reconcile.sql:19-33`, `supabase_tables_update.sql:7-24`): `instructors jsonb`, `location`, `source_locations`, `session_day` text, `session_*_time24` text replaced; team_id optional.
- **Build level:** 5.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `program_id` | `uuid not null references public.programs(id) on delete restrict` |
| `centre_id` | `uuid not null references public.centres(id) on delete restrict` |
| `created_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `supervisor_designation_id` | `uuid references public.supervisor_designations(staff_role_id) on delete restrict` |
| `csv_owner_account_id` | `uuid references public.profiles(id) on delete restrict` |
| `team_id` | `uuid` |
| `season` | `public.label_text` |
| `year` | `integer check (year between 2000 and 2100)` |
| `start_date` | `date not null` |
| `end_date` | `date not null` |
| `weekday` | `smallint not null check (weekday between 1 and 7)` |
| `start_time` | `time not null` |
| `end_time` | `time not null` |
| `archived_at` | `timestamptz` |
| `revision` | `integer not null default 1 check (revision >= 1)` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (team_id, program_id) references public.teams(id, program_id) on delete set null (team_id)`
- `check (end_date >= start_date)`
- `check (end_time > start_time)`
- `unique (id, program_id, centre_id)`
- `unique (id, program_id)`

Indexes:

- `create index sessions_scope_idx on public.sessions (program_id, centre_id, archived_at)`
- `create index sessions_supervisor_idx on public.sessions (supervisor_designation_id)`
- `create index sessions_team_idx on public.sessions (team_id)`

Triggers on this table:

- `sessions_guard` requires a usable, confirmed creator. Manual creation requires programmer scope or a supervisor designation. A swimming CSV import without a designation sets `csv_owner_account_id` to the authenticated creator. Assigning a designated supervisor permanently clears CSV ownership.
- sessions_touch (before update): increments revision, sets updated_at

- **CSV ownership** applies only to the newly created session. An ended session appears under Past sessions with the same access checks. The owner can link instructors by exact email and use matching published report templates. Ownership alone cannot grant centre-wide requests or shift cancellation. See [migration 0932](../../backend/migrations/0932_csv_session_ownership.sql).
- The program and centre determine tenancy. A matching location label alone confers nothing (STAFF:28).
- **Access:** Creation uses `create_session` or `create_csv_session`. Readers include the responsible supervisor (including archived sessions), a programmer overseeing (program, centre), accounts with an active class link or accepted coverage in a class of the session (columns limited by view `session_public_fields` - no supervisor id), a supervisor with an assigned or covered duty on the session (window rules in app_private.can_open_supervisor). Update: responsible supervisor and overseeing programmer through `update_session` (allow-list: season, year, start_date, end_date, weekday, start_time, end_time, team_id, centre_id only before first shift exists). Delete: nobody; `archive_session` sets archived_at. service_role: none.
- **Retention:** Archived sessions stay. Hard delete only via maintenance, only if no shifts exist (FKs restrict).
- **Never store:** No participant names, no instructor names array, no location text copies.

#### `public.session_instructors`

Stable schedule entry with an optional direct account link (DB:70). Replaces `sessions.instructors` and `instructor_assignments`.

- **Block:** M5-3 (0100-0199). **Decisions:** D21, D24, D27. **Replaces:** `session_instructors` (`archive/backend/supabase_session_instructors.sql:3-7`) and `instructor_assignments` (`supabase_instructor.sql:3-6`).
- **Build level:** 6.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `display_name` | `public.label_text not null default ''` |
| `account_id` | `uuid references public.profiles(id) on delete restrict` |
| `position` | `integer not null check (position >= 0)` |
| `active` | `boolean not null default true` |
| `linked_by_account_id` | `uuid references public.profiles(id) on delete restrict` |
| `linked_at` | `timestamptz` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `unique (session_id, id)`
- `check ((account_id is null) = (linked_at is null))`

Indexes:

- `create unique index session_instructors_account_once on public.session_instructors (session_id, account_id) where account_id is not null and active`

Triggers on this table:

- session_instructors_link_guard (before insert or update of account_id): target must have a usable account with confirmed email; no part-time requirement (replaces `archive/backend/supabase_session_instructors.sql:136` check); caller must be the responsible supervisor or an overseeing programmer

- **Tenancy:** session_id.
- **Access:** Select: responsible supervisor, overseeing programmer; the linked account (own row). Insert/update/delete: only `replace_session_instructors`, `link_session_instructor`, `unlink_session_instructor` by the responsible supervisor or an overseeing programmer. Linking needs no Team and no staff record.
- **Retention:** Rows are deactivated (active=false), not deleted, once any duty exists.
- **Never store:** display_name is a staff name; never a participant name; never contact data.

#### `public.classes`

A recurring class in a session. Pool belongs to the session's centre.

- **Block:** M5-3 (0100-0199). **Decisions:** D21, D24. **Replaces:** `instructor_classes` (`archive/backend/supabase_instructor.sql:8-14`).
- **Build level:** 7.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `session_id` | `uuid not null` |
| `program_id` | `uuid not null` |
| `centre_id` | `uuid not null` |
| `code` | `public.label_text not null` |
| `level` | `public.label_text not null` |
| `pool_id` | `uuid` |
| `session_instructor_id` | `uuid not null` |
| `start_time` | `time not null` |
| `end_time` | `time not null` |
| `active` | `boolean not null default true` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (session_id, program_id, centre_id) references public.sessions(id, program_id, centre_id) on delete cascade`
- `foreign key (session_id, session_instructor_id) references public.session_instructors(session_id, id) on delete restrict`
- `foreign key (pool_id, centre_id) references public.centre_pools(id, centre_id) on delete restrict`
- `check (end_time > start_time)`
- `unique (session_id, code)`
- `unique (session_id, id)`
- `unique (id, program_id, centre_id)`

Indexes:

- `create index classes_instructor_idx on public.classes (session_instructor_id) where active`

- **Tenancy:** session_id (program_id, centre_id repeated so meetings can pin them with composite keys).
- **Access:** Select: anyone who passes `can_open_class` or `can_open_supervisor` or overseeing programmer (class level, no roster). Insert/update: responsible supervisor, overseeing programmer (RPC `replace_classes`). Delete: nobody (active=false).
- **Retention:** With the session.
- **Never store:** No participant data.

#### `public.shifts`

A dated work interval at one centre for one program. Absolute timestamps (DB:71).

- **Block:** M5-3 (0100-0199). **Decisions:** D15, D25, Q14. **Replaces:** new.
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `centre_id` | `uuid not null references public.centres(id) on delete restrict` |
| `program_id` | `uuid not null references public.programs(id) on delete restrict` |
| `starts_at` | `timestamptz not null` |
| `ends_at` | `timestamptz not null` |
| `created_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `cancelled_at` | `timestamptz` |
| `cancelled_by_account_id` | `uuid references public.profiles(id) on delete restrict` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `check (starts_at < ends_at)`
- `check ((cancelled_at is null) = (cancelled_by_account_id is null))`
- `unique (id, centre_id, program_id)`

Indexes:

- `create index shifts_scope_time on public.shifts (centre_id, program_id, starts_at)`

- **Tenancy:** centre_id + program_id.
- **Access:** Select: holders of its duties, covering substitutes (accepted, in window), responsible supervisors and overseeing programmers of the centre/program. Insert/update: only `materialise_shifts` and `cancel_shift` (definer). Delete: nobody.
- **Retention:** Permanent.

#### `public.meetings`

One class occurrence inside a shift (DB:71).

- **Block:** M5-3 (0100-0199). **Decisions:** D25. **Replaces:** new.
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `class_id` | `uuid not null` |
| `program_id` | `uuid not null` |
| `centre_id` | `uuid not null` |
| `shift_id` | `uuid not null` |
| `lesson_date` | `date not null` |
| `starts_at` | `timestamptz not null` |
| `ends_at` | `timestamptz not null` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (class_id, program_id, centre_id) references public.classes(id, program_id, centre_id) on delete restrict`
- `foreign key (shift_id, centre_id, program_id) references public.shifts(id, centre_id, program_id) on delete restrict`
- `check (starts_at < ends_at)`
- `unique (class_id, lesson_date)`

Indexes:

- `create index meetings_shift_idx on public.meetings (shift_id)`

Triggers on this table:

- meetings_inside_shift (before insert or update): starts_at >= shift.starts_at and ends_at <= shift.ends_at

- **Tenancy:** Through class and shift (same centre and program by composite FK).
- **Access:** Same visibility as shifts plus class-level visibility. Writes: `materialise_shifts` only.
- **Retention:** Permanent.

#### `public.duties`

One holder, one role, one shift. Original duty is preserved through substitution (DB:72).

- **Block:** M5-3 (0100-0199). **Decisions:** D9, D15, D27. **Replaces:** new.
- **Build level:** 7.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `shift_id` | `uuid not null references public.shifts(id) on delete restrict` |
| `role_code` | `text not null references public.roles(code) on delete restrict check (role_code in ('instructor','supervisor'))` |
| `session_instructor_id` | `uuid references public.session_instructors(id) on delete restrict` |
| `designation_id` | `uuid references public.supervisor_designations(staff_role_id) on delete restrict` |
| `created_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `cancelled_at` | `timestamptz` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `check ((role_code = 'instructor' and session_instructor_id is not null and designation_id is null) or (role_code = 'supervisor' and designation_id is not null and session_instructor_id is null))`
- `unique (id, shift_id)`

Indexes:

- `create unique index duties_instructor_once on public.duties (shift_id, session_instructor_id) where session_instructor_id is not null and cancelled_at is null`
- `create unique index duties_supervisor_once on public.duties (shift_id, designation_id) where designation_id is not null and cancelled_at is null`

- **Tenancy:** Through shift. The holder account is derived live (session_instructors.account_id or the designation's linked account), never copied.
- **Access:** Select: the holder, overseeing programmer, responsible supervisor, accepted substitute. Writes: `materialise_shifts`, `cancel_duty` only.
- **Retention:** Permanent.

#### `public.coverage_requests`

An offer to cover a duty (DB:80-86). Versioned, conditional, never deleted.

- **Block:** M5-3 (0100-0199). **Decisions:** D9, D25, D26, D27, Q11, Q15. **Replaces:** `session_shares` (`archive/backend/supabase_tables_update.sql:68-81`, retired, not migrated: DB:33).
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `duty_id` | `uuid not null references public.duties(id) on delete restrict` |
| `arranger_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `substitute_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `created_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `status` | `text not null default 'pending' check (status in ('pending','accepted','declined','cancelled','expired','replaced','revoked'))` |
| `version` | `integer not null default 1 check (version >= 1)` |
| `time_zone` | `text not null` |
| `shift_starts_at` | `timestamptz not null` |
| `shift_ends_at` | `timestamptz not null` |
| `offered_at` | `timestamptz not null default now()` |
| `expires_at` | `timestamptz not null` |
| `accepted_at` | `timestamptz` |
| `access_start` | `timestamptz` |
| `access_end` | `timestamptz` |
| `ended_at` | `timestamptz` |
| `replaces_id` | `uuid references public.coverage_requests(id) on delete restrict` |

Constraints:

- `check (arranger_account_id <> substitute_account_id)`
- `check (expires_at <= shift_ends_at)`
- `check (status <> 'accepted' or (accepted_at is not null and access_start is not null and access_end is not null))`
- `check (access_end is null or access_end > access_start)`
- `unique (id, duty_id)`

Indexes:

- `create index coverage_requests_duty_idx on public.coverage_requests (duty_id, status)`
- `create index coverage_requests_substitute_idx on public.coverage_requests (substitute_account_id, status, access_end)`

- **Tenancy:** Through duty: centre, program, family of the shift.
- **Access:** Select: arranger, substitute, responsible supervisor of the session, programmer overseeing (program, centre) at any time (history review; no roster access). Insert/update: only the coverage RPCs. Delete: nobody. A pending, declined, expired or cancelled row never grants access.
- **Retention:** Permanent history.
- **Never store:** No reasons for absence, no names, no roster data (STAFF:64).

#### `public.coverage_meetings`

Meetings covered by a request. `holds` is true only while the accepted request is in force; it carries the overlap guard.

- **Block:** M5-3 (0100-0199). **Decisions:** D25, D26. **Replaces:** new.
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `request_id` | `uuid not null` |
| `duty_id` | `uuid not null` |
| `meeting_id` | `uuid not null references public.meetings(id) on delete restrict` |
| `holds` | `boolean not null default false` |

Constraints:

- `primary key (request_id, meeting_id)`
- `foreign key (request_id, duty_id) references public.coverage_requests(id, duty_id) on delete restrict`

Indexes:

- `create unique index coverage_meetings_one_holder on public.coverage_meetings (duty_id, meeting_id) where holds`

- **Tenancy:** Through request.
- **Access:** Select: as coverage_requests. Writes: coverage RPCs only. The partial unique index is the exclusion that makes the second of two competing replacements fail.
- **Retention:** Permanent.

#### `public.coverage_events`

Append-only history of every version, actor and time (DB:82).

- **Block:** M5-3 (0100-0199). **Decisions:** D9, D26. **Replaces:** new.
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `id` | `bigint generated always as identity primary key` |
| `request_id` | `uuid not null references public.coverage_requests(id) on delete restrict` |
| `version` | `integer not null` |
| `action` | `text not null check (action in ('offered','accepted','declined','cancelled','expired','replaced','revoked','replacement_offered'))` |
| `actor_account_id` | `uuid` |
| `actor_capacity` | `text not null check (actor_capacity in ('arranger','substitute','manager','system'))` |
| `at` | `timestamptz not null default now()` |

Indexes:

- `create index coverage_events_request_idx on public.coverage_events (request_id, id)`

Triggers on this table:

- coverage_events_append_only (before update or delete): always raise

- **Tenancy:** Through request.
- **Access:** As coverage_requests, select only.
- **Retention:** Permanent.
- **Never store:** No names, reasons, roster or notes. actor_account_id has no FK.

#### `public.schematics`

Layout of classes, spaces and instructors. Stores instructor IDs, never names (DB:74).

- **Block:** M5-3 (0100-0199). **Decisions:** D2, DB:74. **Replaces:** `schematics` (`archive/backend/supabase_schema_reconcile.sql:82-88`); adds revision (WL:160: no version check today).
- **Build level:** 6.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid primary key references public.sessions(id) on delete cascade` |
| `data` | `jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 1048576)` |
| `revision` | `integer not null default 1 check (revision >= 1)` |
| `updated_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `updated_at` | `timestamptz not null default now()` |

Triggers on this table:

- schematics_no_names (before insert or update): an allow-list (amended after security review): the data holds only the keys `version` (1), `cover` (boolean), `assignments` (at most 200 objects of `instructorId`, `classIds`, `lane`, `order`) and `spaces` (at most 200 objects of `id` (machine token), `kind` (lane|area|deck|bench|board), `x`, `y`, `w`, `h`, `classId`, `instructorId`); instructor and class references must be ids of this session; no free-text label of any kind is accepted
- schematics_no_truncate, lesson_plans_no_truncate, request_assignments_no_truncate (before truncate) (amended after security review)

- **Tenancy:** session_id.
- **Access:** Select: responsible supervisor, overseeing programmer, class-linked instructors of the session (read only). Write: `save_schematic(p_session, p_data, p_expected_revision)` by responsible supervisor or overseeing programmer; stale revision refused.
- **Retention:** With session.
- **Never store:** No instructor or participant names.

#### `public.request_assignments`

Which instructor an event was requested for, scoped by program and centre (BE:57, STAFF:210).

- **Block:** M5-3 (0100-0199). **Decisions:** D3, D7. **Replaces:** `request_assignments` (`archive/backend/supabase_tables.sql:60-68`, policy `archive/backend/supabase_rls_reset.sql:409-417`: all signed-in read).
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `program_id` | `uuid not null references public.programs(id) on delete restrict` |
| `centre_id` | `uuid not null references public.centres(id) on delete restrict` |
| `event_id` | `public.label_text not null` |
| `term` | `public.label_text not null` |
| `instructor_label` | `public.label_text not null` |
| `created_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `unique (program_id, centre_id, term, event_id)`

- **Tenancy:** program_id + centre_id.
- **Access:** Select, insert, update, delete: a programmer overseeing (program, centre). Select only: a designated supervisor of that program who is responsible for a session at that centre. Everyone else, a new Instructor and a Camps programmer: none.
- **Retention:** Permanent; programmer may delete.
- **Never store:** No participant names. instructor_label is a staff name.

#### `public.lesson_plans`

Weekly lesson plan rows for a class. Works with no Team (D24).

- **Block:** M5-3 (0100-0199). **Decisions:** D24, D21. **Replaces:** `instructor_plans` (`archive/backend/supabase_lesson_plans.sql:2-8`).
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid not null` |
| `class_id` | `uuid not null` |
| `week` | `date not null` |
| `rows` | `jsonb not null check (jsonb_typeof(rows) = 'array' and pg_column_size(rows) <= 262144)` |
| `revision` | `integer not null default 1 check (revision >= 1)` |
| `updated_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `primary key (class_id, week)`
- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`

Triggers on this table:

- lesson_plans_valid (before insert or update): port of `validate_instructor_plan` (`archive/backend/supabase_lesson_plans.sql:46`) and workout validation (`supabase_lesson_plan_workouts.sql`); week must be an `instructor_weeks` date of the session

- **Tenancy:** class_id.
- **Access:** Select/insert/update: account with `can_open_class` (own link, or instructor coverage in window) via `save_lesson_plan(class, week, rows, expected_revision)`. Select only: responsible supervisor. Delete: nobody. Unlinking ends access immediately; plans stay with the class.
- **Retention:** With session.
- **Never store:** No participant names or contact data in rows (browser lint, server size bound).


##### Block M5-4 (0200-0299): 20 tables

#### `public.curriculum_versions`

Versioned curriculum per program (DB:90).

- **Block:** M5-4 (0200-0299). **Decisions:** D4, D16. **Replaces:** `result_curriculum.version` (`archive/backend/supabase_results_sync.sql:12`).
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `program_id` | `uuid not null references public.programs(id) on delete restrict` |
| `version` | `public.label_text not null` |
| `activity_set_ref` | `public.label_text` |
| `created_at` | `timestamptz not null default now()` |
| `retired_at` | `timestamptz` |

Constraints:

- `unique (program_id, version)`
- `unique (id, program_id)`

- **Tenancy:** program_id.
- **Access:** Select: authenticated. Writes: owner/seed migration only (generated by `scripts/generate-result-curriculum.py`).
- **Retention:** Permanent.

#### `public.curriculum_skills`

Skill criteria by curriculum version.

- **Block:** M5-4 (0200-0299). **Decisions:** D4. **Replaces:** `result_curriculum` (`archive/backend/supabase_results_sync.sql:12`); rows re-seeded from `backend/migrations-pending/20261124093431_result_curriculum_reportcards.sql` generator output.
- **Build level:** 2.

| Column | Definition |
| --- | --- |
| `curriculum_version_id` | `uuid not null references public.curriculum_versions(id) on delete restrict` |
| `skill_id` | `public.label_text not null` |
| `level` | `public.label_text not null` |
| `criteria` | `jsonb not null` |

Constraints:

- `primary key (curriculum_version_id, skill_id)`

- **Tenancy:** Through version.
- **Access:** As curriculum_versions.
- **Retention:** Permanent.

#### `public.report_card_forms`

A report card PDF form version for a program, tied to its curriculum version.

- **Block:** M5-4 (0200-0299). **Decisions:** D4, D34. **Replaces:** `reportcards-1235f5a7e24f` catalogue rows.
- **Build level:** 2.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `program_id` | `uuid not null references public.programs(id) on delete restrict` |
| `form_version` | `integer not null check (form_version >= 1)` |
| `pdf_ref` | `public.label_text not null` |
| `curriculum_version_id` | `uuid not null` |
| `published_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (curriculum_version_id, program_id) references public.curriculum_versions(id, program_id) on delete restrict`
- `unique (program_id, form_version)`
- `unique (id, program_id)`

- **Tenancy:** program_id.
- **Access:** As curriculum_versions.
- **Retention:** Permanent.
- **Never store:** pdf_ref is an opaque reference or content hash, not a path.

#### `public.report_card_form_maps`

Field map for one level on one form (Parent and Tot share a form, separate maps).

- **Block:** M5-4 (0200-0299). **Decisions:** D4. **Replaces:** frontend `shared/report-cards` maps.
- **Build level:** 3.

| Column | Definition |
| --- | --- |
| `form_id` | `uuid not null references public.report_card_forms(id) on delete restrict` |
| `level` | `public.label_text not null` |
| `map` | `jsonb not null` |

Constraints:

- `primary key (form_id, level)`

- **Tenancy:** Through form.
- **Access:** As curriculum_versions.
- **Retention:** Permanent.

#### `public.report_templates`

A session report template for one program and exactly one centre or family (D32). Survives author departure.

- **Block:** M5-4 (0200-0299). **Decisions:** D4, D32. **Replaces:** `session_reports` fixed form (`archive/backend/supabase_schema_reconcile.sql:154-161`).
- **Build level:** 1.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `program_id` | `uuid not null references public.programs(id) on delete restrict` |
| `centre_id` | `uuid references public.centres(id) on delete restrict` |
| `family_id` | `uuid references public.families(id) on delete restrict` |
| `title` | `public.label_text not null` |
| `author_account_id` | `uuid references public.profiles(id) on delete set null` |
| `latest_version_no` | `integer not null default 0 check (latest_version_no >= 0)` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `check ((centre_id is null) <> (family_id is null))`
- `unique (id, program_id)`

Indexes:

- `create index report_templates_scope on public.report_templates (program_id, centre_id, family_id)`

- **Tenancy:** program_id + centre or family; responsibility rechecked on every draft change, publish, preview, retrieval and export.
- **Access:** Select: a programmer whose active scope covers the template's full scope (centre scope covers centre templates; family scope covers family and, for centre templates, member centres); supervisors with a session in the template's scope (published versions only, via report_template_versions). Camps-only programmer: none. Insert/update/delete: RPCs `create_report_template`, `save_report_template_draft`, `publish_report_template` only; a single-centre programmer cannot create or publish family-scope. Delete: nobody.
- **Retention:** Permanent.
- **Never store:** author_account_id is audit; removing the appointment never removes the template.

#### `public.report_template_drafts`

The one mutable draft of a template, guarded by a revision (stale drafts rejected).

- **Block:** M5-4 (0200-0299). **Decisions:** D32. **Replaces:** new.
- **Build level:** 2.

| Column | Definition |
| --- | --- |
| `template_id` | `uuid primary key references public.report_templates(id) on delete restrict` |
| `revision` | `integer not null default 1 check (revision >= 1)` |
| `fields` | `jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array' and pg_column_size(fields) <= 262144)` |
| `updated_by_account_id` | `uuid references public.profiles(id) on delete set null` |
| `updated_at` | `timestamptz not null default now()` |

- **Tenancy:** Through template.
- **Access:** Select/insert/update: through `save_report_template_draft(p_template, p_expected_revision, p_fields)` for programmers whose scope covers the template now. No delete.
- **Retention:** Permanent.
- **Never store:** No participant data.

#### `public.report_template_versions`

Immutable published version (ordered fields, types, labels, choices, validation rules).

- **Block:** M5-4 (0200-0299). **Decisions:** D32. **Replaces:** new.
- **Build level:** 2.

| Column | Definition |
| --- | --- |
| `template_id` | `uuid not null references public.report_templates(id) on delete restrict` |
| `version_no` | `integer not null check (version_no >= 1)` |
| `title` | `public.label_text not null` |
| `fields` | `jsonb not null check (jsonb_typeof(fields) = 'array')` |
| `published_by_account_id` | `uuid references public.profiles(id) on delete set null` |
| `published_at` | `timestamptz not null default now()` |

Constraints:

- `primary key (template_id, version_no)`

Triggers on this table:

- report_template_versions_immutable (before update or delete): always raise

- **Tenancy:** Through template.
- **Access:** Select: as templates (published rows). Insert: only `publish_report_template` (atomic: allocate version_no = latest_version_no + 1 under row lock, copy draft, bump latest). No update, no delete.
- **Retention:** Permanent.

#### `public.report_submissions`

A completed report bound to its session, author and exact template version.

- **Block:** M5-4 (0200-0299). **Decisions:** D4, D32, PRIV:28. **Replaces:** `session_reports` (`archive/backend/supabase_schema_reconcile.sql:154`).
- **Build level:** 6.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `template_id` | `uuid not null` |
| `version_no` | `integer not null` |
| `author_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `answers` | `jsonb not null check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 65536)` |
| `revision` | `integer not null default 1 check (revision >= 1)` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (template_id, version_no) references public.report_template_versions(template_id, version_no) on delete restrict`

Indexes:

- `create index report_submissions_session_idx on public.report_submissions (session_id, updated_at desc)`

Triggers on this table:

- report_submissions_scope (before insert or update): template.program_id = session.program_id and (template.centre_id = session.centre_id or session.centre_id in the family's active centres); free-text answers bounded by field rules

- **Tenancy:** session_id (program and centre) + template version.
- **Access:** Select/insert/update: author while they can still open the session (responsible supervisor or assigned/covering duty), the responsible supervisor and an overseeing programmer (read). Delete: author within 24 h of creation via `delete_report_submission` (undefined, U9). Rendering uses the stored version, never the latest.
- **Retention:** Permanent. U9.
- **Never store:** Identifying free text is discouraged and length-bounded; no participant names by design.

#### `public.report_card_count_sets`

Per-session revision guard for the report-card totals (replace atomically).

- **Block:** M5-4 (0200-0299). **Decisions:** D11, DB:96. **Replaces:** new.
- **Build level:** 6.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid primary key references public.sessions(id) on delete cascade` |
| `revision` | `integer not null default 1 check (revision >= 1)` |
| `updated_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `updated_at` | `timestamptz not null default now()` |

- **Tenancy:** session_id.
- **Access:** As report_card_counts; only `replace_report_card_counts` writes.
- **Retention:** With session.

#### `public.report_card_counts`

One non-negative card count per session and session instructor (DB:96, BE:83-94). Seven plus five equals twelve.

- **Block:** M5-4 (0200-0299). **Decisions:** D11, D32. **Replaces:** `report_cards` (`archive/backend/supabase_tables.sql:48-58`; unique index omits session id, `supabase_tables.sql:65-70`).
- **Build level:** 7.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid not null references public.report_card_count_sets(session_id) on delete cascade` |
| `session_instructor_id` | `uuid not null` |
| `card_count` | `integer not null check (card_count between 0 and 1000)` |
| `author_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `revision` | `integer not null check (revision >= 1)` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `primary key (session_id, session_instructor_id)`
- `foreign key (session_id, session_instructor_id) references public.session_instructors(session_id, id) on delete restrict`

- **Tenancy:** session_id.
- **Access:** Select: responsible supervisor, overseeing programmer (totals for twelve = seven + five), linked instructors of the session (own row only). Write: `replace_report_card_counts(p_session, p_expected_revision, p_counts)` by responsible supervisor or overseeing programmer; empty confirmed set clears only that session; every active session_instructor needs an entry or the call refuses.
- **Retention:** With session.
- **Never store:** No participant rows.

#### `public.enrolments`

Opaque enrolment IDs scoped to a class and session (DB:100). No names, no contacts.

- **Block:** M5-4 (0200-0299). **Decisions:** D5, D8, D27. **Replaces:** `result_enrollments.enrollment_id` and name hashes (`archive/backend/supabase_schema_reconcile.sql:214-222`).
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `session_id` | `uuid not null` |
| `class_id` | `uuid not null` |
| `active` | `boolean not null default true` |
| `created_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`
- `unique (session_id, id)`
- `unique (class_id, id)`

- **Tenancy:** session_id + class_id.
- **Access:** Select: `can_open_class` holders for the class; responsible supervisor. Insert/update: `register_enrolments` (supervisor or overseeing programmer) and `result_registry` (M5-5). Delete: nobody (inactive stays, DB:102).
- **Retention:** With session.
- **Never store:** No name, phone, email, birth date, medical data.

#### `public.enrolment_aliases`

Match keys that let a reimport resolve to the same enrolment. Sensitive: treat as personal data (PRIV:26).

- **Block:** M5-4 (0200-0299). **Decisions:** D5, D8. **Replaces:** `result_aliases` (`archive/backend/supabase_results_sync.sql:6`) and `student_name_hash` (unsalted SHA-256 of names, WL:159).
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid not null` |
| `enrolment_id` | `uuid not null` |
| `match_key` | `public.sha256_hex not null` |

Constraints:

- `primary key (session_id, enrolment_id, match_key)`
- `unique (session_id, match_key)`
- `foreign key (session_id, enrolment_id) references public.enrolments(session_id, id) on delete cascade`

- **Tenancy:** session_id.
- **Access:** No select for any client role and no select for the device (token) path. Read/write only inside definer functions (`result_registry`, `register_enrolments`, `save_custom_roster_group`). service_role: none.
- **Retention:** With session.
- **Never store:** Never returned by any API; never logged. Scheme undefined (U4).

#### `public.custom_roster_groups`

A custom group built from fresh imports, keyed by enrolment IDs.

- **Block:** M5-4 (0200-0299). **Decisions:** D7, D27. **Replaces:** `custom_rosters` (`archive/backend/supabase_tables.sql:36-46`).
- **Build level:** 7.

| Column | Definition |
| --- | --- |
| `id` | `uuid primary key` |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `owner_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `label` | `public.label_text not null` |
| `weekday` | `smallint check (weekday between 1 and 7)` |
| `session_instructor_id` | `uuid` |
| `revision` | `integer not null default 1` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (session_id, session_instructor_id) references public.session_instructors(session_id, id) on delete restrict`
- `unique (session_id, id)`

- **Tenancy:** session_id + owner.
- **Access:** Select/insert/update/delete: the owner while the owner has `can_open_supervisor` for the session; the responsible supervisor reads. Instructors: none.
- **Retention:** With session.
- **Never store:** No names (label is a group label, not a person).

#### `public.custom_roster_group_classes`

Source classes of a custom group.

- **Block:** M5-4 (0200-0299). **Decisions:** D7. **Replaces:** `custom_rosters.source_codes text[]`.
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `group_id` | `uuid not null` |
| `session_id` | `uuid not null` |
| `class_id` | `uuid not null` |

Constraints:

- `primary key (group_id, class_id)`
- `foreign key (session_id, group_id) references public.custom_roster_groups(session_id, id) on delete cascade`
- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`

- **Tenancy:** Through group.
- **Access:** As custom_roster_groups.
- **Retention:** With group.

#### `public.custom_roster_members`

Enrolments in a custom group.

- **Block:** M5-4 (0200-0299). **Decisions:** D7. **Replaces:** `custom_rosters.student_hashes text[]`.
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `group_id` | `uuid not null` |
| `session_id` | `uuid not null` |
| `enrolment_id` | `uuid not null` |

Constraints:

- `primary key (group_id, enrolment_id)`
- `foreign key (session_id, group_id) references public.custom_roster_groups(session_id, id) on delete cascade`
- `foreign key (session_id, enrolment_id) references public.enrolments(session_id, id) on delete cascade`

- **Tenancy:** Through group.
- **Access:** As custom_roster_groups.
- **Retention:** With group.

#### `public.roster_class_level_edits`

Level override for a whole class.

- **Block:** M5-4 (0200-0299). **Decisions:** D27. **Replaces:** `roster_level_edits` (`archive/backend/supabase_schema_reconcile.sql:201-210`).
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `class_id` | `uuid primary key references public.classes(id) on delete cascade` |
| `session_id` | `uuid not null` |
| `level` | `public.label_text not null` |
| `updated_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`

- **Tenancy:** class_id.
- **Access:** Select: `can_open_class` holders. Insert/update/delete: responsible supervisor (or supervisor substitute covering the class) - instructors cannot (STAFF:89 'no staff-wide roster edits'; WL frozen: allow_roster_edits share flag retired).
- **Retention:** With session.

#### `public.roster_enrolment_level_edits`

Level override for one enrolment.

- **Block:** M5-4 (0200-0299). **Decisions:** D5, D27. **Replaces:** `roster_student_level_edits` keyed by `student_name_hash` (`archive/backend/supabase_schema_reconcile.sql:214`).
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `class_id` | `uuid not null` |
| `enrolment_id` | `uuid not null` |
| `session_id` | `uuid not null` |
| `level` | `public.label_text not null` |
| `updated_by_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `primary key (class_id, enrolment_id)`
- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`
- `foreign key (class_id, enrolment_id) references public.enrolments(class_id, id) on delete cascade`

- **Tenancy:** class_id.
- **Access:** As roster_class_level_edits.
- **Retention:** With session.
- **Never store:** No name hash.

#### `public.print_baselines`

Last accepted roster change indicator per class (computed in the browser).

- **Block:** M5-4 (0200-0299). **Decisions:** D5, D7. **Replaces:** `roster_class_hashes` (`archive/backend/supabase_roster_print_updates.sql:4-10`).
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `class_id` | `uuid primary key references public.classes(id) on delete cascade` |
| `session_id` | `uuid not null` |
| `hash_version` | `smallint not null check (hash_version >= 1)` |
| `roster_hash` | `public.sha256_hex not null` |
| `class_details` | `jsonb not null default '{}'::jsonb check (app_private.class_details_ok(class_details))` |
| `updated_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`

- **Tenancy:** class_id.
- **Access:** Select: `can_open_class` holders. Writes: `sync_print_baselines`, `resolve_print_updates` (RPC) by responsible supervisor or supervisor substitute.
- **Retention:** With session.
- **Never store:** class_details may hold only code, level, times, weekday, capacity and counts (checked); no names; roster_hash is sensitive, never in logs.

#### `public.print_updates`

Pending print update for a class (revision lets 'confirm rev 2 leaves rev 3 queued').

- **Block:** M5-4 (0200-0299). **Decisions:** D5. **Replaces:** `roster_print_updates` (`archive/backend/supabase_roster_print_updates.sql:12-19`).
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `class_id` | `uuid primary key references public.print_baselines(class_id) on delete cascade` |
| `roster_hash` | `public.sha256_hex not null` |
| `revision` | `uuid not null default gen_random_uuid()` |
| `changed_at` | `timestamptz not null default now()` |

- **Tenancy:** class_id.
- **Access:** As print_baselines.
- **Retention:** With session.

#### `public.session_notes`

Staff notes about a session. Staff reference replaces free-text employee names.

- **Block:** M5-4 (0200-0299). **Decisions:** D5, D27. **Replaces:** `session_notes` (`archive/backend/supabase_schema_reconcile.sql:141-149`); `employee_name` text replaced by subject_staff_id.
- **Build level:** 6.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `author_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `note_type` | `text not null check (note_type in ('general','recognition','feedback','coaching','todo'))` |
| `body` | `public.note_text not null` |
| `subject_staff_id` | `uuid references public.staff(id) on delete set null` |
| `done` | `boolean not null default false` |
| `created_at` | `timestamptz not null default now()` |
| `updated_at` | `timestamptz not null default now()` |

Indexes:

- `create index session_notes_session_idx on public.session_notes (session_id, created_at)`

- **Tenancy:** session_id.
- **Access:** Select: author; responsible supervisor; overseeing programmer. Insert: author with `can_open_supervisor` (supervisors) or `can_open_class` for a class of the session (instructors, own notes). Update/delete: author only. Instructors never read others' notes.
- **Retention:** With session.
- **Never store:** Body is length-bounded (2000); free text may be typed by staff: the field design must discourage identifying participants.


##### Block M5-5 (0300-0399): 8 tables

#### `public.result_datasets`

Dataset identity for a session (tablet contract).

- **Block:** M5-5 (0300-0399). **Decisions:** D8, D11. **Replaces:** `result_datasets` (`archive/backend/supabase_results_sync.sql:3`).
- **Build level:** 6.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid primary key references public.sessions(id) on delete cascade` |
| `dataset_id` | `text not null` |

- **Tenancy:** session_id.
- **Access:** Select: responsible supervisor, instructors with a class in the session (dataset id only). Writes: `result_registry`. Device (token) path: through RPCs only.
- **Retention:** With session.

#### `public.result_courses`

Course (class) identity in the results registry.

- **Block:** M5-5 (0300-0399). **Decisions:** D8. **Replaces:** `result_courses` (`archive/backend/supabase_results_sync.sql:4`): class_id now points to `classes`, instructor_id to `session_instructors`.
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid not null references public.result_datasets(session_id) on delete cascade` |
| `source_id` | `text not null` |
| `class_id` | `uuid not null` |
| `session_instructor_id` | `uuid not null` |
| `lesson_dates` | `jsonb not null check (jsonb_typeof(lesson_dates) = 'array')` |

Constraints:

- `primary key (session_id, source_id)`
- `unique (session_id, class_id)`
- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`
- `foreign key (session_id, session_instructor_id) references public.session_instructors(session_id, id) on delete restrict`

- **Tenancy:** session_id + class_id.
- **Access:** As result_datasets.
- **Retention:** With session.

#### `public.result_enrollments`

Enrolment per course with its source id (tablet contract field enrollmentId).

- **Block:** M5-5 (0300-0399). **Decisions:** D8, DB:102. **Replaces:** `result_enrollments` (`archive/backend/supabase_results_sync.sql:5`); `result_aliases` retired in favour of `enrolment_aliases`.
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid not null` |
| `course_id` | `text not null` |
| `source_id` | `text not null` |
| `enrolment_id` | `uuid not null` |
| `active` | `boolean not null default true` |

Constraints:

- `primary key (session_id, course_id, source_id)`
- `unique (session_id, enrolment_id)`
- `foreign key (session_id, course_id) references public.result_courses(session_id, source_id) on delete cascade`
- `foreign key (session_id, enrolment_id) references public.enrolments(session_id, id) on delete cascade`

- **Tenancy:** session_id.
- **Access:** As result_datasets. Inactive rows are preserved.
- **Retention:** With session.
- **Never store:** API/JSON keeps the tablet spelling `enrollmentId`; the column spelling is `enrolment_id`.

#### `public.result_grants`

Tablet read and upload grants. Valid only while the creator and the instructor still have current authority.

- **Block:** M5-5 (0300-0399). **Decisions:** D8, D27, D31. **Replaces:** `result_grants` (`archive/backend/supabase_results_sync.sql:7`); `revoked boolean` replaced by revoked_at; checks against current assignment/coverage added.
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `creator_account_id` | `uuid not null references public.profiles(id) on delete restrict` |
| `session_instructor_id` | `uuid not null` |
| `class_ids` | `uuid[] not null` |
| `enrolment_ids` | `uuid[] not null` |
| `upload_hash` | `public.sha256_hex not null unique` |
| `read_hash` | `public.sha256_hex not null unique` |
| `expires_at` | `timestamptz not null default now() + interval '30 days'` |
| `read_expires_at` | `timestamptz not null default now() + interval '12 hours'` |
| `coverage_request_id` | `uuid references public.coverage_requests(id) on delete restrict` |
| `revoked_at` | `timestamptz` |
| `created_at` | `timestamptz not null default now()` |

Constraints:

- `foreign key (session_id, session_instructor_id) references public.session_instructors(session_id, id) on delete restrict`
- `check (upload_hash <> read_hash)`
- `check (read_expires_at <= expires_at)`

Indexes:

- `create index result_grants_session_idx on public.result_grants (session_id)`

Triggers on this table:

- result_grants_validate (before insert): every class_ids element belongs to the session and to session_instructor_id; every enrolment_ids element belongs to one of those classes; when coverage_request_id is set, expires_at and read_expires_at are clamped to coverage_requests.access_end

- **Tenancy:** session_id.
- **Access:** Select/revoke: the creator, the responsible supervisor, overseeing programmer (no hashes returned). Insert: only `result_mint` (service role call on behalf of creator). The device path never reads the table directly. Grants stop working when: expired, revoked, the creator no longer has `can_open_supervisor` or class access, a listed class is no longer linked to the instructor, coverage ended (coverage_request_id) or the instructor link was removed.
- **Retention:** Hashes deleted 90 days after the later expiry (U6).
- **Never store:** Never the raw token; only SHA-256 of a 256-bit random token.

#### `public.result_records`

Current record per record id (attendance, attempts, outcomes). Includes website-only `outcome:<enrolmentId>` rows.

- **Block:** M5-5 (0300-0399). **Decisions:** D8, D27, D30. **Replaces:** `result_records` (`archive/backend/supabase_results_sync.sql:8`).
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `record_id` | `text not null` |
| `class_id` | `uuid not null` |
| `enrolment_id` | `uuid not null` |
| `revision` | `integer not null check (revision >= 1)` |
| `record` | `jsonb not null` |

Constraints:

- `primary key (session_id, record_id)`
- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`
- `foreign key (session_id, enrolment_id) references public.enrolments(session_id, id) on delete cascade`

- **Tenancy:** session_id + class_id.
- **Access:** No direct client select. Reads via `result_snapshot`, which filters by `can_open_class` (account path) or a valid read grant (device path; outcome records excluded from device path).
- **Retention:** With session.
- **Never store:** No names; record holds enrolment id and marks only.

#### `public.result_history`

Every revision of every record, deletions included.

- **Block:** M5-5 (0300-0399). **Decisions:** D8. **Replaces:** `result_history` (`archive/backend/supabase_results_sync.sql:9`).
- **Build level:** 6.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `record_id` | `text not null` |
| `revision` | `integer not null` |
| `record` | `jsonb not null` |

Constraints:

- `primary key (session_id, record_id, revision)`

- **Tenancy:** session_id.
- **Access:** As result_records.
- **Retention:** With session.

#### `public.result_operations`

Unique operation receipts per session so retries apply once.

- **Block:** M5-5 (0300-0399). **Decisions:** D8, D30. **Replaces:** `result_operations` (`archive/backend/supabase_results_sync.sql:10`); adds received_at.
- **Build level:** 6.

| Column | Definition |
| --- | --- |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `operation_id` | `uuid not null` |
| `operation_hash` | `text not null` |
| `operation` | `jsonb` |
| `receipt` | `jsonb not null` |
| `received_at` | `timestamptz not null default now()` |

Constraints:

- `primary key (session_id, operation_id)`

- **Tenancy:** session_id.
- **Access:** As result_records.
- **Retention:** With session.

#### `public.result_conflicts`

Conflicts awaiting a supervisor's decision.

- **Block:** M5-5 (0300-0399). **Decisions:** D8, D27. **Replaces:** `result_conflicts` (`archive/backend/supabase_results_sync.sql:11`); resolution now constrained (WL:155).
- **Build level:** 8.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `class_id` | `uuid not null` |
| `operation` | `jsonb not null` |
| `current_record` | `jsonb` |
| `success` | `boolean not null` |
| `resolved` | `boolean not null default false` |
| `resolution` | `text check (resolution in ('current','incoming'))` |
| `resolved_by_account_id` | `uuid references public.profiles(id) on delete restrict` |
| `resolved_at` | `timestamptz` |

Constraints:

- `foreign key (session_id, class_id) references public.classes(session_id, id) on delete cascade`

- **Tenancy:** session_id + class_id.
- **Access:** Select/resolve: responsible supervisor or supervisor substitute covering the session via `result_admin`. Instructors: none. Device path: none.
- **Retention:** With session.


##### Block M5-6 (0400-0499): 6 tables

#### `public.workspace_keys`

Recovery keys for roster and pending edits, separate from any content (DB:106, PRIV:127). Owned by role app_key_custodian.

- **Block:** M5-6 (0400-0499). **Decisions:** D5, D29, D30. **Replaces:** new (in-browser keys only today).
- **Build level:** 9.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `account_id` | `uuid not null references public.profiles(id) on delete cascade` |
| `kind` | `text not null check (kind in ('roster','pending_edits'))` |
| `work_id` | `text not null check (work_id ~ '^[0-9a-f-]{36}$')` |
| `session_id` | `uuid references public.sessions(id) on delete cascade` |
| `coverage_request_id` | `uuid references public.coverage_requests(id) on delete set null` |
| `key_material` | `bytea not null check (octet_length(key_material) = 32)` |
| `original_at` | `timestamptz not null` |
| `created_at` | `timestamptz not null default now()` |
| `expires_at` | `timestamptz not null` |
| `not_after` | `timestamptz` |
| `last_released_at` | `timestamptz` |
| `revoked_at` | `timestamptz` |
| `revoke_reason` | `text check (revoke_reason in ('sign_out','authority_ended','coverage_ended','expired','replaced'))` |

Constraints:

- `check (kind <> 'roster' or expires_at <= original_at + interval '8 hours')`
- `check (kind <> 'pending_edits' or expires_at <= original_at + interval '24 hours')`
- `check (expires_at > original_at)`
- `check ((revoked_at is null) = (revoke_reason is null))`

Indexes:

- `create unique index workspace_keys_active on public.workspace_keys (account_id, kind, work_id) where revoked_at is null`
- `create index workspace_keys_expiry on public.workspace_keys (expires_at)`

- **Tenancy:** account_id + opaque work_id.
- **Access:** anon, authenticated: none (no table privilege). Only `issue_workspace_key`, `release_workspace_key`, `revoke_workspace_keys` (owned by app_key_custodian). A key is released only to its own account, online, while now < least(expires_at, not_after), not revoked, and (kind roster) the account still passes `can_open_class` for the session, or (kind pending_edits) still has access to the same work. Refresh, unlock and reconnection never extend expires_at.
- **Retention:** Rows deleted by `purge_short_lived` 1 hour after expires_at or revoked_at; key bytes zeroed (set to repeat('\x00')) at revoke/expiry before delete.
- **Never store:** Never stored with ciphertext; never in logs, audit or events; no names, free text or tokens.

#### `public.handoffs`

Explicit, one-use, 15-minute transfer of names between two accounts (D31). Metadata only.

- **Block:** M5-6 (0400-0499). **Decisions:** D8, D27, D31, Q10. **Replaces:** in-memory `device-shares` registry in Go (`backend/internal/http/handlers/device_shares.go`, WL:153).
- **Build level:** 10.

| Column | Definition |
| --- | --- |
| `id` | `uuid not null default gen_random_uuid() primary key` |
| `ref_hash` | `public.sha256_hex not null unique` |
| `kind` | `text not null default 'names' check (kind in ('names','device_package'))` |
| `sender_account_id` | `uuid not null references public.profiles(id) on delete cascade` |
| `recipient_account_id` | `uuid not null references public.profiles(id) on delete cascade` |
| `session_id` | `uuid not null references public.sessions(id) on delete cascade` |
| `field_scope` | `text not null default 'roster_names' check (field_scope in ('roster_names'))` |
| `sender_basis_kind` | `text not null check (sender_basis_kind in ('class_link','coverage','supervisor_responsibility','supervisor_duty'))` |
| `sender_basis_id` | `uuid not null` |
| `recipient_basis_kind` | `text not null check (recipient_basis_kind in ('class_link','coverage','supervisor_responsibility','supervisor_duty'))` |
| `recipient_basis_id` | `uuid not null` |
| `permission_deadline` | `timestamptz` |
| `created_at` | `timestamptz not null default now()` |
| `expires_at` | `timestamptz not null` |
| `claimed_at` | `timestamptz` |
| `claimed_by_account_id` | `uuid references public.profiles(id) on delete set null` |
| `content_delivered_at` | `timestamptz` |
| `revoked_at` | `timestamptz` |
| `revoke_reason` | `text check (revoke_reason in ('cancelled_by_sender','sender_authority_ended','recipient_authority_ended','coverage_cancelled','shift_cancelled','account_disabled'))` |
| `result_grant_id` | `uuid references public.result_grants(id) on delete set null` |
| `claim_secret_hash` | `public.sha256_hex` |

Constraints:

- `check (expires_at > created_at and expires_at <= created_at + interval '15 minutes')`
- `check (permission_deadline is null or expires_at <= permission_deadline)`
- `check (sender_account_id <> recipient_account_id)`
- `check ((revoked_at is null) = (revoke_reason is null))`
- `check (claimed_at is null or claimed_by_account_id is not null or kind = 'device_package')`
- `check (kind <> 'device_package' or claim_secret_hash is not null)`

Indexes:

- `create index handoffs_sender_idx on public.handoffs (sender_account_id, created_at)`
- `create index handoffs_recipient_idx on public.handoffs (recipient_account_id, created_at)`
- `create index handoffs_purge_idx on public.handoffs (expires_at)`

Triggers on this table:

- handoffs_no_revival (before update): revoked_at, claimed_at never move back to null; expires_at immutable after insert

- **Tenancy:** sender, recipient, session.
- **Access:** authenticated: select rows where sender or recipient (metadata only, no ref, no content). Insert/update only through `prepare_handoff`, `claim_handoff`, `cancel_handoff`. A claim succeeds once, before expires_at, when unrevoked, recipient = caller (device_package: claim secret instead), both parties still have current authority (sender judged on the underlying duty, not a login), shift not cancelled, server clock only.
- **Retention:** Rows deleted 24 hours after the earlier of expiry, claim, revocation.
- **Never store:** No names, payload, claim secret in clear. Only SHA-256 of ref.

#### `public.handoff_classes`

Classes included in a handoff.

- **Block:** M5-6 (0400-0499). **Decisions:** D31, D27. **Replaces:** new.
- **Build level:** 11.

| Column | Definition |
| --- | --- |
| `handoff_id` | `uuid not null references public.handoffs(id) on delete cascade` |
| `class_id` | `uuid not null references public.classes(id) on delete cascade` |

Constraints:

- `primary key (handoff_id, class_id)`

- **Tenancy:** Through handoff.
- **Access:** As handoffs (select by parties).
- **Retention:** With handoff.

#### `public.handoff_keys`

Content key for a handoff, released at claim. Owned by app_key_custodian.

- **Block:** M5-6 (0400-0499). **Decisions:** D31, Q10. **Replaces:** new.
- **Build level:** 11.

| Column | Definition |
| --- | --- |
| `handoff_id` | `uuid primary key references public.handoffs(id) on delete cascade` |
| `key_material` | `bytea not null check (octet_length(key_material) = 32)` |
| `released_at` | `timestamptz` |

- **Tenancy:** Through handoff.
- **Access:** No table privilege for anon, authenticated or service_role. `claim_handoff` (owned by app_key_custodian) releases it once.
- **Retention:** Deleted at claim, cancel, revoke or expiry (+ purge).
- **Never store:** Never next to ciphertext under one role.

#### `public.handoff_content`

Encrypted temporary content. Owned by app_blob_custodian.

- **Block:** M5-6 (0400-0499). **Decisions:** D5, D31, Q10. **Replaces:** new.
- **Build level:** 11.

| Column | Definition |
| --- | --- |
| `handoff_id` | `uuid primary key references public.handoffs(id) on delete cascade` |
| `ciphertext` | `bytea not null check (octet_length(ciphertext) between 1 and 10485760)` |
| `stored_at` | `timestamptz not null default now()` |
| `purge_after` | `timestamptz not null` |

- **Tenancy:** Through handoff.
- **Access:** No table privilege for anon, authenticated or service_role. `store_handoff_content` (sender) and `read_handoff_content` (claimed recipient, once) are owned by app_blob_custodian. Deleted immediately after delivery.
- **Retention:** purge_after <= handoff expires_at; `purge_short_lived` deletes regardless of claims.
- **Never store:** Never plaintext; never queryable by the key custodian role.

#### `public.handoff_events`

Handoff audit without names, payload or secrets (PRIV:38).

- **Block:** M5-6 (0400-0499). **Decisions:** D31. **Replaces:** new.
- **Build level:** 0.

| Column | Definition |
| --- | --- |
| `id` | `bigint generated always as identity primary key` |
| `handoff_id` | `uuid not null` |
| `at` | `timestamptz not null default now()` |
| `actor_account_id` | `uuid` |
| `action` | `text not null check (action in ('prepared','content_stored','claimed','claim_denied','content_delivered','cancelled','revoked','expired','purged'))` |
| `outcome` | `text not null check (outcome in ('allowed','denied','failed'))` |
| `scope` | `jsonb not null default '{}'::jsonb check (app_private.audit_scope_ok(scope))` |

Indexes:

- `create index handoff_events_handoff_idx on public.handoff_events (handoff_id, id)`

Triggers on this table:

- handoff_events_append_only (before update or delete): always raise

- **Tenancy:** Through handoff id (no FK so purge never removes events).
- **Access:** authenticated: select where actor_account_id = self; central_admin: none (no operational access). Writes: M5-6 definer functions through `app_private.write_handoff_event`.
- **Retention:** Kept (U6).
- **Never store:** No names, ref, secret, class or enrolment ids beyond session_id.


### 8.3 Functions, RPCs and views

`definer` functions run with the owner's rights, set `search_path = ''`, check authority inside, and are the only writers of the tables they protect. Execute grants are listed; any function not listed as executable by `anon` is revoked from `public` and `anon`.


**Executability rule (amended after security review).** A function that takes an account id or a timestamp parameter (`p_account`, `p_actor`, `p_at`, ...) is executable by `service_role` and the owner only, in every block. Policies and invoker code use the zero-argument or object-only `me_*` wrappers (bound to `auth.uid()` and `clock()`) instead. A function executable by `authenticated` may take such a parameter only if it is on the allow-list in `backend/tests/schema/t01_60_review_fixes.sql` with a reason (an RPC that checks its caller inside, a row column handed in by a policy, a validated future expiry). Rows below that still say "authenticated, service_role" for a parameterised predicate in blocks M5-3 to M5-6 mean "service_role and the owner, plus a `me_` wrapper where a policy needs one".

#### Block M5-1 (0001-0099)

| Function | Signature | Returns | Security | Execute | Semantics | Decisions |
| --- | --- | --- | --- | --- | --- | --- |
| `app_private.clock` | `()` | `timestamptz` | invoker, stable | authenticated, service_role | now() + app_private.clock_offset.offset_seconds seconds. The offset row is writable only by the owner role and is 0 outside tests; the seal check asserts 0. Every time-window predicate calls clock(), never now(), so tests move time without a GUC a client could set. | D25, D29 |
| `app_private.audit_scope_ok` | `(p_scope jsonb)` | `boolean` | invoker, immutable | all | True when p_scope is an object whose keys are a subset of {program_id, centre_id, family_id, session_id, shift_id, duty_id, request_id, staff_role_id, team_id, handoff_id} and whose values are uuid strings. | D5 |
| `app_private.account_usable` | `(p_account uuid)` | `boolean` | definer, stable | service_role and owner only (amended after security review) | auth.users row exists and banned_until is null or <= clock(). Disabled accounts stay disabled. | D11 |
| `app_private.account_confirmed` | `(p_account uuid)` | `boolean` | definer, stable | service_role and owner only (amended after security review) | account_usable and auth.users.email_confirmed_at is not null and <= clock(). The 'shared access' predicate (Q4, AUTH:9). | D12 |
| `app_private.is_central_admin` | `(p_account uuid)` | `boolean` | definer, stable | service_role and owner only (amended after security review) | account_roles row role_code='central_admin', revoked_at null, AND account_confirmed (usable and a confirmed email; amended after security review). | D13 |
| `app_private.staff_for_account` | `(p_account uuid)` | `uuid` | definer, stable | service_role and owner only (amended after security review) | staff.id of the single active (retired_at null) staff_identity_links row for the account, staff.active, account_usable; else null. A hold, a name match or an old table never produces a result. | D11 |
| `app_private.has_staff_role` | `(p_account uuid, p_role text, p_program uuid, p_at timestamptz default null)` | `uuid` | definer, stable | service_role and owner only (amended after security review) | Returns the staff_roles.id of an active row for the account's staff in the program: revoked_at null, effective_from <= at < effective_to (or null), account_usable and confirmed. p_at defaults to clock(). | D13, D15 |
| `app_private.manages` | `(p_account uuid, p_program uuid, p_centre uuid, p_at timestamptz default null)` | `boolean` | definer, stable | service_role and owner only (amended after security review) | True when the account has an active programmer row in p_program and an active management_scopes row for that row with program_id = p_program AND (centre_id = p_centre OR family_id has an active family_centres row for p_centre at p_at). Place and program must match on the SAME scope row. Cedar Swimming + Birch Camps denies Cedar Camps. | D3 |
| `app_private.manages_family` | `(p_account uuid, p_program uuid, p_family uuid, p_at timestamptz default null)` | `boolean` | definer, stable | service_role and owner only (amended after security review) | True only for an active scope whose family_id = p_family (a single-centre scope never manages the family). | D3, D32 |
| `app_private.is_designated_supervisor` | `(p_account uuid, p_program uuid, p_at timestamptz default null)` | `uuid` | definer, stable | service_role and owner only (amended after security review) | has_staff_role(account,'supervisor',program) with a supervisor_designations row. Citywide: no centre argument (D15). | D15 |
| `app_private.can_revoke_designation` | `(p_actor uuid, p_designation uuid, p_at timestamptz default null)` | `boolean` | definer, stable | service_role and owner only (amended after security review) | is_central_admin(actor) OR (the actor's staff = designation.appointed_by_staff_id AND designation.appointing_scope_id is still active at p_at (not revoked, inside its dates) AND the programmer's staff_roles row is still active). Any other programmer, a former programmer and the supervisor themself: false. | D22 |
| `app_private.ensure_account_baseline` | `(p_account uuid, p_source text)` | `void` | definer | none (trigger and importer function only) | Inserts the profiles row from auth.users (email only) and account_roles('instructor', source) with ON CONFLICT DO NOTHING. Idempotent: any number of calls leave exactly one row. | D12 |
| `app_private.handle_new_auth_user` | `()` | `trigger` | definer | none | Trigger function for on_auth_user_created (AFTER INSERT ON auth.users, FOR EACH ROW): calls ensure_account_baseline(NEW.id,'signup'). Never reads NEW.raw_user_meta_data or raw_app_meta_data. | D12, AUTH:13 |
| `app_private.sync_profile_email` | `()` | `trigger` | definer | none | Trigger function for on_auth_user_email_changed (AFTER UPDATE OF email ON auth.users): keeps profiles.email equal. |  |
| `app_private.write_audit` | `(p_actor uuid, p_action text, p_kind text, p_subject uuid, p_scope jsonb, p_outcome text)` | `void` | definer | none | Only writer of audit_events. | D22 |
| `app_private.can_read_profile` | removed (amended after security review) | | | | Nothing used it; Team owners reach members only through the Team RPCs and `lookup_account`. | D21 |
| `app_private.is_team_owner` | `(p_team uuid)` | `boolean` | definer, stable | authenticated | teams.owner_account_id = auth.uid() AND has_staff_role(auth.uid(),'programmer',teams.program_id) (owner must still be a programmer). | D21 |
| `app_private.is_team_member` | `(p_team uuid)` | `boolean` | definer, stable | authenticated | row in team_members for auth.uid(). | D21 |
| `app_private.guard_profile_update` | `()` | `trigger` | definer | none | Body of profiles_guard. | D12 |
| `public.my_capabilities` | `()` | `jsonb` | invoker | authenticated | {accountId, emailConfirmed, roles:[{role, programId, scopes:[{centreId\|familyId}]}], designations:[{programId}], staffLinked:boolean}. `central_admin` is listed only for an account that is_central_admin (confirmed email). Capability data for screens only; never proof of access. Replaces both-workflows-for-both-types in `backend/internal/http/handlers/account.go:46`. | D13 |
| `public.update_my_profile` | `(p_first_name text, p_last_name text, p_preferred_location text)` | `public.profiles` | invoker | authenticated | Updates the three allowed columns on the caller's row; nothing else. | D12 |
| `public.provision_central_admin` | `(p_account_id uuid, p_not_created_after timestamptz, p_note text default null)` | `uuid` | definer | NO API role. Executable only by the owner (setup script). | Atomic: locks admin_setup row 1; refuses when consumed_at is not null; refuses when the account does not exist, is not confirmed, or auth.users.created_at > p_not_created_after; inserts account_roles('central_admin', source 'setup'); sets consumed_at, consumed_by_account, reference_cutoff; writes audit. Second call fails. The first public sign-up can never obtain it. | D13, Q17 |
| `public.admin_upsert_staff` | `(p_staff_ref text, p_display_name text, p_employment_status text)` | `uuid` | definer | authenticated (checked inside: central_admin only) | Creates or updates a staff row (source 'admin_tool'). employment_status may change only here. | D3, D11 |
| `public.admin_link_staff_account` | `(p_staff uuid, p_account uuid)` | `uuid` | definer | authenticated (central_admin only) | Creates a verified link (verified_via 'admin'). Refuses when the account is unconfirmed/disabled, or either side already has an active link; refuses (55000) a staff record that was linked before and still holds an active appointment; locks the staff row first; audited (amended after security review). | D11 |
| `public.admin_retire_staff_link` | `(p_link uuid, p_reason text)` | `void` | definer | authenticated (central_admin only) | Sets retired_at/retired_reason; keeps duty history. With reason `employment_ended` or `account_closed` it also ends the staff record's active scopes, programmer appointments and designations in the same transaction (reason `appointment_ended`), with audit rows (amended after security review). | D11 |
| `public.import_staff_link` | `(p_run uuid, p_staff_ref text, p_display_name text, p_employment_status text, p_provider text, p_subject text, p_account_id uuid, p_verified_at timestamptz)` | `text` | definer | service_role only | Idempotent importer step (Q3). Returns 'applied','unchanged' or 'held:<reason>'. Never matches by name or email. Conflicts and missing/unconfirmed/disabled accounts go to staff_identity_link_holds. Also calls ensure_account_baseline(account,'import'). Replay with the same input changes no counts. A staff record that was linked before and still holds an active appointment is held with reason `staff_has_appointments` (amended after security review). | D11, DEL:27-33 |
| `public.begin_identity_import` | `(p_input_digest text)` | `uuid` | definer | service_role only | (amended after security review) Resumes the open run with the same digest (returns its id); refuses (55000) a different digest while a run is open; otherwise creates the run. At most one run is `running` (unique index). | D11 |
| `public.abandon_identity_import` | `(p_run uuid default null)` | `uuid` | definer | service_role only | (amended after security review) Marks the open run (or the named one) `abandoned`, audited `identity_import_abandoned` (id only); nothing it applied is undone; null when nothing is open. | D11 |
| `public.import_account_baselines` | `(p_run uuid, p_batch integer default 500)` | `jsonb` | definer | service_role only | (amended after security review) Gives every `auth.users` account its profile and single Instructor role (`source import`) through `ensure_account_baseline`, in id order by a cursor kept on the run; banned and unconfirmed accounts included, as the sign-up trigger does (predicates still refuse them). Idempotent, resumable; audited `account_baselines_applied` (run id only) only for a batch that created something; totals recorded in `baseline_counts`. | D11 |
| `public.finish_identity_import` | `(p_run uuid, p_status text, p_counts jsonb)` | `void` | definer | service_role only | Closes the run; `complete` is refused (55000) until the baseline step is done (amended after security review). | D11 |
| `public.appoint_programmer` | `(p_staff uuid, p_program uuid)` | `uuid` | definer | authenticated (central_admin only) | Inserts staff_roles(role 'programmer'). Target must be a full_time staff, not the caller's own staff; idempotent for an existing active row; audited. Programmers, supervisors and instructors are denied. | D13 |
| `public.add_management_scope` | `(p_staff_role uuid, p_centre uuid, p_family uuid, p_effective_to timestamptz default null)` | `uuid` | definer | authenticated (central_admin only) | Adds one scope row (exactly one of centre/family). Programmers cannot add or widen their own (U3). | D3, D13 |
| `public.end_management_scope` | `(p_scope uuid, p_reason text)` | `void` | definer | authenticated (central_admin only) | Sets revoked_at. Designations made under the scope lose their local revocation right for that programmer. | D22 |
| `public.end_staff_role` | `(p_staff_role uuid, p_reason text)` | `void` | definer | authenticated (central_admin only) | Revokes a programmer appointment (revoked_at, reason). A supervisor row must go through revoke_designation. | D13 |
| `public.designate_supervisor` | `(p_staff uuid, p_program uuid, p_scope uuid, p_part_time_confirmed boolean)` | `uuid` | definer | authenticated (programmer only) | Caller must hold an active programmer row with p_scope active and program-matching. Target must be part_time staff, p_part_time_confirmed must be true (records confirmer and time), the program must map role 'supervisor' (Swimming only now, Q13), not self, no existing active designation. Eligibility is citywide: p_scope bounds nothing about where the supervisor may work. Inserts staff_roles + supervisor_designations; audited; idempotent retry returns the existing id. | D13, D15, D22 |
| `public.revoke_designation` | `(p_designation uuid, p_reason text)` | `void` | definer | authenticated (checked: can_revoke_designation) | Sets revoked_at on the staff_roles row (reason 'citywide_revocation'). Does not touch Teams, class links or instructor duties. Leaves duties in place; M5-3 `list_vacancies` lists upcoming duties that now lack an eligible holder (flag for replacement, STAFF:34). Audited. | D22 |
| `public.lookup_account` | `(p_email text, p_purpose text, p_context uuid)` | `table(account_id uuid, display_name text)` | definer | authenticated | Exact (case-insensitive) email match only, no listing, no wildcards. p_purpose 'team_invite' requires is_team_owner(p_context); 'session_link' requires session responsibility or overseeing programmer for session p_context, calling `app_private.session_responsible(account, session, clock())` with three arguments. 'team_invite' additionally requires an active scope in the Team's program. (Both amended after security review.) Target must be account_confirmed. Returns at most one row; replaces `search_invitable_part_time_profiles` and `search_linkable_part_time_profiles` (frozen leak WL:146). | D21 |
| `public.search_part_time_staff` | `(p_program uuid, p_term text, p_limit integer default 25)` | `table(staff_id uuid, display_name text)` | definer | authenticated (programmer with an active scope in the program) | Term must be at least 3 characters and equal the whole display name or one whole word of it (case-insensitive; no substring, no wildcard); max 25 rows; part-time active staff only. Rate limiting is the Go layer's job. (Amended after security review.) | D3 |
| `public.create_team` | `(p_name text, p_program uuid, p_centres uuid[])` | `uuid` | definer | authenticated (programmer with an active scope in the program) | Creates Team, team_centres; every centre must lie inside the caller's active scopes of the program (amended after security review). | D21 |
| `public.update_team` | `(p_team uuid, p_name text)` | `void` | definer | authenticated (owner) | Name only. | D21 |
| `public.create_team_invite` | `(p_team uuid, p_invitee uuid)` | `uuid` | definer | authenticated (owner) | Pending invite; invitee must be account_confirmed; re-invite resets declined/revoked to pending. | D21 |
| `public.accept_team_invite` | `(invite_id uuid)` | `void` | definer | authenticated (invitee) | Port of `archive/backend/supabase_rls_reset.sql:421`. Inserts team_members; no effect on session links. | D21 |
| `public.decline_team_invite` | `(invite_id uuid)` | `void` | definer | authenticated (invitee) | Port of `archive/backend/supabase_rls_reset.sql:443`. | D21 |
| `public.revoke_team_invite` | `(invite_id uuid)` | `void` | definer | authenticated (owner) | Port of `archive/backend/supabase_rls_reset.sql:463`. | D21 |
| `public.remove_team_member` | `(p_team uuid, p_account uuid)` | `void` | definer | authenticated (owner or the member) | Deletes the membership only. | D21 |
| `public.register_recovery_grant` | `(p_id text, p_expires timestamptz)` | `void` | definer | authenticated | Registers a grant (expiry within 15 minutes). At most 5 live grants per account; a duplicate id is a silent no-op that returns like a fresh one; `claim_recovery_grant(p_id text) returns boolean` and `finish`/`use_recovery_grant` require a usable account (amended after security review). | AUTH:43 |
| `public.my_staff_record` | `()` | `table(id uuid, staff_ref text, display_name text, employment_status text, active boolean)` | definer, stable | authenticated | The caller's own staff record in full (the only way to read `staff_ref`). Added after security review. | D11 |
| `public.add_regular_list_member` | `(p_staff uuid, p_centre uuid, p_family uuid, p_effective_to timestamptz default null)` | `uuid` | definer | authenticated (checked inside: active scope over the place) | Active part-time staff only, citywide; uniform `42501 not allowed` for every refusal; idempotent for an existing live entry; audited `regular_list_added`. Added after security review. | D3 |
| `public.remove_regular_list_member` | `(p_list uuid)` | `void` | definer | authenticated (checked inside) | Deletes the entry when an active scope of the caller covers its place; uniform refusal otherwise; audited `regular_list_removed`. Added after security review. | D3 |
| `public.resolve_identity_hold` | `(p_hold uuid)` | `void` | definer | authenticated (central_admin only) | Sets resolved_at/resolved_by; audited `staff_link_hold_resolved`; idempotent. Added after security review. | D11 |
| `public.admin_list_staff_links` | `(p_staff uuid)` | `table(link_id, staff_id, account_id, verified_via, verified_at, created_at, retired_at, retired_reason)` | definer, stable | authenticated (central_admin only) | Every link of a staff record, retired included; no email, no name. Added after security review. | D11 |
| `app_private.has_scope_in_program` | `(p_account uuid, p_program uuid)` | `boolean` | definer, stable | service_role and owner only | Active programmer appointment AND at least one active scope in the program. Added after security review. | D3 |
| `app_private.manages_place` | `(p_account uuid, p_centre uuid, p_family uuid, p_at timestamptz default null)` | `boolean` | definer, stable | service_role and owner only | Any program: an active scope of the account covers the centre or family. Added after security review. | D3 |
| `app_private.owns_scope`, `covers_staff`, `can_see_staff_role`, `program_managing_place`, `staff_has_active_appointment` | account or staff, object | | definer, stable | service_role and owner only | Policy and RPC helpers: scope belongs to the account's staff; staff on a covered regular list and still active part-time; who may read a staff_roles row (central admin, the holder, the appointing programmer, never a regular list); the program naming a covering scope; whether a staff record still holds an unended appointment or scope. Added after security review. | D3, D13, D22 |
| `app_private.me_usable`, `me_confirmed`, `me_is_admin`, `me_staff`, `me_programmer_role(program)`, `me_has_scope_in_program(program)`, `me_manages_place(centre, family)`, `me_owns_scope(scope)`, `me_can_see_staff_role(role)`, `me_covers_staff(staff)`, `me_manages_team_centre(team, centre)` | zero-argument or object-only | | definer, stable | authenticated, service_role | Wrappers bound to `auth.uid()` and `clock()`; the only predicates policies call (no account or timestamp parameter). Added after security review. | all |
| `app_private.staff_roles_immutable_guard`, `management_scopes_immutable_guard`, `appointments_no_truncate` | `()` | `trigger` | invoker | none | Update/delete/truncate guards of the appointment tables. Added after security review. | D13 |


#### Block M5-3 (0100-0199)

| Function | Signature | Returns | Security | Execute | Semantics | Decisions |
| --- | --- | --- | --- | --- | --- | --- |
| `app_private.class_assigned` | `(p_account uuid, p_class uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | Active class, session not archived, session_instructors.active and account_id = p_account, account_confirmed. No staff link, no Team. Term-long (no clock window). | D21, D24, D27 |
| `app_private.meeting_covered` | `(p_account uuid, p_meeting uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | Accepted request with substitute = account, coverage_meetings.holds, ended_at null, access_start <= at < access_end, duty not cancelled, shift not cancelled, account_confirmed; for a supervisor-duty request additionally has_staff_role(account,'supervisor',program). | D25, D26, D27 |
| `app_private.can_open_class` | `(p_account uuid, p_class uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | class_assigned OR any meeting_covered for an instructor-duty request on a meeting of that class. Never from Team, regular list, old grants or a staff role alone. | D21, D27 |
| `app_private.can_open_meeting` | `(p_account uuid, p_meeting uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | class_assigned for the meeting's class OR meeting_covered. A neighbouring class is false. | D27 |
| `app_private.session_responsible` | `(p_account uuid, p_session uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | sessions.supervisor_designation_id is set, that designation is active at p_at (staff_roles not revoked/expired), and its staff is linked to p_account, account_confirmed. | D15, D24 |
| `app_private.can_oversee_session` | `(p_account uuid, p_session uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | manages(p_account, session.program_id, session.centre_id). Schedules, totals and coverage history only; names never live in the database. | D3, D8 |
| `app_private.can_open_supervisor` | `(p_account uuid, p_session uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | session_responsible OR an active supervisor duty for the account's designation on a shift containing a meeting of the session, inside shift +/- 30 minutes (U10) OR an accepted supervisor-duty coverage in window. Supervisor tools (rosters, contacts, exports, link instructors). | D15, D27 |
| `app_private.can_manage_session` | `(p_account uuid, p_session uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | session_responsible OR can_oversee_session. | D3 |
| `app_private.can_open` | `(p_account uuid, p_kind text, p_id uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | Dispatcher over the predicates above: p_kind in ('class','meeting','session_supervisor','session_manage'). Unknown kind: false. The single entry point Go will call. | D27 |
| `app_private.coverage_window` | `(p_shift_start timestamptz, p_shift_end timestamptz, p_accepted_at timestamptz)` | `tstzrange` | invoker, immutable | all | [greatest(accepted_at, shift_start - 30 minutes), shift_end + 30 minutes). Upper bound exclusive, absolute timestamps. | D25 |
| `public.create_session` | `(p_fields jsonb)` | `uuid` | definer | authenticated | p_fields keys allowed: program_id, centre_id, team_id, season, year, start_date, end_date, weekday, start_time, end_time. Unknown keys refused (no mass assignment). Binds the creator as supervisor_designation_id only to this session; a centre choice grants nothing on existing work. | D1, D24 |
| `public.update_session` | `(p_session uuid, p_fields jsonb, p_expected_revision integer)` | `public.sessions` | definer | authenticated (can_manage_session) | Allow-list as create_session minus program_id; centre_id only before the first shift. Stale revision refused. Partial bodies never null other columns. | D24 |
| `public.archive_session` | `(p_session uuid)` | `void` | definer | authenticated (can_manage_session) | Sets archived_at. | D5 |
| `public.replace_session_instructors` | `(p_session uuid, p_roster jsonb, p_expected_revision integer)` | `setof public.session_instructors` | definer | authenticated (can_manage_session) | Port of `archive/backend/supabase_session_instructors.sql:82`; array of {id?, display_name, position}; links preserved by id. | D21 |
| `public.replace_classes` | `(p_session uuid, p_classes jsonb, p_expected_revision integer)` | `setof public.classes` | definer | authenticated (can_manage_session) | Checks and advances the session revision, upserts by (session_id, code), deactivates omitted classes and revokes affected instructor coverage on reassignment. | D24 |
| `public.link_session_instructor` | `(p_session uuid, p_session_instructor uuid, p_account uuid)` | `void` | definer | authenticated (can_manage_session) | Sets account_id; needs account_confirmed target; refuses a second active link of the same account in the session; replaces `link_session_instructor_assignment` (`archive/backend/supabase_session_instructors.sql:121`) without the part-time check. Works with no Team and no staff record. | D21, D24 |
| `public.unlink_session_instructor` | `(p_session uuid, p_session_instructor uuid)` | `void` | definer | authenticated (can_manage_session) | Clears the link; access through it ends at once; invalidates outstanding handoffs and grants that rely on it (M5-5/M5-6 triggers). | D21 |
| `public.materialise_shifts` | `(p_session uuid, p_dates date[])` | `integer` | definer | authenticated (can_manage_session) | Creates shifts, meetings, instructor duties and the supervisor duty from the session's weekly pattern in the centre time zone; idempotent; returns shifts created. | D15, D25 |
| `public.cancel_shift` | `(p_shift uuid)` | `void` | definer | authenticated (can_manage_session) | Sets cancelled_at; ends all coverage; invalidates handoffs. | D26 |
| `public.cancel_duty` | `(p_duty uuid)` | `void` | definer | authenticated (can_manage_session) | Sets cancelled_at; ends coverage for it. | D26 |
| `public.offer_coverage` | `(p_duty uuid, p_substitute uuid, p_meeting_ids uuid[] default null, p_replaces uuid default null)` | `public.coverage_requests` | definer | authenticated | Arranger = the account that currently holds the duty (derived live) -> status pending, expires_at = shift end; OR a manager (can_manage_session, any time) creating an offer addressed to a named substitute (Q11). Absent person cannot add a substitute once the shift has started. Substitute must be account_confirmed, not the arranger; supervisor duty requires is_designated_supervisor(substitute, program). Copies time_zone and shift times; writes coverage_events. | D9, D26, Q11, Q15 |
| `public.accept_coverage` | `(p_request uuid, p_expected_version integer)` | `public.coverage_requests` | definer | authenticated (the named substitute only) | One transaction: locks request and duty; verifies version, status pending, now < expires_at and < shift_ends_at + 30 min, duty and shift not cancelled, arranger still holds the duty, substitute still eligible; sets coverage_meetings.holds (unique index refuses a competing holder), accepted_at, access_start = greatest(now, shift_start-30m), access_end = shift_end+30m, version+1; if p_replaces was set the old request becomes 'replaced' with ended_at = now in the same transaction. | D25, D26 |
| `public.decline_coverage` | `(p_request uuid, p_expected_version integer)` | `void` | definer | authenticated (substitute) | pending -> declined. | D25 |
| `public.cancel_coverage` | `(p_request uuid, p_expected_version integer)` | `void` | definer | authenticated (arranger or substitute) | Allowed only while clock() < shift_starts_at (inclusive of the preparation window). From the start onward refused; use revoke_coverage. Accepted -> cancelled with ended_at = now: access ends immediately. | D26 |
| `public.revoke_coverage` | `(p_request uuid, p_expected_version integer)` | `void` | definer | authenticated (can_manage_session, any time) | pending or accepted -> revoked, ended_at = now; manager intervention. Central admin has no operational access and is refused. | D26 |
| `public.expire_coverage_offers` | `()` | `integer` | definer | service_role only | Marks pending requests past expires_at as expired; returns count. Expiry is also enforced at accept time, so cleanup being paused never lets an expired offer work. | D25 |
| `public.list_vacancies` | `(p_program uuid, p_from timestamptz, p_to timestamptz)` | `table(duty_id uuid, shift_id uuid, reason text)` | definer | authenticated (overseeing programmer) | Duties without a currently eligible holder (revoked designation, unlinked instructor). | D22 |
| `public.save_schematic` | `(p_session uuid, p_data jsonb, p_expected_revision integer)` | `public.schematics` | definer | authenticated (can_manage_session) | Revision-checked upsert; trigger refuses name keys. Replaces `save_instructor_schematic` (`archive/backend/supabase_instructor.sql:33`). | D2 |
| `public.save_lesson_plan` | `(p_class uuid, p_week date, p_rows jsonb, p_expected_revision integer)` | `public.lesson_plans` | definer | authenticated (can_open_class) | Revision-checked upsert (port of can_plan_class and the validators). | D24 |
| `public.session_public_fields` | `(view over sessions)` | `view` | security_invoker | authenticated | View of sessions without supervisor_designation_id and created_by_account_id for linked/covering instructors. | D27 |
| `public.coverage_history` | `(view over coverage_requests joined to coverage_events)` | `view` | security_invoker | authenticated | History rows visible to arranger, substitute, responsible supervisor, overseeing programmer. Columns: ids, role, centre, program, times, status, version, event actor capacity. No names, no roster. | D9 |


#### Block M5-4 (0200-0299)

| Function | Signature | Returns | Security | Execute | Semantics | Decisions |
| --- | --- | --- | --- | --- | --- | --- |
| `public.register_enrolments` | `(p_class uuid, p_match_keys text[])` | `table(match_key text, enrolment_id uuid)` | definer | authenticated (can_open_supervisor or can_manage_session) | Creates or resolves enrolments by match_key within the session; reordering rows yields the same ids; ambiguous duplicate keys are returned for review, never merged. | D5, D7 |
| `public.replace_report_card_counts` | `(p_session uuid, p_expected_revision integer, p_counts jsonb)` | `integer` | definer | authenticated (can_manage_session) | One transaction: lock the count set; revision check; every active session_instructor needs an entry else refuse; replace rows of that session only; an empty confirmed set clears only that session; returns new revision. Seven plus five stays twelve across two sessions. | DB:96 |
| `public.create_report_template` | `(p_program uuid, p_centre uuid, p_family uuid, p_title text)` | `uuid` | definer | authenticated (programmer) | Caller must manage the full scope: centre -> manages(...); family -> manages_family(...). Creates template and empty draft. | D32 |
| `public.save_report_template_draft` | `(p_template uuid, p_expected_revision integer, p_fields jsonb)` | `integer` | definer | authenticated (programmer) | Rechecks current scope; stale revision refused; returns new revision. | D32 |
| `public.publish_report_template` | `(p_template uuid, p_expected_revision integer)` | `integer` | definer | authenticated (programmer) | Row-locks template; rechecks scope; allocates latest_version_no+1; inserts immutable version; two concurrent publishes get distinct numbers, none skipped; returns version_no. | D32 |
| `public.submit_report` | `(p_session uuid, p_template uuid, p_answers jsonb, p_submission uuid default null, p_expected_revision integer default null)` | `uuid` | definer | authenticated (session access) | Binds the latest published version at first submit; later saves keep the bound version; scope trigger enforced. | D32 |
| `public.save_custom_roster_group` | `(p_group uuid, p_session uuid, p_label text, p_weekday smallint, p_class_ids uuid[], p_enrolment_ids uuid[], p_expected_revision integer)` | `uuid` | definer | authenticated (can_open_supervisor) | Replaces members atomically. | D7 |
| `public.set_class_level` | `(p_class uuid, p_level text)` | `void` | definer | authenticated (can_open_supervisor) | Class level edit; instructors refused. | D27 |
| `public.set_enrolment_level` | `(p_class uuid, p_enrolment uuid, p_level text)` | `void` | definer | authenticated (can_open_supervisor) | Enrolment level edit; null level deletes the edit. | D27 |
| `public.sync_print_baselines` | `(p_session uuid, p_classes jsonb)` | `void` | definer | authenticated (can_open_supervisor) | Port of `archive/backend/supabase_roster_print_updates.sql:33`; keyed by class id and versioned hash; first import sets a baseline; absent classes become empty; row order irrelevant. | D5 |
| `public.resolve_print_updates` | `(p_session uuid, p_updates jsonb)` | `void` | definer | authenticated (can_open_supervisor) | Port of `archive/backend/supabase_roster_print_updates.sql:75`; confirming revision 2 leaves revision 3 queued. | D5 |
| `app_private.class_details_ok` | `(p_details jsonb)` | `boolean` | invoker, immutable | all | Keys limited to code, level, weekday, start_time, end_time, capacity, registered, waitlist, pool. | D5 |


#### Block M5-5 (0300-0399)

| Function | Signature | Returns | Security | Execute | Semantics | Decisions |
| --- | --- | --- | --- | --- | --- | --- |
| `app_private.can_use_results` | `(p_account uuid, p_session uuid, p_class uuid, p_at timestamptz default null)` | `boolean` | definer, stable | authenticated, service_role | can_open_class(p_account,p_class) OR can_open_supervisor(p_account,p_session). Replaces `result_class_access` (`archive/backend/supabase_results_sync.sql:18`). | D27 |
| `app_private.check_result_grant` | `(p_token text, p_reading boolean)` | `public.result_grants` | definer | service_role only | Port of `result_check_grant` (`archive/backend/supabase_results_sync.sql:21`) with: revoked_at null, both expiries, creator still can_open_supervisor, every class still the instructor's and still open to the instructor's current account or coverage (coverage ended refuses uploads), clamped to coverage access_end. | D8, D27 |
| `public.result_registry` | `(p_session uuid, p_body jsonb default null, p_reconcile boolean default false)` | `jsonb` | definer | authenticated | Port of `archive/backend/supabase_results_sync.sql:29`; uses enrolments and enrolment_aliases; supervisor only. | D8 |
| `public.result_validate` | `(op jsonb, p_session uuid)` | `boolean` | definer | none | Port incl. outcome kind (`archive/backend/supabase_results_outcomes.sql:17`). | D8 |
| `public.result_apply` | `(p_session uuid, op jsonb, p_token text default null)` | `jsonb` | definer | authenticated, service_role | Account path checks can_use_results; token path uses check_result_grant; token callers cannot write outcome records. Retry of an applied operation id returns the stored receipt. | D8, D30 |
| `public.result_snapshot` | `(p_session uuid default null, p_class uuid default null, p_token text default null)` | `json` | definer | authenticated, service_role | Account path filters by can_use_results; token path filters by grant; outcome records, conflicts and history withheld from token responses. | D8 |
| `public.result_admin` | `(p_session uuid, p_action text, p_body jsonb default '{}'::jsonb)` | `jsonb` | definer | authenticated | actions classes, grants, revoke, resolve; supervisor (can_open_supervisor) only; resolve validates choice in ('current','incoming') and expected revision; revoke of unknown grant returns an error (WL:155 fixed). | D8, D27 |
| `public.result_mint` | `(p_session uuid, p_creator uuid, p_body jsonb)` | `jsonb` | definer | service_role only | Port of `archive/backend/supabase_results_sync.sql:205`; creator must pass can_open_supervisor now; classes must belong to the instructor's current link. | D8, D31 |
| `app_private.revoke_grants_for_link` | `()` | `trigger` | definer | none | Trigger function attached by M5-5 to session_instructors (account_id change, active false) and coverage_requests (ended_at set): sets result_grants.revoked_at for affected grants. Reinstatement does not clear revoked_at. | D31 |


#### Block M5-6 (0400-0499)

| Function | Signature | Returns | Security | Execute | Semantics | Decisions |
| --- | --- | --- | --- | --- | --- | --- |
| `public.issue_workspace_key` | `(p_kind text, p_work_id text, p_session uuid, p_original_at timestamptz)` | `uuid` | definer (owner app_key_custodian) | authenticated | Creates key bytes server-side (gen_random_bytes(32)); expires_at = original_at + 8 h (roster) or + 24 h (pending_edits), clamped by known coverage end into not_after; refuses when the caller lacks authority now. | D29, D30 |
| `public.release_workspace_key` | `(p_key uuid)` | `bytea` | definer (owner app_key_custodian) | authenticated | Releases only to the owning account, online, when now < least(expires_at, not_after), unrevoked and authority present; never extends expiry; refuses at 8 h + 1 s. | D29, D30 |
| `public.revoke_workspace_keys` | `(p_reason text, p_work_id text default null)` | `integer` | definer (owner app_key_custodian) | authenticated | Sign-out, authority end or coverage end; zeroes bytes. | D29 |
| `public.prepare_handoff` | `(p_session uuid, p_class_ids uuid[], p_recipient uuid, p_field_scope text, p_kind text default 'names')` | `table(handoff_id uuid, ref text, expires_at timestamptz)` | definer | authenticated | Sender and recipient authority checked with can_open (D27: instructor handoffs limited to assigned classes; no contacts, medical data); writes basis kinds/ids; expires_at = least(created + 15 min, permission_deadline); returns the random ref once, stores only its hash; for kind device_package also returns a claim secret once. | D8, D27, D31 |
| `public.store_handoff_content` | `(p_handoff uuid, p_ciphertext bytea)` | `void` | definer (owner app_blob_custodian) | authenticated (sender, before expiry, once) | Stores the ciphertext only. An unfinished draft (no content within 5 minutes, U11) is cleared by purge. | D31, Q10 |
| `public.store_handoff_key` | `(p_handoff uuid, p_key bytea)` | `void` | definer (owner app_key_custodian) | authenticated (sender, before expiry, once) | Stores the 32-byte content key. Separate function and owner from store_handoff_content so no single role sees both. | D31, Q10 |
| `public.claim_handoff` | `(p_ref text, p_claim_secret text default null)` | `table(handoff_id uuid, content_key bytea, expires_at timestamptz)` | definer (owner app_key_custodian) | authenticated; service_role for device_package | One conditional transaction: row lock; claimed_at null, revoked_at null, now < expires_at (server clock), recipient = caller, sender and recipient authority both valid now (sender tested on the underlying duty, not login), shift/duty not cancelled; sets claimed_at and releases the key once. Exactly one of two simultaneous claims succeeds. Claim at exactly expires_at fails. Failures write handoff_events without data. | D31 |
| `public.read_handoff_content` | `(p_handoff uuid)` | `bytea` | definer (owner app_blob_custodian) | authenticated; service_role for device_package | Only for the claimant, once, after claim_handoff and before purge; deletes the ciphertext as it returns; a failed delivery needs a fresh handoff. | D31 |
| `public.cancel_handoff` | `(p_handoff uuid)` | `void` | definer | authenticated (sender or recipient) | Sets revoked_at/reason and deletes key and ciphertext; serialised with claim by the same row lock. | D31 |
| `app_private.invalidate_handoffs` | `()` | `trigger` | definer | none | Attached by M5-6 to coverage_requests (accepted -> ended), session_instructors (unlink), staff_roles (revoked), shifts/duties (cancelled): revokes unclaimed handoffs whose sender or recipient basis is affected. Reinstatement never revives (handoffs_no_revival). | D31 |
| `public.purge_short_lived` | `()` | `table(keys integer, handoffs integer)` | definer | service_role only | Deletes expired ciphertext and keys, zeroes key bytes, deletes handoff and key rows per retention. Independent of claims. Called each minute by the Go scheduler; correctness never depends on it (reads re-check expiry). | D5, D29-D31 |
| `app_private.write_handoff_event` | `(p_handoff uuid, p_actor uuid, p_action text, p_outcome text, p_scope jsonb)` | `void` | definer | none | Only writer of handoff_events. | D31 |


#### Block 0900-0999 (policy seal)

| Function | Signature | Returns | Security | Execute | Semantics | Decisions |
| --- | --- | --- | --- | --- | --- | --- |
| `app_private.policy_audit` | `()` | `table(object text, problem text)` | invoker | owner | Lists: public tables without RLS; policies with using(true)/with check(true) for non-service roles; tables granted to anon; tables not listed in the matrix manifest. | D19 |
| `app_private.grants_audit` | `()` | `table(object text, grantee text, privilege text)` | invoker | owner | Every grant on public and app_private objects for anon, authenticated, service_role, app_key_custodian, app_blob_custodian, compared with the contract. | D19 |
| `app_private.definer_exposure_audit` | `()` | `table(function text, grantee text)` | invoker | owner | security definer functions executable by anon or PUBLIC (must be empty). | D19 |
| `app_private.migration_order_check` | `()` | `table(version text, problem text)` | invoker | owner | Checks app_private.schema_migrations is contiguous inside blocks and files are in ascending order. | D19 |


### 8.4 Triggers (summary)

| Trigger | Table | Block | Purpose |
| --- | --- | --- | --- |
| `on_auth_user_created` | `auth.users` | M5-1 | automatic Instructor, exactly once, metadata ignored |
| `on_auth_user_email_changed` | `auth.users` | M5-1 | mirror email to `profiles` |
| `staff_roles_immutable_guard`, `management_scopes_immutable_guard`, `*_no_truncate` | `staff_roles`, `management_scopes`, `supervisor_designations` | M5-1 | update, delete and truncate guards (amended after security review) |
| (per table) | see each table's "Triggers on this table" list | all | guards, immutability, append-only, scope checks |
| `result_grants_revoke_on_link` | `session_instructors`, `coverage_requests` | M5-5 | revoke grants when authority ends; reinstatement never revives |
| `handoffs_invalidate_on_*` | `coverage_requests`, `session_instructors`, `staff_roles`, `shifts`, `duties` | M5-6 | revoke unclaimed handoffs when either party's authority ends |

## 9. Retention, expiry and purge

| Data | Rule | Purge |
| --- | --- | --- |
| `workspace_keys` | roster 8 h from import or claim, pending edits 24 h from the original edit, earlier on sign-out, loss of authority or known coverage end; expiry also enforced when releasing | bytes zeroed at revoke/expiry; rows deleted 1 h after; `purge_short_lived` (each minute) |
| `handoffs`, `handoff_classes` | expires within 15 min of creation | rows deleted 24 h after the earliest of expiry, claim, revoke |
| `handoff_keys` | released once at claim; deleted at claim, cancel, revoke, expiry | immediate, plus purge |
| `handoff_content` | deleted at delivery; `purge_after <= expires_at` | purge independent of claims |
| `handoff_events`, `audit_events`, `coverage_events` | no names, no payloads | kept (U6) |
| `password_recovery_grants` | 15 min | on next registration (existing) |
| `result_grants` | token hashes only | hashes deleted 90 days after later expiry (U6) |
| `staff_identity_link_holds` | until resolved | 12 months after resolution (U6) |
| everything else | lives with its session | sessions are archived, not deleted |

Correctness never depends on the purge job: every read re-checks expiry against the server clock.

## 10. What must NEVER be stored

Participant names, contact details, medical details or birth dates in any table, key, event, audit row, schematic, plan row, report answer, count, edit, hash input or log. Passwords, provider tokens, refresh tokens, recovery secrets. Handoff refs or claim secrets in clear (hashes only). Roster keys beside ciphertext. Roles or employment taken from client-supplied metadata. A staff link derived from a name, email, label or old table. Old Team membership, old shares, old tablet grants, old sessions as authority. Reasons for absence in coverage history. Raw ciphertext readable by the key custodian role, and keys readable by the content custodian role.

## 11. Replacement map (old object to new object)

| Old object | Source | New object | Notes |
| --- | --- | --- | --- |
| `profiles.account_type` | `archive/backend/supabase_tables.sql:7` | `staff.employment_status`, `account_roles`, `staff_roles` | replaced; authority no longer from a flag |
| `profiles.location` | `archive/backend/supabase_tables_update.sql:1-2` | `profiles.preferred_location` | confers no authority |
| `app_private.is_full_time`, `is_team_owner`, `is_team_member`, `can_read_session`, `can_edit_roster` | `archive/backend/supabase_rls_reset.sql:41-146` | `manages`, `session_responsible`, `can_open_*` | Team membership no longer authorizes |
| `public.can_edit_session`, `can_read_session` | `archive/backend/supabase_rls_reset.sql:148-164` | `can_manage_session`, `can_open` | |
| `guard_profile_account_type` | `archive/backend/supabase_rls_reset.sql:198` | `profiles_guard`, `account_roles_guard` | |
| `teams`, `team_members`, `team_invites` | `archive/backend/supabase_tables.sql:12-34` | same names, new columns | kept, demoted (D21) |
| `accept/decline/revoke_team_invite`, `search_invitable_part_time_profiles` | `archive/backend/supabase_rls_reset.sql:421-500` | same RPCs, `lookup_account` | search replaced (WL:146) |
| `sessions` (+ `instructors jsonb`) | `archive/backend/supabase_schema_reconcile.sql:19-33` | `sessions`, `session_instructors`, `classes` | |
| `instructor_assignments`, `instructor_classes` | `archive/backend/supabase_instructor.sql:3-14` | `session_instructors`, `classes` | |
| `session_instructors` | `archive/backend/supabase_session_instructors.sql:3-7` | `session_instructors` | part-time requirement removed |
| `session_shares` | `archive/backend/supabase_tables_update.sql:68-81` | `coverage_requests`, `coverage_meetings`, `coverage_events` | retired, not migrated (DB:33) |
| `schematics` | `archive/backend/supabase_schema_reconcile.sql:82-88` | `schematics` | revision added, names forbidden |
| `instructor_plans` | `archive/backend/supabase_lesson_plans.sql:2-8` | `lesson_plans` | |
| `session_notes` | `archive/backend/supabase_schema_reconcile.sql:141-149` | `session_notes` | `employee_name` text becomes `subject_staff_id` |
| `session_reports` | `archive/backend/supabase_schema_reconcile.sql:154-161` | `report_templates`, `_drafts`, `_versions`, `report_submissions` | |
| `report_cards` | `archive/backend/supabase_tables.sql:48-58` | `report_card_count_sets`, `report_card_counts` | unique key now includes the session |
| `request_assignments` | `archive/backend/supabase_tables.sql:60-68` | `request_assignments` | scoped by program and centre |
| `custom_rosters` | `archive/backend/supabase_tables.sql:36-46` | `custom_roster_groups`, `_group_classes`, `_members` | enrolment IDs |
| `roster_level_edits`, `roster_student_level_edits` | `archive/backend/supabase_schema_reconcile.sql:201-222` | `roster_class_level_edits`, `roster_enrolment_level_edits` | name hash retired |
| `roster_class_hashes`, `roster_print_updates` | `archive/backend/supabase_roster_print_updates.sql:4-19` | `print_baselines`, `print_updates` | keyed by class id |
| `result_*` (9 tables), RPCs | `archive/backend/supabase_results_sync.sql`, `supabase_results_outcomes.sql` | same names except `result_aliases` (-> `enrolment_aliases`) | re-keyed, stricter grants |
| `result_curriculum` | `archive/backend/supabase_results_sync.sql:12` | `curriculum_versions`, `curriculum_skills` | |
| `password_recovery_grants` | `archive/backend/supabase_recovery.sql:3` | same | unchanged |
| in-memory device share registry | `backend/internal/http/handlers/device_shares.go` | `handoffs` (kind `device_package`) | |
| in-memory planner shares | `backend/internal/services/plannershare/` | no table | stays process-local (M6 B2) |

## 12. Decision coverage (D1 to D34)

Each decision maps to the objects that implement it. Decisions with no schema object are listed with the reason.

| Decision | Implemented by |
| --- | --- |
| D1 | `create_session`, `programs`, `sessions` |
| D2 | `programs`, `save_schematic`, `schematics` |
| D3 | `add_management_scope`, `admin_upsert_staff`, `can_manage_session`, `can_oversee_session`, `centre_pools`, `families`, `family_centres`, `management_scopes`, `manages_family`, `manages`, `request_assignments`, `search_part_time_staff`, `staff_regular_lists`, `staff` |
| D4 | `curriculum_skills`, `curriculum_versions`, `report_card_form_maps`, `report_card_forms`, `report_submissions`, `report_templates` |
| D5 | `archive_session`, `audit_scope_ok`, `class_details_ok`, `enrolment_aliases`, `enrolments`, `handoff_content`, `print_baselines`, `print_updates`, `purge_short_lived`, `register_enrolments`, `resolve_print_updates`, `roster_enrolment_level_edits`, `session_notes`, `sync_print_baselines`, `workspace_keys` |
| D6 | client behaviour (private workspace service); the schema only enforces the 8 h/24 h/15 min bounds |
| D7 | `custom_roster_group_classes`, `custom_roster_groups`, `custom_roster_members`, `print_baselines`, `register_enrolments`, `request_assignments`, `save_custom_roster_group` |
| D8 | `can_oversee_session`, `check_result_grant`, `enrolment_aliases`, `enrolments`, `handoffs`, `prepare_handoff`, `result_admin`, `result_apply`, `result_conflicts`, `result_courses`, `result_datasets`, `result_enrollments`, `result_grants`, `result_history`, `result_mint`, `result_operations` ... |
| D9 | `coverage_events`, `coverage_history`, `coverage_requests`, `duties`, `offer_coverage` |
| D10 | `password_recovery_grants`, `profiles` |
| D11 | `account_usable`, `admin_link_staff_account`, `admin_retire_staff_link`, `admin_upsert_staff`, `app_meta`, `begin_identity_import`, `finish_identity_import`, `identity_import_runs`, `import_staff_link`, `report_card_count_sets`, `report_card_counts`, `result_datasets`, `staff_for_account`, `staff_identity_link_holds`, `staff_identity_links`, `staff` |
| D12 | `account_confirmed`, `account_roles`, `ensure_account_baseline`, `guard_profile_update`, `handle_new_auth_user`, `profiles`, `roles`, `update_my_profile` |
| D13 | `account_roles`, `add_management_scope`, `admin_setup`, `appoint_programmer`, `audit_events`, `designate_supervisor`, `end_staff_role`, `has_staff_role`, `is_central_admin`, `management_scopes`, `my_capabilities`, `provision_central_admin`, `roles`, `staff_roles`, `staff`, `supervisor_designations` |
| D14 | `program_roles`, `roles`, `staff_roles` |
| D15 | `can_open_supervisor`, `designate_supervisor`, `duties`, `has_staff_role`, `is_designated_supervisor`, `materialise_shifts`, `program_roles`, `session_responsible`, `sessions`, `shifts`, `staff_roles`, `supervisor_designations` |
| D16 | only the `swimming` program row and mappings are seeded; extension points are `programs`, `program_roles` and program-keyed content; also `curriculum_versions`, `programs` |
| D17 | one website, two workspaces: no schema object |
| D18 | framework choice: no schema object |
| D19 | `definer_exposure_audit`, `grants_audit`, `migration_order_check`, `policy_audit`, `profiles`, `schema_migrations` |
| D20 | client state ownership: no schema object; enrolment IDs keep participant data out of shared state |
| D21 | `accept_team_invite`, `can_open_class`, `can_read_profile` (removed, amended after security review), `class_assigned`, `classes`, `create_team_invite`, `create_team`, `decline_team_invite`, `is_team_member`, `is_team_owner`, `lesson_plans`, `link_session_instructor`, `lookup_account`, `remove_team_member`, `replace_session_instructors`, `revoke_team_invite` ... |
| D22 | `audit_events`, `can_revoke_designation`, `designate_supervisor`, `end_management_scope`, `list_vacancies`, `revoke_designation`, `staff_roles`, `supervisor_designations`, `write_audit` |
| D23 | no role requires MFA: nothing in the schema references a factor |
| D24 | `class_assigned`, `classes`, `create_session`, `lesson_plans`, `link_session_instructor`, `replace_classes`, `save_lesson_plan`, `session_instructors`, `session_responsible`, `sessions`, `teams`, `update_session` |
| D25 | `accept_coverage`, `centres`, `clock_offset`, `clock`, `coverage_meetings`, `coverage_requests`, `coverage_window`, `decline_coverage`, `expire_coverage_offers`, `materialise_shifts`, `meeting_covered`, `meetings`, `shifts` |
| D26 | `accept_coverage`, `cancel_coverage`, `cancel_duty`, `cancel_shift`, `coverage_events`, `coverage_meetings`, `coverage_requests`, `meeting_covered`, `offer_coverage`, `revoke_coverage` |
| D27 | `can_open_class`, `can_open_meeting`, `can_open_supervisor`, `can_open`, `can_use_results`, `check_result_grant`, `class_assigned`, `coverage_requests`, `custom_roster_groups`, `duties`, `enrolments`, `handoff_classes`, `handoffs`, `meeting_covered`, `prepare_handoff`, `result_admin` ... |
| D28 | guests: anon has no grant anywhere, so no guest data can persist or collaborate |
| D29 | `clock_offset`, `clock`, `issue_workspace_key`, `purge_short_lived`, `release_workspace_key`, `revoke_workspace_keys`, `workspace_keys` |
| D30 | `issue_workspace_key`, `release_workspace_key`, `result_apply`, `result_operations`, `result_records`, `workspace_keys` |
| D31 | `audit_events`, `cancel_handoff`, `claim_handoff`, `handoff_classes`, `handoff_content`, `handoff_events`, `handoff_keys`, `handoffs`, `invalidate_handoffs`, `prepare_handoff`, `purge_short_lived`, `read_handoff_content`, `result_grants`, `result_mint`, `revoke_grants_for_link`, `store_handoff_content` ... |
| D32 | `create_report_template`, `manages_family`, `publish_report_template`, `report_card_counts`, `report_submissions`, `report_template_drafts`, `report_template_versions`, `report_templates`, `save_report_template_draft`, `submit_report` |
| D33 | print review: closed in M1, no schema object |
| D34 | print layout: no schema object |

## 13. Undefined points and the conservative choice made

The sources name concepts and rules, not DDL. Where they are silent, the contract chooses the narrower reading and says why. Each item should be confirmed by the owner before rollout.

| ID | Undefined in the sources | Conservative choice | Why |
| --- | --- | --- | --- |
| U1 | Hosted placement of the new schema (new project, schema, or database) | Local: separate database, `public` schema. Hosted placement unverified | Q1; H:171 and BE:121 only forbid pointing an old binary at it |
| U2 | Source of staff rows and who verifies a link | Rows only from the identity importer (explicit synthetic input `staff_ref, display_name, employment_status, provider, subject, account_id, verified_at`) or the central-admin tool; no derivation from old tables, names or emails | Q3; DEC:225 |
| U3 | Who creates management scopes | Central admin only; a programmer cannot add or widen their own | DB:48-51 lets only the admin appoint programmers; self-widening would defeat the matrix |
| U4 | How enrolment `match_key` hashes are computed and keyed | Schema stores an opaque 64-hex key unique per session, never returns it, never logs it; the keyed-hash scheme is decided in M6 B1 and must be session-scoped and not reversible from the database alone | PRIV:26 says treat hashes as sensitive; WL:159 shows the unsalted version is guessable |
| U5 | Does an arranger lose access while their covered meeting is held by a substitute | No change: the arranger keeps the term link (DB:61 "Jo keeps the term assignment") | Removing it would break planning; revisit with the owner |
| U6 | Retention figures for audit rows, events, holds, grant hashes | Audit and events kept indefinitely; link holds 12 months after resolution; grant hashes 90 days after expiry | PRIV:74-75 says no city policy exists; keeping minimal non-name rows is the lower risk |
| U7 | A second central admin | No path in this milestone | DEC:124 describes only the one-time first-admin setup |
| U8 | Team deletion | No delete; owner empties members and invites | DEC and STAFF describe no deletion |
| U9 | Deletion and retention of report submissions | Author may delete within 24 h of creation; otherwise permanent with the session | DB:94 binds submissions to versions; no deletion rule given |
| U10 | Window for an assigned (not covered) supervisor duty on a session the account does not run | Same window as coverage, shift +/- 30 minutes | D15 requires assignment or coverage for each shift; least privilege |
| U11 | Lifetime of an unfinished handoff draft | Cleared by purge if no content within 5 minutes | PRIV:36 says an unfinished draft is cleared, no figure |
| U12 | A centre in more than one family | Allowed; a scope on any family it belongs to applies | STAFF:38 does not forbid it; denial would need extra rules |
| U13 | Can a supervisor resign the designation | No; only the appointing programmer (while responsible) or ADMIN | D22 names those two only |
| U14 | Personal lesson plans or workouts not tied to a class | Not stored server-side; plans attach to a class the account can open | The old schema has no such table (`archive/backend/supabase_lesson_plans.sql`) |
| U15 | A tablet has no account, yet D31 wants a named recipient | Device package handoff: recipient is the instructor account the work belongs to; the tablet redeems with the one-time ref plus a claim secret; all other handoff checks apply; tablet code format is not changed here (tablet read-only, unverified) | WL:153 asks for the 15-minute single-use handoff to replace unauthenticated redeem |
| U16 | Can a programmer create sessions | Yes, `supervisor_designation_id` null until a supervisor is assigned; overseeing programmer manages it | STAFF:87 lets programmers manage schedules |
| U17 | Who creates Teams | An account holding an active programmer role | STAFF:25 says programmers invite staff |
| U18 | Whether instructor-link needs a confirmed email | Yes (Q4): link target must be `account_confirmed` | AUTH:9 |
| U19 | How tests move time | Superuser-writable `app_private.clock_offset`; the seal check asserts it is 0 in non-test databases | A GUC settable by any session would let a substitute extend access |
| U20 | Tablet grant versus coverage end | Grant expiry clamped to the coverage `access_end` | DB:86 offline devices enforce the cached end |
| U21 | Where idle and absolute session limits live | Not in the database: Go enforces them (idle 10 minutes of non-background activity, absolute 12 hours, configurable, Q5); no session table is created | AUTH:31 names the server, not a table; avoids a second source of truth beside Supabase Auth |
| U22 | Eligibility of a non-staff account to cover an instructor duty | Allowed for any usable, confirmed account; supervisor duty needs an active Swimming designation | Q15, DB:80 |
| U23 | Scope of fields in a handoff | `roster_names` only; no contacts or medical data | PRIV:35, D27 |
| U24 | Spelling of enrolment | `enrolment` in new objects, `enrollmentId` in the tablet JSON contract | tablet compatibility |
| U25 | `result_aliases` | Replaced by the shared `enrolment_aliases` in block M5-4, because enrolment IDs, level edits and custom groups need the same resolution; the breakdown listed it under M5-5 | one resolution table, one set of grants |
| U26 | Who may be put on a regular list | Any ACTIVE PART-TIME staff member citywide (judged acceptable: it discloses nothing the directory search does not, apart from two timestamps; a listed row shows basic identity only) | security review decision |
| U27 | A programmer who did not appoint a supervisor | Cannot see or revoke that designation, even with a later scope at the same centre; the central admin does it (D22) | security review decision |

## 14. Unmet or unverified delivery items recorded here

- **Re-authentication on sensitive actions (Q6, owner decision).** Out of scope: no token-age or recent-password check is designed on appointment, designation or revocation. AUTH:53 and DEL:44 ask for it; it is recorded as an unmet delivery item. Origin/anti-forgery checks and server idle (10 minutes) and absolute (12 hours) session limits stay in scope and are Go work (M5-9), not schema.
- Password policy unchanged (six-character reset minimum, provider rules). MFA is never required.
- Sign-up enumeration, outage-to-401 mapping and recovery counters stay as documented outstanding risks (Q7).
- Not verifiable locally: hosted Supabase configuration and its `auth.users` trigger permission, GoTrue behaviour, real email delivery, backup retention of short-lived tables, physical tablet behaviour with the handoff change.

## 15. Amendments after the security review (summary)

The M5-1 schema was reviewed independently; the places below were changed to match the built schema and are each marked "(amended after security review)" above.

1. Section 8.3: parameterised helper predicates (account id or timestamp parameter) are executable by `service_role` and the owner only, in every block; policies use the `me_*` wrappers; allow-list rule for `authenticated` functions.
2. `is_central_admin` also requires a confirmed email; `my_capabilities` lists `central_admin` only for such an account.
3. `can_read_profile` removed.
4. `staff`: column-level SELECT only (no `staff_ref`, `source`); `my_staff_record()` added; rows visible are own plus part-time staff on a covered regular list.
5. `staff_regular_lists`: no direct writes; `add_regular_list_member` / `remove_regular_list_member`; active part-time staff citywide; uniform refusals; audited; never makes appointments visible (U26).
6. `staff_roles` / `supervisor_designations` visibility: holder, central admin, the appointing programmer only (U27).
7. `staff_identity_link_holds`: no direct update; `resolve_identity_hold`; `resolved_by` needs `resolved_at`; reason `staff_has_appointments`.
8. Relinking a record that still holds appointments is refused (admin) or held (importer); retiring a link for `employment_ended` / `account_closed` ends its appointments, scopes and designations; `admin_list_staff_links` added; accounts that were ever linked are never deleted (offboarding is ban plus retire link).
9. `search_part_time_staff`, `create_team`, `lookup_account('team_invite')` need an active scope in the program; search is exact-term (whole name or whole word); rate limiting is the Go layer's job.
10. Team centres (create and direct insert) must lie inside the owner's active scopes.
11. `lookup_account('session_link')` calls `session_responsible(account, session, clock())` with three arguments.
12. `staff_roles` / `management_scopes`: update, delete and truncate guards; `supervisor_designations`: truncate guard. Staff rows are locked (`for update`) before appointment, designation, link, import and retire checks.
13. Recovery grants: cap of 5 live grants per account (any state), duplicate id is a silent no-op, `claim`/`finish` need a usable account.
14. Audit vocabulary: `staff_link_hold_resolved`, `regular_list_added`, `regular_list_removed`; subject kind `staff_regular_list`.
15. Runner: explicit host, numeric port refusal (5432 and `05432`), database names `postgres`/`template0`/`template1` never targets, prefix of at least 6 characters plus at least one more character in the name, libpq redirect variables cleared, a session advisory lock for the run and an in-transaction lock per migration.
16. Importer (third round, from the identity rehearsal): `import_account_baselines` (every existing account gets profile and Instructor role, held or unlinked accounts included; banned and unconfirmed accounts too, identical to sign-up); `finish_identity_import('complete')` needs the baseline step; `import_staff_link` answers a replayed conflict row with the reason of its open hold (subject_conflict, staff_conflict and duplicate_input are one class per provider, subject and staff_ref), so replays add no hold and no audit row; `begin_identity_import` resumes the open run of the same digest and refuses another digest while a run is open; `abandon_identity_import`; status `abandoned`; run columns `baseline_done`, `baseline_cursor`, `baseline_counts`; audit actions `account_baselines_applied`, `identity_import_abandoned`.
17. M5-3 schedule and coverage block (amended after security review). The block was reviewed independently; deviations from this contract and the review fixes, all built in migrations 0100-0150 and tested in `t03_*`:
    1. A shift is shared by every session at the same centre, program and time; a duty is not. A supervisor duty belongs to its designation and works only for the sessions whose `supervisor_designation_id` is that designation and that have a meeting in the duty's shift (`app_private.duty_sessions`). `can_open_supervisor`, `offer_coverage`, `coverage_meetings_guard`, `coverage_in_force`, `can_manage_duty` and `can_review_duty` all use that rule; instructor duties belong to the one session of their schedule entry. Shift rows (times only) stay visible to anyone who manages a session with a meeting in them.
    2. `assign_session_supervisor` (added): replacing or removing the responsible supervisor cancels that designation's current and future duties for the session (when no other session of the designation uses the shift), ends its pending and accepted coverage that touches the session, creates the new designation's duties on upcoming shifts, and audits each step (`duty_cancelled`, `coverage_revoked`, `session_supervisor_assigned`).
    3. `session_public_fields` is an owner view with `security_barrier = true`; every owner (non-`security_invoker`) view in `public` must set it.
    4. `coverage_in_force` also requires an active class and a non-archived session. `accept_coverage` requires the replaced request to be still accepted and unended. One pending request per duty and substitute (unique index) and at most 10 pending per duty (refusal `55000`).
    5. When the holder of a duty stops holding it (unlink, roster removal, duty or shift cancelled, designation ended, supervisor replaced), pending offers and accepted coverage of that duty end at once with history and audit rows (`app_private.end_duty_coverage`, trigger `designation_ended_coverage` on `staff_roles`); a manager can arrange new coverage for the vacant duty.
    6. Schematics: allow-list (see `public.schematics`). Lesson plans: fixed row keys, a fixed location list, length bounds (skill 2000, activity 10000, workout text 200/1000), at most 200 rows, and free text containing an email-like or phone-like string is refused; participant names in free text cannot be detected by a database and remain a rule for the application and the privacy document.
    7. Truncate refusal on `schematics`, `lesson_plans`, `request_assignments`; delete refusal on `sessions`, `session_instructors`, `classes` (archive or deactivate instead). Every foreign key from this block into the foundation is `ON DELETE RESTRICT` (teams: `SET NULL (team_id)`), so ending or deleting a foundation row can neither delete schedule history nor widen access.
    8. `link_session_instructor` / `unlink_session_instructor` write a second audit row whose subject is the linked (or unlinked) account, because `audit_scope_ok` has no account key.
    9. Earlier deviations: `session_public_fields` as an owner view; the named substitute and arranger can read the duty and shift of their request; `update_session` changes the centre only while the session has no classes or meetings; meetings are visible only through a class the caller can open, session management or supervisor tools; `coverage_window` is `service_role` only; the coverage tables carry state-machine and holder guards; `save_*` take expected revision 0 for the first save; the schedule truncate message reads "cannot be truncated".
    10. No RPC assigns a supervisor duty to a shift directly: a supervisor duty exists because a session names that designation (`materialise_shifts`, `assign_session_supervisor`), so the contract needs none.
    11. Last review round (amended after security review): `coverage_in_force` requires a live holder of the duty at the checked instant, except for coverage a manager offered; a request row can read `accepted` while no access exists and only the predicates are authoritative. `designation_ended_coverage` hooks revocation only. A schematic space `id` is a lower-case uuid. `schematics` and `lesson_plans` are never deleted. The plan phone pattern refuses 10-digit phone forms and passes plain space-separated numbers. Created supervisor duties are audited (`duty_created`).
