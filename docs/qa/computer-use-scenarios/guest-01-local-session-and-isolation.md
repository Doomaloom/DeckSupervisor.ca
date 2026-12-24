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

3. Follow the **Home** link without refreshing the page. Choose **Select Existing Session** and open QA Guest RUN_ID.

   Only the selected CSV session should appear. Its details and instructor should persist.

4. Reload the same tab. Follow **Home → Select Existing Session**.

   The tab should still be in guest mode. The list should be empty because guest data stays in page memory.

5. Import QA Guest RUN_ID again, then use **Sign In** to sign in as SUPERVISOR_A. Inspect both active and past sessions on Home.

   QA Guest RUN_ID should be absent from both lists.

6. Log out, choose **Continue as guest** and check **Select Existing Session**.

   No supervisor-only session should appear.

## Evidence and result

Capture the guest session before reload and both account-scoped session lists. Record results using the [runner guide](README.md).

## Cleanup

Close the dedicated guest tab to discard any remaining in-memory data. Leave other browser data intact.
