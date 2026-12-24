# Signup and sign-in studies

Open [the comparison](http://127.0.0.1:18089/design/sign-in/index.html) on the local phone preview. Its build copies this directory into the preview and supplies the app’s Rubik font. The ordinary sign-in screen stays separate.

Use the top bar to switch concepts, preview phone width or restart the current flow. The fields contain sample values. No data is sent or saved. Registration uses email and password. Sign in after registration to see the first-login name prompt. Try resetting the password or continuing as a guest.

## Signup with Split sign-in

The five signup concepts share the Split sign-in screen. Choose **Full page** to open the current design without the comparison controls. The sidebar and mobile menu appear only after continuing as a guest.

| Design | What to compare |
| --- | --- |
| Sunrise | A pool illustration welcomes new users and makes signup easy to distinguish from sign-in. |
| Pass | A pool pass keeps the form compact and groups the alternate actions below a perforation. |
| Deck | A single lane puts both fields and the button in one row on wide screens. |
| Simple | A single column gives live feedback on password length. |
| Steps | A two-step form starts with email and keeps it editable when the password appears. |

The shortlist combines the open layout with password guidance, and the deep blue backdrop with progressive disclosure. The other proposals changed the decoration or mobile layout of a similar form.

## Original sign-in concepts

Open the [original comparison](http://127.0.0.1:18089/design/sign-in/index.html?study=login) to revisit the five sign-in options.

| Design | Question to try | Tradeoff |
| --- | --- | --- |
| Tabs | Can you tell which task is active without reading the instructions? | Both choices stay visible, at the cost of a taller form. |
| Pages | How quickly can returning staff sign in? | Registration has less emphasis. |
| Split | Does the contrasting panel make account creation easier to discover? | The two panels need more room and stack on phones. |
| Choice | Does choosing a task first prevent entering credentials in the wrong form? | Everyone makes an extra selection. |
| Drawer | Does seeing Home help you decide whether to continue as a guest? | The background may distract from signing in. |

The split layout combines the poolside panel with the sliding doorway. The drawer includes the mobile sheet idea. The dedicated pages cover the direct sign-in and inline replacement proposals. The two accordion proposals moved the guest action when expanded. The lane-marker concept tested the same decision as Tabs, so the lane artwork moved to Split.

Run `node frontend/scripts/browser-tests/test-sign-in-study.mjs` with the preview running to check both sets of designs.
