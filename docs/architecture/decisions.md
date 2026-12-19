# Decision record

Anyone can register as an Instructor. A central admin appoints programmers, who can designate part-time staff as supervisors. The decisions below keep room for programs such as Camps to organize their work differently.

**Last reviewed 13 December 2026.** The table records design choices. The chapters distinguish current behaviour from proposed implementation. Q1–Q7 record the choices for the Swimming implementation. Deployment and any live data movement remain separate.

## Selected directions

| ID | Direction | Why it matters |
| --- | --- | --- |
| D1 | Give each program a separate workspace. Keep instructor and supervisor experiences separable. | Staff switch responsibilities by shift. Separate websites remain possible. |
| D2 | Assemble each workflow from self-contained modules on shared infrastructure. | Skating may reuse much of Swimming. Camps can take only the pieces it needs. |
| D3 | Scope full-time management to assigned places and programs. Share a citywide part-time directory and allow multiple regular assignments and citywide coverage. | A shared staff list helps fill shifts without sharing all participant records. |
| D4 | Let programmers build session reports from scratch. Programs supply curriculum, activities and report card PDFs and mappings. | Workflows can reuse form and print mechanics while teaching and evaluating different skills. |
| D5 | Protect temporary customer data and allow limited recovery after a refresh. Minimize durable storage of names. | Staff use a mix of personal and shared devices. Avoiding a permanent roster database is a design precaution. |
| D6 | Keep an already open website useful through a brief outage. Reopening or refreshing can require a connection. | Work can continue on deck without promising full offline access on every browser. |
| D7 | Process CSV files in the browser. Send only information needed for a defined operation. | Uploading entire exports exposes unused fields. Downstream sharing and saving still require separate decisions. |
| D8 | Give authorized programmers immediate access to schedules and totals. Require local reimport or explicit handoff for participant names on a second device. | Management can oversee a shift after the supervisor leaves without automatically distributing a named roster. |
| D9 | The absent supervisor or instructor arranges their own coverage. Responsible supervisors and programmers can review the arrangement later. | Seeing who covered a shift is different from having permission to work that shift. |
| D10 | Give staff independent DeckSupervisor accounts. | Staff can sign in without an organization-managed account and use the same identity across assignments. |
| D11 | Carry only accounts and verified staff identity links into a new schema. | Staff retain their identities while assignments, permissions and operational records start fresh. |
| D12 | Open registration to everyone. Give each new account the Instructor role automatically. | People can get started without an invitation or a programmer's approval. |
| D13 | A central admin appoints programmers. Programmers can designate part-time staff as supervisors. | Staff know who can assign each role. Covering an absence stays a separate action. |
| D14 | Support additional roles as programs grow. | Camps may need responsibilities that do not fit Swimming's supervisor and instructor structure. |
| D15 | Recognize a Swimming supervisor designation citywide. Require an assignment or coverage for each shift. | A supervisor can cover at another centre without a second designation. Other programs and unrelated shifts stay separate. |
| D16 | Complete Swimming end to end on the implementation branch. Leave extension points for Skating and Camps. | The first team can deliver a working program without inventing workflows for other programs. |
| D17 | Deliver one website with separate instructor and supervisor workspaces. Keep the option to split the sites later. | Staff can switch duties with the same account. Each workspace can compose the modules it needs. |
| D18 | Adopt Laravel Go. Accept the beta upgrade risk. | Keep the Go services and gain framework conventions. Pin a tested version and verify upgrades separately. |
| D19 | Retain Supabase Auth and PostgreSQL. Redesign the application schema with a single migration history. | Account identity can survive while tables, constraints and permissions are rebuilt around the work. |
| D20 | Use Redux Toolkit consistently for shared state. Keep module interactions local and participant data outside Redux. | Workspaces share coordination rules without distributing sensitive records through actions, caches or diagnostics. |
| D21 | Accounts work independently of Teams. Deck supervisors link instructors to schedules. Programmers invite people to their Teams. | An instructor can work a linked class without joining the centre's regular staff list. |
| D22 | The appointing programmer can revoke a Swimming supervisor designation while still responsible. A central admin can also revoke it. | Local staffing changes stay separate from removal of citywide eligibility. |
| D23 | No account type requires multifactor authentication (MFA). | Staff can use accounts without a second factor. Passwords, recovery and session controls carry more responsibility. |
| D24 | Instructors can use personal tools and linked classes without a Team. Designated supervisors can run their own sessions independently. | Regular staffing, schedule assignments and private work can coexist on one account. |
| D25 | Coverage requires the substitute's in-app acceptance. No manager approval is required. Allow access from 30 minutes before the shift until 30 minutes after it. | Staff can prepare and finish their work without receiving a full day of access. |
| D26 | Either participant can cancel before the scheduled start. A responsible supervisor or programmer can intervene at any time. Each replacement must accept. | Cancelling during the preparation window closes access immediately and leaves the request history available. |
| D27 | Instructors can see assigned names, take attendance, mark skills and print class sheets. Supervisors manage rosters, contacts and exports. | Substitutes receive the rights of the covered duty for that work only. |
| D28 | Guests may use local tools, import CSVs and print in the open page. Sign-in is required for collaboration, saving and recovery. | An unauthenticated browser cannot reopen saved customer data or join a shared workflow. |
| D29 | Website access follows the signed-in account. Neither inactivity nor loss of connectivity locks the page. Encrypted roster recovery expires after at most 8 hours. | Staff must sign out before handing over a shared device. Sign-out or an earlier loss of access ends roster recovery. |
| D30 | At website sign-out, warn about unsaved work, clear names and keep only encrypted pending attendance or marks with opaque IDs for up to 24 hours. | The original user must sign in, have current permission and review the edits before saving. No automatic replay. |
| D31 | A named, authorized recipient may claim an explicit roster handoff once within 15 minutes, even after sender sign-out. | Revocation or expiry blocks an unclaimed transfer. A second claim requires a new handoff. |
| D32 | Programmers publish session report templates within their assigned program and centre or family. The program retains the templates when an author leaves. | A successor can publish a new version. Already submitted reports retain the exact version used. |
| D33 | Review the historical attendance differences before continuing any print-related work. | Preserve the old PDFs, record what changed on all 46 pages and resolve the comparison target before editing printing or its tests. |
| D34 | After visual review keep the current layout for the 22 other attendance templates. Fix Splash Private so all skills fit on the back. | Matching word counts cannot detect clipped lines. Check every page before adopting a reference and preserve the historical comparison. |

