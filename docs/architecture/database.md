# Database design

Two Saturday Swimming sessions need seven and five report cards. The same instructor teaches both. A substitute covers the morning only. Can the programmer see twelve cards, check who covered the morning and leave the afternoon unchanged?

**Resolved · [D11](decisions.md#q6-database-strategy).** Only accounts and verified staff identity links carry forward. The proposed PostgreSQL design authorizes no data changes or cutover.

## What crosses into the new schema

Under [D10 and D12](decisions.md#q7-identity-and-sign-in-policy), anyone can create an independent DeckSupervisor account. Every new account gets **Instructor** at registration. Apply the same baseline to retained accounts as part of the proposed transition. The role alone establishes no employment, directory listing, roster link or private access. [D19](decisions.md#q6-database-strategy) retains Supabase Auth and PostgreSQL.

| Record | Proposed treatment |
| --- | --- |
| Account | Keep the Supabase Auth identity in place. [`profiles.id`](../../archive/backend/supabase_tables.sql) references `auth.users.id`. |
| Staff identity | Carry over verified account ID to staff ID links. Review conflicts. Names, emails and instructor labels alone are insufficient. |
| Access | Establish employment status, elevated roles, management scopes, regular lists and duties afresh. Ignore previous account types and Team ownership. |
| Operational data | Recreate centres, programs and schedules. Leave old sessions, reports, Results, shares and grants behind. Deleting records after retiring the old service requires separate authorization. |

**Example.** One login linked to three [session instructor entries](../../archive/backend/supabase_session_instructors.sql) can yield one verified staff link and zero class assignments. Check the optional `account_id` against the staff identity before accepting any match.

### One migration history

Use versioned [PostgreSQL migrations](https://supabase.com/docs/guides/deployment/database-migrations) for application tables, indexes, functions, grants and row policies. The database owner orders the changes and reviews other workers' proposals. Keep historical SQL available to reproduce the reference system. Disable automatic creation of framework auth or session tables in the application schema. A clean environment should have a single command to build the new schema from an empty application database with local Supabase prerequisites.

Check both a fresh install and an upgrade from the preceding migration. Replay the same synthetic identity import twice and verify stable counts. A conflicting link stays out of the approved mapping. Prove that old Team membership, tablet grants and sessions cannot authorize access in the new system.

## What the current records can tell us

This review covers website revision `69061f9`. Production records and settings were outside its scope.

| Current records | What a redesign must account for |
| --- | --- |
| [Sessions](../../archive/backend/supabase_tables_update.sql) can have several location labels and no Team. | Distinguish pools within a centre from separate centres. |
| [Session instructors](../../archive/backend/supabase_session_instructors.sql) can lack accounts. [Shares](../../archive/backend/supabase_schema_reconcile.sql) identify a session, date and recipient. | A dated share alone cannot identify the original duty or lessons covered. |
| [SyncReportCards](../../backend/internal/http/handlers/report_cards.go#L38) clears rows by label, weekday, author and Team before inserting replacements. | Both Saturday sessions can match that deletion. The [database trial](backend.md#two-sessions-on-the-same-weekday) illustrates the key collision. |

## Proposed relationships

### Role catalogue

For [D13 and D14](decisions.md#q2-permissions-and-coverage), maintain a short list of role codes, much like an enum. Store each code once in `roles(code, label)`. The code is stable even if the display name changes. Use `program_roles(program_id, role_code)` to list the roles each program uses for duties. Keep central administration separate from program duties.

A single `account_type` value would lose information when someone supervises Swimming and teaches Skating. Keep their Instructor default on the account. Record their additional appointments separately.

| Role code | Who grants it | Proposed authorization check |
| --- | --- | --- |
| `instructor` | Automatic account default | Permit personal work directly. For someone else's schedule require an active instructor assignment or coverage of the meeting. Team membership is optional. |
| `supervisor` | A programmer designates a part-time staff member. | Permit eligible supervisors to create independent sessions. Require responsibility for a session or an assigned or covered shift to open existing work. |
| `programmer` | Central administrator | Check place and program together for management actions, including designating supervisors. |
| `central_admin` | Separate, audited initial setup | Appoint or revoke programmers and resolve citywide supervisor revocations. Grant no automatic roster access. |

**Appointments.** Each `staff_roles` row records the staff ID, role code, grantor, effective dates and applicable scope. Keep a record of revocations. For a programmer, link each place and program pair to that appointment. Record the appointing programmer and original scope on each supervisor designation. Allow the original programmer to revoke it only while still responsible. A central admin may also revoke it. Removing an individual Team membership has no such effect.

**Swimming supervisors.** Under [D15](decisions.md#q2-permissions-and-coverage), eligibility applies citywide across centres and families. Allow one active designation per `(staff_id, program_id, role_code)` for Swimming supervisors. Record the appointing programmer without limiting eligibility to that programmer's locations. Opening a shift still requires an assignment or coverage. Eligibility rules for other programs remain open.

**Adding a role.** For example, add `camp_group_leader` to the catalogue and associate it with Camps. Specify who can grant it, which actions it permits and how a group assignment limits those actions. Keep those rules in reviewed code. Until defined, the new role grants nothing. Test that a leader can check in an assigned group and cannot open another group or a Swimming roster. No account column or change to existing roles is needed.

### Shifts and assignments

[![Proposed relationships from centre and program to sessions, shifts, duties and coverage history. Each class meeting belongs to a class and a dated shift.](assets/schedule.svg)](assets/schedule.svg)

Arrows point to dependent records. The dashed line connects an instructor's duty to class meetings. Sam can cover one Saturday while Jo keeps the term assignment.

| Records | What one row means | Rule to enforce |
| --- | --- | --- |
| Staff and sign-in links | A verified link to one citywide staff record | Each provider and subject pair identifies at most one employee. Retiring a link preserves duty history. |
| Teams and invitations | An invitation links a Team to an account. Acceptance creates a membership. | Handle acceptance, decline, revocation and removal independently of instructor links. An account may belong to zero or many Teams. |
| Family membership and regular lists | A dated centre membership or regular staff listing | Allow multiple regular centres or families. Listings grant no shift access. |
| Management scope | One programmer, centre or family, program and effective period | Match place and program on the same row. Use one row per program. |
| Session and class | A term schedule with a supervisor, centre, program, optional Team and recurring classes | Allow a designated supervisor to run a session without a Team. Class codes are unique within the session. Rooms and pools belong to a centre. |
| Session instructor | One stable schedule entry with an optional direct account link | A deck supervisor can link or unlink the selected account even if it has no Team or citywide staff record. Only active class assignments unlock the linked classes. |
| Shift and meeting | A dated work interval and a class occurrence within it | Require start before end. Meetings fit inside the shift and match its centre and program. A shift can span sessions. |
| Duty | One holder, role and shift | For instructors reference the schedule entry, for supervisors the active designation. Instructor meetings must belong to the shift. Preserve the original duty through substitutions. |

The [current instructor projection](../../archive/backend/supabase_session_instructors.sql) copies names into assignments, sessions and schematics. Store layout coordinates with instructor IDs and look up names for display.

Cedar Swimming and Birch Camps together must deny Cedar Camps. Check the pairing in API authorization, database row policies and totals. Review scope for each new program.

## Coverage that can be reviewed later

Under [D9](decisions.md#q2-permissions-and-coverage), the absent supervisor or instructor arranges their own replacement. Link the original duty to a different eligible substitute account, the covered interval and any covered meetings. An instructor with a direct class link can arrange their own coverage without a Team or a separate employee record. Keep the named account distinct from any staff directory entry. For supervisor coverage require a current Swimming designation. Allow citywide substitutes. Check the arranger holds the duty and prevent overlapping replacements for the same work.

Log each version, actor and timestamp. Responsible supervisors and programmers can review changes later without reopening roster access. In the [Saturday example](staffing.md#a-saturday-in-the-north-family), Alex loses access to the Lake shift when coverage ends and remains eligible to supervise Swimming citywide. The afternoon and next week's duties stay unchanged.

**Acceptance and time.** Under [D25](decisions.md#q2-permissions-and-coverage) only the named substitute accepts the pending request. Verify the current version, assignment and eligibility in the same transaction. Store the shift's centre time zone and absolute timestamps. Compute the start as the later of acceptance and 30 minutes before the shift. The end is 30 minutes after the scheduled shift, exclusive. Reject expired offers. Recheck eligibility when work opens or changes. A 9 a.m. to noon shift opens at 8:30 a.m. for an early acceptance and closes at 12:30 p.m. Test late acceptance, midnight, daylight saving changes and competing replacements.

**Changes and cancellation.** Before the scheduled start, either participant may cancel, including during the preparation window. An authorized supervisor or programmer responsible for the work may intervene at any time. Preserve the old event and end the old access before a replacement takes effect. Each new substitute must accept. A cancellation or revocation closes online access immediately, invalidates outstanding handoffs and prevents stale tabs from saving. An offline device must enforce the cached end time and the [outage limit](privacy.md#proposed-lifecycle-for-a-shift), then recheck on reconnect. A historical correction never creates new access to a past shift.

## Program content and reports

Version curriculum, activities, report card PDFs and field mappings by program. Link each mapping to its exact PDF and curriculum versions. A Camps shift can have duties without a class, curriculum or report card.

Under [D32](decisions.md#q2-permissions-and-coverage), a session report template belongs to a program and exactly one centre or family. Store the author's identity separately. Ending an appointment leaves the template, versions and submissions in place. Check current responsibility for the full scope on every draft change and publication. Prevent a single-centre programmer from publishing to the whole family.

Use a stable template ID with uniquely numbered, immutable published versions. Publish atomically and reject stale concurrent drafts. Version the ordered fields, types, labels, choices and validation rules together. Bind submissions to their session, author and exact version. Reject mismatched program or location scopes. Check current access on preview, retrieval and export, then render the recorded version. Limit identifying [free text](../../backend/internal/http/handlers/staff_entries.go).

Save one nonnegative card count per session and session instructor, with author and revision for audit. Check revision and assignment completeness before replacing totals atomically. A confirmed empty set clears only that session. Test that seven and five still total twelve after a change of author.

## Participant identity and Results after launch

Use opaque enrolment IDs scoped to class and session for groups, level edits and marks. Exclude participant names and contacts. Protect matching hashes. Under [D8](privacy.md#boundaries-for-an-explicit-handoff), authorized programmers get schedules and totals immediately on another device. Names require local reimport or explicit handoff.

For sessions created after launch, use the [Results contract](../results-sync-contract.md) to keep dataset, course, source, class and enrolment IDs stable across reimports. Preserve inactive enrolments and corrected aliases. Keep revision history, deletions, conflict decisions and unique operation receipts per session so retries apply once. Check new [tablet grants](../../backend/internal/http/handlers/results_sharing.go) against expiry, revocation and current assignments. Keep [website outcomes](../../archive/backend/supabase_results_outcomes.sql) out of tablet responses.

### Short-lived customer data

Keep recovery key records separate from roster content and from [pending edits](privacy.md#proposed-lifecycle-for-a-shift). A transfer needs a random reference, sender and recipient accounts, the exact work and field scope, permission references, creation and expiry times, claim or revocation time and a reference to protected temporary content. Keep names and payloads out of permanent audit history. Constrain expiry to at most 15 minutes from creation. A conditional claim must require an unused, unrevoked, unexpired transfer and valid permissions in the same transaction. Serialize cancellation, access changes and claims. Test two simultaneous claims and expiry even with cleanup paused.

## Rehearse the transition

1. Repeat an interrupted transfer in an isolated PostgreSQL schema. Check duplicate and conflicting links. A new public account and a former Team owner both start as Instructor with no private access.
2. Have an administrator appoint a programmer who designates a part-time Swimming supervisor. Deny self-promotion, programmer appointments by peers and unassigned shifts. Test both Saturday sessions. Cover a shift in another family with the same designation. Verify expiry ends shift access while preserving eligibility. Deny access to Camps based on the Swimming designation or an unmapped Camps role.
3. Reject old browser sessions, share codes, tablet grants and queued uploads. Show unsent edits. Retry a new edit and verify it applies once.
4. Rehearse pausing writes and switching back. Protect any new work during recovery. Use the [delivery checks](delivery.md) to verify isolation between systems.
