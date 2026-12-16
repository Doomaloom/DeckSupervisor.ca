# Workflows and modules

Swimming is the first complete program. Under [D16 and D17](decisions.md#q5-backend-and-delivery), one website provides separate instructor and supervisor workspaces. Staff use the same account across duties. Keep the program rules separate so Skating and Camps can later choose different modules.

## A Swimming shift in the proposed design

1. **Prepare the shift.** A supervisor opens Swimming, chooses the centre and session, and imports a roster CSV. The browser matches classes to the session. The supervisor checks the schematic and instructor assignments.
2. **Teach a class.** An instructor opens their assigned class, takes attendance and records skill attempts. A class assignment alone does not transfer a roster. A [scoped handoff](privacy.md#boundaries-for-an-explicit-handoff) or local import provides names. Apply [D27](staffing.md#example-access-matrix) to the printed sheet as well as the screen.
3. **Review the shift.** The supervisor checks results across the session, follows up on missing marks and prepares report cards. At session end, a full-time recreation programmer can review session reports across their assigned centres or families and programs.

The [current CSV service](../../frontend/src/lib/serverApi.ts#L371-L396) sends the file to the server for analysis. In the new design, parse locally and apply the [field limits for each operation](backend.md#proposed-contracts-after-import) before calling the API.

**Guests.** Under [D28](decisions.md#q2-permissions-and-coverage), keep local tools, CSV import and printing in the current page. Offer sign-in for saving, collaboration and recovery. Do not automatically copy a guest's roster into a signed-in account. Leave contact and export operations on managed schedules to authorized supervisors.

## How the pieces fit together

| Proposed layer | Responsibility | Swimming example |
| --- | --- | --- |
| Application shell | Start the app, establish the signed-in context and route staff to a workspace. | Open the instructor view. |
| Program workflow | Select modules and supply the vocabulary, rules, data and permitted actions for this task. | Open today's assigned classes with the Swimming curriculum. |
| Module | Own a capability's interface, logic, types, service definitions, state and tests. | Attendance records a mark for a particular class and lesson date. |
| Shared foundations | Provide general components and common services such as network requests and print windows. | Display a button and send a save request. |

Keep the [general components](../../frontend/src/general-components/README.md) independent of program rules. A button can show that a save is pending. The Attendance module decides what the mark means and when it has been saved.

Expose useful parts of a module separately. For example, a hypothetical Camps workflow could use the roster list and group filter for check-in without loading Swimming level overrides or a roster editor. Skating might share more of Swimming's structure. Both need discovery before choosing their modules.

### A possible project layout

```text
src/
  apps/                     One website with two workspace entry points
  workflows/swimming/       Routes, rules, content and swim-only tools
  modules/attendance/       Components, services, state and tests
  platform/                 Authentication, transport, storage and printing
  shared/                   General interface elements and utilities
```

A workflow imports the public interface of each module it uses. Attendance can accept a class and a way to submit marks without importing either workspace's screens. When two modules must work together, the workflow connects them. A reusable module must be testable without mounting a particular program or site.

Keep existing links and the [page and test conventions](../frontend-refactor/frontend-refactor-plan.md#module-convention) during moves. Test the direction of imports, including types and lazy imports. A general component that imports a swimming screen would defeat the boundary even if it sits in a shared folder.

### Two views of the same coverage

The [coverage workflow](staffing.md#a-saturday-in-the-north-family) needs an entry point from both the supervisor and instructor experiences. The absent person opens their assignment and selects a substitute. Show a pending request with shift details and accept or decline actions. Keep class records closed until acceptance and the 30-minute preparation window. Show when access ends. The responsible supervisor or programmer can review the history later. Both screens read the same arrangement. The history view should still work after the substitute's temporary access ends.

For [Swimming supervisor coverage](decisions.md#q2-permissions-and-coverage), let the absent supervisor find eligible substitutes beyond the centre's regular list. For example, Priya at Lake can find Alex at Cedar. Show Alex's citywide Swimming eligibility separately from the shifts Alex can open. After coverage ends, the Lake shift closes and Alex remains eligible for future coverage.

## Results already spans two roles

Today, the [supervisor Results route](../../frontend/src/app/routes.tsx) and [instructor Attendance page](../../frontend/src/features/instructor/Attendance/Attendance.component.tsx) lead to the same [Results workspace](../../frontend/src/features/results/Results.component.tsx). The supervisor entry uses the selected session. The instructor entry passes assigned class IDs and a CSV upload action. Even a supervisor using the instructor view sees only their own classes there.

Results currently imports instructor session logic and supervisor export utilities. The proposal would have each role supply its own session selection and actions, with a shared service for matching roster entries to result records. A useful test would open the same session under both views and verify the different class lists. Ship both entry points together. Keep workspace-specific navigation and data selection in the entry points so a future split can reuse the same Results module.

## From registration to a shift

Under [D12–D14](decisions.md#q7-identity-and-sign-in-policy), a new account opens as **Instructor**. Under [D24](staffing.md#accounts-schedules-and-teams), keep planning, activities and workouts available on an account with no Team. Show linked classes alongside personal tools. A designated supervisor can create and manage their own session with no Team selected. Keep session ownership, schedule links and Team invitations separate in the interface.

Today [React](../../frontend/src/app/providers/AuthContext.tsx) derives both workflows from part-time or full-time status. Some [routes](../../frontend/src/app/routes.tsx) also check for full-time employment. Replace those assumptions with the actions the service permits in the selected workspace. Show central admins the programmer appointment action. Show programmers the supervisor action only for eligible part-time staff in their area of responsibility.

For example, a Camps group leader might have permission to check in one group. The check-in module needs the group and the allowed actions. It should work without adding a branch for each job title. If a grant changes, refresh the workspace and close views that lost access. The [service](backend.md#registration-and-role-changes) checks every action independently.

## First sign-in after a database change

[D11](decisions.md#q6-database-strategy) preserves account identity. The same account ID can therefore exist on both sides of the change. Include the data version in the scope used for browser storage, queries and pending writes. Resolve fresh permissions before opening a bookmarked shift. Use the same Instructor home for returning staff. A former programmer needs a new appointment and management assignment before their old management links can open.

## Candidate modules

One screen can combine several modules. Of the 29 candidates, 25 look broadly reusable. Modules 14, 19, 21 and 25 need program-specific content or design.

### People and shifts

| # | Module | Responsibility |
| --- | --- | --- |
| 1 | Accounts and profiles | Handle public signup, the Instructor default, staff linking and personal settings. |
| 2 | Teams and invitations | Let programmers invite staff and manage their Teams. Keep independent accounts usable with no membership. |
| 3 | Staff directory and management | Find part-time staff citywide, maintain regular lists and support authorized role changes. |
| 4 | Session management | Let designated supervisors manage lesson blocks, dates and locations with or without a Team. |
| 5 | Session sharing and coverage | Let either role request coverage, the substitute respond and responsible managers review the history. |
| 6 | Instructor assignments | A deck supervisor links a schedule row directly to an instructor account, independently of Teams. |
| 7 | Dashboard | Find and resume relevant shifts. |

### Operations and oversight

| # | Module | Responsibility |
| --- | --- | --- |
| 8 | CSV imports and processing | Parse, validate and match incoming records in the browser. |
| 9 | Rosters | View class membership and permitted level changes. |
| 10 | Custom rosters | Assemble groups outside the imported class lists. |
| 11 | Schematics | Lay out classes, teaching spaces and instructors by time. |
| 12 | Session planner | Coordinate proposed class moves and follow-up calls. |
| 13 | Staff notes | Record observations for the session. |
| 14 | Session reports | Let programmers design forms from scratch and staff complete reports against a specific version. |
| 15 | Requests | Match instructor requests to registered classes. |
| 16 | Full-time tools | Provide utilities such as schematic generation. |
| 17 | Masterlists | Combine classes into a formatted list. |

### Teaching and assessment

| # | Module | Responsibility |
| --- | --- | --- |
| 18 | Attendance | Record presence by lesson date. |
| 19 | Curriculum | Define each program's levels and skill criteria. |
| 20 | Lesson planning | Arrange objectives and activities into lessons. |
| 21 | Activity library | Browse activities specific to the program. |
| 22 | Workout builder | Assemble exercise sets and repetitions. |
| 23 | Skill assessments | Record attempts against individual criteria. |
| 24 | Results and progression | Review outcomes and recommend next levels. |
| 25 | Report cards | Map individual results onto program forms. |

### Output and support

| # | Module | Responsibility |
| --- | --- | --- |
| 26 | Printing | Prepare page layouts and print batches. |
| 27 | Device export | Package selected classes for a device. |
| 28 | Tablet synchronization | Exchange revisions and reconcile conflicting edits. |
| 29 | Tutorials | Guide staff through the active workflow. |

## Two kinds of reports

**Session reports** describe how a session went. Today's [report tab](../../frontend/src/features/decksupervisor/StaffNotes/report/ReportTab/ReportTab.component.tsx) includes fixed sections such as lesson structure and parent feedback. The shared reporting module renders, validates, saves and prints forms. Under [D32](decisions.md#q2-permissions-and-coverage), a programmer can start with a blank form, add a lane-use question and a staffing table, order the fields and publish to a program and centre or family they manage. A supervisor completing the report sees the version for that session. Preview the scope and questions before publication.

The program keeps the template in its original scope when the programmer leaves. A successor can make a draft from the published version. Publishing changes creates a new version. Reopening or printing an older submission uses its original field order, labels, choices and answers.

**Report cards** describe one participant's progress. Swimming already uses [level-specific maps](../../frontend/src/workflows/swimming/report-cards/README.md) to place marks on scanned forms. Parent and Tot levels share one printed form but use separate maps. Each program would supply its own PDFs and mappings. Printing could handle the batch without knowing which box means a skill is complete.

## State and API ownership

[D20](decisions.md#q4-state-management) selects Redux Toolkit for shared state. Use a single store in the application shell. Let modules register their own slices and reviewed queries through their public interfaces.

- **Shared state** coordinates reviewed selections, permissions for display and save indicators. No new persistent Redux store is proposed.
- **Modules** define their API operations and own updates. For example, Attendance would submit a mark through the [Results API](../../frontend/src/lib/api/results/results.ts) and use the receipt to update Results. The two screens should never submit the same edit independently.
- **Components** own temporary interactions such as focus and open menus. Keep confidential data in separate, scoped services, outside Redux state, actions, query metadata, logs and diagnostics. [D29–D31](decisions.md#q3-locks-outages-and-retention) set separate limits for roster recovery, pending edits and handoffs.

**First integration.** Load print-update status for one session through RTK Query. Allow only reviewed class codes, change indicators, revisions and timestamps. Join the roster privately when printing. Test simultaneous readers, stale replies, logout and failed requests. Migrate other shared resources one at a time. Keep one owner per resource and preserve existing cache behaviour or document a deliberate change.

**Switching workspaces.** Key each read by account, role, program, location and relevant session or class. On a switch, retire old subscriptions, hide the previous data and reject late responses. For example, finishing a Swimming import after switching to Skating must never populate the Skating roster. An ordinary sign-in token refresh for the same assignment should preserve an unsaved draft. Background refresh never counts as user activity. Warn about pending edits on sign-out, then clear names and separate encrypted edits from the active workspace.
