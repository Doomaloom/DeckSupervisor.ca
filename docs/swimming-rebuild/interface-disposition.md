# Interface disposition for the 100 route pairs, frozen defects and new endpoints (Milestone 5, task M5-0)

Status: frozen for review. Written against the repository at the commit this branch starts from. Companion: `docs/swimming-rebuild/schema-contract.md` (table and function names used below are defined there). It needs no code change. Citations are `file:line`; `WL` = `docs/swimming-rebuild/work-log.md`; `DEC` = `docs/architecture/decisions.md`; `Q<n>` = the coordinator's accepted open questions (Q6 overridden by the owner: re-authentication on sensitive actions is out of scope).

## 1. How to read this document

**Dispositions** (exactly one per pair):

- **retained**: the same method and path, the same success status and the same field names for the data the caller uses. The tables behind it are new, authorization is stricter, and unused or over-exposing fields may be narrowed (for example author email dropped). Every observable difference is recorded in the intended-difference register (section 5) when the Go change lands.
- **replaced**: the caller must change: a new path, new required fields or a new meaning. The "Replacement" column names the new endpoint or RPC and what changes. Where the same path is kept, the contract is version 2.
- **retired**: the route is removed. The "Replacement" column says what the caller does instead.

**Task labels.** M5-9 = Go authorization core, appointments and auth hardening (backend plan in the breakdown). Milestone 6 batches: A1 accounts, Teams, staff; A2a sessions, direct links, dashboard, workspace switching; A2b coverage; B1 imports, rosters, custom rosters, Requests, names handoff, privacy wiring; B2 schematics, planner, full-time tools, masterlists; B3 staff notes, session reports, reuse proof; C1 attendance, marks, results, report cards; C2 curriculum, lesson plans, activities, workouts; D1 print targets, device export, tablet sync; D2 tutorials and end-to-end journeys.

**Families** are the nine contract families under `backend/tests/contract/testdata/covered/*.json`. The family name is a test-suite grouping, not a feature name (for example `GET /api/account` is in `teams`, and the instructor routes are in `imports`). Golden files live in `backend/tests/contract/testdata/golden/<family>/`.

**Authorization words** (RESPONSIBLE, OVERSEER, LINKED, COVERING, OPEN(class), SUPERVISOR-OPEN, ADMIN) are defined in schema-contract section 3. `Origin check` means the new middleware: unsafe methods authenticated by cookie reject an untrusted `Origin` with 403; bearer-only tablet routes are exempt. Session limits: idle 10 minutes of non-background activity, absolute 12 hours, configurable (Q5). Re-authentication and token-age checks are out of scope (Q6 override) and recorded as unmet delivery items (schema-contract section 14).

**Tablet callers** come from the read-only checkout at the pinned revision `a202064`: only three pairs are called by code there (`GET /api/device-results`, `POST /api/device-results/upload`, `POST /api/device-shares/redeem`); mentions elsewhere in that checkout are documentation text. Callers outside this repository and that checkout are unverified.

## 2. Summary


- Pairs: 100. **Retained 56**, **replaced 39**, **retired 5** (sum 100).
- Retired pairs: `GET /api/sessions/{sessionId}/instructor-assignments` (R029), `POST /api/analyzeCSV` (R050), `POST /api/custom-rosters/resolve` (R058), `POST /api/device-shares/{id}/heartbeat` (R063), `POST /api/session-planner/analyze` (R083).

| Family | Pairs | Retained | Replaced | Retired |
| --- | --- | --- | --- | --- |
| auth | 8 | 8 | 0 | 0 |
| core | 1 | 1 | 0 | 0 |
| teams | 16 | 13 | 3 | 0 |
| staff | 14 | 7 | 7 | 0 |
| sessions | 11 | 1 | 9 | 1 |
| imports | 9 | 5 | 1 | 3 |
| rosters | 12 | 5 | 7 | 0 |
| results | 16 | 13 | 2 | 1 |
| planner | 13 | 3 | 10 | 0 |
| total | 100 | 56 | 39 | 5 |

## 3. Route table

Each family has two tables joined by the R-number. Table A: identity, callers, disposition. Table B: new objects, permitted fields, authorization, task, new test.

