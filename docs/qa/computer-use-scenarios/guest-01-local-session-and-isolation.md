# GUEST-01 — Import a guest session and isolate guest data

**Priority:** P1  
**Accounts:** Guest, SUPERVISOR_A

## Before starting

Read the [runner guide](README.md). Use the [disposable CSV copy](setup.md#disposable-sessions) for this run and a dedicated browser profile with no existing guest data. Open `/sign-in` and choose Continue as guest.

## Steps and expected results

1. On Home, check that there is no manual creation option. Click **Upload CSV and Choose Session**, open the disposable CSV and click **Create new session** for **QA Guest RUN_ID** only.

   Manage Sessions should open with the selected Monday session at QA Guest RUN_ID, 2040-09-10 to 2040-12-03, 16:00–16:30.

2. Set **Number of instructors** to 1, press Enter, enter QA Guest Teacher and click **Save Changes**.

   The instructor should save without any account-link search.

3. Reload the same tab, then use **Home → Select Existing Session**. Open QA Guest RUN_ID.

   Only the selected CSV session should appear. Its details and instructor should persist.

4. Use **Sign In** to sign in as SUPERVISOR_A. Inspect both active and past sessions on Home.

   QA Guest RUN_ID should be absent from both lists.

5. Log out, choose **Continue as guest** and reopen the guest session.

   Its details should remain in this browser. No supervisor-only session should appear.

## Evidence and result

Capture the guest session before reload and both account-scoped session lists. Record results using the [runner guide](README.md).

## Cleanup

Use **Manage Session → Delete Session** only for QA Guest RUN_ID. Leave other browser data intact.
