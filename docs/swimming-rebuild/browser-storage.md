# Swimming browser storage review

The review covers the active frontend under `frontend/src` and public scripts. It follows Web Storage adapters, direct writes, IndexedDB, and the Cache API. It excludes the archived app, OS print spool, browser HTTP cache, server retention and downloaded files. Use synthetic data for verification.

## Participant records

| Flow | Where data lives now | What to check on an older browser profile |
| --- | --- | --- |
| Rebuilt roster, handoff, pending edits | [Private workspace](../../frontend/src/platform/private-workspace/README.md) uses memory for guests. Account mode can store encrypted records in IndexedDB. Lock drops decrypted data. Sign-out discards roster records and can retain protected pending edits for up to 24 hours. | Resolve pending edits before retiring a profile. Clearing site data can destroy unsent work. |
| CSV and legacy roster views | [Storage adapter](../../frontend/src/lib/storage/browserStorage.ts) routes `csvImportDatasetsBySession`, `studentsBySession`, `studentsByDay`, `customRostersByDay` and `print-update-rosters:<session>` to page memory. Guest roster filenames stay in memory. | Old sessionStorage entries are ignored and left intact, including weekday-only rows. Re-import from the source CSV. |
| Full-time rosters and requests | `cob:full-time-rosters:<team>` and `cob:full-time-request-list:<team>:<term>` use memory. They include names, phones, requested instructors and free text. | Old team keys were shared within the browser tab. Do not assume the current account owns them. |
| Planner | The legacy `sessionPlannerDataset` includes participant contacts, ages and call notes. It now uses memory. The rebuilt planner skips this legacy store. | Confirm outstanding calls and preserve authorized work before leaving the page or retiring an old profile. |
| Guest staff notes and reports | Drafts, tasks and reports use memory. Old `cob:guest:notes::` localStorage values are ignored. | Guest scope cannot identify an owner. Export needed reports before leaving a live session. Refer old drafts to the authorized device administrator. |
| Results | Rebuilt Results resolves names through the workspace. Legacy Results checks dataset and swimmer IDs on explicit file import. Names remain in the mounted view. Ignored findings use participant memory because their IDs encode class, enrollment, level and criterion group. | Old `results-oddities-ignored` values are ignored. To remove old `result-display-package:<session>` entries in legacy Results, re-import every matching original file and confirm **Remove matching browser copies**. A changed copy blocks removal. The rebuilt view has no legacy picker. |
| Device export | New export registries stay in memory. The [recovery prompt](../../frontend/src/features/decksupervisor/DeviceExport/LegacyRegistryMigration.tsx) handles old `rec-tablet-export:<session>` entries. | Save the protected backup and reopen it to verify before removal. Guest migration also requires the original dataset ID. After reload, re-import the original CSV and restore the encrypted backup. The app validates the offering and roster and asks before reconnecting original export IDs to the new guest session. The connection stays in memory. Keep the passphrase separately. Treat downloaded class packages as sensitive. |

[Participant memory](../../frontend/src/lib/storage/participantStorage.ts) clears when the workspace locks, the provider closes, the account changes or the CSV flow resets for a new identity. Reload loses this working set. A late print sync cannot restore it after a clear. These controls do not erase existing browser data. Inaccessible, unmatched or malformed old records need authorized review on the original device. Confirm ownership and preserve source files, export IDs and pending edits before targeted cleanup. Avoid blanket site-data deletion.

## Other browser data

- **sessionStorage** retains scope and session, day, term and team selections, print options, class metadata, instructor assignments, schedules and a stale-deployment retry flag. [Planner sharing](../../frontend/src/features/decksupervisor/SessionPlanning/hooks/usePlannerShareSession.ts) also uses tab storage for staff display name, callback phone, CC email, location overrides and a participant ID for each share room. These keys merit separate shared-device review. A room participant ID identifies a collaborator.
- **localStorage** retains card alignment and a legacy PDF cleanup marker.
- **IndexedDB** also contains the [schematic PDF cache](../../frontend/src/lib/cache/printPdfCache.ts). The [print payload](../../frontend/src/features/decksupervisor/Print/Print.logic.ts) includes supervisor and instructor names, class times, counts and capacity. It omits swimmer rows. Existing cached PDFs can remain after account changes. The separate legacy instructor PDF cleanup is unchanged.
- **Cache API** had no active frontend writes in this review. Object URLs used for print previews are separate from the persistent schematic cache.

## Regression checks

From `frontend`, run `node_modules/.bin/vitest run src/lib/storage src/app/providers/PrivateWorkspaceContext.test.tsx src/app/csv-import/CsvImportFlowContext src/features/results src/features/decksupervisor/StaffNotes src/features/decksupervisor/SessionPlanning src/features/decksupervisor/Rosters src/features/decksupervisor/Print src/features/decksupervisor/DeviceExport`.

For a shared-device rehearsal, import distinct synthetic names and phones as guest and two accounts. Inspect both Web Storage areas and IndexedDB before and after lock, sign-out, account switch, reload and history restoration. Verify old synthetic copies stay unchanged until reviewed, a pending response cannot restore names after lock, and export backups preserve identity mappings. Repeat on two tabs with one account changing during recovery.
