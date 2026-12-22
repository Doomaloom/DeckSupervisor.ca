# Following a workflow through the code

Start with the action on screen. The links below open the functions that decide
what to load, what to save and what to show. The [readability dashboard](readability-progress.html)
lists the reviewed files and test results in a single offline page. For measurements
and the original before-and-after code, see [browser workflow timings](workflow-performance.md).

## Import a CSV and sync a roster

The private roster holds swimmers’ names and phone numbers. Results uses
an enrolment ID. Roster sync connects the two so attendance and marks follow
the right person, even if next week's CSV lists people in a different order.

1. **Choose a session.** [`importCandidate`](../frontend/src/app/csv-import/CsvImportFlowContext.tsx#L545)
   uses the selected session or [opens a new one](../frontend/src/app/csv-import/swimmingCsv.ts#L66).
   [`prepareSessionImport`](../frontend/src/shared/csv/sessionImport.ts#L236) checks
   current access and returns an `apply` function. This keeps planning separate
   from saving schedule changes.
2. **Apply the plan.** [`commitCsvImport`](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.ts#L25)
   marks the import as unfinished until the private copy is saved. If the network
   drops after a schedule change, the old local roster cannot pass as current.
3. **Match swimmers.** [`prepareClassRegistration`](../frontend/src/features/decksupervisor/Rosters/rosterRegistration.ts#L24)
   derives a match key for each swimmer on the device. [`registerRostersInWorkspace`](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.ts#L92)
   sends all classes in one registration request. Names and phone numbers stay
   out of that request. A responsible supervisor can update the shared roster
   and print baseline. Instructors and covering supervisors only look up matches.
4. **Put IDs back beside names.** Go [restores CSV positions](../backend/internal/authz/roster_batch.go#L287).
   The browser [checks each returned class and row count](../frontend/src/features/decksupervisor/Rosters/rosterRegistration.ts#L87)
   before saving the private copy. It matches classes by ID even if the response
   lists them in a different order.

### Why keep the waitlist in the request?

Suppose the middle row is waitlisted and has no match. The
[three-swimmer test](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.concurrency.test.ts#L81)
shows the exact request and response.

| CSV position | Booking | Returned ID | Included in Results |
| --- | --- | --- | --- |
| 0 | Booked | `first` | Yes |
| 1 | Waitlisted | `null` | No |
| 2 | Booked | `last` | Yes |

The request includes three keys and booked positions `[0, 2]`. Dropping the
middle slot from the response would put `last` beside the waitlisted swimmer.
[Duplicate keys](../backend/internal/authz/roster_batch.go#L254) also need care.
If a booked swimmer has an ambiguous key, the supervisor import stops before
replacing the roster. [An instructor can keep the names for review](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.concurrency.test.ts#L102).

## Open a session or change a level

- [Home](../frontend/src/lib/auth/authClient.ts#L188) can load the account and session lists together.
  [Navigation](../frontend/src/app/layout/useNavigationSession.ts#L64) determines whether the
  [setup page](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L59)
  already has a verified response for this visit.
- [`mergeClassRosters`](../frontend/src/shared/rosters/privateRoster.ts#L159) replaces part of a full
  import only when the class handoff is newer. An empty replacement still clears that class.
- [A swimmer’s level edit](../frontend/src/features/decksupervisor/Rosters/rosterLevels.ts#L12)
  overrides the class edit. Both override the uploaded level. [`protectLocalLevelEdits`](../frontend/src/features/decksupervisor/Rosters/hooks/useRosterData.ts#L83)
  keeps a slow response from undoing a change made while it was loading.

## Mark attendance or a report card

- [`refresh`](../frontend/src/features/results/Results.component.tsx#L368) checks which classes the user can
  still see. [`currentResults`](../frontend/src/features/results/assessment/currentResults.ts#L84)
  reads up to 32 classes at a time and verifies each page.
- [`AttendanceQueue`](../frontend/src/features/results/assessment/attendance.ts#L52) groups taps by swimmer
  and day. If a save is pending, only the latest choice needs to go next.
  [`sendAttendance`](../frontend/src/features/results/Results.component.tsx#L837) applies the server's
  receipt so the next edit uses the saved revision.
- **Known limit.** A [class refresh](../frontend/src/features/results/Results.component.tsx#L809)
  requested for one day can hide a newer saved mark for another day in the same
  class. [This test](../frontend/src/features/results/__tests__/Results.sync.characterization.test.tsx#L540)
  demonstrates that the server still has the mark.
- [`planCardMarks`](../frontend/src/features/results/assessment/cardMarking.ts#L126) previews the attempts
  needed to change the ticks. [`editableAttempts`](../frontend/src/features/results/assessment/oddities.ts#L317)
  accounts for older records that can affect several current boxes.
  [`saveBeforeLeaving`](../frontend/src/features/results/modals/MarkReportCardModal.tsx#L508)
  decides whether the instructor can move to the next swimmer.

## Plan, print or send to a tablet

- [Planner reimports](../frontend/src/features/decksupervisor/SessionPlanning/planner/saveState.ts#L31)
  check that rows still match before restoring call notes by position.
  [The schematic](../frontend/src/features/decksupervisor/Schematic/hooks/useSchematicBoard.ts#L83)
  keeps original column numbers so hidden columns cannot shift assignments.
- [`buildDayOnePack`](../frontend/src/features/decksupervisor/Print/Print.logic.ts#L1181) starts the print
  jobs together. [`usePreview`](../frontend/src/features/decksupervisor/Print/Preview.tsx#L56)
  checks that the finished preview still belongs to the selected packet.
  For individual cards, start at [`buildReportCardHtml`](../frontend/src/workflows/swimming/report-cards/reportCards.ts#L228).
- [`buildPrivatePackage`](../frontend/src/features/decksupervisor/DeviceExport/services/buildPrivatePackage.ts#L46)
  checks that each booking has one active Results identity and each identity has one booking.
  [Lesson plans](../frontend/src/features/decksupervisor/DeviceExport/services/loadPrivatePlans.ts#L13)
  copy only the fields the tablet uses. The [preview](../frontend/src/features/decksupervisor/DeviceExport/PrivateExport.tsx#L111)
  is the same package supplied to [`TabletHandoff`](../frontend/src/features/decksupervisor/DeviceExport/TabletHandoff.tsx#L47).
