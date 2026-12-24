# Following a workflow through the code

Start with the action on screen. The links below open the functions that decide
what to load, what to save and what to show. Expand a row on the
[optimization dashboard](workflow-optimization.html) for the relevant source files.
The [browser timings](workflow-performance.md) include measurements and reproduction
steps. The [readability dashboard](readability-progress.html) records the earlier review.

## Find the phone and desktop views

Start with the page when changing a save or a data request. Open the smaller view
when changing what someone sees. The [frontend guide](../frontend/README.md#phone-and-desktop-views)
explains the folder layout. [`useMediaQuery`](../frontend/src/shared/components/useMediaQuery.ts#L4)
listens for a width change. Each screen sets its own threshold because roster
cards need more space than a swimmer's action buttons.

| Screen | Where the layout changes | What stays shared |
| --- | --- | --- |
| Supervisor menu | [Phone header](../frontend/src/app/layout/LayoutPhoneHeader.tsx#L13) and [desktop sidebar](../frontend/src/app/layout/LayoutDesktopSidebar.tsx#L11) | The sidebar becomes the drawer, so the setup wizard always has one place for its controls. |
| Instructor menu | [Phone header](../frontend/src/features/instructor/InstructorLayout/InstructorWorkspace/InstructorPhoneHeader.component.tsx#L23) and [desktop sidebar](../frontend/src/features/instructor/InstructorLayout/InstructorWorkspace/InstructorDesktopSidebar.component.tsx#L10) | [Drawer behavior](../frontend/src/app/layout/useNavigationDrawer.ts#L5) handles Escape, focus and resizing in both workspaces. |
| Rosters | [Phone cards](../frontend/src/features/decksupervisor/Rosters/MobileRosters.tsx#L16) and [desktop list](../frontend/src/features/decksupervisor/Rosters/DesktopRosters.tsx#L7) | [The page](../frontend/src/features/decksupervisor/Rosters/Rosters.component.tsx#L31) shares the same roster and actions across both views, so resizing does not trigger another read. |
| Results | [Phone swimmer row](../frontend/src/features/results/components/ResultsSwimmerRows.tsx#L42) and [desktop swimmer row](../frontend/src/features/results/components/ResultsSwimmerRows.tsx#L50) | Mark and Print are shared. Desktop adds totals, attendance and progress. [Print selection](../frontend/src/features/results/printing/printSelection.ts#L12) checks which requested classes are still available. |
| Lesson plan preview | [Document display](../frontend/src/features/instructor/PrintPlans/PlanPrintPreview/PreviewDocument.tsx#L10) | A narrow browser without an inline PDF viewer gets a link. Switching widths reuses the same document. |

For forms that use the same fields at both widths, the files follow the task.
The [session workspace](../frontend/src/features/decksupervisor/ManageSessions/SessionWorkspace.tsx#L37)
saves [session details](../frontend/src/features/decksupervisor/ManageSessions/SessionScheduleFields.tsx#L8)
separately from [instructor names and account links](../frontend/src/features/decksupervisor/ManageSessions/SessionInstructorEditor.tsx#L160).
The [notes tab](../frontend/src/features/decksupervisor/StaffNotes/SessionNotes.tsx#L46) keeps
the draft while the [reports tab](../frontend/src/features/decksupervisor/StaffNotes/SessionReports.tsx#L34)
is open. [Field validation](../frontend/src/shared/report-builder/reportFieldDraft.ts#L36)
runs before a new field joins the report template.

In Coverage, [combine the user's roles](../frontend/src/features/coverage/coverageSchedule.ts#L61)
before listing the sessions. [The next deadline](../frontend/src/features/coverage/coverageSchedule.ts#L97)
determines when to check access again, even if the page stays open.

## Import a CSV and sync a roster

The private roster holds swimmers’ names and phone numbers. Results uses
an enrolment ID. Roster sync connects the two so attendance and marks follow
the right person, even if next week's CSV lists people in a different order.

These steps follow a [signed-in import](../frontend/src/app/csv-import/CsvImportFlowContext.tsx#L264).
The app checks the active account and its permissions before contacting the server.
A [guest import](../frontend/src/app/csv-import/CsvImportFlowContext.tsx#L479)
keeps the roster and instructor choices on the device.

1. **Choose a session.** [`inspectCsv`](../frontend/src/app/csv-import/CsvImportFlowContext.tsx#L256)
   checks the dates and weekday. An upload from a selected, unlocked session can
   [get the matching list and that session together](../backend/internal/authz/targeted_import.go#L7).
   The list still matters because two sessions can match the same file.
   [`importCandidate`](../frontend/src/app/csv-import/CsvImportFlowContext.tsx#L387)
   uses the choice or [opens a new session](../frontend/src/app/csv-import/swimmingCsv.ts#L67).
   [`prepareSessionImport`](../frontend/src/shared/csv/sessionImport.ts#L257)
   checks current access before allowing an import.
2. **Apply the plan.** [`commitCsvImport`](../frontend/src/features/decksupervisor/Rosters/rosterSync.ts#L25)
   marks the import as unfinished until the private copy is saved. If the network
   drops after a schedule change, the old local roster cannot pass as current.
3. **Match swimmers.** [`prepareClassRegistration`](../frontend/src/features/decksupervisor/Rosters/rosterRegistration.ts#L24)
   derives a match key for each swimmer on the device. [`registerRostersInWorkspace`](../frontend/src/features/decksupervisor/Rosters/rosterSync.ts#L92)
   sends all classes in one registration request. Names and phone numbers stay
   out of that request. A responsible supervisor can update the shared roster
   and print baseline. Instructors and covering supervisors only look up matches.
   The [workspace check](../frontend/src/platform/private-workspace/workspace.ts#L961)
   can run at the same time. Both checks must succeed before a private record is written.
4. **Put IDs back beside names.** Go [restores CSV positions](../backend/internal/authz/roster_batch.go#L293).
   The browser [checks each returned class and row count](../frontend/src/features/decksupervisor/Rosters/rosterRegistration.ts#L87)
   before saving the private copy. It matches classes by ID even if the response
   lists them in a different order.
5. **Open the next screen.** For the responsible supervisor, the [roster save](../backend/migrations/0951_save_roster_with_setup.sql#L3)
   can include the overview. The API [checks the account and revision](../backend/internal/authz/roster_batch.go#L344)
   before sending it. If the overview is unavailable, the app can read it again without
   repeating a save. For an instructor, [`beginInstructorOpening`](../frontend/src/features/instructor/session/instructorOpening.ts#L18)
   loads the assignment list during matching for one transition to My Classes.

### Why keep the waitlist in the request?

Suppose the middle row is waitlisted and has no match. The
[three-swimmer test](../frontend/src/features/decksupervisor/Rosters/rosterSync.concurrency.test.ts#L137)
shows the exact request and response.

| CSV position | Booking | Returned ID | Included in Results |
| --- | --- | --- | --- |
| 0 | Booked | `first` | Yes |
| 1 | Waitlisted | `null` | No |
| 2 | Booked | `last` | Yes |

The request includes three keys and booked positions `[0, 2]`. Dropping the
middle slot from the response would put `last` beside the waitlisted swimmer.
[Duplicate keys](../backend/internal/authz/roster_batch.go#L260) also need care.
If a booked swimmer has an ambiguous key, the supervisor import stops before
replacing the roster. [An instructor can keep the names for review](../frontend/src/features/decksupervisor/Rosters/rosterSync.concurrency.test.ts#L158).

## Create a schedule and name instructors

- The browser can plan a new session before it has permanent instructor IDs.
  Each placeholder such as `new-0` stands for one blank instructor slot. Two
  classes at different times can share that slot. [The database creates the
  session and schedule together](../backend/migrations/0950_create_scheduled_session.sql#L4).
  If a schedule fails, there is no half-created session to block the next upload.
- The response lists the permanent IDs in placeholder order. [`initialSchedule`](../frontend/src/shared/csv/sessionImport.ts#L152)
  checks that each class still belongs to the intended slot before copying over
  any names the user typed while waiting. An upload that finds an existing
  session discards provisional names.
- [`saveInstructors`](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L164)
  sends the next step with the names if the next screen is already known. When
  a schematic exists, the wizard checks the returned assignments before choosing
  where to go.

## Open a session or change a level

- [Home](../frontend/src/lib/auth/authClient.ts#L180) can load the account and session lists together.
  The app routes [instructor links](../frontend/src/app/App.tsx#L25) with a session to My Classes.
  The bare `/instructor` link opens Home.
  [Navigation](../frontend/src/app/layout/useNavigationSession.ts#L64) determines whether the
  [setup page](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L59)
  already has a verified response for this visit.
- [`mergeClassRosters`](../frontend/src/shared/rosters/privateRoster.ts#L159) replaces part of a full
  import only when the class handoff is newer. An empty replacement still clears that class.
- The [roster identity](../frontend/src/features/decksupervisor/Rosters/hooks/useRosterIdentity.ts#L6)
  check blocks access while the account or workspace is changing.
  [A swimmer’s level edit](../frontend/src/features/decksupervisor/Rosters/rosterLevels.ts#L11)
  overrides the class edit. Both override the uploaded level. [`protectLocalLevelEdits`](../frontend/src/features/decksupervisor/Rosters/hooks/useRosterData.ts#L14)
  keeps a slow response from undoing a change made while it was loading.

## Mark attendance or a report card

- [`refresh`](../frontend/src/features/results/Results.component.tsx#L318) checks which classes the user can
  still see. [`currentResults`](../frontend/src/features/results/assessment/currentResults.ts#L25)
  reads up to 32 classes at a time and verifies each page. Results looks up
  names in the [private roster](../frontend/src/features/results/identity/identity.ts#L53)
  using both the class and enrolment IDs.
- [`AttendanceQueue`](../frontend/src/features/results/assessment/attendance.ts#L109) groups taps by swimmer
  and day. If a save is pending, only the latest choice needs to go next.
  [`sendAttendance`](../frontend/src/features/results/Results.component.tsx#L709) applies the server's
  receipt so the next edit uses the saved revision.
- A [class refresh](../frontend/src/features/results/Results.component.tsx#L675)
  for one day can finish after a mark was saved for another day. The browser
  [preserves a newer receipt](../frontend/src/features/results/assessment/attendance.ts#L60)
  only for an active swimmer on the same roster. Equal or newer server revisions
  win, including deletions. [The regression test](../frontend/src/features/results/__tests__/Results.sync.characterization.test.tsx#L689)
  also checks that the next correction uses the right revision.
- [`planCardMarks`](../frontend/src/features/results/assessment/cardMarking.ts#L126) previews the attempts
  needed to change the ticks. [`editableAttempts`](../frontend/src/features/results/assessment/oddities.ts#L317)
  accounts for older records that can affect several current boxes.
  [`saveBeforeLeaving`](../frontend/src/features/results/modals/MarkReportCardModal.tsx#L508)
  decides whether the instructor can move to the next swimmer.

## Plan, print or send to a tablet

- [`selectionBlock`](../frontend/src/features/instructor/LessonPlans/editorReader.ts#L10)
  loads a small season in one request. Larger schedules use blocks so one
  selection never requests the entire library.
- [`previewWeek`](../frontend/src/features/instructor/PrintPlans/PlanPrintPreview/PlanPrintPreview.logic.ts#L129)
  can reuse a checked lesson week for up to five seconds when switching formats.
  A format that needs a missing roster requests it. [Print](../frontend/src/features/instructor/PrintPlans/PlanPrintPreview/PlanPrintPreview.logic.ts#L246)
  always checks the current versions before releasing the document.
- [Planner reimports](../frontend/src/features/decksupervisor/SessionPlanning/planner/saveState.ts#L31)
  check that rows still match before restoring call notes by position.
  [The schematic](../frontend/src/features/decksupervisor/Schematic/hooks/useSchematicBoard.ts#L86)
  keeps original column numbers so hidden columns cannot shift assignments.
- [`buildDayOnePack`](../frontend/src/features/decksupervisor/Print/Print.logic.ts#L1166) starts the print
  jobs together. A [worker for the current visit](../frontend/src/features/decksupervisor/Print/services/printPdfRenderer.ts#L11)
  builds the private masterlist and unrotated schematic off the main thread.
  [`usePreview`](../frontend/src/features/decksupervisor/Print/Preview.tsx#L56)
  checks that the finished preview still belongs to the selected packet.
  For individual cards, start at [`buildReportCardHtml`](../frontend/src/workflows/swimming/report-cards/reportCards.ts#L228).
- The app verifies [export access](../frontend/src/features/decksupervisor/DeviceExport/DeviceExport.logic.ts#L12)
  against the selected session and unlocked workspace. [Guest downloads](../frontend/src/features/decksupervisor/DeviceExport/ExportSession/ExportSession.component.tsx#L8)
  use only local data and support encrypted ID backups.
- For a signed-in user, [`buildPrivatePackage`](../frontend/src/features/decksupervisor/DeviceExport/services/buildPrivatePackage.ts#L46)
  checks that each booking has one active Results identity and each identity has one booking.
  [Lesson plans](../frontend/src/features/decksupervisor/DeviceExport/services/loadPrivatePlans.ts#L13)
  copy only the fields the tablet uses. The [preview](../frontend/src/features/decksupervisor/DeviceExport/PrivateExport.tsx#L111)
  is the same package supplied to [`TabletHandoff`](../frontend/src/features/decksupervisor/DeviceExport/TabletHandoff.tsx#L47).

## Manage a team, requests or a profile

- [`loadSwimmingTeamPage`](../frontend/src/features/decksupervisor/Team/swimmingTeamPage.ts#L11)
  requests the selected team's members and controls together. The [API checks](../backend/internal/authz/team_page.go#L25)
  that the panel belongs to the selected team and that only an owner can receive invitations.
- Requests needs [centre names](../backend/migrations/0952_request_assignment_centres.sql#L3)
  to show assignments. The full schedule check happens on upload. [`saveMissingAssignments`](../frontend/src/features/decksupervisor/Requests/assignmentSaves.ts#L41)
  sends up to 100 assignments per batch. A missing result stays in the original
  position, so a failed row never shifts the next event onto the wrong instructor.
- [`completeProfile`](../frontend/src/app/providers/AuthContext.tsx#L238)
  uses the updated account when the response matches the active user. A server
  that only returns the saved profile still gets a separate account read.
