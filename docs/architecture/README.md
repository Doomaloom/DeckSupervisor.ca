# Architecture overview

The first implementation covers Swimming end to end on one website. Instructors and supervisors get separate workspaces. Skating and Camps can later reuse individual modules and supply their own workflows.

**Implementation plan · 13 December 2026.** Start with the [decision record](decisions.md). Anyone can register as an Instructor. A central admin appoints programmers, who can designate part-time staff as supervisors. The [staffing guide](staffing.md#who-can-assign-roles) shows how those roles work alongside shift assignments.

The [implementation scope](decisions.md#q5-backend-and-delivery) includes the new database, sign-in, staffing, coverage, privacy controls, reporting and tablet compatibility. Live migration and deployment stay separate.

**For the implementation team.** Use the [coordinator prompt](handoff.md#prompt-for-the-coordinator) for all seven milestones. The coordinator switches the existing checkout to a new local review branch. Workers commit as they go in their own worktrees. The coordinator merges their reviewed commits and leaves the branch checked out for review. Review the [attendance differences](delivery.md#attendance-print-review) before print-related work. Keep 22 layouts after visual checks and correct Splash Private.

## One centre, two programmers

![Example of one centre where one recreation programmer manages Swimming and Skating and another manages Camps. Supervisors and instructors work within each assigned program.](assets/centre.svg)

A part-time employee might supervise swimming this morning and teach skating tonight. Each shift opens with its own sessions, staff assignments and tools. The first programmer can oversee both programs. The second manages camps. If a supervisor or instructor will be away, that person arranges coverage. A [Swimming supervisor](staffing.md#a-saturday-in-the-north-family) can cover at any centre in the city. Access follows the specific shift. The supervisors and programmers responsible for the shift can review the arrangement later.

## Follow a swimming shift

1. **Choose the assignment.** A supervisor enters Swimming at the centre where they are working. The service checks what they can do there, including temporary coverage.
2. **Import a roster.** The proposed browser importer reads the CSV locally and matches lessons to authorized sessions. It keeps names and contact details out of routine scheduling requests.
3. **Run the lesson.** The workflow brings together rosters, attendance, results and printing. A short connection loss should leave the open workspace usable and show which changes still need confirmation.
4. **Hand over the work.** Authorized programmers see schedules and totals immediately on their own computer. For names, they [reimport the CSV or receive an explicit handoff](decisions.md#q1-rosters-on-another-device).

This describes the intended experience. Today several CSV tools still upload files to Go. [Customer data and privacy](privacy.md) traces both paths.

## Read by topic

| Guide | What it answers |
| --- | --- |
| [Decision record](decisions.md) | Which 34 decisions govern Swimming, and how will the team verify them? |
| [Staffing and access](staffing.md) | Who can appoint a programmer or supervisor? Which duties follow someone covering a shift? |
| [Workflows and modules](frontend.md) | Which of the 29 capabilities can be reused? Where do program rules and application state live? |
| [Customer data and privacy](privacy.md) | What leaves the browser, what survives sign-out and how should a dropped connection behave? |
| [Backend and integrations](backend.md) | Which responsibilities belong to the API, database, browser and tablet? |
| [Database design](database.md) | How should locations, shifts, assignments and learning history fit together? How will we preserve only accounts and staff links? |
| [Authentication and sessions](authentication.md) | How should public registration work? Which sign-in and recovery protections need work before wider use? |
| [Delivery and verification](delivery.md) | How can the team test the new start while keeping the current system intact? |
| [Agent handoff](handoff.md) | How do I launch the full team, divide the work and verify the branch before rollout? |

## Keep the guide current

Start a change in the [decision record](decisions.md). Record the reason, date and affected workflows, then update the relevant chapters and their acceptance examples. Keep the prior rationale when replacing a decision. A proposal becomes a statement about the running app only after verification against a named revision.

The Markdown files are the editable source. Open [index.html](index.html) directly for the searchable wiki. The pages use local assets and work without a web server. Source links into the repository need the surrounding checkout.

To refresh the wiki from the repository root, use Python 3 with [Python-Markdown](https://pypi.org/project/Markdown/) installed. The initial build used version 3.11.4.

```sh
python3 docs/architecture/build.py
python3 docs/architecture/build.py --check
```

The design review used website revision `69061f9` and tablet revision `a202064`. The [frontend audit](../frontend-refactor/frontend-refactor-and-redux-audit-2026-12.md) and [backend audit](../backend-rewrite/backend-rewrite-audit-2026-12.md) document the earlier `b0e5772` baseline. Production configuration and records were outside the review.
