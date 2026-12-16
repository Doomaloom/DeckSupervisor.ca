# Instructor device exports

## Rebuilt service

The export page checks the server mode and the current account and session permissions. If the service cannot confirm the mode, exports stay blocked. Unlock the workspace to review a package. [PrivateExport](PrivateExport.tsx) uses the private roster and registered enrolments. [TabletHandoff](TabletHandoff.tsx) handles encrypted delivery and recipient approval. The legacy ID registry is separate from this workflow.

## Legacy service

Open **Device Exports** (`/device-exports`) after selecting and loading a
session. You can select instructors, expand their classes, and review levels and
dates. **Start Session and Create Codes** publishes one validated package per
instructor and displays each six digit code. Enter the matching code in Rec
Tablet's hidden **Import from Session Code** action. The tablet downloads only
that instructor's package and switches to its saved session after import.
Individual downloads remain available. All packages use the unchanged
`rec-tablet-classes` schema version 1.

The page reads the selected session's extracted class list and current loaded
roster rows. Signed-in sessions also await the current saved schematic
assignments and roster/student level edits using existing APIs. Guest sessions
work from loaded browser data. A loading or refresh error disables exports.
Changing sessions or accounts cancels pending work and clears the prior view.
New CSV loads record session provenance because the older roster cache is keyed
by weekday; a different session's rows are rejected. Legacy loaded rows without
that marker are matched against the selected session's course code, day,
location, and start time.

Source classes are exported under their assigned instructor; unassigned classes
are listed for correction. Custom printable roster groupings do not create
additional device courses. Conflicting instructor assignments block export
rather than emitting partial snapshots of a source class. Waitlisted swimmers,
contact fields, ages, and credentials are excluded. Empty classes can export
when their assignment is known. Private swimmers may omit an individual level
and remain unassigned in Rec Tablet until a later import supplies one; generic
Splash 2 must still be resolved to 2A or 2B. Unrecognized curricula retain their
level name for the device's missing-curriculum handling.

The page proposes lesson dates from the selected session range and weekdays.
An unambiguous ISO range in the source schedule can narrow these dates.
Check each class for holidays or cancellations. Enter dates as YYYY-MM-DD,
one per line. Mini-session labels without weekdays require explicit dates.
After a guest reload, import the original roster and restore the backup before
editing dates. Restore brings back the reviewed dates from the last backup.
Save another backup after changes. Rec Tablet adds new dates and keeps
historical lessons that later files omit.

## Temporary tablet sharing

Sharing stores prepared packages in the backend memory for the active host
session. Host heartbeats run every 15 seconds; the backend removes the share
after 60 seconds without a heartbeat. Ending sharing closes the codes
immediately. Leaving the page attempts to close the share, and expiry covers
closed tabs and lost connections. Run one backend instance for this in-memory
service; backend restarts clear all active shares.

Codes are reusable until the share ends, which lets the same instructor import
to more than one tablet. Packages are snapshots: end and restart sharing after
roster or date changes. The server generates unique six digit codes per
instructor, applies per-client share creation limits and per-client/global
redemption limits, bounds active package memory, and marks package responses as
non-cacheable. Do not share codes outside the intended instructor group.

## Identity and repeat imports

The legacy export registry assigns random UUIDs and keeps the working copy
in memory for this tab, isolated by account scope and session. Every
instructor export for the same session uses the same dataset ID. A different
session produces a different dataset. Rec Tablet stores each shared
dataset/instructor combination in its own saved profile and opens the imported
profile automatically.

Course IDs combine the selected session ID and source course code, identifying
an offering. Swimmer export IDs identify an enrollment within that course. A
SHA-256 signature of course ID, exact trimmed name, and source contact value
finds the saved UUID; generated UI row IDs, row order, skill levels, class
times, and instructor assignment do not participate. This is a conservative POC
mapping, not an upstream registration ID. Indistinguishable duplicate entries
are rejected. A changed contact value behind a previously exported name is
rejected for source correction. A changed name is a new signature and must be
reviewed as a potential new enrollment; do not rename a swimmer as a substitute
for an upstream identity reconciliation.

After exporting, enter a unique passphrase of at least 12 characters and use
**Download ID backup**. Store the passphrase separately. There is no password
reset. The file encrypts IDs, names, matching signatures and reviewed dates
with AES-256-GCM using a fresh 96-bit IV. PBKDF2-SHA256 derives the key using
a fresh 128-bit salt and 600,000 iterations. Treat the file as sensitive.
Instructor class packages still include the names required by the tablet.

Reloading, signing out or locking clears working IDs. For a repeat guest
export, import the same roster and use **Restore ID backup** before exporting
or sharing. Every CSV import creates a new guest session. Confirm the prompt
to restore the original IDs only for the same offering. The app checks the
term, dates, locations, class codes and times plus at least one matching
swimmer per previously populated class. This preserves original course and
swimmer IDs without storing the session in the browser. If validation fails,
load the original CSV and check the session details. Avoid creating a new set
of IDs for a session with existing progress.

Signed-in legacy users can recover registered IDs from the server with a
matching roster. Account backups require the original session. Older ID files
without a schedule require all previous guest signatures and reviewed dates
within the re-imported session range. Empty or incomplete records may require
manual recovery. Keep those files and contact support. Save a protected copy
after restoring older unencrypted files. A conflicting dataset or swimmer
mapping blocks the restore.

If this browser still contains old IDs, **Recover old export IDs** offers a
separate migration for each record. Use the original account. For a guest
record enter the random dataset ID from your original class package or ID
backup. Save the encrypted copy, re-enter the passphrase and open the file
under **Verify backup and remove old copy**. The app checks that the reopened
file matches the current record before removing the browser copy. Failure or
interruption leaves that unencrypted copy in place. Keep the browser profile
secure until migration succeeds. For unrecognized or damaged records, contact
support before clearing browser data.

Moving a class to another instructor retains its source ID. An instructor
package does not remove omitted courses from a device; retiring classes or
moving devices between datasets remains a device-management step under the
existing roster import contract.

## Verification

From `frontend/`:

```bash
npm run test:run -- src/features/decksupervisor/DeviceExport
npm run build
REC_TABLET_EXPORT_FIXTURES=/tmp/rec-tablet-contract node scripts/browser-tests/test-device-export.mjs
```

The browser script uses installed Chromium (`CHROME_PATH` overrides
`/usr/bin/chromium`), starts a local Vite server, seeds synthetic guest session
data, and checks the real route, downloads, reload, encrypted restore, migration, roster changes,
and session switching. It writes a screenshot and actual downloaded
`initial.json`, `updated.json`, and `returned.json` files. No backend or real
roster is needed. `DEVICE_EXPORT_TEST_PORT` overrides port 5193.

Then, from the Rec Tablet repository:

```bash
REC_TABLET_EXPORT_FIXTURES=/tmp/rec-tablet-contract go test ./internal/store -run TestDeckSupervisorExportRoundTrip -v
```

That test imports the browser downloads into SQLite, saves attendance and an
assessed skill, applies roster and level changes, and verifies identities and
progress survive. The TypeScript feature tests can also emit those contract
files when given the same environment variable.

Lesson plans are fetched from the saved session plans when downloading or starting
sharing, scoped to active instructor classes and matched by instructor, course
code, and exact date. Packages include optional `lessonPlans` snapshots per
course. Restart sharing and log in again after editing a plan. Missing snapshots
in older packages preserve tablet plans; an explicit empty array clears them.
Guest exports remain roster-only. Apply the equipment migration documented in
`docs/database-rls.md` before deploying this exporter.
