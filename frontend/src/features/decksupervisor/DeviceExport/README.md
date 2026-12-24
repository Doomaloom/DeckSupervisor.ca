# Instructor device exports

Open **Device Exports** (`/device-exports`) with the intended session selected.
The page checks the active identity, session and unlocked workspace before
showing class data. Changing accounts or sessions discards the previous view.

## Supervisor sharing

Complete session setup and save the schematic. Opening Device Exports starts
a five-minute window for up to 100 active instructors with assigned classes.
Give instructors distinct names in **Manage Session**. The tablet uses the
session dataset and instructor name to select a saved profile. Give
each instructor only their own code. **Import from Session Code** accepts
the same code again during that window. A code grants access to the
instructor's class snapshot only, without Results sync privileges.

Leaving the page closes the window. A browser reload suspends redemption
while the same signed-in host rechecks the setup and private packages.
Only a host handle and deadline are kept in tab storage. Reloading unchanged
packages preserves the codes and original deadline. The replacement page
confirms its new host handle before redemption resumes. After expiry, choose
**Refresh codes** to publish again.

The backend stores snapshots in bounded process memory. Route all sharing
requests to one instance. Restarting it invalidates outstanding codes.
The host checks in every 20 seconds without resending packages or extending
the five-minute window. If a close or suspend request cannot reach the server,
redemption stops within one minute of the last successful check-in.

## Instructor tablet delivery

[PrivateExport](PrivateExport.tsx) matches the registered Results enrolments
to swimmers in the private roster by enrolment ID. Pick an instructor to load
current saved lesson plans for their assigned classes and review the exact
package. Resolve missing or ambiguous bookings before preparing the handoff.

[TabletHandoff](TabletHandoff.tsx) prepares an encrypted package for a named
recipient. Look up the recipient, check their name, then give them both the
handoff ID and the reference. The recipient enters these values and approves
the request on a tablet they can verify. Use **Cancel handoff** to revoke a
pending delivery. If cancellation fails, try again before assuming the
recipient can no longer collect it.

## Guest class downloads

Load the session's CSV, choose an instructor and expand the classes to review
levels and lesson dates. **Download instructor classes** creates a local
`rec-tablet-classes` schema version 1 file for that instructor. The guest
exporter makes no network requests. It uses only the selected guest session's
class list and loaded roster. Weekday assignments are used only when their
session matches. Guest downloads contain no lesson plan snapshots.

Source classes are exported under their assigned instructor. Unassigned classes
are listed for correction. Custom printable roster groupings do not create
additional device courses. Resolve conflicting instructor assignments before exporting. Waitlisted swimmers,
contact fields, ages, and credentials are excluded. Empty classes can export
when their assignment is known. Private swimmers may omit an individual level
and remain unassigned in Rec Tablet until a later import supplies one. Generic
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

## Guest identity and repeat imports

The guest export registry assigns random UUIDs and keeps the working copy
in memory for this tab, isolated by account scope and session. Every
instructor export for the same session uses the same dataset ID. A different
session produces a different dataset. Rec Tablet stores each shared
dataset/instructor combination in its own saved profile and opens the imported
profile automatically.

Course IDs combine the selected session ID and source course code, identifying
an offering. Swimmer export IDs identify an enrollment within that course. A
SHA-256 signature of course ID, exact trimmed name, and source contact value
finds the saved UUID. Generated UI row IDs, row order, skill levels, class
times, and instructor assignment do not participate. Indistinguishable duplicate entries
are rejected. A changed contact value behind a previously exported name is
rejected for source correction. A changed name is a new signature and must be
reviewed as a potential new enrollment.

After exporting, enter a unique passphrase of at least 12 characters and use
**Download ID backup**. Store the passphrase separately. There is no password
reset. The file encrypts IDs, names, matching signatures and reviewed dates
with AES-256-GCM using a fresh 96-bit IV. PBKDF2-SHA256 derives the key using
a fresh 128-bit salt and 600,000 iterations. Treat the file as sensitive.
Instructor class packages still include the names required by the tablet.

Reloading, signing out or locking clears working IDs. For a repeat guest
export, import the same roster and use **Restore ID backup** before exporting. Every CSV import creates a new guest session. Confirm the prompt
to restore the original IDs only for the same offering. The app checks the
term, dates, locations, class codes and times plus at least one matching
swimmer per previously populated class. This preserves original course and
swimmer IDs without storing the session in the browser. If validation fails,
load the original CSV and check the session details. Avoid creating a new set
of IDs for a session with existing progress.

Guest restore rejects account backups. Older ID files
without a schedule require all previous guest signatures and reviewed dates
within the re-imported session range. Empty or incomplete records may require
manual recovery. Keep those files and contact support. Save a protected copy
after restoring older unencrypted files. A conflicting dataset or swimmer
mapping blocks the restore.

## Historical ID recovery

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
package does not remove omitted courses from a device. Retiring classes or
moving devices between datasets remains a device-management step under the
existing roster import contract.

## Verification

Run the following checks from `frontend/`.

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

Run the round-trip test from the Rec Tablet repository.

```bash
REC_TABLET_EXPORT_FIXTURES=/tmp/rec-tablet-contract go test ./internal/store -run TestDeckSupervisorExportRoundTrip -v
```

That test imports the browser downloads into SQLite, saves attendance and an
assessed skill, applies roster and level changes, and verifies identities and
progress survive. The TypeScript feature tests can also emit those contract
files when given the same environment variable.