## Q1. Rosters on another device

**Resolved · 13 December 2026 · D8.** A supervisor imports a swimming roster and signs out. On another computer the assigned programmer immediately sees the schedule and confirmed totals, even without the roster. Printing a replacement sheet with names requires the current CSV or an explicit handoff.

| Approach | What the programmer needs | Consequence |
| --- | --- | --- |
| Local import | A current source export on that computer | Simple retention model. Each device must obtain and match the correct file. |
| Explicit handoff | A limited transfer prepared by an authorized user | Staff choose when to disclose names. A new transfer may require someone with the roster to be available. |
| Automatic retrieval | An authorized, time-limited shared source independent of the first browser | Works after the supervisor leaves. Adds responsibilities for access, expiry, deletion and recovery. |

The first two paths preserve oversight without requiring a central directory of customer names. Automatic retrieval was considered and set aside. If the supervisor has already signed out and never prepared a handoff, the programmer needs the source file.

**Proposed check.** On the second device, inspect the response as well as the screen. It should contain the schedule and authorized totals with no hidden participant records. A transfer for one class must leave other classes untouched. D27 limits recipient fields and D31 defines the handoff lifetime and claim count.

## Q2. Permissions and coverage

**Resolved · 13 December 2026 · D9.** The person who will be away arranges coverage for their own supervisor or instructor assignment. Supervisors and programmers responsible for that work can review it later. D25 below defines when the arrangement takes effect.

**Resolved · 13 December 2026 · D13 and D14.** A central admin appoints programmers. Programmers can mark part-time employees as supervisors. Support roles specific to each program as its staffing model develops.