### 3.1 Family `auth` (8 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R010 | `GET /api/auth/recovery/status` | `API.PasswordRecoveryStatus` (`recovery.go:251`) | `lib/authClient.ts:186` | no | **retained** | - | M5-9 |
| R011 | `GET /api/auth/session` | `API.Session` (`auth.go:79`) | `lib/authClient.ts:63,108` (session check, refresh timer) | no | **retained** | - | M5-9 |
| R051 | `POST /api/auth/recovery/request` | `API.RequestPasswordRecovery` (`recovery.go:140`) | `lib/authClient.ts:174` (`ForgotPassword`) | no | **retained** | - | M5-9 |
| R052 | `POST /api/auth/recovery/reset` | `API.ResetRecoveredPassword` (`recovery.go:266`) | `lib/authClient.ts:192` | no | **retained** | - | M5-9 |
| R053 | `POST /api/auth/recovery/verify` | `API.VerifyPasswordRecovery` (`recovery.go:178`) | `lib/authClient.ts:180` (`ResetPassword`) | no | **retained** | - | M5-9 |
| R054 | `POST /api/auth/sign-in` | `API.SignIn` (`auth.go:23`) | `lib/authClient.ts:144` (`shared/pages/SignIn`) | no | **retained** | - (changes: origin check, no body change) | M5-9 |
| R055 | `POST /api/auth/sign-out` | `API.SignOut` (`auth.go:102`) | `lib/authClient.ts:167` | no | **retained** | - | M5-9 |
| R056 | `POST /api/auth/sign-up` | `API.SignUp` (`auth.go:46`) | `lib/authClient.ts:154` | no | **retained** | - | M5-9 |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R010 | `password_recovery_grants` (`claim_recovery_grant`) | none | unchanged | recovery cookie; unlimited status polling kept (documented) | existing `recovery_status_*` goldens |
| R011 | Supabase Auth only; server session record (no table) | cookies | `{user{id,email}, expiresAt}` unchanged | cookie; idle 10 min of non-background activity, absolute 12 h, both configurable (Q5); background refresh carries a marker header and is never activity | `TestSessionIdleLimitBackgroundRefreshNotActivity`, `TestSessionAbsoluteLimit`, `TestTwoTabsBothLock` |
| R051 | Supabase Auth | `{email}` | generic reply unchanged | public; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403; no new rate limit (counters stay process-local, documented) | `TestRecoveryRequestForeignOriginRejected` |
| R052 | `password_recovery_grants` (`use_recovery_grant`); global sign-out after reset | `{password}` six-character minimum unchanged | unchanged | recovery cookie; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRecoveryResetPreservesRolesAndAssignments` (recovery never recreates a removed grant), `TestRecoveryResetForeignOriginRejected` |
| R053 | `password_recovery_grants` (`register_recovery_grant`) | link secret fields unchanged | unchanged; link-spent-before-grant behaviour kept (documented) | public; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRecoveryVerifyForeignOriginRejected` |
| R054 | Supabase Auth | `{email,password}` | unchanged | public; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403; outage-to-401 mapping and decoder text kept as documented risk (Q7) | `TestSignInForeignOriginRejected`, `TestSignInAllowedOriginPasses` |
| R055 | Supabase Auth; M5-10 key revocation call `revoke_workspace_keys` is a separate client call | none | 204 | cookie optional; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestSignOutForeignOriginRejected` |
| R056 | `auth.users` -> trigger `on_auth_user_created` -> `profiles`, `account_roles` | `{email,password}`; any `role`, `account_type`, metadata ignored | unchanged; "User already registered" kept (Q7) | public; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403; Instructor assigned by the database trigger exactly once, never by the handler | SQL `t01_signup_instructor_once`, `t01_metadata_role_ignored`; Go `TestSignUpRetryOneInstructor` |

### 3.2 Family `core` (1 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R013 | `GET /api/health` | `API.Health` (`health.go:6`) | none (deploy probe) | no | **retained** | - | unchanged |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R013 | none | none | `{status}` unchanged | public | existing `health_get` golden |

### 3.3 Family `teams` (16 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R008 | `DELETE /api/teams/{id}/members/{userId}` | `API.RemoveTeamMember` (`teams.go:226`) | `serverApi.removeTeamMember`; `Team/Team.logic.ts` | no | **retained** | - (changes: 204 for no-op) | M5-9 |
| R009 | `GET /api/account` | `API.AccountData` (`account.go:13`) | `serverApi.fetchAccountData`; `app/providers/AuthContext.tsx`, `shared/pages/Account/Account.logic.ts` | no | **replaced** | same path; response contract v2: `workflow_capabilities` and `profile.account_type` removed, `capabilities` added (changes: response shape) | M5-9 (API), A1 (UI) |
| R037 | `GET /api/teams/current` | `API.CurrentTeams` (`current_teams.go:9`) | `serverApi.fetchCurrentTeams`; `app/hooks/useCurrentTeam.ts`, `session-management/hooks/useManageSessionForm.ts` | no | **retained** | - | M5-9 |
| R038 | `GET /api/teams/member` | `API.MemberTeams` (`teams.go:30`) | `serverApi.fetchMemberTeams`; `Team/Team.logic.ts` | no | **retained** | - | M5-9 |
| R039 | `GET /api/teams/owned` | `API.OwnedTeams` (`teams.go:12`) | `serverApi.fetchOwnedTeams`; `Team/Team.logic.ts` | no | **retained** | - | M5-9 |
| R040 | `GET /api/teams/{id}/details` | `API.TeamDetails` (`teams.go:47`) | `serverApi.fetchTeamDetails`; `Team/Team.logic.ts` | no | **retained** | - | M5-9 |
| R041 | `GET /api/teams/{id}/invitable-profiles` | `API.SearchInvitableProfiles` (`teams.go:138`) | `serverApi.searchInvitableProfiles`; `Team/Team.component.tsx` | no | **replaced** | by `GET /api/accounts/lookup?purpose=team_invite&context={teamId}&email=` (N-06); no listing, exact email only (changes: removes the 25-user leak (WL:146)) | M5-9 (A1 UI) |
| R042 | `GET /api/teams/{id}/members` | `API.TeamMembers` (`teams.go:74`) | `serverApi.fetchTeamMembers`; `Team/Team.logic.ts` | no | **retained** | - (changes: email dropped) | M5-9 |
| R043 | `GET /api/teams/{id}/sessions` | `API.TeamSessions` (`sessions.go:117`) | `serverApi.fetchTeamSessions`; `FullTimerTools.logic.ts`, `Schematic/hooks/useFullTimeSchematicView.ts`, `session-management/hooks/useDashboardScope.ts` | no | **retained** | - (changes: select param removed, visibility rule) | A2a |
| R049 | `PATCH /api/teams/{id}` | `API.UpdateTeam` (`teams.go:116`) | `serverApi.updateTeam`; `Team/Team.logic.ts` | no | **retained** | - (changes: mass assignment and non-owner reply) | M5-9 |
| R092 | `POST /api/team-invites/{id}/accept` | `API.AcceptTeamInvite` (`teams.go:181`) | `serverApi.acceptTeamInvite`; `shared/pages/Account/Account.logic.ts` | no | **retained** | - | M5-9 |
| R093 | `POST /api/team-invites/{id}/decline` | `API.DeclineTeamInvite` (`teams.go:196`) | `serverApi.declineTeamInvite`; `shared/pages/Account/Account.logic.ts` | no | **retained** | - | M5-9 |
| R094 | `POST /api/team-invites/{id}/revoke` | `API.RevokeTeamInvite` (`teams.go:211`) | `serverApi.revokeTeamInvite`; `Team/Team.logic.ts` | no | **retained** | - | M5-9 |
| R095 | `POST /api/teams` | `API.CreateTeam` (`teams.go:92`) | `serverApi.createTeam`; `Team/Team.logic.ts` | no | **replaced** | same path; body `{name, program_id, centre_ids[]}` (allow-list; `available_locations`, `owner_id` ignored); RPC `create_team` (changes: body fields; mass-assignment fix) | M5-9 (A1 UI) |
| R096 | `POST /api/teams/{id}/invites` | `API.CreateTeamInvite` (`teams.go:158`) | `serverApi.createTeamInvite`; `Team/Team.logic.ts` | no | **retained** | - | M5-9 |
| R098 | `PUT /api/profile` | `API.UpdateProfile` (`account.go:53`) | `serverApi.updateProfile`; `app/providers/AuthContext.tsx` | no | **retained** | - | M5-9 |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R008 | `team_members` (`remove_team_member`) | none | 204 on success; 403 or 404 when nothing was removed (not 204) | cookie; owner or the member; no effect on class links; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRemoveTeamMemberNonOwner403`, SQL `t03_unlink_independent_of_team_removal` |
| R009 | `profiles`, `account_roles`, `team_invites`, `team_members`; RPC `my_capabilities` | none | `{profile{id,email,first_name,last_name,preferred_location}, capabilities{emailConfirmed, roles[], designations[], staffLinked}, invites[], memberships[]}` | cookie; any signed-in account; capabilities describe screens only and never authorize | `TestAccountCapabilitiesNewInstructorOnly`, SQL `t01_my_capabilities` |
| R037 | `teams`, `team_members`, `team_centres` | none | teams the caller owns or belongs to (`id,name,program_id,centres[]`) | cookie; own memberships; a Team never authorizes anything | `TestTeamsCurrentOwnAndMemberOnly` |
| R038 | `teams`, `team_members` | none | member teams | cookie; own memberships | `TestTeamsMemberOwn` |
| R039 | `teams` | none | owned teams | cookie; owner who still holds an active programmer role | `TestTeamsOwnedRequiresProgrammerRole` |
| R040 | `teams`, `team_centres` | none | `{team{id,name,program_id,centres[]}}` | cookie; owner or member | `TestTeamDetailsOwnerOrMember` |
| R041 | `profiles` via `lookup_account` | `email` | `{account{id, display_name}}` or 404 | cookie; Team owner; target email must be confirmed | `TestLookupAccountExactMatchOnly`, `TestLookupAccountEmptyTermRefused`, SQL `t01_lookup_account_no_listing` |
| R042 | `team_members`, `profiles` via `can_read_profile` | none | `{members[{account_id, first_name, last_name}]}` (email removed) | cookie; owner or member | `TestTeamMembersNoEmail` |
| R043 | `sessions` (filtered by `team_id`) | `term`, `season`, `year` filters; the `select` parameter is ignored | session list (allow-listed columns) of sessions the caller may open or oversee that carry this Team; Team membership alone returns none | cookie; row-level policy decides visibility, the Team is only a filter | `TestTeamSessionsSelectParamIgnored`, `TestTeamSessionsDoNotAuthorize` |
| R049 | `teams` (`update_team`) | `name` only | `{team}` | cookie; owner; non-owner gets 403 (not 200 with empty list) | `TestUpdateTeamNameOnly`, `TestUpdateTeamNonOwner403` |
| R092 | `team_invites`, `team_members` (`accept_team_invite`) | none | 204 | cookie; invitee only; accepting adds membership only: no class or shift access; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestAcceptInviteLeavesClassLinks`, SQL `t03_declined_invite_keeps_link` |
| R093 | `team_invites`, `team_members` (`decline_team_invite`) | none | 204 | cookie; invitee only; accepting adds membership only: no class or shift access; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestDeclineInviteLeavesClassLinks`, SQL `t03_declined_invite_keeps_link` |
| R094 | `team_invites`, `team_members` (`revoke_team_invite`) | none | 204 | cookie; owner only; accepting adds membership only: no class or shift access; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRevokeInviteLeavesClassLinks`, SQL `t03_declined_invite_keeps_link` |
| R095 | `teams`, `team_centres` | `name`, `program_id`, `centre_ids` | `{team}` | cookie; active programmer role in `program_id`; null JSON body returns 400, not a panic | `TestCreateTeamAllowListOnly`, `TestCreateTeamNullBody400`, SQL `t01_team_create_requires_programmer` |
| R096 | `team_invites` (`create_team_invite`) | `invitee_id` | `{invite}` | cookie; owner; invitee confirmed; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestCreateInviteRequiresConfirmedInvitee` |
| R098 | `profiles` (`update_my_profile`) | `first_name`, `last_name`, `location` (stored as `preferred_location`); any other key ignored | profile object (role fields never present) | cookie; own row; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestProfileUpdateCannotChangeRoles`, SQL `t01_profile_update_columns_only` |

### 3.4 Family `staff` (14 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R002 | `DELETE /api/request-assignments/{id}` | `API.DeleteRequestAssignment` (`request_assignments.go:166`) | `serverApi.*RequestAssignment*`; `Requests/Requests.logic.ts` | no | **retained** | - (changes: unknown id reply) | B1 |
| R004 | `DELETE /api/session-notes/{id}` | `API.DeleteSessionNote` (`staff_entries.go:242`) | `serverApi.*SessionNote*`; `StaffNotes/StaffNotes.logic.ts` | no | **retained** | - | B3 |
| R005 | `DELETE /api/session-reports/{id}` | `API.DeleteSessionReport` (`staff_entries.go:245`) | `serverApi.*SessionReport*`; `StaffNotes/hooks/useSessionReports.ts`, `StaffNotes/StaffNotes.logic.ts` | no | **replaced** | by `DELETE /api/report-submissions/{id}` (N-37): author only, within 24 h (U9) (changes: time limit) | B3 |
| R018 | `GET /api/report-cards/totals` | `API.ReportCardTotals` (`report_cards.go:13`) | `serverApi.fetchReportCardTotals`; `ReportCards/ReportCards.logic.ts` | no | **replaced** | same path; query `sessionId` or `programId`+`centreId`+`season`+`year` instead of `teamId`+`sessionLabel` (changes: query and response shape) | C1 |
| R019 | `GET /api/request-assignments` | `API.GetRequestAssignments` (`request_assignments.go:23`) | `serverApi.*RequestAssignment*`; `Requests/Requests.logic.ts` | no | **retained** | - (changes: scope added; all-signed-in read removed) | B1 |
| R023 | `GET /api/session-notes` | `API.SessionNotes` (`staff_entries.go:124`) | `serverApi.*SessionNote*`; `StaffNotes/StaffNotes.logic.ts` | no | **retained** | - (changes: email removed from author) | B3 |
| R024 | `GET /api/session-reports` | `API.SessionReports` (`staff_entries.go:125`) | `serverApi.*SessionReport*`; `StaffNotes/hooks/useSessionReports.ts`, `StaffNotes/StaffNotes.logic.ts` | no | **replaced** | by `GET /api/report-submissions?sessionId=` (N-34) (changes: fixed form replaced by versions) | B3 |
| R044 | `PATCH /api/request-assignments/{id}` | `API.UpdateRequestAssignment` (`request_assignments.go:108`) | `serverApi.*RequestAssignment*`; `Requests/Requests.logic.ts` | no | **retained** | - | B1 |
| R045 | `PATCH /api/session-notes/{id}` | `API.UpdateSessionNote` (`staff_entries.go:174`) | `serverApi.*SessionNote*`; `StaffNotes/StaffNotes.logic.ts` | no | **retained** | - | B3 |
| R046 | `PATCH /api/session-reports/{id}` | `API.UpdateSessionReport` (`staff_entries.go:168`) | `serverApi.*SessionReport*`; `StaffNotes/hooks/useSessionReports.ts`, `StaffNotes/StaffNotes.logic.ts` | no | **replaced** | by `PATCH /api/report-submissions/{id}` (N-36) (changes: whole contract) | B3 |
| R076 | `POST /api/report-cards/sync` | `API.SyncReportCards` (`report_cards.go:38`) | `serverApi.syncReportCards`; `lib/reportCardSync.ts` | no | **replaced** | by `PUT /api/sessions/{sessionId}/report-card-counts` (N-33); counts and session context only, no student rows (changes: whole contract; fixes non-transactional clear) | C1 |
| R077 | `POST /api/request-assignments` | `API.CreateRequestAssignment` (`request_assignments.go:53`) | `serverApi.*RequestAssignment*`; `Requests/Requests.logic.ts` | no | **replaced** | same path; body gains required `program_id`, `centre_id`; free-text bounds (200) (changes: required scope fields) | B1 |
| R082 | `POST /api/session-notes` | `API.CreateSessionNote` (`staff_entries.go:171`) | `serverApi.*SessionNote*`; `StaffNotes/StaffNotes.logic.ts` | no | **retained** | - (changes: employee_name replaced; length bound) | B3 |
| R084 | `POST /api/session-reports` | `API.CreateSessionReport` (`staff_entries.go:165`) | `serverApi.*SessionReport*`; `StaffNotes/hooks/useSessionReports.ts`, `StaffNotes/StaffNotes.logic.ts` | no | **replaced** | by `POST /api/report-submissions` (N-35) (changes: whole contract) | B3 |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R002 | `request_assignments` | none | 204 on delete; 404 for an unknown id (not 204) | cookie; overseeing programmer | `TestRequestAssignmentDeleteUnknown404` |
| R004 | `session_notes` | none | 204; 404 when not found | cookie; author only | `TestSessionNoteDeleteAuthorOnly` |
| R005 | `report_submissions` | none | 204 | cookie; author | `TestDeleteSubmissionWithin24h` |
| R018 | `report_card_counts`, `report_card_count_sets` | `sessionId` or program/centre/term | `{sessions[{session_id, revision, counts[{session_instructor_id, count}], total}], total}` (seven plus five equals twelve) | cookie; responsible supervisor, overseeing programmer; a linked instructor sees only own row | `TestReportCardTotalsTwoSaturdays`, SQL `t04_totals_seven_plus_five` |
| R019 | `request_assignments` | `term`, `location` filters; `programId`, `centreId` added (required for programmers with several scopes) | rows `{id,event_id,term,location,instructor,...}` | cookie; overseeing programmer (program, centre); designated supervisor with a session at that centre (read); everyone else including a new Instructor and a Camps programmer gets an empty list or 403 | `TestRequestAssignmentsScopedByProgramAndCentre`, SQL `t03_request_assignments_new_instructor_denied` |
| R023 | `session_notes` | `sessionId` | `{notes[{id, session_id, note_type, text, done, subject_staff_id?, created_at, author{first_name,last_name}}]}` (author email removed; upstream 401/403 mapping per M4) | cookie; author sees own; responsible supervisor and overseeing programmer see the session's notes | `TestSessionNotesScopedToAuthorOrManager` |
| R024 | `report_submissions`, `report_template_versions` | `sessionId` | `{submissions[{id, session_id, template_id, version_no, answers, revision, updated_at}]}` plus the bound version's `fields` | cookie; author, responsible supervisor, overseeing programmer | `TestReportSubmissionsRenderBoundVersion`, SQL `t04_old_submission_keeps_v1` |
| R044 | `request_assignments` | `event_id`, `term`, `location`, `instructor` (allow-list) | `{assignment}` | cookie; overseeing programmer of the row's scope | `TestRequestAssignmentUpdateOutOfScope403` |
| R045 | `session_notes` | `text`, `done`, `note_type` | `{note}` | cookie; author only | `TestSessionNoteUpdateAuthorOnly` |
| R046 | `report_submissions` | `answers`, `expected_revision` | `{submission}` | cookie; author | `TestUpdateSubmissionStaleRevision409` |
| R076 | `report_card_counts` (`replace_report_card_counts`) | `expected_revision`, `counts[{session_instructor_id, count}]` | `{revision}` | cookie; responsible supervisor or overseeing programmer; one transaction; missing instructor refused; empty confirmed set clears only that session; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestReplaceCountsAtomic`, SQL `t04_counts_empty_set_clears_one_session`, `t04_counts_unique_per_session` |
| R077 | `request_assignments` | `event_id`, `term`, `location`, `instructor`, `program_id`, `centre_id` | `{assignment}` | cookie; overseeing programmer | `TestRequestAssignmentCreateRequiresScope`, `TestRequestAssignmentFieldLengthBound` |
| R082 | `session_notes` | `session_id`, `note_type`, `text` (max 2000), `done?`, `subject_staff_id?` (replaces free-text `employee_name`) | `{note}` | cookie; account that can open a class or supervisor tools of the session; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestSessionNoteTextBound`, `TestSessionNoteFieldAllowList` |
| R084 | `report_submissions` | `session_id`, `template_id`, `answers` | `{submission}` | cookie; account with session access; scope trigger; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestSubmitReportScopeMismatchRefused`, SQL `t04_submission_scope_mismatch` |

