# Customer data and privacy

A supervisor needs to refresh a roster during a shift. The next person using that computer must not inherit it. The [decision record](decisions.md) records the direction for browser imports, temporary storage and short outages under D5–D7. Avoiding routine permanent storage of customer names in the database is a project precaution. No formal city policy has been established here.

## Where the files go today

At `69061f9`, choosing a file can send it to Go before the user chooses a session. The last column describes the proposed change.

| Tool | Current behaviour | Proposed browser processing |
| --- | --- | --- |
| [Main roster](../../frontend/src/app/csv-import/CsvImportFlowContext.tsx) | [CSV analysis](../../frontend/src/lib/serverApi.ts) uploads the file, including for guests. Some imports keep rosters for every candidate session in the browser. | Parse, validate and group locally. Match sessions using schedule details. Keep only the authorized selection after confirmation, including multiple sessions when required for a full-time view. |
| [Requests](../../frontend/src/features/decksupervisor/Requests/Requests.logic.ts) | Reads instructor requests locally but uploads the matching roster. | Match both files locally. Save only event, term, location and instructor for an assignment. |
| [Session planner](../../frontend/src/lib/serverApi.ts) | Uploads both activity summary and roster. Even unused `Alert` and `MedicalCondition` columns crossed the network in a local check. | Join both files locally. Discard unused columns. Separate scheduling from contact work. |
| [Schematic maker](../../frontend/src/features/decksupervisor/FullTimerTools/FullTimerTools.logic.ts) | Uploads the CSV and downloads generated output. | Parse locally. Generate locally if practical, or send only the schedule fields needed to build the workbook. |

The [browser storage helper](../../frontend/src/lib/storage/browserStorage.ts) uses `sessionStorage`, which [survives reloads](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage). The separate [full-time request list](../../frontend/src/features/decksupervisor/Rosters/fullTimeStorage.ts) uses this storage with keys based on Team and term. Browser copies remained after sign-out in local checks. The [tablet export registry](../../frontend/src/features/decksupervisor/DeviceExport/services/exportStorage.ts) also saves [swimmer names](../../frontend/src/features/decksupervisor/DeviceExport/services/exportPackage.ts) in persistent `localStorage` to preserve identity across exports.

These observations combine source review and local checks with synthetic data. Production traffic, logs, databases, backups and retention settings were not inspected.

## What leaves the browser after import

Moving the parser changes only the first step. Each later action needs an explicit list of permitted fields and a matching API change where necessary.