**Resolved · 13 December 2026 · D15.** Swimming supervisor eligibility is citywide. One designation lets a part-time employee supervise Swimming at any centre, including those outside their regular families. Only an assignment or coverage opens a specific shift. When coverage ends, eligibility remains. The designation gives no supervisory rights in Skating or Camps and leaves the appointing programmer's management area unchanged.

**Resolved · 13 December 2026 · D24 and D25.** Personal teaching tools, directly linked classes and a designated supervisor's own sessions work without a Team. For both roles, the substitute accepts in the app without manager approval. Use the scheduled shift plus 30 minutes at each end. The [Saturday example](staffing.md#a-saturday-in-the-north-family) shows the access boundary.

**Resolved · 13 December 2026 · D26–D28.** Either participant can cancel before the scheduled start. A supervisor or programmer responsible for that work may intervene at any time. Replacements must accept. Use the [permissions table](staffing.md#example-access-matrix) for instructors, supervisors, substitutes and guests. Authentication is required for saved data, collaboration and recovery.

**Resolved · 13 December 2026 · D32.** A programmer can [build and publish a session report](frontend.md#two-kinds-of-reports) for a program and centre or family they manage. The template belongs to that program within the selected scope. Remove the author's appointment, then check that a successor can publish version two, the former programmer cannot edit or publish, and a version-one report still shows the original questions. A programmer responsible only for Camps at that centre cannot see the Swimming drafts.

**Acceptance example.** With a 9 a.m. start, an accepted substitute opens the shift at 8:30. If the absent person cancels at 8:45, the substitute loses that access. A replacement still has to accept. At 9:00, intervention belongs to the responsible manager. Review the complete history without reopening the roster.

**Proposal.** Keep a short [role catalogue](database.md#role-catalogue) with stable codes. Define who may assign each role and what actions it allows. One person can supervise Swimming, teach Skating and take a temporary duty elsewhere on the same account. Check each requested action against the person's current work. Adding a Camps role should leave Swimming permissions unchanged.

## Q3. Locks, outages and retention

**Updated · 19 December 2026 · D29–D31.** Sign-in opens the website workspace automatically. Guest and signed-in pages stay open through idle periods and loss of connectivity. Known permission deadlines still apply. The encrypted roster expires after 8 hours at most. Earlier sign-out or loss of access ends availability. Guests have no recovery.

**What survives sign-out.** Warn before clearing the roster. Keep only encrypted pending attendance and marks under opaque IDs for up to 24 hours, available to the original authorized user after sign-in and review. An explicit transfer already prepared for a named recipient survives sender sign-out for its remaining 15-minute window. It can be claimed once and remains subject to authorization.

**Acceptance example.** Sign out with an unsaved mark and a prepared handoff. The next user cannot see the mark or roster. The intended recipient can claim the handoff at minute 14. A second claim fails. Reopen the original account after 9 hours and verify only eligible pending edits remain. After 24 hours those edits are unavailable too. The [privacy chapter](privacy.md#proposed-lifecycle-for-a-shift) specifies the boundaries.

## Q4. State management

**Resolved · 13 December 2026 · D20.** Use Redux Toolkit across the website for shared, non-sensitive state. Each module owns its local interactions. Participant records and private drafts stay in scoped services outside Redux, including its action history and diagnostics.

**Acceptance example.** Two workspaces can use one print-update metadata request for the same context. Change accounts or switch from Swimming to a synthetic second program while the request is pending. Reject the late response. Check the [frontend implementation](frontend.md#state-and-api-ownership) for synthetic participant markers in queries, actions, failures, logs and developer tools.

## Q5. Backend and delivery

**Resolved · 13 December 2026 · D16 and D17.** Complete all existing Swimming workflows on one website. Include the frontend and backend refactors, new database, account management, staffing, both kinds of coverage, customer privacy, the session report builder and tablet compatibility. Keep instructor and supervisor workspaces separate within that site. Leave Skating, Camps and a second website for later. Live migration and deployment require separate decisions.

**Acceptance example.** A staff member can teach one class and cover a supervisor shift at another centre using the same login. Switching workspaces reloads the permitted data and tools. A programmer can build a report, review coverage and see both Saturday session totals. A tablet can send a correction exactly once after a retry. A synthetic second program can reuse a module without inheriting Swimming rules.

**Resolved · 13 December 2026 · D18.** Adopt Laravel Go as the backend framework. The owner accepts the beta upgrade risk. The [comparison](backend.md#which-laravel-did-we-plan-for) records the advantages and costs of keeping the existing Go stack, using Laravel Go and moving to PHP Laravel.

**Implementation check.** Pin an exact release, use the existing Go service as the reference and change the framework separately from schema and feature changes. Prove the candidate can handle a signed-in website request, a file response and a tablet retry. A failed compatibility check requires a fix or a documented blocker. It gives no authority to switch frameworks.

**Resolved · 13 December 2026 · D33.** Require [review of the 46 historical attendance differences](delivery.md#attendance-print-review) before print-related changes, including work on the comparison tools. A repeatable render alone cannot approve a layout. Keep both versions available. Record the result of review and the expected output for each affected fixture. Independent work can continue while a discrepancy is unresolved.

**Resolved · 13 December 2026 · D34.** For the 22 standard templates, retain the current layout after checking both sides visually. For Splash Private keep only the roster grid on the front. Place every heading and complete skill line on the back without clipping. The old and current private pages both need a width check. Review the correction separately and use two clean, identical runs of the corrected output for future comparisons. The [delivery checklist](delivery.md#attendance-print-review) describes what must pass.

## Q6. Database strategy

**Resolved · 13 December 2026 · D11.** Carry over only accounts and verified links between those accounts and staff. The early rollout makes it practical to start fresh with locations, assignments, sessions, coverage, rosters, results and reports. This decision sets the migration scope. It authorizes no transfer or deletion.

**Resolved · 13 December 2026 · D19.** Keep Supabase Auth and PostgreSQL and rebuild the application schema. Maintain one ordered history of database changes. Use [synthetic accounts](database.md#what-crosses-into-the-new-schema) to rehearse the transfer locally. Preserve old records separately. Retirement or deletion of any original records is outside the branch.

**Implementation rule.** Hold disputed links for review, keep old queued edits and grants out of new sessions, and rebuild the schema from an empty test database. Never guess a staff link from a name or email.

**Proposed check.** An existing employee can sign in as an Instructor and resolve to the same staff identity. Before new assignments are issued, neither a past full-time role nor a previous class link gives them operational access. Repeat with a name change and two employees sharing a name.

## Q7. Identity and sign-in policy

**Resolved · 13 December 2026 · D10 and D12.** Anyone can register for an [independent DeckSupervisor account](authentication.md#personal-decksupervisor-accounts) and immediately receive the Instructor role. No invitation, city sign-in or staff appointment is required to become an Instructor.

[![Public registration automatically gives the Instructor role. A central admin appoints a programmer. A programmer can designate a part-time employee as a supervisor.](assets/roles.svg)](assets/roles.svg)

**Resolved · 13 December 2026 · D21–D23.** Preserve [standalone use and direct schedule linking](staffing.md#accounts-schedules-and-teams). Team invitations remain voluntary. A programmer can remove a local assignment within their scope. Revoking a citywide Swimming designation requires the appointing programmer while still responsible, or a central admin. No role requires MFA.

**Implementation defaults.** Verify email before shared access. A programmer confirms part-time status when designating a supervisor. A central admin issues and revokes programmer appointments. Provision the first central admin separately against a named account, record the action and close that setup path. Never grant it to the first public signup. Keep password recovery separate from appointments. See [sign-in protections](authentication.md#third-priority-stronger-sign-in).

**Proposed check.** A new account shows Instructor immediately. It cannot search the staff directory or open someone else's class. Linking an instructor directly to a class preserves the same login. Declining a Team invitation leaves that class available. Appointing a programmer lets them manage only their assigned locations and programs. Test the same limits on a second device and after recovery.

## How decisions change

This page is the authority for design decisions. If a chapter disagrees, reconcile it here before planning implementation. Keep the IDs stable. When a question is settled, add a dated entry with the decision, reasoning, tradeoff, affected documents and a test that demonstrates the outcome. Link any superseding entry to the older one. Record implementation evidence separately so the distinction between intended and current behaviour survives a handoff.