### 3.5 Family `sessions` (11 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R006 | `DELETE /api/sessions/{id}` | `API.DeleteSession` (`sessions.go:263`) | `serverApi.deleteSession`; `useManageSessionForm.ts` | no | **replaced** | same path; archives (`archive_session`), never hard deletes; 404/403 when the caller cannot manage it (not 204) (changes: semantics; no-op reply) | A2a |
| R025 | `GET /api/session-shares/today` | `API.SharedSessionsToday` (`sessions.go:99`) | `serverApi.fetchSharedSessionsToday`; `session-management/hooks/useSessionSelectionData.ts` | no | **replaced** | by `GET /api/coverage/mine` (N-23): accepted, in-window coverage and pending offers; share date and Toronto-local day removed (changes: whole model) | A2b |
| R026 | `GET /api/sessions/current/{id}` | `API.CurrentSession` (`sessions.go:14`) | `serverApi.fetchCurrentSession`; `app/hooks/useCurrentSession.ts` | no | **replaced** | same path; `access.mode` is `responsible\|oversight\|linked\|covering`; 404 when none (no `mode: none` body) (changes: mode vocabulary; none -> 404) | A2a |
| R027 | `GET /api/sessions/mine` | `API.MySessions` (`sessions.go:74`) | `serverApi.fetchMySessions`; `Team/Team.logic.ts`, `useManageSessionForm.ts`, `useSessionSelectionData.ts` | no | **replaced** | same path; returns sessions the caller is responsible for, oversees, or has an open class or supervisor duty in; fields renamed (`program_id`, `centre_id`, `weekday`, ...) (changes: response shape; Team no longer authorizes) | A2a |
| R029 | `GET /api/sessions/{sessionId}/instructor-assignments` | `API.InstructorAssignments` (`instructor.go:64`) | `serverApi.fetchInstructorAssignments` (no live caller) | no | **retired** | merged into `GET /api/sessions/{sessionId}/instructors`; the assignment concept is the session instructor row | A2a |
| R030 | `GET /api/sessions/{sessionId}/instructors` | `API.SessionInstructorRoster` (`instructor.go:177`) | `serverApi.fetchSessionInstructors`; `useManageSessionForm.ts` | no | **retained** | - | A2a |
| R031 | `GET /api/sessions/{sessionId}/linkable-profiles` | `API.SearchLinkableProfiles` (`instructor.go:102`) | `serverApi.searchLinkableProfiles`; `SessionInstructorsEditor.component.tsx` | no | **replaced** | by `GET /api/accounts/lookup?purpose=session_link&context={sessionId}&email=` (N-06) (changes: removes listing leak (WL:146)) | A2a |
| R047 | `PATCH /api/sessions/{id}` | `API.UpdateSession` (`sessions.go:203`) | `serverApi.updateSession`; `useManageSessionForm.ts` | no | **replaced** | same path; RPC `update_session` allow-list with `expected_revision`; partial bodies leave other columns alone (changes: mass assignment, partial overwrite) | A2a |
| R048 | `PATCH /api/sessions/{sessionId}/instructor-assignments/{assignmentId}` | `API.InstructorAssignments` (`instructor.go:64`) | `serverApi.linkInstructorAssignment` (no live caller; link via roster editor) | no (documented only in tablet audit text) | **replaced** | by `PUT /api/sessions/{sessionId}/instructors/{instructorId}/link` (N-18); `assignmentId` becomes the session instructor id (changes: path, id meaning, no part-time check) | A2a |
| R085 | `POST /api/session-shares` | `API.CreateSessionShare` (`teams.go:244`) | `serverApi.createSessionShare`; `Team/Team.logic.ts` (coverage picker) | no | **replaced** | by `POST /api/duties/{dutyId}/coverage` (N-24); the dated share model is retired and not migrated (DB:33) (changes: whole model) | A2b |
| R086 | `POST /api/sessions` | `API.CreateSession` (`sessions.go:143`) | `serverApi.createSession`; `app/csv-import/CsvImportFlowContext.tsx`, `session-management/hooks/useNewSessionForm.ts` | no | **replaced** | same path; RPC `create_session` as the caller (no service-role insert); allow-listed body (changes: body fields; service client removed) | A2a |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R006 | `sessions.archived_at` | none | 204 | cookie; responsible supervisor or overseeing programmer; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestDeleteSessionArchives`, `TestDeleteSessionOtherAccount403` |
| R025 | `coverage_requests`, `meetings`, `classes` | none | `{offers[], active[]}` (ids, role, centre, program, times, status, version) | cookie; own offers and own accepted coverage only | `TestCoverageMineWindowBoundaries`, SQL `t03_window_end_exclusive` |
| R026 | `sessions`, `session_instructors`, `coverage_requests` | none | `{session, access{mode, windowEnd?}}` | cookie; `can_open`/`can_manage_session` | `TestCurrentSessionNoAccess404`, SQL `t03_current_session_modes` |
| R027 | `sessions` (view `session_public_fields`), `session_instructors`, `classes` | none | `{sessions[{id, program_id, centre_id, season, year, start_date, end_date, weekday, start_time, end_time, team_id, access}]}` where `access` is `responsible\|oversight\|linked\|covering` | cookie; row policies | `TestMySessionsByAccessMode`, SQL `t03_new_instructor_sees_nothing` |
| R029 | `session_instructors` | - | - | - | route absence test `TestRetiredRoutesReturn404` |
| R030 | `session_instructors` | none | `{instructors[{id, display_name, position, active, account_id?}]}`; `account_id` only for managers | cookie; responsible supervisor or overseeing programmer | `TestSessionInstructorsManagersOnly` |
| R031 | `profiles` via `lookup_account` | `email` | `{account{id, display_name}}` or 404 | cookie; responsible supervisor or overseeing programmer; no part-time requirement; no Team or staff record needed | `TestLookupAccountSessionLinkExactMatch` |
| R047 | `sessions` | `season`, `year`, `start_date`, `end_date`, `weekday`, `start_time`, `end_time`, `team_id`, `expected_revision` | `{session}` | cookie; responsible supervisor or overseeing programmer | `TestUpdateSessionPartialBodyKeepsLocation`, `TestUpdateSessionStaleRevision409` |
| R048 | `session_instructors` (`link_session_instructor`, `unlink_session_instructor`) | `account_id` or null | `{instructor}` | cookie; responsible supervisor or overseeing programmer; target confirmed, usable; works with no Team and no staff record | `TestLinkInstructorNoTeamNoStaff`, SQL `t03_direct_link_sees_only_linked_classes`, `t03_unlink_ends_access` |
| R085 | `coverage_requests`, `coverage_meetings`, `coverage_events` via `offer_coverage` | `substitute_account_id`, `meeting_ids[]?`, `replaces_id?` | `{coverage}` | cookie; duty holder (arranger) or manager; substitute confirmed; supervisor duty needs Swimming designation | `TestOfferCoverageHolderOrManager`, SQL `t03_offer_requires_duty_holder` |
| R086 | `sessions` (`create_session`) | `program_id`, `centre_id`, `team_id?`, `season`, `year`, `start_date`, `end_date`, `weekday`, `start_time`, `end_time` | `{session}` | cookie; active supervisor designation in the program or programmer scope covering the centre; binds the creator to this session only | `TestCreateSessionAllowListOnly`, `TestCreateSessionNullBody400`, SQL `t03_create_session_binds_creator_only` |

### 3.6 Family `imports` (9 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R001 | `DELETE /api/custom-rosters/{id}` | `API.DeleteCustomRoster` (`custom_rosters.go:105`) | `lib/customRostersApi.ts:79` | no | **retained** | - (changes: non-owner reply) | B1 |
| R014 | `GET /api/instructor/sessions` | `API.InstructorSessions` (`instructor.go:16`) | `serverApi.fetchInstructorSessions`; `features/instructor/session/InstructorSessionContext.tsx` | no | **retained** | - | A2a |
| R015 | `GET /api/instructor/sessions/{sessionId}/classes` | `API.InstructorClasses` (`instructor.go:32`) | `serverApi.fetchInstructorClasses`; `InstructorSessionContext.tsx` | no | **retained** | - | A2a |
| R016 | `GET /api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}` | `API.InstructorPlan` (`instructor.go:125`) | `serverApi.fetchLessonPlan`; `LessonPlans/LessonEditor/LessonEditor.logic.ts`, `PrintPlans/PlanPrintPreview/PlanPrintPreview.logic.ts` | no | **retained** | - | C2 |
| R050 | `POST /api/analyzeCSV` | `API.AnalyzeCSV` (`csv_analyze.go:93`) | `serverApi.fetchCsvAnalyze`; `app/csv-import/CsvImportFlowContext.tsx`, `Requests/Requests.logic.ts`, `Rosters/Rosters.logic.ts`, `useNewSessionForm.ts` | no | **retired** | D7: parsing moves to the browser. The caller parses locally and calls `GET /api/sessions/match?programId&centreId&season&year` (N-11), which returns only permitted schedules and instructor assignments | B1 |
| R057 | `POST /api/custom-rosters` | `API.SaveCustomRoster` (`custom_rosters.go:37`) | `lib/customRostersApi.ts:48` | no | **replaced** | same path; body `{id, sessionId, label, weekday, instructorId?, classIds[], enrolmentIds[], expectedRevision?}`; names and server-side name hashing removed (changes: body; no names) | B1 |
| R058 | `POST /api/custom-rosters/resolve` | `API.ResolveCustomRosters` (`custom_rosters.go:73`) | `lib/customRostersApi.ts:12` | no | **retired** | the server no longer sees names: matching happens in the browser against enrolment IDs from `POST /api/classes/{classId}/enrolments` (N-31); groups are read with `GET /api/sessions/{sessionId}/custom-rosters` (N-32) | B1 |
| R083 | `POST /api/session-planner/analyze` | `API.AnalyzeSessionPlannerCSV` (`session_planner_csv.go:11`) | `serverApi.fetchSessionPlannerAnalyze`; `SessionPlanning/SessionPlanning.logic.ts` | no | **retired** | D7: both planner files are joined locally; unused `Alert`/`MedicalCondition` columns never leave the browser | B2 |
| R097 | `PUT /api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}` | `API.InstructorPlan` (`instructor.go:125`) | `serverApi.saveLessonPlan`; `LessonEditor.logic.ts` | no | **retained** | - (changes: revision added) | C2 |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R001 | `custom_roster_groups` | `sessionId` query | 204; 403/404 for a non-owner (not 204); `resolve` as an id is rejected 404 | cookie or bearer; owner with supervisor tools; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 (cookie) | `TestDeleteCustomRosterNonOwner403` |
| R014 | `sessions`, `classes`, `session_instructors`, `coverage_requests` | none | `{sessions[{id, season, year, ...}]}` with linked or covered classes only; a covered session carries `windowEnd` | cookie; LINKED or COVERING; Team never used; a new Instructor gets an empty list (empty-state "no shifts assigned") | `TestInstructorSessionsLinkedOnly`, SQL `t03_instructor_sessions_no_team` |
| R015 | `classes` | none | `{classes[{id, code, level, start_time, end_time}]}`; null class rows never panic | cookie; OPEN(class); neighbouring class denied | `TestInstructorClassesNeighbourDenied`, `TestInstructorClassesNullRow400` |
| R016 | `lesson_plans` | none | `{rows, revision}` | cookie; OPEN(class); responsible supervisor read-only | `TestLessonPlanOpenClassOnly` |
| R050 | none (route removed); N-11 reads `sessions`, `classes`, `session_instructors` | - | - | - | `TestAnalyzeCSVRouteRetired`, browser marker sweep `import_no_upload` |
| R057 | `custom_roster_groups`, `_group_classes`, `_members` (`save_custom_roster_group`) | as left | `{group}` | cookie or bearer; supervisor tools of the session; duplicate-name review happens before enrolment IDs are issued; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 (cookie) | `TestSaveCustomRosterEnrolmentIdsOnly`, SQL `t04_custom_group_members_are_enrolments` |
| R058 | none | - | - | - | `TestCustomRosterResolveRetired`, `TestRegisterEnrolmentsReorderStable` |
| R083 | none | - | - | - | `TestPlannerAnalyzeRouteRetired`, browser marker sweep `planner_no_upload` |
| R097 | `lesson_plans` (`save_lesson_plan`) | `rows`, `expected_revision` (optional until C2, then required) | `{rows, revision}` | cookie; OPEN(class); unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestSaveLessonPlanStaleRevision409`, SQL `t03_unlink_ends_plan_write` |

