# F2 area split: StaffNotes, Team and the remaining DeckSupervisor folders

Base 7f5fd8d. Area: `frontend/src/features/decksupervisor/{StaffNotes,Team,accounts,Dashboard,DeviceExport,FullTimerTools,masterlist,ReportCards}/**`.

## Module map

| File | Before | After | Owns |
|---|---|---|---|
| `StaffNotes/StaffNotes.logic.ts` | 552 | 489 | `useStaffNotesLogic` (tab, notes, todos state, load effect, add/delete/toggle handlers) |
| `StaffNotes/StaffNotes.entries.ts` | - | 109 | `createId`, author name and session context of a server row, guest report normalisation, server row to note/todo/report mappers |
| `StaffNotes/hooks/useSessionReports.ts` | 588 | 508 | `useSessionReports` (report list, selection, draft, autosave, create/delete/export handlers) |
| `StaffNotes/utils/reportExport.ts` | - | 100 | PDF export payload types and `buildReportExportPayload` |
| `report/sections/StaffSection/StaffSection.component.tsx` | 689 | 28 | section frame, composes four blocks |
| `.../StaffSection/Staff{Performance,StrengthsWeaknesses,SuccessionPlans,InstructorCovers}.component.tsx` | - | 68 / 308 / 154 / 204 | the four existing JSX blocks, each receiving the section view model |
| `report/sections/SafetyFacilitySection/SafetyFacilitySection.component.tsx` | 598 | 30 | section frame |
| `.../SafetyFacilitySection/Safety{Concerns,MaintenanceIssues,DeckWorksWell,DeckImprovements}.component.tsx` | - | 160 / 147 / 151 / 168 | the four existing blocks, each receiving the section props |
| `Team/Team.component.tsx` | 442 | 18 | picks the view from `useTeamLogic` |
| `Team/TeamSignInPrompt`, `TeamMemberView`, `TeamOwnerView` `.component.tsx` | - | 28 / 158 / 270 | guest prompt, part-time member view, full-time owner view |
| `Team/Team.logic.ts` | 376 | 328 | `useTeamLogic` |
| `Team/Team.types.ts`, `Team/Team.session.ts` | - | 37 / 14 | entry types, `getSessionLabel` |

Not split (under about 400 lines after the work, or hooks): `useStaffNotesLogic` and `useSessionReports` stay whole hooks; only their pure helpers and the export payload were extracted. `DeviceExport/services/exportPackage.ts` (376), `ExportSession.logic.ts` (349), `FullTimerTools`, `ReportCards`, `Dashboard`, `accounts`, `masterlist` are all below 400 lines and were not split.

## Pinning tests per regression ("guest writes sent to the network, incorrect membership or lost autosave")

- Guest writes never reach the network, storage keys: `StaffNotes/StaffNotes.guest.characterization.test.tsx` (notes, employee notes, todos, guest reports; every server function must not be called; key `cob:guest:notes::<session>::<tab>`, scope isolation), `StaffNotes/utils/storage.characterization.test.ts` (key format, local backend, no event, blocked/full storage).
- Lost autosave: `StaffNotes.test.tsx` "retains a draft after failed autosave", the guest test "autosaves ... locally" (1 s debounce, stored order, title).
- Export payload: `StaffNotes.guest.characterization.test.tsx` "report export payload".
- Section markup and every control's draft update: `report/sections/sections.characterization.test.tsx` (committed snapshot of markup and draft after each control, editable and read-only).
- Membership: `Team/Team.characterization.test.tsx` (guest prompt without requests, part-time member teams and share flow, owner create/switch/update locations/revoke/remove, empty state), `Team/Team.test.tsx` (invite search).

## Inputs for F3-F5

- Server data: owned/member teams, team details (invites, members), my sessions, team members for sharing (Team); session notes, todos and reports for the selected session or team and term (StaffNotes, DB path, non-guest).
- Selection: active team in the Team page (also written to `teamStorage`, event `cob:current-team-changed`), active tab, active report id (StaffNotes).
- Local drafts: note/todo text, employee name, report title and draft with revision counters and the 1 s autosave timer (StaffNotes); team name, locations input, share form (Team).
- Browser-held: guest notes, todos and reports in local storage under `cob:<scope>:notes::<sessionId>::<tab>` (must stay on their backend); current team id.
- Duplicates seen: `createId` exists in `StaffNotes.entries.ts` and privately in `useSessionReports.ts`; the report list sort by `updatedAt` is repeated three times in the hook.
