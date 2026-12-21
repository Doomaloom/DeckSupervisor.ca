# Performance review of CSV session loading and creation

See [browser workflow timings](workflow-performance.md) for measured results after implementation and instructions to repeat the comparison.

Astra Max reviewed the signed-in **Load existing session** and **Create new session** workflows at `32f42441`. These seven recommendations are ordered by priority. No application changes were made.

## What the test showed

The test ran the import logic with mocked HTTP responses and workspace storage. A supervisor imported 20 classes with eight swimmers each.

| Workflow | API calls from CSV inspection through import |
| --- | ---: |
| Load an existing session with an unchanged schedule | 65 |
| Create a session at a known centre | 70 |
| Create a session at a previously unseen centre | 71 |

**61 calls were common to all three cases.** Each class required a roster read, an enrolment request and a roster save. One more request updated the session’s print records. The counts exclude workspace key management, navigation and retries. Actual time savings on phones and laptops remain unmeasured.

Start with [batching roster requests](#1-batch-roster-requests-by-session) to address the largest source of requests. For a smaller change focused on reopening unfinished sessions, [remove the duplicate setup load](#3-load-unfinished-setup-once).

## High priority

### 1. Batch roster requests by session

**Load and create · Supervisor** · [v2RosterSync.ts, line 163](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.ts#L163)

The browser processes four classes at a time, but the database makes roster saves for the same session wait on a shared lock. Increasing browser concurrency alone leaves that bottleneck in place.

**Suggested change**

Read roster revisions and register enrolments in batches for the session. Once all bookings are resolved, save the class lists together under one session lock.

**Safeguards**

Check access and the expected revision for every class. Send only swimmer match keys and opaque IDs. Keep instructor matching read-only. Never automatically replay a write after losing its response.

**Verification**

Count requests for 1, 20 and 80 classes under phone and laptop network conditions. Test an ambiguous booking and a stale revision separately. Neither failure should mark the import complete.

**Related code** · [Enrolments](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.ts#L190) · [Roster saves](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.ts#L274) · [Print updates](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.ts#L283) · [Session lock](../backend/migrations/0907_result_rosters.sql#L31) · [Revision check](../backend/migrations/0907_result_rosters.sql#L46)

### 2. Narrow the session lookup before creation

**Load and create · Session chooser** · [swimmingCsv.ts, line 25](../frontend/src/app/csv-import/swimmingCsv.ts#L25)

The chooser waits for `/match` and `/mine` in parallel. Both endpoints check access and read sessions. The server also fetches classes and instructors for unrelated supervised sessions. Creating a session repeats both requests to catch changes or an earlier creation attempt whose response was lost.

That means two list requests to load and four before the creation request. The slower response in each pair determines how long the browser waits.

**Suggested change**

Return visible centres and relevant schedules in one compact response with a single access lookup. Before creation, recheck only possible matches and overlaps.

**Safeguards**

Preserve instructor links, temporary coverage, ambiguous facility checks and recovery after a lost creation response. Retry reads only. Keep raw CSV rows on the device.

**Verification**

With a large session list, compare request counts, bytes transferred and time until choices appear on both devices. Revoke access or create a matching session between preview and selection, then verify that the app catches the change.

**Related code** · [Creation recheck](../frontend/src/app/csv-import/swimmingCsv.ts#L53) · [Match access](../backend/internal/authz/rosters.go#L114) · [Session query](../backend/internal/authz/rosters.go#L137) · [Classes](../backend/internal/authz/rosters.go#L176) · [Instructors](../backend/internal/authz/rosters.go#L191) · [My sessions access](../backend/internal/authz/sessions.go#L343) · [Private fields](../backend/internal/authz/sessions.go#L349) · [Public fields](../backend/internal/authz/sessions.go#L360)

### 3. Load unfinished setup once

**Load existing session · Incomplete setup** · [SessionSetup.tsx, line 99](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L99)

Opening `/session?open=1` loads the session details, schematic and setup progress to decide where to send the supervisor. If setup is incomplete, redirecting to `/setup` starts the same loader again. That takes six reads across the two pages. Each time, the schematic and progress requests wait for the session details.

**Suggested change**

Keep the loader mounted through the redirect, or let a parent shared by both routes pass the fresh result to setup once in memory. That would reduce these six reads to three.

**Safeguards**

Tie the result to the account, session and revision. Discard it after edits, access changes or sign-out. Keep the private roster check.

**Verification**

Reopen an unfinished session and assert one request per resource before the task list becomes usable. Confirm that completed sessions still open the overview and switching accounts discards pending data.

**Related code** · [Import destination](../frontend/src/app/csv-import/CsvImportFlowContext.tsx#L617) · [Loader key](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L42) · [Session details](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L55) · [Schematic and progress](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L62) · [Guided setup](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L266)

## Medium priority

### 4. Skip impossible matches before fetching schedules

**Load and create · Linked instructors and coverage** · [importSelection.ts, line 57](../frontend/src/shared/csv/importSelection.ts#L57)

When a session lacks class data, the fallback ignores centre and time during its initial check. It then fetches each qualifying schedule in sequence. In a separate mock, five sessions with matching dates and weekday but a different time and pool triggered five detail requests, one at a time.

**Suggested change**

Exclude impossible time matches first. Fetch missing class codes in one authorized request or use a small pool of workers that can be cancelled.

**Safeguards**

Allow plausible facility aliases and schedule extensions with overlapping times. Wait for every plausible match before resolving ambiguity. Recheck the selected session before writing.

**Verification**

Repeat the five-session test and count detail requests. Add two plausible aliases, a late request failure and a cancelled upload. The app should never select a session from partial results.

**Related code** · [Fallback filter](../frontend/src/shared/csv/importSelection.ts#L51-L52) · [Time overlap](../frontend/src/shared/csv/localRosterCsv.ts#L893) · [Ambiguity checks](../frontend/src/shared/csv/localRosterCsv.ts#L923) · [Session details](../backend/internal/authz/sessions.go#L496)

### 5. Return the saved centre name when creating a session

**Create new session · Previously unseen centre** · [swimmingCsv.ts, line 84](../frontend/src/app/csv-import/swimmingCsv.ts#L84)

Creation returns a centre ID without the saved name. If the local directory lacks that ID, the browser downloads `/mine` again to verify the facility. This blocking read accounts for the difference between 70 and 71 calls in the mock.

**Suggested change**

Include the saved centre name in the authorized creation response using the database read that already follows insertion.

**Safeguards**

Verify the saved ID and normalized name before writing roster data. Reject mismatches. The submitted name alone cannot verify what was saved. Never retry creation automatically.

**Verification**

Create at a previously unseen test centre. Confirm that no `/mine` request occurs between creation and `/current`. Return a mismatched name and verify that roster writes stop.

**Related code** · [Session fields](../backend/internal/authz/sessions.go#L42) · [Read after creation](../backend/internal/authz/sessions.go#L648) · [Centre lookup](../frontend/src/app/csv-import/swimmingCsv.ts#L81) · [Name validation](../frontend/src/app/csv-import/swimmingCsv.ts#L90)

### 6. Schedule lessons in batches for each date

**Load and create · Supervisor** · [0919_shared_shifts.sql, line 93](../backend/migrations/0919_shared_shifts.sql#L93)

For every lesson date, the database loops through active classes with active instructor slots and attempts two inserts per class, one meeting and one instructor duty. For 20 eligible classes on 10 uncancelled dates, that adds up to **400 insert attempts** even on an unchanged reload. This count comes from the loop structure.

**Suggested change**

Add a migration that inserts missing meetings and distinct instructor duties in sets for each date. Keep the repair step that fills gaps after an interrupted import.

**Safeguards**

Preserve authorization, revision checks, date and time-zone validation, shared shifts, cancellations and conflict handling.

**Verification**

Compare database statement counts and elapsed time for an initial import, an identical reload and a partially saved schedule. Confirm that missing records return without duplicates or reactivating cancelled dates.

**Related code** · [Lesson scheduling](../frontend/src/shared/csv/sessionImport.ts#L111) · [Setup checks](../backend/migrations/0929_session_setup.sql#L166) · [Schedule call](../backend/migrations/0929_session_setup.sql#L190) · [Meetings](../backend/migrations/0919_shared_shifts.sql#L102) · [Duties](../backend/migrations/0919_shared_shifts.sql#L105)

### 7. Find the selected roster before opening unrelated records

**Load and create · Opening the imported roster** · [privateRoster.ts, line 122](../frontend/src/shared/rosters/privateRoster.ts#L122)

The page checks every stored roster handle in sequence. It reads and decrypts each accessible record before checking its session ID. Opening one session therefore takes more device work as earlier imports accumulate.

**Suggested change**

Index opaque session and class handles inside the private workspace. Open likely matches first and keep a fallback for shared rosters that have yet to be indexed.

**Safeguards**

Keep account isolation, expiry, revocation, interrupted-import checks and precedence for newer class handoffs. Exclude names and contact information from the index.

**Verification**

Open the same session with one unrelated record and then with 50. Count record opens on a phone and laptop. Verify that a newer handoff wins and an expired one stays hidden.

**Related code** · [Session entry](../frontend/src/app/SessionBoundary.tsx#L96) · [Workspace storage](../frontend/src/platform/private-workspace/workspace.ts#L535) · [Record access](../frontend/src/platform/private-workspace/workspace.ts#L581) · [Record loading](../frontend/src/platform/private-workspace/workspace.ts#L594)