### 3.7 Family `rosters` (12 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R003 | `DELETE /api/roster-edits/student` | `API.DeleteRosterStudentLevelEdit` (`roster_edits.go:143`) | `serverApi.deleteRosterStudentLevelEdit`; `Rosters/hooks/useRosterEdits.ts` | no | **replaced** | same path; query `classId`, `enrolmentId`; unreadable session returns 403/404 (not silent 204) (changes: key model; silent 204) | B1 |
| R020 | `GET /api/roster-edits` | `API.GetRosterEdits` (`roster_edits.go:14`) | `serverApi.fetchRosterEdits`; `lib/rosterEditsApi.ts`, `DeviceExport/services/loadExportCourses.ts` | no | **replaced** | same path; response keyed by `classId` and `enrolmentId` instead of class code and student name hash (changes: key model; no hashes) | B1 |
| R021 | `GET /api/schematics` | `API.GetSchematics` (`schematic_store.go:33`) | `serverApi.fetchSchematics`; `Schematic/hooks/useFullTimeSchematicView.ts` | no | **retained** | - | B2 |
| R022 | `GET /api/schematics/{sessionId}` | `API.GetSchematic` (`schematic_store.go:14`) | `serverApi.fetchSchematic`; `CsvImportFlowContext.tsx`, `Layout.tsx`, `DeviceExport/services/loadExportCourses.ts`, `ReportCards.logic.ts`, `Rosters/hooks/useRosterData.ts`, `Schematic/hooks/useSchematicSchedule.ts` | no | **retained** | - (changes: revision added) | B2 |
| R032 | `GET /api/sessions/{sessionId}/print-updates` | `API.GetRosterPrintUpdates` (`roster_updates.go:56`) | `serverApi.fetchRosterPrintUpdates`; `Print/PrintUpdatesModal/PrintUpdatesModal.logic.ts` | no | **retained** | - | B1 |
| R078 | `POST /api/roster-edits/class` | `API.SetRosterClassLevel` (`roster_edits.go:91`) | `serverApi.setRosterClassLevel`; `Rosters/hooks/useRosterEdits.ts` | no | **replaced** | same path; body `{classId, level}`; also clears the class's enrolment edits (as today's class clear) (changes: key model) | B1 |
| R079 | `POST /api/roster-edits/level` | `API.UpsertRosterLevelEdit` (`roster_edits.go:44`) | `serverApi.upsertRosterLevelEdit`; `lib/rosterEditsApi.ts` | no | **replaced** | same path; body `{classId, level}` (class level edit) (changes: key model) | B1 |
| R080 | `POST /api/roster-edits/student` | `API.UpsertRosterStudentLevelEdit` (`roster_edits.go:66`) | `serverApi.upsertRosterStudentLevelEdit`; `Rosters/hooks/useRosterEdits.ts` | no | **replaced** | same path; body `{classId, enrolmentId, level}`; the name hash is retired (WL:159) (changes: key model) | B1 |
| R081 | `POST /api/schematic-maker` | `API.SchematicMaker` (`schematic.go:9`) | `FullTimerTools/FullTimerTools.logic.ts:217` (multipart CSV upload) | no | **replaced** | same path; JSON body of schedule fields only (class codes, labels, location, schedule, capacity, registration counts); multipart removed; total request cap (1 MiB); requires an account (changes: removes temp-file leak (WL:157)) | B2 |
| R087 | `POST /api/sessions/{sessionId}/print-updates/resolve` | `API.ResolveRosterPrintUpdates` (`roster_updates.go:86`) | `serverApi.resolveRosterPrintUpdates`; `PrintUpdatesModal.logic.ts` | no | **retained** | - | B1 |
| R091 | `POST /api/sessions/{sessionId}/roster-hashes` | `API.SyncRosterClassHashes` (`roster_updates.go:24`) | `serverApi.syncRosterClassHashes`; `lib/rosterPrintUpdates.ts` | no | **replaced** | same path; body `{classes[{classId, hashVersion, hash, details}]}` computed in the browser; no roster rows or names (changes: body) | B1 |
| R099 | `PUT /api/schematics/{sessionId}` | `API.UpsertSchematic` (`schematic_store.go:74`) | `serverApi.upsertSchematic`; `Schematic/hooks/useSchematicSchedule.ts` | no | **retained** | - (changes: revision check added) | B2 |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R003 | `roster_enrolment_level_edits` | `classId`, `enrolmentId` | 204 | cookie; supervisor tools; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRosterStudentDeleteUnreadable403` |
| R020 | `roster_class_level_edits`, `roster_enrolment_level_edits` | `sessionId` | `{classes[{classId, level}], enrolments[{classId, enrolmentId, level}]}` | cookie; account that can open each class (rows filtered) | `TestRosterEditsKeyedByEnrolmentId` |
| R021 | `schematics` | `sessionIds[]` (max 100) | `{schematics[]}` (only readable ones) | cookie; per-row policy | `TestGetSchematicsFiltersUnreadable` |
| R022 | `schematics` | none | `{data, revision}`; instructors referenced by id | cookie; responsible supervisor, overseeing programmer, linked instructors (read) | `TestGetSchematicLinkedInstructorReadOnly` |
| R032 | `print_updates`, `print_baselines` | none | `{updates[{classId, code, revision, changedAt}]}` | cookie; account that can open the class | `TestPrintUpdatesOpenClassOnly` |
| R078 | `roster_class_level_edits`, `roster_enrolment_level_edits` | `classId`, `level` | 204 | cookie; supervisor tools; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRosterClassLevelClearsEnrolmentEdits` |
| R079 | `roster_class_level_edits` (`set_class_level`) | `classId`, `level` | 204 | cookie; supervisor tools of the session (instructors refused); null JSON body 400; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRosterLevelEditSupervisorOnly`, `TestRosterEditNullBody400` |
| R080 | `roster_enrolment_level_edits` (`set_enrolment_level`) | `classId`, `enrolmentId`, `level` | 204 | cookie; supervisor tools of the session; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRosterStudentEditNoNameHash`, SQL `t04_enrolment_edit_requires_enrolment` |
| R081 | none (generation only) | `classes[{code,label,location,start,end,capacity,registered}]` | workbook or ZIP as today | cookie; account with an active programmer role or designated supervisor; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestSchematicMakerJSONBodyCap`, `TestSchematicMakerNoTempFiles`, `TestSchematicMakerRequiresAccount` |
| R087 | `print_updates` (`resolve_print_updates`) | `updates[{classId, revision}]` | 204; confirming revision 2 leaves revision 3 queued | cookie; supervisor tools of the session; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | SQL `t04_print_resolve_keeps_newer_revision` |
| R091 | `print_baselines`, `print_updates` (`sync_print_baselines`) | `classes[{classId, hashVersion, hash, details{code,level,weekday,start_time,end_time,capacity,registered,waitlist}}]` | 204 | cookie; supervisor tools of the session (responsible or covering supervisor); unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRosterHashesNoNamesAccepted`, SQL `t04_print_baseline_first_import`, `t04_print_details_allow_list` |
| R099 | `schematics` (`save_schematic`) | `data`, `expected_revision` (new, required) | `{data, revision}`; 409 on stale revision | cookie; responsible supervisor or overseeing programmer; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestUpsertSchematicStaleRevision409`, SQL `t03_schematic_rejects_names` |

### 3.8 Family `results` (16 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R007 | `DELETE /api/sessions/{sessionId}/result-grants/{grantId}` | `API.ResultsAdmin` (`results_sync.go:101`) | `revokeResultGrant`; `Results.component.tsx` | no | **retained** | - (changes: unknown grant reply (WL:155)) | D1 |
| R012 | `GET /api/device-results` | `API.Results` (`results_sync.go:149`) | none on the website | yes: `rec-tablet src/workflows/swimming/repository/sync_read.go:48` | **retained** | - | D1 |
| R028 | `GET /api/sessions/{sessionId}/device-lesson-plans` | `API.DeviceLessonPlans` (`instructor.go:201`) | `serverApi.fetchDeviceLessonPlans`; `DeviceExport/services/loadExportPlans.ts` | no | **retained** | - | D1 |
| R033 | `GET /api/sessions/{sessionId}/result-classes` | `API.ResultsAdmin` (`results_sync.go:101`) | `fetchResultClasses`; `DeviceExport/services/resultRegistry.ts` | no | **retained** | - | D1 |
| R034 | `GET /api/sessions/{sessionId}/result-grants` | `API.ResultsAdmin` (`results_sync.go:101`) | `fetchResultGrants`; `Results.component.tsx` | no | **retained** | - | D1 |
| R035 | `GET /api/sessions/{sessionId}/result-identities` | `API.ResultsRegistry` (`results_sync.go:89`) | `lib/resultsApi.ts fetchResultRegistry`; `Results.component.tsx`, `DeviceExport/services/resultRegistry.ts` | no | **retained** | - | C1 |
| R036 | `GET /api/sessions/{sessionId}/results` | `API.Results` (`results_sync.go:149`) | `fetchResults`; `Results.component.tsx` | no | **retained** | - | C1 |
| R059 | `POST /api/device-results/upload` | `API.Results` (`results_sync.go:149`) | none on the website | yes: `rec-tablet src/workflows/swimming/repository/sync.go:358` | **retained** | - | D1 |
| R060 | `POST /api/device-shares` | `API.CreateDeviceShare` (`device_shares.go:30`) | `serverApi.createDeviceShare`; `DeviceExport/ExportSession/ExportSession.logic.ts` | no | **replaced** | by `POST /api/handoffs` with `kind: device_package` (N-40) then `PUT /api/handoffs/{id}/content`; package is encrypted, 15-minute single-use, bound to the named instructor (changes: unauthenticated registry replaced) | D1 |
| R061 | `POST /api/device-shares/redeem` | `API.RedeemDeviceShare` (`device_shares.go:116`) | none on the website | yes: `rec-tablet src/workflows/swimming/transfer/share.go:79` | **retained** | - (changes: code consumed on use (WL:153)) | D1 |
| R062 | `POST /api/device-shares/{id}/close` | `API.CloseDeviceShare` (`device_shares.go:103`) | `serverApi.closeDeviceShare`; `ExportSession.logic.ts` | no | **replaced** | by `POST /api/handoffs/{id}/cancel` (N-43) (changes: host token replaced by session auth) | D1 |
| R063 | `POST /api/device-shares/{id}/heartbeat` | `API.HeartbeatDeviceShare` (`device_shares.go:89`) | `serverApi.heartbeatDeviceShare`; `ExportSession.logic.ts` | no | **retired** | the room/heartbeat model is gone; the exporter polls `GET /api/handoffs/{id}` (N-44) for claimed/expired state | D1 |
| R088 | `POST /api/sessions/{sessionId}/result-identities/reconcile` | `API.ResultsRegistry` (`results_sync.go:89`) | `reconcileResultIdentity`; `Results.component.tsx` | no | **retained** | - | C1 |
| R089 | `POST /api/sessions/{sessionId}/results` | `API.Results` (`results_sync.go:149`) | `submitResult`, `submitResults`; `Results.component.tsx` | no | **retained** | - | C1 |
| R090 | `POST /api/sessions/{sessionId}/results/conflicts/{conflictId}/resolve` | `API.ResultsAdmin` (`results_sync.go:101`) | `resolveResultConflict`; `Results.component.tsx` | no | **retained** | - (changes: choice validated (WL:155)) | C1 |
| R100 | `PUT /api/sessions/{sessionId}/result-identities` | `API.ResultsRegistry` (`results_sync.go:89`) | `putResultRegistry`; `Results.component.tsx`, `resultRegistry.ts` | no | **retained** | - | C1 |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R007 | `result_admin('revoke')`, `result_grants.revoked_at` | none | 204; unknown grant 404 (not 204) | cookie; supervisor tools; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestRevokeUnknownGrant404`, SQL `t05_revoked_grant_refused` |
| R012 | `result_snapshot(p_token)`, `check_result_grant` | read bearer token | snapshot JSON unchanged; outcome records, conflicts, history withheld | device token (64 hex); valid only while grant unexpired, unrevoked, creator and instructor authority current and coverage not ended | `TestDeviceResultsGrantRevokedByUnlink`, SQL `t05_grant_dies_on_reassignment`, `t05_outcomes_never_in_device_snapshot` |
| R028 | `lesson_plans`, `classes` | none | `{plans[]}` | cookie; supervisor tools of the session | `TestDeviceLessonPlansSupervisorOnly` |
| R033 | `result_admin('classes')`, `classes` | none | `{classes[{id, code, instructorId}]}` | cookie; supervisor tools | `TestResultClassesSupervisorOnly` |
| R034 | `result_admin('grants')`, `result_grants` | none | `{grants[{id, instructorId, expiresAt, revoked}]}` (no hashes) | cookie; supervisor tools | `TestResultGrantsListNoHashes` |
| R035 | `result_datasets`, `result_courses`, `result_enrollments`, `enrolments` | none | registry JSON unchanged (`enrollmentId` spelling) | cookie; supervisor tools of the session | `TestResultRegistryGetSupervisorOnly`, SQL `t05_registry_roundtrip` |
| R036 | `result_snapshot` | `classId?` | snapshot JSON unchanged | cookie; OPEN(class) or supervisor tools; a late response after account or program switch is rejected client-side | `TestResultsGetByOpenClass`, SQL `t05_snapshot_filters_by_open_class` |
| R059 | `result_apply(p_token)` | `{schemaVersion:1, operations[]}` unchanged | `{receipts[]}` unchanged | device token; coverage ended refuses; an old (pre-cutover) grant never validates | `TestDeviceUploadOldGrantRejected`, SQL `t05_new_system_zero_old_grants`, `t05_upload_after_coverage_end_refused` |
| R060 | `handoffs`, `handoff_classes`, `handoff_keys`, `handoff_content`, `result_grants` (via `result_mint`) | `sessionId`, `classIds[]`, `recipientAccountId`, ciphertext, key | `{handoffId, expiresAt, code}` | cookie; supervisor tools of the session; recipient holds the named instructor's current link; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestPrepareDevicePackageHandoff`, SQL `t06_prepare_requires_both_authorities` |
| R061 | `claim_handoff`, `read_handoff_content`, `result_mint` | `{code}` unchanged (tablet pinned at `a202064`); code format unverified (U15) | package JSON unchanged plus grant tokens | code plus claim secret; single use; within 15 minutes; sender and recipient authority rechecked; second redeem 404/410; revoked/expired refused | `TestRedeemOnce`, `TestRedeemTwoConcurrentOneSucceeds`, SQL `t06_two_claims_minute_14`, `t06_claim_at_exactly_15_00_fails` |
| R062 | `handoffs` (`cancel_handoff`) | none | 204 | cookie; sender or recipient; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestCancelHandoffSerialisedWithClaim`, SQL `t06_cancel_vs_claim_race` |
| R063 | none | - | - | - | `TestDeviceHeartbeatRouteRetired` |
| R088 | `result_registry(p_reconcile)` | `courseId, swimmerId, enrollmentId, matchKey` | registry JSON | cookie; supervisor tools; ambiguous matches reviewed; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestReconcileAmbiguousRequiresReview` |
| R089 | `result_apply`, `result_operations`, `result_records`, `result_history`, `result_conflicts` | `{schemaVersion:1, operations[1..200]}` unchanged | `{receipts[]}` unchanged; retry of an accepted operation id returns the stored receipt | cookie; OPEN(class) (instructors, substitutes in window) or supervisor tools; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestResultsPostRetryAppliesOnce`, SQL `t05_apply_retry_once`, `t05_coverage_ended_refuses` |
| R090 | `result_admin('resolve')`, `result_conflicts` | `choice` in (`current`,`incoming`) validated, `expectedRevision` | `{resolved:true}`; invalid choice 400 | cookie; supervisor tools; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestResolveConflictInvalidChoice400`, SQL `t05_resolve_stale_refused` |
| R100 | `result_registry` (`enrolments`, `enrolment_aliases`, `result_*`) | registry JSON unchanged | registry JSON unchanged | cookie; supervisor tools; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestResultRegistryPutStableIdsAcrossReimport`, SQL `t05_registry_reorder_stable` |

### 3.9 Family `planner` (13 pairs)

**Table A**

| R | Method and path | Handler | FE callers | Tablet | Disposition | Replacement or change | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R017 | `GET /api/planner-shares/{code}` | `API.GetPlannerShare` (`planner_shares.go:119`) | `serverApi.*PlannerShare*`; `SessionPlanning/hooks/usePlannerShareSession.ts`, `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields | B2 |
| R064 | `POST /api/planner-shares` | `API.CreatePlannerShare` (`planner_shares.go:78`) | `serverApi.*PlannerShare*`; `SessionPlanning/hooks/usePlannerShareSession.ts`, `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields (changes: auth, ids, shareUrl) | B2 |
| R065 | `POST /api/planner-shares/{code}/call-record` | `API.UpdatePlannerShareCallRecord` (`planner_shares.go:251`) | `serverApi.updatePlannerShareCallRecord`; `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields (changes: version check, opaque ids) | B2 |
| R066 | `POST /api/planner-shares/{code}/class-lanes` | `API.UpdatePlannerShareClassLanes` (`planner_shares.go:188`) | `serverApi.updatePlannerShareClassLanes`; `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields (changes: version check, opaque ids) | B2 |
| R067 | `POST /api/planner-shares/{code}/class-metadata` | `API.UpdatePlannerShareClassMetadata` (`planner_shares.go:228`) | `serverApi.updatePlannerShareClassMetadata`; `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields (changes: version check, opaque ids) | B2 |
| R068 | `POST /api/planner-shares/{code}/class-move` | `API.UpdatePlannerShareClassMove` (`planner_shares.go:203`) | `serverApi.updatePlannerShareClassMove`; `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields (changes: version check, opaque ids) | B2 |
| R069 | `POST /api/planner-shares/{code}/class-status` | `API.UpdatePlannerShareClassStatus` (`planner_shares.go:173`) | `serverApi.updatePlannerShareClassStatus`; `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields (changes: version check, opaque ids) | B2 |
| R070 | `POST /api/planner-shares/{code}/close` | `API.ClosePlannerShare` (`planner_shares.go:159`) | `serverApi.*PlannerShare*`; `SessionPlanning/hooks/usePlannerShareSession.ts`, `SessionPlanning.logic.ts` | no | **retained** | - | B2 |
| R071 | `POST /api/planner-shares/{code}/details` | `API.UpdatePlannerShareDetails` (`planner_shares.go:266`) | `serverApi.updatePlannerShareDetails`; `SessionPlanning.logic.ts`, `usePlannerShareSession.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields (changes: version check, opaque ids) | B2 |
| R072 | `POST /api/planner-shares/{code}/heartbeat` | `API.HeartbeatPlannerShare` (`planner_shares.go:130`) | `serverApi.heartbeatPlannerShare` (no live caller) | no | **retained** | - | B2 |
| R073 | `POST /api/planner-shares/{code}/join` | `API.JoinPlannerShare` (`planner_shares.go:102`) | `serverApi.*PlannerShare*`; `SessionPlanning/hooks/usePlannerShareSession.ts`, `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields | B2 |
| R074 | `POST /api/planner-shares/{code}/leave` | `API.LeavePlannerShare` (`planner_shares.go:145`) | `serverApi.*PlannerShare*`; `SessionPlanning/hooks/usePlannerShareSession.ts`, `SessionPlanning.logic.ts` | no | **retained** | - | B2 |
| R075 | `POST /api/planner-shares/{code}/save-state` | `API.ApplyPlannerShareSaveState` (`planner_shares.go:288`) | `serverApi.applyPlannerShareSaveState`; `SessionPlanning.logic.ts` | no | **replaced** | same path; contract v2: sign-in required, explicit plan access, opaque participant ids (no names or phones), `version` on every mutation, partial bodies never clear fields (changes: version check, opaque ids) | B2 |

