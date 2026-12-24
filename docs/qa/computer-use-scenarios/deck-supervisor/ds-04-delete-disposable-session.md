# DS-04 — Archive only the selected disposable session

**Priority:** P1  
**Accounts:** SUPERVISOR_A

## Before starting

Read the [runner guide](../README.md). Baseline A and B must already exist. Follow [DS-01 step 1](ds-01-create-edit-and-validate-session.md#steps-and-expected-results) with **QA Archive RUN_ID** from the disposable CSV. Verify class 96003 with QA Quinn and the QA Archive RUN_ID centre before continuing.

## Steps and expected results

1. In **Manage Session**, click **Archive session** and cancel the confirmation.

   The disposable session should remain selected and editable.

2. Check the centre again, click **Archive session** and confirm.

   The editor should close for that session.

3. Reload Home, check active sessions and click **View past sessions**.

   QA Archive RUN_ID should be absent from active sessions and marked Archived under past sessions. A and B should remain available in their original lists.

4. Select A and open **Manage Session**.

   A’s details and instructor list should remain intact.

## Evidence and result

Capture the selected target before archiving and both session lists afterward. Record results using the [runner guide](../README.md).

## Cleanup

Leave the disposable session archived.
