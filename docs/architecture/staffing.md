# Staffing and access

Anyone can create an independent DeckSupervisor account. Under [D12](decisions.md#q7-identity-and-sign-in-policy), every account starts as an **Instructor**. In the proposed design, registration alone gives no access to the staff directory, shared schedules or participant records.

## Who can assign roles

[D13](decisions.md#q2-permissions-and-coverage) defines who can assign each role. In the proposed model, a verified staff link identifies the employee who owns an account. Employment status records whether they work full-time or part-time. A work assignment determines which shifts they can open.

| Who assigns the role | Role | What it means |
| --- | --- | --- |
| DeckSupervisor at signup | Instructor for every new account | Teaching a specific class requires a class assignment. |
| Central administrator | Programmer | The programmer manages assigned places and programs. The administrator role alone grants no access to shared schedules or private records. |
| Programmer | Supervisor for a part-time staff member | Under [D15](decisions.md#q2-permissions-and-coverage), a Swimming supervisor is eligible to supervise Swimming citywide. Opening a shift still requires an assignment or coverage. |

**As programs grow.** D14 allows different roles by program. Camps might introduce a group leader who coordinates one group. A Swimming supervisor would need a separate Camps assignment to lead that group. The [role catalogue](database.md#role-catalogue) shows how to add that role once Camps defines who can appoint group leaders and what they can do.

## Accounts, schedules and Teams

Under [D21](decisions.md#q7-identity-and-sign-in-policy), each of these actions has a separate effect.

| Action | Effect | What stays unchanged |
| --- | --- | --- |
| Create an account | Get the Instructor role and personal workspace. | No Team invitation or staff verification is required to use the account. |
| Link an instructor | The deck supervisor managing the schedule selects an instructor row and links the person's account. The active assignment determines which classes they see. | No Team membership, citywide qualification or automatic transfer of participant names. |
| Invite a staff member | A programmer sends a Team invitation. The person can accept or decline. The programmer can revoke a pending invitation or remove a member. | Joining a Team alone gives no class access or supervisor privileges. |
| Designate a supervisor | A programmer marks a part-time employee as eligible for Swimming across the city. | Existing instructor duties, memberships and the programmer's own area of responsibility stay intact. |

**Standalone work under D24.** An instructor can save personal plans, browse activities and build workouts. A designated supervisor can create a session and manage its schedule without selecting a Team. Record the actual centre and program independently so the assigned programmer still has oversight. A matching location label alone confers no access to anyone else's sessions.

**Example.** Jo has no Team. A deck supervisor links Jo to two classes in the schedule. Jo can use those classes even after declining a Team invitation. If the supervisor unlinks Jo, access through that link ends. Jo retains the account, personal work and unrelated assignments.

This preserves the distinction between [Manage Session](../../frontend/src/features/decksupervisor/session-management/hooks/useManageSessionForm.ts), the [independent instructor search](../../archive/backend/supabase_instructor.sql#L81-L97) and [Team invitations](../../archive/backend/supabase_invite_rpc.sql). Use targeted account lookup for linking or inviting. A public account does not automatically appear in the citywide part-time directory.

**Revocation under D22.** Record which programmer designated a supervisor and the management assignment used. That programmer may revoke the designation only while still responsible. A central admin may revoke it even after the original programmer leaves. Other programmers can end assignments they control. A citywide revocation ends affected supervisor access, flags upcoming shifts for replacement and preserves the history, instructor duties and Teams.

## How staffing works

**Selected direction under D3.** Several centres can form a family and share a regular staff list. One person might supervise on Saturday and teach on Sunday.

A **full-time recreation programmer** oversees all work within each assigned combination of places and programs. Someone managing Swimming at one centre and Camps at another has two assignments. Treating both programs as available at both centres would double their reach.

**Part-time staff** appear once in a citywide directory. A person can be a regular at several centres or families and cover a shift anywhere in the city. A regular staff list helps a scheduler find likely candidates. Being listed alone grants no access to shifts or participant rosters.

**Coverage.** Under [D9 and D25](decisions.md#q2-permissions-and-coverage), the absent supervisor or instructor requests a substitute for their own assignment. The named substitute must accept in the app. No manager approval is required. Show the offer's time, role, place and duties without sharing participant records. A pending or declined offer grants no access. Supervisors and programmers responsible for that work can review the arrangement later.

## A Saturday in the North family

In this example, Cedar and Birch share a regular staff list. One programmer manages Swimming and Skating at both centres. A second manages Camps at both. Each sees and manages all work in their own programs, even when a different supervisor runs each shift.

**Supervisor coverage.** Alex regularly teaches at Cedar. The North Swimming programmer has designated Alex as a Swimming supervisor. Priya will miss Saturday morning's Swimming shift at Lake, outside the North family. She asks Alex to cover it and Alex accepts. Lake can use the same designation without adding Alex to its regular staff list. For a 9 a.m. to noon shift, Alex can open the covered work starting at 8:30 a.m. and loses that access at 12:30 p.m. Alex's next Cedar class still opens in the instructor workspace.

**Instructor coverage.** At Cedar, Jo will miss the 10 a.m. and 10:30 a.m. Swimming classes and arranges for Sam to teach both. Once Sam accepts, the same 30-minute buffers apply to the scheduled shift. Sam's temporary assignment covers those two classes. It gives Sam no access to the class in the next lane or to the supervisor's tools.

### Changing the arrangement

Under [D26](decisions.md#q2-permissions-and-coverage), either participant can cancel before the scheduled start, even during the 30-minute preparation period. From the start onward, a change requires a responsible supervisor or programmer. They can also intervene before the shift. Cancelling ends the substitute's access and alerts the responsible staff to any vacancy. A replacement receives a new offer and must accept in the app. Keep the original assignment and each response in the history.

## Reviewing coverage after a shift

On Monday, the Cedar shift supervisor and the North Swimming programmer can look up who covered Jo's classes. Priya's arrangement appears in Lake's Swimming history, outside the North programmer's remit.

**Proposed record.** Link the arrangement to the original assignment for the centre, program, role, shift date and times, and any classes covered. Record the absent staff member, substitute and status. Keep a history of what changed, who made each change and when.

History contains the assignment, staff, timing and changes. Leave participant data and private reasons for absence out of it. Participants can review their own arrangements. Supervisors and programmers see the work they oversee. Reviewing history never extends the right to open, edit or print the roster.

## What Teams do today

The current [Team workflow](../workflows.md) groups members and available locations. The [database permissions](../database-rls.md#permissions) let full-time owners and members read their Team's sessions. The session creator controls session details and the schematic. [Instructor View](../../backend/internal/http/handlers/instructor.go) finds active classes linked to the signed-in account.

Coverage today applies to a session for a Toronto calendar date. The [coverage picker](../../frontend/src/features/decksupervisor/Team/Team.logic.ts) lists teammates, though the database share rule does not require team membership. A recipient can contribute notes and reports. A separate option permits roster level edits. The schematic stays read-only.

Current [database rules](../../archive/backend/supabase_rls_reset.sql) let all signed-in users read request assignments and all full-time users change them. The proposed design would check the assignment's centre and program as well.

## What a returning employee sees

Under [D10](decisions.md#q7-identity-and-sign-in-policy) and [D11](decisions.md#q6-database-strategy), Jo keeps an independent DeckSupervisor account and its verified link to Jo's staff identity. Jo's former Team, classes and coverage arrangements stay in the old system. Signing in before any new assignment should show an explanation that no shifts are assigned.

When Jo is assigned two classes at Cedar, only those classes become available. A former programmer needs a fresh appointment and management assignment before overseeing the centre.

## Example access matrix

Apply the following limits to the selected workspace and assignment. A person with several roles chooses the duty they are performing. For a programmer at another computer, [D8](decisions.md#q1-rosters-on-another-device) makes schedules and totals immediately available. A named roster requires a new local import or an explicit handoff.

| Person | Scope | Actions | Limits |
| --- | --- | --- | --- |
| Central admin | Account administration | Appoint and revoke programmers, revoke citywide supervisor status | This role alone grants no operational or roster access. |
| Programmer | Assigned centre or family and program together | Manage staffing, Teams and schedules, designate supervisors, review coverage and totals, publish [session report templates](frontend.md#two-kinds-of-reports) within that scope | Names require an explicit handoff or reimport. Other program areas stay separate. |
| Supervisor | Own sessions and assigned shifts | Link instructors, manage rosters, contacts, printing and exports, arrange own coverage, review and intervene in coverage | No authority over other shifts from citywide eligibility alone. |
| Instructor | Own tools and assigned classes | Plan lessons, see assigned names when available, take attendance, mark skills, print class sheets and arrange own coverage | No staff-wide roster edits, contact lists, medical details or bulk exports. |
| Substitute | Accepted work and access window | Perform the covered role's duties for the selected shift or meetings | A supervisor covering an instructor uses instructor rights for those meetings. |
| Regular staff without a duty | Personal account and applicable Teams | Use personal tools and respond to offers | Membership alone never opens a shift. |
| Guest | Open page only | Use local tools, import a CSV and print from the current page | No saving, collaboration, transfer or recovery. |
| Signed-in planning collaborator | Explicitly shared plan | Use the actions permitted for that plan | Signing in alone grants no participant or contact access. |

## Checks for the proposed model

- A new Instructor cannot open Jo's class through a direct link. Linking the account to a staff record or marking that employee as a Supervisor still leaves the class closed.
- The North Swimming programmer can manage both pools. A family report for that programmer excludes Camps, including its totals.
- A regular on the North list without an assignment cannot open a Birch shift from a saved link.
- When Saturday morning coverage ends, Alex remains eligible to supervise Swimming citywide and keeps the Cedar class assignment. Opening Saturday afternoon or next Saturday at Lake requires a new assignment or coverage. The Swimming designation gives Alex no authority to supervise Skating or Camps.
- Sam can open Jo's two classes. A direct link to the neighbouring class or the shift's supervisor tools fails.
- After coverage ends, Alex and Sam cannot reopen the covered work through saved links. The responsible supervisors and programmers can still trace both arrangements within their own programs and centres. The North Camps programmer sees neither.

## Checks for staffing changes

Test a programmer leaving their management role. The former programmer can no longer revoke the designation. A central admin can. Repeat for removal from just one Team and verify independent schedule links still work.

Test pending, declined, expired, cancelled and replaced offers. Include late acceptance and a mid-shift replacement. Confirm the old substitute loses access and the new one sees only their assigned work. Test an Instructor printing a class sheet without contact fields, and a guest attempting to save, collaborate or recover after refresh.
