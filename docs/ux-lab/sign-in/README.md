# Signup and sign-in studies

Open [the paired comparison](http://127.0.0.1:18089/design/sign-in/index.html?study=admin#guide/compare) on the local phone preview. Its build copies this directory into the preview and supplies the app’s Rubik font. The ordinary sign-in screen stays separate.

Use the top bar to switch concepts, preview phone width or restart the current flow. The fields contain sample values. No data is sent or saved. Registration uses email and password. Creating an account signs you in and opens the name prompt immediately. Try resetting the password or continuing as a guest.

## Administrative account access

Select either preview to try that page. **Compare** brings both pages back. The five pairs share the same wordmark, palette, fields and buttons. Only guest mode shows app navigation.

| Pair | Why it made the shortlist |
| --- | --- |
| Guide | Keeps Split and uses its blue panel to explain that staff add their name next. |
| Compact | Keeps Split for returning staff and concentrates signup in a narrower form. |
| Sheet | Gives everyday sign-in the smallest footprint and separates setup instructions from registration fields. |
| Band | Moves the blue footer to the top and aligns signup labels and fields like an administrative settings form. |
| Desk | Keeps one page header and uses the space below it for two distinct forms without a card. |

The ten proposals included two similar guides and several variations on horizontal headers. The shortlist prioritizes visible changes in layout and clear next actions on both desktop and phone. It leaves out the navigation rail to keep the account pages free of sidebars.

## Signup with Split sign-in

The [five signup concepts](http://127.0.0.1:18089/design/sign-in/index.html) share the Split sign-in screen. Choose **Full page** to open the current design without the comparison controls. The sidebar and mobile menu appear only after continuing as a guest.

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

Run `node frontend/scripts/browser-tests/test-sign-in-study.mjs` with the preview running to check all three sets of designs.