- **Report card totals.** Go receives student records and [counts them by instructor](../../backend/internal/http/handlers/report_cards.go#L38). Send counts and session context instead. Flag missing instructors before replacing totals.
- **Print updates.** Go receives class rosters to [detect changes](../../backend/internal/services/rosterupdates/hash.go). Compute the change indicator locally and send it with class details. In local checks the mock database received totals or hash metadata for these two flows, even though Go received attendee details.
- **Custom rosters and level edits.** [Saving and resolving groups](../../frontend/src/lib/api/rosters/customRosters.ts) sends names. [Individual level edits](../../frontend/src/lib/api/rosters/rosterEdits.ts) use name hashes. Prefer opaque references scoped to the session. Test reimports and duplicate names before replacing matching logic. Treat hashes as sensitive because [predictable inputs can be guessed](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/data-sharing/anonymisation/pseudonymisation/).
- **Planner collaboration.** A guest collaborator received identifying fields in a local check. Downloaded saves included [IDs containing names and phone numbers](../../backend/internal/services/plannerimport/service.go). Current [in-memory rooms](../../backend/internal/services/plannershare/service.go) have a 24-hour expiry with cleanup on requests. Use opaque IDs, restrict contact details to approved tasks and review saved files separately.
- **Staff notes and reports.** [Signed-in saves](../../backend/internal/http/handlers/staff_entries.go) persist text and report fields. Staff could type identifying information into those fields. Review field design, visibility, exports and deletion for each custom template.
- **Outputs.** Preview recipients and fields before sharing tablet packages, drafting email, downloading backups or printing attendance sheets and report cards. A browser lock cannot recall a download, an email draft or a printed page.

## Boundaries for an explicit handoff

Under [D8](decisions.md#q1-rosters-on-another-device), an authorized programmer on a second device sees schedules and confirmed totals immediately. A local CSV import or explicit handoff supplies the names. There is no automatic download of participant details.

1. **Prepare.** An authorized supervisor selects one named recipient and the session and classes. Preview exactly which fields will travel. Apply [D27](staffing.md#example-access-matrix) to both parties. Limit instructors to assigned names and class work. Do not bundle contact details or medical information into a names handoff. A central admin appointment, Instructor title or Team membership alone cannot qualify the recipient.
2. **Send.** Store an encrypted, short-lived transfer separately from browser recovery. Under [D31](decisions.md#q3-locks-outages-and-retention) a completed send survives the sender signing out. An unfinished draft is cleared. Give the recipient an opaque reference. Require sign-in and reject forwarded references from other accounts.
3. **Claim once.** In one server transaction, check both people's current work permissions, recipient identity, scope, cancellation and the server clock. Test the sender's underlying authority independently of the sender's current login. Only one claim can succeed before 15 minutes elapse. A known earlier permission deadline wins. Revoking either party's access, including cancelling coverage, invalidates an outstanding handoff. Reinstating access must not revive it.
4. **Close.** Retire the key and schedule removal of the temporary copy after claim, cancellation or expiry. Record actor, scope, time and outcome without names of participants, payloads or claim secrets. If delivery fails after a claim, require a fresh handoff or local import. A received roster follows the recipient's own permissions and recovery limits.

## Proposed lifecycle for a shift

[D28–D31](decisions.md#q3-locks-outages-and-retention) apply to the **website** on both shared and personal devices. Keep readable participant data in a private service scoped to the unlocked workspace. Exclude it from Redux, action payloads, query caches, diagnostics and logs. A background refresh is never user activity.

| Event | Website behaviour |
| --- | --- |
| Guest opens a CSV | Allow local tools and printing only in the open page. Clear data on lock, exit or account change. Offer no saved copy, collaboration or recovery. |
| Refresh, crash or reopen | Start locked. Check the same signed-in user, current work permissions and expiry online before releasing a recovery key. If the roster is unavailable, offer reimport or a fresh handoff. |
| Brief connection loss | Show last confirmed sync and a countdown. Limit work to the loaded class. Hold eligible edits as pending. Do not open another class or claim a transfer offline. |
| Manual lock, 10 minutes idle or 15 minutes offline | Whichever happens first, hide private views and clear readable state and keys across tabs. Resume only after the same person reauthenticates online and passes an access check. |
| Reconnect | Recheck access and revisions before saving anything. Show conflicts and require review where needed. Use a stable edit ID so a retry cannot produce two marks. |
| Sign-out or account change | Warn about unsaved work. Clear roster data, keys, print previews under app control and unsent handoffs. Invalidate the session online or retry on reconnection. Isolate only the eligible encrypted pending edits described below. |
| Permission ends, revocation is confirmed or roster expires | Stop displaying the roster and block recovery. Do not let a pending edit, saved URL or previously accepted transfer reopen it. Require fresh permission before any work resumes. |

**Roster recovery lasts at most 8 hours.** Use the time of the import or successful claim as the implementation default. Refresh, reconnection and unlock cannot extend this deadline. Earlier sign-out, loss of authority or a known end of coverage takes precedence. For a substitute whose access ends at 12:30, going offline at 12:26 leaves at most four minutes.

**Pending edits last at most 24 hours.** Under D30 keep only encrypted, unsaved attendance and skill changes, with opaque work IDs, revision, expiry and an edit ID. Exclude names, free text, contact details, CSVs, tokens and roster keys. Start each deadline at the original edit as a conservative default. After sign-out require the original user to sign in, regain access to that same work, review the proposed changes against the latest version and confirm before submission. A different user cannot see or replay them. Retire accepted, discarded and expired edits. Expiry never generates a write.

**Implementation safeguards.** Use distinct encryption keys and expiry records for the roster, pending edits and handoffs. Keep [keys separate from stored ciphertext](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html#separation-of-keys-and-data). Have the service [enforce expiry](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#automatic-session-expiration) when releasing keys. Recheck elapsed time before rendering after sleep or tab restoration. A missed timer must never briefly expose a roster. If protected storage fails, warn the user and keep the work in memory only. Never fall back to plaintext. [A script running in the page](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html#indexeddb) can still read unlocked data.

A disconnected browser cannot detect a new revocation immediately. Enforce the earliest locally known deadline and check again on reconnect. Encrypted bytes may remain until a closed browser restarts. Purge them on startup before rendering anything. Temporary server copies need independent cleanup, including a retention plan for backups. Downloads, paper, email drafts and [tablet storage](authentication.md) require separate handling. A website lock cannot recall those copies.

## Returning to a shared device after the change

[D11](decisions.md#q6-database-strategy) lets an employee keep the same login. That makes the account ID alone insufficient to distinguish two sets of stored data. Open a new workspace with its own storage keys. Keep earlier browser copies, downloads, saved planner files and queued tablet work isolated. Decide separately how long the originals need to be kept.

**Acceptance example.** Sign in as the same employee on a browser that still has a prior roster. A new Swimming class using the same course code must start empty. The old roster must stay out of the view, print preview and sync queue.

## Privacy tests for the proposal

1. Put distinctive synthetic values in names, filenames and unused fields. Import all four ways, including malformed files. Inspect requests, errors, logs, state history and storage for unexpected values.
2. Trigger totals, print changes, custom groups, planner sharing and exports. Compare each request, database write and recipient's actual file or response against its allowed fields. Inspect IDs and free text too.
3. Use a controlled clock. Check immediately before and at the 10-minute idle, 15-minute offline and 8-hour recovery limits. Exercise both timer orders, two tabs, browser Back, sleep, an offline refresh, interrupted cleanup and coverage ending sooner.
4. Sign out with pending marks. Switch accounts, then sign the owner back in after nine hours. Require current access and explicit review. Reject stale writes and duplicate retries. Repeat at 24 hours and confirm the changes cannot be recovered.
5. Expire the local export registry and reimport a reordered roster. Within a single version of the database, confirm returning swimmers keep their progress or require explicit reconciliation. Include two swimmers with the same name.
6. Try a guest, a new Instructor and a central admin with no work assignment. Verify local printing is possible and no shared directory, roster, request assignment or handoff is exposed. Closing a guest page leaves nothing to recover.
7. Have a sender sign out. Race two claims at minute 14 and verify one disclosure. Repeat with revocation, a different recipient, a cancelled shift and a claim at exactly 15 minutes. Each must fail without revealing participant data.