**Table B**

| R | New-schema objects | Permitted request fields | Response fields | Authorization | New expected tests |
| --- | --- | --- | --- | --- | --- |
| R017 | none | `participantId`, `sinceVersion` | `{version, dataset}`; stale or out-of-order poll ignored client-side by version | participant of the share (signed in) | `TestPlannerPollVersioned` |
| R064 | none (process memory, 24 h) | `dataset` with opaque ids, `displayName` | `{code, participantId, version, dataset}` | cookie required; creation limit per account; `shareUrl` built from the configured origin; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestPlannerCreateRequiresSignIn`, `TestPlannerParticipantIdsOpaque` |
| R065 | none | `participantId`, `version`, change fields (allow-list per route) | `{version}`; 409 on stale version | participant; contact work (`call-record`) needs the separate contact permission | `TestPlannerCallRecordStaleVersion409` |
| R066 | none | `participantId`, `version`, change fields (allow-list per route) | `{version}`; 409 on stale version | participant; explicit plan access | `TestPlannerClassLanesStaleVersion409` |
| R067 | none | `participantId`, `version`, change fields (allow-list per route) | `{version}`; 409 on stale version | participant; explicit plan access | `TestPlannerClassMetadataStaleVersion409` |
| R068 | none | `participantId`, `version`, change fields (allow-list per route) | `{version}`; 409 on stale version | participant; explicit plan access | `TestPlannerClassMoveStaleVersion409` |
| R069 | none | `participantId`, `version`, change fields (allow-list per route) | `{version}`; 409 on stale version | participant; explicit plan access | `TestPlannerClassStatusStaleVersion409` |
| R070 | none | `participantId` | `{ok}` | creator | `TestPlannerCloseCreatorOnly` |
| R071 | none | `participantId`, `version`, change fields (allow-list per route) | `{version}`; 409 on stale version | participant; explicit plan access | `TestPlannerDetailsStaleVersion409` |
| R072 | none | `participantId` | `{ok}` | participant; trimmed ids never panic | `TestPlannerPaddedParticipantId400` |
| R073 | none | `displayName` | `{participantId, version, dataset}` | cookie required; explicit access granted by the creator; guess rate limit; unsafe cookie-authenticated methods reject an untrusted `Origin` with 403 | `TestPlannerJoinRequiresSignInAndAccess`, `TestPlannerJoinGuessLimit` |
| R074 | none | `participantId` | `{ok}` | participant | `TestPlannerLeaveOnlyOwnId` |
| R075 | none | `participantId`, `version`, change fields (allow-list per route) | `{version}`; 409 on stale version | participant; explicit plan access | `TestPlannerSaveStateStaleVersion409` |

Notes on the table:

1. "Permitted request fields" is an allow-list: any other key in the body is ignored or refused (no mass assignment). This replaces the pass-through of client bodies in the teams, sessions, session-shares and request-assignment handlers (WL:144).
2. Every new test name is unique. `Test...` names are Go (contract or handler tests); `SQL t0N_...` names are tests under `backend/tests/schema/` in the numbered files of the owning block (`t01` M5-1, `t03` M5-3, `t04` M5-4, `t05` M5-5, `t06` M5-6); `*.test` names are frontend Vitest files.
3. "Callers" were found by searching `frontend/src` for each `serverApi.ts` function, `lib/authClient.ts`, `lib/resultsApi.ts`, `lib/customRostersApi.ts` and `lib/rosterEditsApi.ts`. Three functions in `serverApi.ts` have no live caller outside tests: `heartbeatPlannerShare`, `fetchInstructorAssignments`, `linkInstructorAssignment`.
4. For the same forbidden operation, the tests must be written three times (UI, direct API call, database policy), as the handoff requires (H:148).

## 4. Frozen defects: disposition, milestone, proving test

### 4.1 The 214 registered entries in `backend/tests/contract/testdata/frozen-defects.json`

208 are goldens, 6 are named tests. Five categories:

| Category | Count | What is frozen | Disposition | Milestone | Test that proves the new behaviour |
| --- | --- | --- | --- | --- | --- |
| `internal-address-leak` | 77 | Body names the upstream address (`http://127.0.0.1:port/rest/v1/...`) | **fix** | M4 (the port must not reproduce); every new route is tested to leak nothing | per-family leak controls; new `TestNoUpstreamAddressInAnyErrorBody` run over all 100 pairs plus N-routes |
| `stdlib-text` | 106 | Body is Go library error text (`EOF`, `invalid character ...`) | **fix** | M4 defines replacement text; changed per route when M6 touches it, each time with a register row | `TestErrorBodiesAreStableText` (no library text), register rows |
| `transport-retry` | 23 | Go client retries a dropped GET, so upstream sees it twice | **keep (retry policy for idempotent reads is an M4 decision; not changed by M5/M6)** | M4 | existing frozen goldens; no new test |
| `panic-drops-connection` | 5 | A malformed or padded value panics and the connection closes without a response | **fix** | M4 for the five named tests; new RPC-backed routes M5-9/M6 are born without it | `TestImportsClassesNullRowAbortsConnection`, `TestPlannerPaddedParticipantIDDropsConnection`, `TestRostersJSONNullBodyAbortsConnection`, `TestSessionsNullBodyAbortsConnection`, `TestTeamsCreateJSONNullBodyAbortsConnection` inverted to 400 |
| `temp-file-leak` | 3 | Multipart upload over 32 MiB spills to the temp directory and is never removed | **fix** | M6 B2 (JSON body, no multipart); interim cleanup in M4 | `TestRostersSchematicMakerSpillsToDisk` inverted: no file left; `TestSchematicMakerJSONBodyCap` |
| total | 214 | | | | |

