# DS-01 — Import, edit and validate a supervisor session

**Priority:** P0  
**Accounts:** SUPERVISOR_A

## Before starting

Read the [runner guide](../README.md). Use the [disposable CSV copy](../setup.md#disposable-sessions) for this run. Leave baseline Sessions A and B unchanged.

## Steps and expected results

1. On Home, verify there is no manual creation option. Click **Upload CSV**, open the disposable CSV and click **Create new session** for **QA Edit RUN_ID** only. Enter QA Alpha for Instructor 1, click **Save and continue**, then **Go to Rosters → Manage Session**.

   Rosters should contain class 96002 with QA Robin. The editor should show QA Edit RUN_ID, Monday, 2040-09-10 to 2040-12-03, 16:00–16:30 and No team. Record the revision.

2. In **Edit Session Details**, clear **End date** and click **Save session**.

   Required-field validation should prevent saving. The revision should stay the same.

3. Set **End date** to 2040-09-03 and click **Save session**.

   The reversed date range should fail to save. Reload and verify the original dates and revision.

4. Set **Season** to Summer and click **Save session**. Under **Schedule Instructors**, click **Add instructor**, enter QA Beta and click **Save instructors**.

   Expect “Session saved.” followed by “Instructors saved.”

5. Reload Home, select QA Edit RUN_ID and reopen **Manage Session**.

   Exactly one QA Edit RUN_ID session should appear. Verify Summer, the original dates and times, both instructor names and the original roster in **Rosters**.

## Evidence and result

Capture both validation cases and reloaded session details. Record results using the [runner guide](../README.md).

## Cleanup

Verify the selected centre is QA Edit RUN_ID before confirming **Archive session**. Keep A and B intact.
