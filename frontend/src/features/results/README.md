# Attendance and submitted results

Instructors open `/instructor/attendance` and choose a session. Supervisors open
`/results`. Both use [ResultsView](Results.component.tsx) with the permissions
of the selected session. Guests see an import-only notice. The [guest test](__tests__/Results.guest.test.tsx)
checks that opening this page makes no result, identity or grant requests.

## Finding the right swimmer

[Roster sync](../decksupervisor/Rosters/rosterSync.ts) connects local CSV rows
to enrolment IDs. The browser sends match keys and booking positions together.
Names and phone numbers stay out of the matching request.

[resolvePrivateIdentities](identity/identity.ts) looks up each local student
in the server-authorized class. It needs exactly one matching enrolment in
that class and a name in the unlocked roster. It skips waitlisted swimmers.
If a name is missing, check both IDs and the active workspace before looking
at the display code. A new enrolment keeps previously submitted marks with the
original enrolment.

## Marking and correcting results

Supervisors start with report card inconsistencies grouped by class in schedule order.
Filter by instructor and select a swimmer to compare their flagged skills. Each
discrepancy has its own correction preview. **View progress** opens that swimmer’s
submitted marks. **Attendance and skills** opens the class list for attendance,
manual review and printing. Instructors start on their assigned class list.

Select the class and lesson date to mark attendance. Submitted assessments
include criteria and timed totals. Each correction refers to the displayed
revision. Deleting an entry preserves its audit history. Conflicting changes
stay pending until a supervisor chooses which value to keep. Supervisors can
also revoke tablet access. The [revocation tests](__tests__/Results.revocation.test.tsx)
check what happens when access changes during a read or save.

[Card marking](assessment/cardMarking.ts) converts edits in the
[marking popup](modals/MarkReportCardModal.tsx) into criterion changes.
For a partly marked skill, **Keep this skill's successful attempts as checks
on the attendance sheet** preserves earlier checks. Clearing the option
allows the save to remove previous checks for criteria the swimmer no longer
meets.

[Completion overrides](assessment/outcomes.ts) let a teacher or supervisor
record a pass, select a recommended next level or hide the printed outcome.
These choices share one `outcome` record per enrolment and save with the
swimmer's ticks. A pass can change the recommended level without ticking
individual skills. Hiding the outcome suppresses C / I, Register in and the
yellow highlights on the attendance sheet. Skill strokes, attendance marks
and report cards remain visible. The [database migrations](../../../../backend/migrations/README.md)
define the supported server schema.

## Printing

[Completed printing](printing/completedPrint.ts) uses the results already on
screen. Unresolved class conflicts block printing for that class. A completed
sheet needs a name for every row. A report card batch can skip an unresolved
swimmer and list the reason while printing the other cards.

Print a class, one instructor or all ready classes. Sheets group swimmers by
assessed level. Cards can include the scanned background for blank paper or
just the names and marks for preprinted forms. See the [report card maps](../../workflows/swimming/report-cards/README.md)
and the [test for extra reads](__tests__/Results.print.noreads.test.tsx).

[Report card oddities](assessment/oddities.ts) compares repeated wording
across skills at one level. For example, two kicking skills can both list
“Rhythmic kick” but have different marks. Generic criteria such as distance
and time are excluded. **Tick everywhere** and **Untick everywhere** preview
ordinary corrections and preserve revision history. **Ignore** lasts until
the page reloads or the workspace clears. **Undo** reverses the most recent
review action. For a saved correction, Undo requires the accepted revisions to
still be current and shows a confirmation before writing new revisions.

## Curriculum labels

From `frontend/` run `node scripts/generators/generate-results-curriculum.mjs [catalog-path]`
to regenerate the [display metadata](../../workflows/swimming/curriculum/results/)
from the tablet catalog. The generator preserves IDs and curriculum versions.
Labels describe criteria and skills. They have no effect on scoring.