Fix means the Go port or the new route must not reproduce the behaviour and the contract suite then lists the golden as an intended difference (section 5). Keep means the behaviour is accepted and stays pinned.

### 4.2 The behaviours frozen in the work log (WL:125-162, 189-196, 123)

Scope decisions applied: sign-up enumeration (FD-01), outage-to-401 mapping (FD-01) and recovery counters (FD-03) stay as documented outstanding risks (Q7). Defects that are inherent to the new data model are fixed in that model (FD-08, 16, 18, 23, 25, 31 and others marked "inherent").

| ID | Frozen behaviour | Source | Disposition | Milestone | Test that will prove it |
| --- | --- | --- | --- | --- | --- |
| FD-01 | Sign-in maps every provider failure (outage included) to 401; sign-up maps every failure to 400 and says "User already registered" (account enumeration) | WL:129 | keep (outstanding risk, owner scope Q7) | - | existing goldens `signin_*_outage_is_401`, `signup_*`; listed in the final report as risk |
| FD-02 | Wrong verbs return 404 through the static fallback, not 405 | WL:130 | keep | M4 reproduces | existing route probe goldens |
| FD-03 | Recovery status has no rate limit; verify spends the link before the grant is registered; limiter windows untestable without a clock | WL:131 | keep (outstanding risk, Q7); injectable clock only if cheap while touching session code | M5-9 optional | `TestRecoveryLimiterInjectedClock` (optional) |
| FD-04 | Decoder error text reaches the client on sign-in | WL:132 | fix | M4 (port), new routes by design | category `stdlib-text` tests (below) |
| FD-05 | `/requests` and `/full-timer-tools` gated by account type; any `/instructor` path gets the instructor shell; `/reset-password/` with slash renders in the main shell | WL:133 | fix (capability gate); shell quirks fixed or accepted in M3 | M6 A1 (gate), M3 (shell) | `routes.capabilityGate.test`: programmer allowed, new Instructor refused |
| FD-06 | Unknown `?session=` clears a valid remembered instructor session | WL:134 | fix | M3 | `InstructorSessionContext.unknownSessionKeepsRemembered.test` |
| FD-07 | Planner polling: no version or order check, any poll failure removes the participant, polls overlap | WL:135 | fix | M6 B2 (with F5) | `usePlannerShareSession.stalePollIgnored.test`, `...transientFailureKeepsParticipant.test` |
| FD-08 | Planner participant IDs built from class key, name and phone | WL:136 | fix (inherent: opaque IDs) | M6 B2 | `TestPlannerParticipantIdsOpaque` plus browser marker sweep |
| FD-09 | Planner merge does not recalculate booked counts and never removes withdrawn participants | WL:137 | fix | M6 B2 | `sessionPlanner.mergeRecalculatesBooked.test` |
| FD-10 | Planner shares need no account, six-character code, no guess limit, no creation limit, `shareUrl` echoes an unvalidated Origin | WL:138 | fix (sign-in, explicit access, limits, configured origin) | M6 B2 | `TestPlannerJoinRequiresSignInAndAccess`, `TestPlannerJoinGuessLimit`, `TestPlannerShareUrlUsesConfiguredOrigin` |
| FD-11 | A padded participant ID makes eight planner routes panic after the write | WL:139 | fix | M4 (test), kept by new routes | `TestPlannerPaddedParticipantId400` |
| FD-12 | Planner mutations have no version check; missing fields clear stored values | WL:140 | fix | M6 B2 | `TestPlanner*StaleVersion409` |
| FD-13 | JSON `null` body panics teams, sessions, session PATCH, session-shares | WL:141 | fix | M4 (tests), new RPC-backed routes M5-9/A2a | category `panic-drops-connection` tests below |
| FD-14 | On data routes client-creation failures (outage included) are 401; upstream errors become 400 with upstream text; decoder text and loopback addresses appear | WL:142 | fix | M4 defines replacement text; M6 per family when routes change | categories `stdlib-text`, `internal-address-leak` |
| FD-15 | Internal refresh on data routes sets no browser cookies | WL:143 | keep (documented) | - | existing goldens |
| FD-16 | Team and session create/update and session shares forward the client body almost unchanged; session create uses the service key | WL:144 | fix (inherent: RPC allow-lists, caller-bound inserts) | M5-9 (teams), M6 A2a (sessions) | `TestCreateTeamAllowListOnly`, `TestCreateSessionAllowListOnly`, SQL `t03_create_session_rejects_unknown_keys` |
| FD-17 | `GET /api/teams/{id}/sessions` forwards the client's `select` parameter to PostgREST | WL:145 | fix | M6 A2a | `TestTeamSessionsSelectParamIgnored` |
| FD-18 | Any team owner can list up to 25 part-time users' names and emails; linkable profiles behaves the same | WL:146 | fix (inherent) | M5-1 (`lookup_account`), M5-9/A1, A2a | SQL `t01_lookup_account_no_listing`, `TestLookupAccountEmptyTermRefused` |
| FD-19 | Deletes that remove nothing return 204; team update by a non-owner returns 200 with an empty list | WL:147 | fix | M5-9 (teams), M6 A2a (sessions) | `TestRemoveTeamMemberNonOwner403`, `TestUpdateTeamNonOwner403`, `TestDeleteSessionOtherAccount403` |
| FD-20 | Session PATCH with a partial body overwrites `location`/`source_locations`; current-session returns mode `none` for a visible but unshared session; share date is Toronto-local | WL:148 | fix (partial update, 404, share model retired) | M6 A2a, A2b | `TestUpdateSessionPartialBodyKeepsLocation`, `TestCurrentSessionNoAccess404`, SQL `t03_window_midnight_and_dst` |
| FD-21 | Notes and reports pass upstream 401/403; request assignments and report cards turn every error into 400; part-time callers can list request assignments | WL:149 | fix | M6 B1 (scope), M4 (error mapping) | `TestRequestAssignmentsScopedByProgramAndCentre`, SQL `t03_request_assignments_new_instructor_denied` |
| FD-22 | A dropped upstream connection returns the Go transport error including the upstream address and query; idempotent reads retried once | WL:150 | fix leak; keep retry | M4 | categories `internal-address-leak`, `transport-retry` |
| FD-23 | Report card sync clears then inserts without a transaction; whitespace team ID clears one scope and inserts into another | WL:151 | fix (inherent) | M6 C1 | SQL `t04_counts_replace_is_atomic`, `TestReplaceCountsAtomic` |
| FD-24 | No free-text length limit on notes, reports, assignments; bodies over 1 MiB forwarded | WL:152 | fix (domains and JSON size bounds; request cap) | M5-1/3/4 (schema), M4 (body cap) | SQL `t04_note_text_2000_bound`, `TestBodyOver1MiBRefused` |
| FD-25 | Device share redeem, heartbeat, close need no account; code not consumed by redemption; returns swimmer names | WL:153 | fix (inherent: handoff) | M5-6 (schema), M6 B1/D1 | SQL `t06_two_claims_minute_14`, `TestRedeemOnce` |
| FD-26 | Device result routes accept any 64-character bearer; missing config returns 401; binding failures return 403 (outage included) | WL:154 | fix status mapping; grant check is stricter by design | M4 (mapping), M5-5/D1 | SQL `t05_grant_dies_on_reassignment`, `TestDeviceResultsUnknownBearerRefused` |
| FD-27 | Results conflict choice not validated by the handler; grant revoke returns 204 for unknown grant; receipts key order differs from the contract document | WL:155 | fix choice and revoke; keep receipt key order (correct the document instead) | M6 C1, D1 | `TestResolveConflictInvalidChoice400`, `TestRevokeUnknownGrant404` |
| FD-28 | Contract suite limits (results family spends about 54 of 200 global redeems per run; idle expiry and global limit uncovered) | WL:156 | out of scope (test infrastructure) | M7 note | - |
| FD-29 | `POST /api/schematic-maker` public, no total cap, temp file left per upload over 32 MiB | WL:157 | fix (JSON body, cap, account required) | M6 B2 | `TestSchematicMakerNoTempFiles`, `TestSchematicMakerRequiresAccount` |
| FD-30 | JSON `null` also panics roster edits level and student; unreadable-session roster delete/class clear is a silent 204; class/level/student map the same refusal to 403/400/400 | WL:158 | fix | M4 (null), M6 B1 (uniform refusal) | `TestRosterEditNullBody400`, `TestRosterStudentDeleteUnreadable403` |
| FD-31 | Roster edits store an unsalted SHA-256 of the student name computed in the browser | WL:159 | fix (inherent: enrolment IDs) | M5-4, M6 B1 | SQL `t04_enrolment_edit_requires_enrolment`, `TestRosterStudentEditNoNameHash` |
| FD-32 | Schematic save has no version check and rounds large numbers; maker reads `PercentFilled` while real exports use `PercentageFilled` (unconfirmed) | WL:160 | fix revision check; rounding and field name stay out of scope (unconfirmed) | M6 B2 | `TestUpsertSchematicStaleRevision409` |
| FD-33 | Print quirks (retry reuses first options, window closing, unknown template name prints Splash Fitness, cache failure, leaks) | WL:161 | out of scope for this document | M3 (each with its test) | see M3 tasks |
| FD-34 | Disposable-database suite quirks (void RPC shape, refusal codes, `ilike` wildcards, `can_edit_session` by role, cascades, identity guard) | WL:162 | fix by replacement (new predicates, exact-match lookup, new guards) | M5-1, M5-3 | SQL `t01_*`, `t03_*` suites |
| FD-35 | Both import routes are guest-usable and return names and phones; `analyzeCSV` parses before the sign-in check; `DELETE /api/custom-rosters/resolve` hits the delete handler | WL:191 | fix (routes retired; delete guarded) | M6 B1 | `TestAnalyzeCSVRouteRetired`, `TestDeleteCustomRosterResolveId404` |
| FD-36 | `GET /api/instructor/sessions/{id}/classes` panics on a null class row | WL:192 | fix | M4 | `TestImportsClassesNullRowAbortsConnection` becomes a 400/empty test |
| FD-37 | Lesson plan autosave 100 ms after the last edit; unmount inside the window drops the edit | WL:193 | fix | M6 C2 (or M3) | `LessonEditor.flushOnUnmount.test` |
| FD-38 | Retried results write after a lost answer is a new operation at base revision 0; class re-read can hide a later tap; results load all-or-nothing; 403 on refresh leaves stale data | WL:194 | fix | M6 C1 | `resultsApi.retryKeepsOperationId.test`, SQL `t05_apply_retry_once` |
| FD-39 | Slow custom roster load overwrites a newer saved list; swimmer name with no letters or digits shows saved but sends nothing; class level change overwrites a confirmed swimmer edit in cache | WL:195 | fix | M6 B1/C1 | `customRosters.staleLoadIgnored.test` |
| FD-40 | Switching accounts leaves the previous account's names in browser storage under its own scoped key | WL:196 | fix (schema epoch, clearing at sign-out/switch) | M5-10, M6 B1 | `privateWorkspace.accountSwitchIsolation.test` |
| FD-41 | Removal of `instructor-session:<userId>` on sign-out/reset not pinned | WL:123 | fix (add the test) | M5-9 / M3 | `authClient.signOutClearsInstructorSession.test` |

Counts for 4.2: 41 rows. fix 35, keep 4, out of scope 2.

## 5. Intended-difference register (Q12)

Every Go behaviour change that alters a golden under `backend/tests/contract/testdata/golden/` lands with a row here, in the same reviewed commit as the golden change. No golden is edited without a row. Mutation controls are never weakened to make a change pass. Workers append rows; the coordinator merges them one at a time.

| ID | Route (method and path) | Old golden (path under `testdata/golden/`) | New golden (path under `testdata/golden/`) | Decision ID | Commit |
| --- | --- | --- | --- | --- | --- |
| (no rows yet) | | | | | |

Rules: ID is `ID-nnn` in order of insertion; "Old golden" is the file that existed at the milestone start; "New golden" is the replacement (or "removed" for a retired pair); "Decision ID" is a D1 to D34 identifier or a Q number from the breakdown; "Commit" is the short hash of the commit that changes both. Expected rows (from this document) are those marked "changes" in Table A and every `replaced` or `retired` pair: 0 rows exist now, roughly 44 pairs will need at least one row.

## 6. New endpoints and procedures with no predecessor

Names are stable; field lists are the contract; prose and error text are open. All require a signed-in cookie account unless stated, and all unsafe methods carry the origin check. Procedure names refer to schema-contract section 8.3.

| ID | Method and path or procedure | Request | Response | Authorization | Tables and RPC | Decisions | Task | Expected test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| N-01 | `POST /api/admin/staff` | `staff_ref`, `display_name`, `employment_status` | `{staff}` | ADMIN only | `staff` (`admin_upsert_staff`) | D3, D11 | M5-9 / A1 | `TestAdminUpsertStaffAdminOnly` |
| N-02 | `POST /api/admin/staff/{staffId}/link` | `account_id` | `{link}` | ADMIN; account confirmed and usable; neither side already linked | `staff_identity_links` (`admin_link_staff_account`) | D11 | M5-9 / A1 | `TestAdminLinkRefusesUnconfirmed`, SQL `t01_link_requires_confirmed_account` |
| N-03 | `POST /api/admin/staff-links/{linkId}/retire` | `reason` | 204 | ADMIN | `staff_identity_links` (`admin_retire_staff_link`) | D11 | M5-9 / A1 | SQL `t01_retire_link_keeps_duty_history` |
| N-04 | `GET /api/admin/staff-link-holds` | `status?` | `{holds[{id, reason, createdAt}]}` (no names) | ADMIN | `staff_identity_link_holds` | D11 | M5-9 / A1 | SQL `t01_hold_never_authorizes` |
| N-05 | `POST /api/admin/staff-link-holds/{holdId}/resolve` | `outcome` | 204 | ADMIN | `staff_identity_link_holds` | D11 | M5-9 / A1 | `TestResolveHoldAdminOnly` |
| N-06 | `GET /api/accounts/lookup` | `email`, `purpose` (`team_invite` or `session_link`), `context` (team or session id) | `{account{id, display_name}}` or 404 | purpose `team_invite`: Team owner; `session_link`: responsible supervisor or overseeing programmer; exact email; target confirmed | `profiles` (`lookup_account`) | D21 | M5-9 / A1, A2a | `TestLookupAccountExactMatchOnly` |
| N-07 | `GET /api/staff/search` | `programId`, `term` (3+ chars), `limit<=25` | `{staff[{id, display_name}]}` | programmer with an active scope in the program | `staff` (`search_part_time_staff`) | D3 | M5-9 / A1 | `TestStaffSearchMinTermAndLimit`, SQL `t01_new_instructor_cannot_search_directory` |
| N-08 | `POST /api/admin/appointments/programmers` | `staff_id`, `program_id` | `{staffRole}` | ADMIN; target full-time; not self | `staff_roles` (`appoint_programmer`), `audit_events` | D13 | M5-9 / A1 | SQL `t01_appoint_programmer_matrix` |
| N-09 | `POST /api/admin/appointments/programmers/{id}/end` | `reason` | 204 | ADMIN | `staff_roles` (`end_staff_role`) | D13, D22 | M5-9 / A1 | SQL `t01_former_programmer_loses_oversight` |
| N-10 | `POST /api/admin/management-scopes` | `staff_role_id`, exactly one of `centre_id`, `family_id`, `effective_to?` | `{scope}` | ADMIN (U3) | `management_scopes` (`add_management_scope`) | D3 | M5-9 / A1 | SQL `t01_scope_swimming_cedar_denies_camps_cedar` |
| N-11 | `GET /api/sessions/match` | `programId`, `centreId`, `season`, `year` | `{sessions[{id, weekday, start_time, end_time, classes[{id, code, start_time, end_time, instructorId}]}]}` | caller must be responsible supervisor or overseeing programmer for each returned session | `sessions`, `classes`, `session_instructors` | D7 | B1 | `TestSessionsMatchPermittedOnly`, browser marker sweep |
| N-12 | `POST /api/admin/management-scopes/{id}/end` | `reason` | 204 | ADMIN | `management_scopes` (`end_management_scope`) | D22 | M5-9 / A1 | SQL `t01_revoke_designation_after_scope_ended_denied` |
| N-13 | `POST /api/appointments/supervisors` | `staff_id`, `program_id`, `scope_id`, `part_time_confirmed` (must be true) | `{designation}` (idempotent retry returns the same row) | programmer with the active scope `scope_id` in the program; target part-time | `staff_roles`, `supervisor_designations`, `audit_events` (`designate_supervisor`) | D13, D15, D22 | M5-9 / A1 | SQL `t01_designate_supervisor_matrix` |
| N-14 | `POST /api/appointments/supervisors/{id}/revoke` | `reason` | 204 | `can_revoke_designation`: ADMIN, or the appointing programmer while the appointing scope is active | `staff_roles` (`revoke_designation`) | D22 | M5-9 / A1 | SQL `t01_revocation_matrix_d22` |
| N-15 | `GET /api/staff/{staffId}/regular-lists` | none | `{lists[{centreId?, familyId?, from, to}]}` | programmer whose scope covers the centre or family; the staff member (own) | `staff_regular_lists` | D3 | M5-9 / A1 | SQL `t01_regular_list_grants_no_shift_access` |
| N-16 | `PUT /api/staff/{staffId}/regular-lists` | `lists[{centreId\|familyId, effectiveTo?}]` | `{lists[]}` | programmer whose scope covers each place | `staff_regular_lists` | D3 | M5-9 / A1 | `TestRegularListsScopeChecked` |
| N-17 | `GET /api/appointments` | none | `{programmers[], supervisors[]}` ids and dates, no names beyond staff display name | ADMIN: all; programmer: supervisors designated by them or in their scopes | `staff_roles`, `management_scopes`, `supervisor_designations` | D13, D22 | M5-9 / A1 | `TestAppointmentsListScoped` |
| N-18 | `PUT /api/sessions/{sessionId}/instructors/{instructorId}/link` | `account_id` or null | `{instructor}` | responsible supervisor or overseeing programmer; target confirmed | `session_instructors` (`link_session_instructor`, `unlink_session_instructor`) | D21, D24, D27 | A2a | SQL `t03_direct_link_sees_only_linked_classes` |
| N-19 | `PUT /api/sessions/{sessionId}/instructors` | `roster[{id?, display_name, position}]`, `expected_revision` | `{instructors[]}` | responsible supervisor or overseeing programmer | `session_instructors` (`replace_session_instructors`) | D21 | A2a | `TestReplaceInstructorsKeepsLinks` |
| N-20 | `PUT /api/sessions/{sessionId}/classes` | `{classes[{code, level, pool_id?, instructor_id, start_time, end_time, active}], expected_revision}` | `{classes[], revision}` | responsible supervisor or overseeing programmer | `classes` (`replace_classes`) | D24 | A2a | SQL `t03_class_pool_must_belong_to_centre` |
| N-21 | `POST /api/sessions/{sessionId}/shifts` | `dates[]` | `{created}` | responsible supervisor or overseeing programmer | `shifts`, `meetings`, `duties` (`materialise_shifts`) | D15, D25 | A2b | SQL `t03_materialise_dst_boundaries` |
| N-22 | `POST /api/shifts/{shiftId}/cancel` | none | 204 | responsible supervisor or overseeing programmer | `shifts` (`cancel_shift`), coverage, handoffs | D26, D31 | A2b | SQL `t03_cancel_shift_ends_coverage`, `t06_cancelled_shift_blocks_claim` |
| N-23 | `GET /api/coverage/mine` | none | `{offers[], active[]}` | caller's own offers (arranger or substitute) | `coverage_requests`, `meetings` | D9, D25 | A2b | `TestCoverageMineWindowBoundaries` |
| N-24 | `POST /api/duties/{dutyId}/coverage` | `substitute_account_id`, `meeting_ids?`, `replaces_id?` | `{coverage}` | duty holder (arranger) before the shift starts; or manager (Q11) | `coverage_requests`, `coverage_meetings`, `coverage_events` (`offer_coverage`) | D9, D26, Q11 | A2b | SQL `t03_offer_requires_duty_holder` |
| N-25 | `POST /api/coverage/{id}/accept` | `expected_version` | `{coverage}` | the named substitute only | (`accept_coverage`) | D25 | A2b | SQL `t03_late_acceptance_start_equals_acceptance`, `t03_competing_replacements_one_wins` |
| N-26 | `POST /api/coverage/{id}/decline` | `expected_version` | 204 | the named substitute | (`decline_coverage`) | D25 | A2b | SQL `t03_declined_grants_nothing` |
| N-27 | `POST /api/coverage/{id}/cancel` | `expected_version` | 204 | arranger or substitute, only before the shift starts | (`cancel_coverage`) | D26 | A2b | SQL `t03_cancel_in_prep_window_closes_access`, `t03_cancel_after_start_refused` |
| N-28 | `POST /api/coverage/{id}/revoke` | `expected_version` | 204 | manager (responsible supervisor or overseeing programmer), any time | (`revoke_coverage`) | D26 | A2b | SQL `t03_manager_intervenes_at_start` |
| N-29 | `GET /api/coverage/history` | `programId`, `centreId?`, `familyId?`, `from`, `to` | `{history[]}` ids, roles, times, statuses, versions; no names, no roster | responsible supervisor of the session or overseeing programmer | `coverage_history` view | D9 | A2b | SQL `t03_history_scoping_cedar_north_camps_lake` |
| N-30 | `GET /api/vacancies` | `programId`, `from`, `to` | `{vacancies[]}` | overseeing programmer | (`list_vacancies`) | D22 | A2b | SQL `t03_revoked_designation_flags_vacancy` |
| N-31 | `POST /api/classes/{classId}/enrolments` | `match_keys[]` | `{enrolments[{match_key, enrolment_id}], review[]}` | supervisor tools of the session | `enrolments`, `enrolment_aliases` (`register_enrolments`) | D5, D7 | B1 | SQL `t04_enrolments_reorder_stable`, `t04_duplicate_key_review` |
| N-32 | `GET /api/sessions/{sessionId}/custom-rosters` | none | `{groups[{id, label, weekday, classIds[], enrolmentIds[], revision}]}` | supervisor tools; owner | `custom_roster_groups` and children | D7 | B1 | `TestListCustomRostersOwnerOnly` |
| N-33 | `PUT /api/sessions/{sessionId}/report-card-counts` | `expected_revision`, `counts[]` | `{revision}` | responsible supervisor or overseeing programmer | `report_card_counts` (`replace_report_card_counts`) | D11 | C1 | SQL `t04_counts_seven_plus_five_twelve` |
| N-34 | `GET /api/report-submissions` | `sessionId` | `{submissions[]}` with bound version fields | author, responsible supervisor, overseeing programmer | `report_submissions`, `report_template_versions` | D32 | B3 | SQL `t04_old_submission_keeps_v1` |
| N-35 | `POST /api/report-submissions` | `session_id`, `template_id`, `answers` | `{submission}` | account with session access; scope-matching template | `report_submissions` (`submit_report`) | D32 | B3 | SQL `t04_submission_scope_mismatch` |
| N-36 | `PATCH /api/report-submissions/{id}` | `answers`, `expected_revision` | `{submission}` | author | `report_submissions` | D32 | B3 | `TestUpdateSubmissionStaleRevision409` |
| N-37 | `DELETE /api/report-submissions/{id}` | none | 204 | author within 24 h (U9) | `report_submissions` | D32 | B3 | `TestDeleteSubmissionWithin24h` |
| N-38 | `GET /api/report-templates` | `programId`, `centreId?`, `familyId?` | `{templates[{id, title, scope, latestVersionNo}]}` | programmer with scope over the template's full scope; supervisors see published versions of templates in their session scope | `report_templates` | D32 | B3 | SQL `t04_camps_programmer_cannot_see_swimming_drafts` |
| N-39 | `POST /api/report-templates` | `program_id`, `centre_id` xor `family_id`, `title` | `{template}` | programmer managing the full scope (single-centre programmer cannot create family scope) | `report_templates`, `report_template_drafts` (`create_report_template`) | D32 | B3 | SQL `t04_single_centre_cannot_publish_family` |
| N-40 | `POST /api/handoffs` | `session_id`, `class_ids[]`, `recipient_account_id`, `field_scope` (`roster_names`), `kind?` | `{handoff_id, ref, expires_at}` (ref shown once; claim secret for `device_package`) | sender and recipient both pass `can_open`; instructors limited to assigned classes; no contacts or medical data | `handoffs`, `handoff_classes` (`prepare_handoff`), `handoff_events` | D8, D27, D31 | B1 | SQL `t06_prepare_requires_both_authorities` |
| N-41 | `PUT /api/handoffs/{id}/content` | `ciphertext`, `key` (opaque bytes) | 204 | sender; once; before expiry | `handoff_content`, `handoff_keys` (`store_handoff_content`, `store_handoff_key`) | D31, Q10 | B1 | SQL `t06_keys_and_content_separate_roles` |
| N-42 | `POST /api/handoffs/claim` | `ref`, `claim_secret?` | `{handoff_id, content_key, expires_at}` | named recipient (account), or claim secret for `device_package`; both authorities current; once | (`claim_handoff`) | D31 | B1 | SQL `t06_two_claims_minute_14` (50 repeats), `t06_revoked_sender_authority`, `t06_reinstatement_does_not_revive` |
| N-43 | `POST /api/handoffs/{id}/cancel` | none | 204 | sender or recipient | (`cancel_handoff`) | D31 | B1 | SQL `t06_cancel_vs_claim_race` |
| N-44 | `GET /api/handoffs/{id}` | none | `{status: pending\|claimed\|revoked\|expired, expires_at}` | sender or recipient | `handoffs` metadata | D31 | B1 / D1 | `TestHandoffStatusPartiesOnly` |
| N-45 | `GET /api/handoffs/{id}/content` | none | bytes (once) | claimant only, after claim | (`read_handoff_content`) | D31 | B1 | SQL `t06_content_read_once` |
| N-46 | `GET /api/report-templates/{id}/draft` | none | `{revision, fields}` | programmer with current scope | `report_template_drafts` | D32 | B3 | SQL `t04_former_programmer_cannot_edit` |
| N-47 | `PUT /api/report-templates/{id}/draft` | `expected_revision`, `fields` | `{revision}` | programmer with current scope | (`save_report_template_draft`) | D32 | B3 | SQL `t04_stale_draft_rejected` |
| N-48 | `POST /api/report-templates/{id}/publish` | `expected_revision` | `{version_no}` | programmer with current scope over the full scope | (`publish_report_template`) | D32 | B3 | SQL `t04_concurrent_publish_distinct_versions` |
| N-49 | `GET /api/report-templates/{id}/versions/{n}` | none | `{version_no, title, fields, published_at}` | as N-38 (published rows) | `report_template_versions` | D32 | B3 | SQL `t04_v1_renders_original_questions` |
| N-50 | `POST /api/workspace-keys` | `kind`, `work_id`, `session_id?`, `original_at` | `{key_id, expires_at}` | account with authority over the work | `workspace_keys` (`issue_workspace_key`) | D29, D30 | B1 (M5-10 client) | SQL `t06_roster_key_8h_limit`, `t06_pending_edit_key_24h` |
| N-51 | `POST /api/workspace-keys/{id}/release` | none | `{key}` (32 bytes) | owning account, online, not expired or revoked, authority present | (`release_workspace_key`) | D29, D30 | B1 | SQL `t06_key_refused_at_8h_plus_1s` |
| N-52 | `POST /api/workspace-keys/revoke` | `reason`, `work_id?` | `{revoked}` | owning account | (`revoke_workspace_keys`) | D29 | B1 | SQL `t06_signout_revokes_keys` |
| N-53 | `GET /api/curriculum/{programId}` | `version?` | `{version, skills[]}` | any signed-in account | `curriculum_versions`, `curriculum_skills` | D4 | C2 | SQL `t04_curriculum_versioned_per_program` |
| N-54 | `GET /api/report-card-forms/{programId}` | none | `{forms[{form_version, pdf_ref, curriculum_version, maps[]}]}` | any signed-in account | `report_card_forms`, `report_card_form_maps` | D4, D34 | C1 | SQL `t04_form_map_links_exact_versions` |
| N-55 | `POST /api/duties/{dutyId}/cancel` | none | 204 | responsible supervisor or overseeing programmer | `duties` (`cancel_duty`) | D26 | A2b | SQL `t03_cancel_duty_ends_coverage` |
| N-56 | `Service job `purge_short_lived` (no HTTP route; Go scheduler, each minute)` | none | counts | service_role only | `workspace_keys`, `handoffs`, `handoff_keys`, `handoff_content` | D5, D29-D31 | B1 | SQL `t06_expiry_enforced_with_cleanup_paused` |
| N-57 | `Service job `expire_coverage_offers` (no HTTP route)` | none | count | service_role only | `coverage_requests` | D25 | A2b | SQL `t03_expired_offer_rejected_without_job` |
| N-58 | `Setup script `provision_central_admin` (no HTTP route; owner only, disposable database prefix required)` | `account_id`, `not_created_after`, `note` | id | owner role; one use | `admin_setup`, `account_roles` | D13, Q17 | M5-1 | SQL `t01_first_admin_once_and_closed`, `t01_first_public_signup_never_admin` |

New endpoints and procedures: 58 (of which 55 HTTP routes, 3 service jobs or scripts without a route).

## 7. Capability inventory for Milestone 6

Each of the 29 modules (`docs/architecture/frontend.md:67-118`) with the existing routes (R-numbers), new endpoints (N-numbers), tables, batch and decisions, so the final report can map modules 1 to 29. Cross-cutting rows X1 to X5 have no module number (breakdown Q9). Module 17 and 29 and parts of 19, 21, 22 have no server route.

| # | Module | Existing routes | New endpoints | Tables | Batch | Decisions |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Accounts and profiles | R009, R010, R011, R051, R052, R053, R054, R055, R056, R098 | N-01, N-02, N-03, N-04, N-05, N-58 | `profiles`, `account_roles`, `staff`, `staff_identity_links`, `staff_identity_link_holds`, `password_recovery_grants` | A1 | D10, D11, D12, D19, D23, D28 |
| 2 | Teams and invitations | R008, R037, R038, R039, R040, R041, R042, R049, R092, R093, R094, R095, R096 | N-06 | `teams`, `team_centres`, `team_members`, `team_invites` | A1 | D21, D24 |
| 3 | Staff directory and management | - | N-01, N-07, N-08, N-09, N-10, N-12, N-13, N-14, N-15, N-16, N-17 | `staff`, `staff_regular_lists`, `staff_roles`, `management_scopes`, `supervisor_designations`, `audit_events` | A1 | D3, D13, D14, D15, D22 |
| 4 | Session management | R006, R026, R027, R043, R047, R086 | N-19, N-20, N-21 | `sessions`, `classes`, `centres`, `centre_pools`, `programs` | A2a | D1, D15, D24 |
| 5 | Session sharing and coverage | R025, R085 | N-22, N-23, N-24, N-25, N-26, N-27, N-28, N-29, N-30, N-55, N-57 | `shifts`, `meetings`, `duties`, `coverage_requests`, `coverage_meetings`, `coverage_events` | A2b | D9, D25, D26, D27, D31 |
| 6 | Instructor assignments | R029, R030, R031, R048 | N-06, N-18 | `session_instructors`, `classes` | A2a | D21, D24, D27 |
| 7 | Dashboard | R014, R015, R016, R097 | N-23 | `sessions`, `classes`, `coverage_requests` | A2a | D17, D24, D25 |
| 8 | CSV imports and processing | R050 | N-11, N-31 | `sessions`, `classes`, `enrolments` | B1 | D7, D28 |
| 9 | Rosters | R003, R020, R032, R078, R079, R080, R087, R091 | N-31, N-40, N-41, N-42, N-43, N-45, N-50, N-51, N-52, N-56 | `enrolments`, `roster_*_level_edits`, `print_baselines`, `print_updates`, `workspace_keys`, `handoffs` | B1 | D5, D8, D27, D29, D30 |
| 10 | Custom rosters | R001, R057, R058 | N-31, N-32 | `custom_roster_groups`, `custom_roster_group_classes`, `custom_roster_members`, `enrolments` | B1 | D7, D27 |
| 11 | Schematics | R021, R022, R099 | - | `schematics` | B2 | D2 |
| 12 | Session planner | R017, R064, R065, R066, R067, R068, R069, R070, R071, R072, R073, R074, R075, R083 | - | none (process memory) | B2 | D5, D7, D28 |
| 13 | Staff notes | R004, R023, R045, R082 | - | `session_notes` | B3 | D5, D27 |
| 14 | Session reports | R005, R024, R046, R084 | N-34, N-35, N-36, N-37, N-38, N-39, N-46, N-47, N-48, N-49 | `report_templates`, `report_template_drafts`, `report_template_versions`, `report_submissions` | B3 | D2, D4, D32 |
| 15 | Requests | R002, R019, R044, R077 | - | `request_assignments` | B1 | D3, D7 |
| 16 | Full-time tools | R081 | - | none (generation only; gated by capability) | B2 | D3, D7 |
| 17 | Masterlists | - | - | none (print permission only) | B2 | D8, D27 |
| 18 | Attendance | R036, R089, R090 | N-50, N-51 | `result_*`, `workspace_keys` | C1 | D27, D29, D30 |
| 19 | Curriculum | - | N-53 | `curriculum_versions`, `curriculum_skills` | C2 | D4, D16 |
| 20 | Lesson planning | R016, R028, R097 | - | `lesson_plans` | C2 | D21, D24 |
| 21 | Activity library | - | - | none server-side (program content version in `curriculum_versions.activity_set_ref`) | C2 | D4, D24 |
| 22 | Workout builder | - | - | `lesson_plans` rows | C2 | D24 |
| 23 | Skill assessments | R035, R088, R090, R100 | - | `result_records`, `result_history`, `result_operations`, `result_conflicts` | C1 | D27, D30 |
| 24 | Results and progression | R007, R033, R034, R036, R089, R090 | - | `result_*`, `enrolments` | C1 | D8, D27, D30 |
| 25 | Report cards | R018, R076 | N-33, N-54 | `report_card_counts`, `report_card_count_sets`, `report_card_forms`, `report_card_form_maps` | C1 | D4, D34 |
| 26 | Printing | R032, R087, R091 | N-54 | `print_baselines`, `print_updates` | D1 | D27, D33, D34 |
| 27 | Device export | R060, R061, R062, R063 | N-40, N-41, N-42, N-43, N-44, N-45 | `handoffs`, `handoff_*`, `result_grants` | D1 | D8, D27, D31 |
| 28 | Tablet synchronization | R012, R059 | - | `result_*`, `result_grants` | D1 | D8, D11 |
| 29 | Tutorials | - | - | none | D2 | D17 |
| X1 | Privacy lifecycle (lock, recovery keys, pending edits, purge, sign-out) | see endpoints | N-50, N-51, N-52, N-56; auth session limits (R002) | `workspace_keys`, `handoffs`, `handoff_*` | B1 wiring of M5-10 | D5, D6, D28, D29, D30 |
| X2 | Explicit names handoff (prepare, send, claim once, cancel) | see endpoints | N-40 to N-45 | `handoffs`, `handoff_classes`, `handoff_keys`, `handoff_content`, `handoff_events` | B1 | D8, D27, D31 |
| X3 | Workspace switching and generation (Redux ownership, late-response rejection) | see endpoints | R-GET /api/account, N-23 (context keys) | `app_meta` (`schema_epoch`) | A2a | D1, D17, D20 |
| X4 | Print-update metadata RTK pilot |  | GET /api/sessions/{sessionId}/print-updates (R-id of that pair), POST roster-hashes | `print_baselines`, `print_updates` | F4 (M3), B1 server side | D20 |
| X5 | Second-program reuse proof (synthetic program, unmapped role) | see endpoints | N-38, N-39, N-48 plus fixture program | `programs`, `program_roles`, `report_templates`, `management_scopes` | B3 | D2, D14, D16 |

Routes that appear under no module: `GET /api/health` (deploy probe).

### 7.1 Modules and decisions covered by tests (summary for the final report)

| Decision | Where it is proved |
| --- | --- |
| D1, D17 | module 4 and 7 route tests (A2a); one build, two workspace entry points |
| D2, D14, D16 | X5 reuse proof (B3): second program, unmapped role grants nothing |
| D3, D13, D22 | N-07 to N-17 and SQL `t01_*` appointment and revocation matrices |
| D4, D32 | N-38 to N-49 and SQL `t04_*` template tests |
| D5, D6, D29, D30 | X1 (N-50 to N-52, N-56) and the M5-10 library tests |
| D7 | R retired import routes, N-11, N-31, marker sweeps (B1, B2) |
| D8, D31 | X2 (N-40 to N-45) and SQL `t06_*` claim race tests |
| D9, D25, D26, D27 | N-23 to N-30, SQL `t03_*` coverage and window tests |
| D10, D11, D12, D19, D23 | auth rows R001 to R008, N-01 to N-05, identity rehearsal (M5-8) |
| D15, D21, D24 | N-18 to N-22, SQL `t03_*` direct-link and independence tests |
| D18, D33, D34 | not part of this document (M4, M1) |
| D20, D28 | X3 and client tests; guests have no grant (anon denial matrix, M5-7) |

