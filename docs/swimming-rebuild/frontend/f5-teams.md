# F5, resource 1: current, owned and member teams, invitations and account

Base 2b4ce06, branch `sr/m3-f5-teams`. Scope: row 1 of the F5 table of `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`. Frontend only. No backend, package, storage or transport change.

## Decision: nothing of this resource goes into Redux except two booleans

The F3 "Allowed data" table is the authority: RTK Query takes only reviewed ids, counts, timestamps and flags; user and profile, search text and matches, membership details and names stay in "auth and private services". Every response of this resource was read against its handler (`backend/internal/http/handlers/teams.go`, `current_teams.go`, `account.go`).

| Read | Response fields (handler) | Where it lives | Why |
|---|---|---|---|
| `GET /api/account` | `profile` (id, email, first and last name, location, account type), `workflow_capabilities`, `invites` (id, team id, status, team name), `memberships` (team id, role, team name) | Shared loader, outside Redux | Name and email. |
| `GET /api/teams/current` | `id`, `name`, `available_locations` | Shared loader | See the team-name decision below. |
| `GET /api/teams/owned` | same | Shared loader | Same. |
| `GET /api/teams/member` | `team_id`, `teams(id,name,available_locations)` | Shared loader | Same. |
| `GET /api/teams/:id/details` | invites and members with `profiles(first_name,last_name,email)` | Shared loader | Names and emails. |
| `GET /api/teams/:id/members` | `user_id`, `role`, `profiles(...)` | Shared loader | Names and emails. |
| `GET /api/teams/:id/invitable-profiles?q=` | id, first name, last name, email, for a search text | The view only (`AccountSearch` state), not even the loader | Search text and matches. Never cached beyond the view. |
| Capability flags | derived: `instructor`, `supervisor` booleans | Store, `auth.capabilities` (existing action `capabilitiesChanged`) | Booleans, plan "capability flags". |

**Team names and location lists are not allowed in the store.** They are user-entered text and routinely hold a person's name (a team named after its owner or a pool contact). The F3 table says "use fixed notice codes where free text could contain names" and puts membership details and names with private services. Nothing in the team responses is a count, a role flag or a timestamp that is not inside those rows: there is no metadata-only projection worth caching, and an endpoint with no consumer would be dead code. So no RTK Query endpoint, no tag type (`baseApi.ts` is untouched) and no store field was added for teams. If a later consumer needs "number of teams" or "is owner", a projection (ids and a count) can be added next to `state/api/staffing/teams.ts` without moving any name.

## What was added and changed

| File | Change |
|---|---|
| `frontend/src/state/api/accounts/accountLoader.ts` (new) | The shared account-scoped loader. `sharedRead(key, load, { fresh? })` joins an identical read that is in flight (one request, the same value or the same error object for every caller), removes the entry before any caller continues (a read started from a continuation is a new request), keeps nothing after it settles. Keys are `<userId>|<resource>[|<argument>]`: another account never joins. `invalidateShared(userId, resource)` makes in-flight reads of the resource unjoinable and tells subscribers. A real identity change (F3 `registerIdentitySweeper`) empties the map, so a new sign-in never joins a read begun under an earlier identity. No store, no log, no retry, no error rewriting, no abort (see deviations). |
| `frontend/src/state/api/accounts/account.ts` (new) | `readAccountData(userId, { fresh? })`, `invalidateAccountData(userId)`. |
| `frontend/src/state/api/staffing/teams.ts` (new) | `readCurrentTeams`, `readOwnedTeams`, `readMemberTeams`, `readTeamDetails(userId, teamId)`, `readTeamMembers(userId, teamId)`, `invalidateTeams(userId, ...resources)`, `onCurrentTeamsInvalidated`. The classification above is its header comment. |
| `frontend/src/state/api/accounts/accountCapabilities.ts` (new) | `deriveWorkflowCapabilities(user, profile)` and the hook `useCapabilitySync(flags)`. |
| `frontend/src/app/providers/AuthContext.tsx` | The profile read goes through `readAccountData` (a session notification may join an overlapping read; `refreshProfile` and `completeProfile` read `fresh`). `workflowCapabilities` is computed by `deriveWorkflowCapabilities` (same rule, see below) and mirrored by `useCapabilitySync`. Nothing else in the file changed; the three `console.error` calls are untouched. |
| `frontend/src/app/hooks/useCurrentTeam.ts` | The read goes through `readCurrentTeams`; a subscription reloads the list when the current teams were invalidated by a write. Public signature unchanged. |
| `frontend/src/shared/pages/Account/Account.logic.ts` | Reads through the loader with an `active` guard; accept: write, then `invalidateAccountData`, `invalidateTeams(current)`, one fresh account read, guarded against an account change; decline: write, `invalidateAccountData`, local removal as before. |
| `frontend/src/features/decksupervisor/Team/Team.logic.ts` | Owned, member, details and share-member reads through the loader with an `active` guard each; the sessions read gets the same guard; writes invalidate (below). |
| Tests (new) | `app/__tests__/teams/teams.characterization.test.tsx`, `app/__tests__/teams/teams.pilot.test.tsx`, `app/__tests__/teams/teams.capabilities.test.tsx`, `app/__tests__/teams/teams.testHarness.tsx`, `state/api/accounts/accountLoader.test.ts`, `state/api/staffing/teams.test.ts`. |
| Tests edited | see "Existing tests edited". |

`lib/api/staffing/teams.ts` and `lib/api/accounts/account.ts` are unchanged: no signal was added, so the request is byte for byte the old one (pinned in `teams.pilot.test.tsx`).

## Capability flags: the source F3 left open

`auth.capabilities.{instructor,supervisor}` had no source. The rule the application uses today is in `AuthContext`: both flags are `Boolean(user && profile && ["part_time","full_time"].includes(profile.account_type))`. The server's `workflow_capabilities` in `/api/account` computes the same expression for both flags. `deriveWorkflowCapabilities` is that expression moved unchanged; `AuthContext.workflowCapabilities` now calls it, so there is one rule. No new rule exists.

`useCapabilitySync` dispatches the existing `capabilitiesChanged` with the two booleans:

- Only while `auth.status === "authenticated"`. The hook re-checks on every store change, so a profile that arrives before the auth status does is applied as soon as the status is known. It dispatches only when the store differs from the flags.
- Flags belong to the identity (generation) current when they were derived. After a real identity change the hook does not re-apply the previous account's flags (the store has just cleared them and the provider still holds the old profile for a moment): they are set again only when the provider derives new flags (it empties the profile first, then loads the next account's). `teams.pilot.test.tsx` checks every state snapshot after the switch: none carries true flags before B's profile is in.
- Cleared on identity change by the reducer. A failing dispatch is contained. Without a Provider (isolated `AuthProvider` tests) the hook does nothing.

"Not yet known" versus false: **not needed.** No code reads `selectCapabilities`; `useAuth().workflowCapabilities` stays the real source for every consumer and is false while the profile loads exactly as before. If a future consumer reads the store flags as a denial, an `unknown` state needs a field in `authSlice`, which this worker may not edit. Report only.

## Duplicate team loads: measured and deduplicated

Measured with the real `AuthProvider`, `DayProvider`, store bridge, `useCurrentTeam` (a shell instance and a page instance, as in the layout) and the real Account and Team pages against the synthetic backend (`app/__tests__/teams/teams.characterization.test.tsx`, committed before any change). The real `Layout` was not rendered here; its own request pattern is pinned by `Layout.effects.characterization.test.tsx` and `Layout.sessionContext.characterization.test.tsx`.

| Scenario | Before | After |
|---|---|---|
| Cold load, signed in, StrictMode: `GET /api/account` | 2 | 1 |
| Cold load, signed in, StrictMode: `GET /api/teams/current` | 4 | 2 |
| Same without StrictMode: account / current teams | 2 / 4 | 1 / 2 |
| Navigation to Account page | 1 account, 0 current teams | same |
| Navigation to Team page (full-time) | 2 owned, 1 details | same |
| Navigation back to the dashboard | 0 | 0 |
| Guest on every page | 0 | 0 |
| Layout alone, signed in, no session (`Layout.effects`) | 2 current teams (4 under StrictMode) | 1 (1 under StrictMode) |
| Same-user token refresh | 1 account read | 1 account read (no store reset, no generation change) |

Where the 2 remaining current-team reads of the cold load come from: the hook adopts a first team into storage, its id changes, and each instance reloads (the "reconcile with the list" behaviour of `useCurrentTeam`). Those two overlap and are one request. The wave itself is existing behaviour and is kept: sequential reads are never cached.

The dedupe of the shell's current-team reads is commit 4e3b00f (`feat: deduplicate concurrent current-team reads of the shell's hook instances`). `git log` on the two layout test files shows that this is the only commit on the branch that edits them (the layout request-count assertions). History caveat, checked with `git log --follow -p`: commit 92ca8e1 already enabled the dedupe and 110fc56 did not touch it, so those two commits leave the three layout tests red; c74d160 switched the shell's read to `fresh` (it edits only my own new teams.* test files, no existing test) and made them green again, and 4e3b00f switched it back and edited the tests. A bisect through 92ca8e1 and 110fc56 therefore sees three failing layout tests. 4e3b00f also removes the `fresh` option from `useCurrentTeam`, so reverting that one commit restores both the separate reads and the old test counts (the state of c74d160). See "Existing tests edited".

## Refresh after changes (plan F5 row 1)

| Write | What is refreshed | How |
|---|---|---|
| Accept an invitation | invitations and memberships (account), current teams everywhere (membership and permissions) | The existing account re-read is now `fresh` (never joins a read begun before the write) and guarded; `invalidateTeams(current)` makes every mounted `useCurrentTeam` reload once. |
| Decline an invitation | invitations | The existing local removal stays; in-flight account reads are made unjoinable. |
| Create team | current teams everywhere | `invalidateTeams(current, owned)`. The owned list and the details of the new team were already re-read by the page when its active team changes (pinned by `Team.characterization.test.tsx`). |
| Update locations | current teams everywhere | `invalidateTeams(current, owned)`. |
| Invite, revoke invite, remove member | none added on the page | `invalidateTeams(details[, members, current])`: in-flight reads are unjoinable and, on removal, the current teams reload. The page keeps its local patch. |
| Save profile (`completeProfile`) | profile | Existing re-read, now `fresh`. |

Not done, on purpose: after an invite, revoke or removal the Team page does not re-read the invitation and member lists. `Team.characterization.test.tsx` mocks the details with a fixed answer and asserts that the revoked invite and removed member are gone; a re-read would bring them back in that test, and existing tests may not be changed. The server answer to these writes carries no more than the local patch does, except that the created invite has no `profiles` join (the existing page already shows it that way). If wanted, add a details re-read after those writes together with a change of that fixture.

## The Team page's own choice

Unchanged and distinct. `useTeamLogic.activeTeamId` is local state of the page; the global current team is `getCurrentTeamId` storage read by `useCurrentTeam`. The page writes the global team through `setCurrentTeamId` in the same places as before (first owned team on load, create, switch) and never reads it back. `selection.teamId` still follows storage through the F3 bridge; nothing reads it. No new coupling, no selection gate (see deviations).

## Invitable-profile search

`AccountSearch` keeps query text, results and error in component state. Nothing from it is sent to the loader or Redux, nothing is cached beyond the view. Pinned in `teams.pilot.test.tsx` with markers in the text and the results: no action, state snapshot, cache key or console line carries them; a result that arrives after the page was left is not shown. A late result for an earlier query text cannot appear: the input and the button are disabled while a search is pending, and a text edit clears the results; `AccountSearch` is shared with the session worker's instructor editor and was not edited.

## Stale answers

The loader gives joiners one result; stale protection stays with the callers, now present on every read of this resource: provider (`profileGeneration`, unchanged), `useCurrentTeam` (`active`, unchanged), Account page (new guard, and a user-id check after accept), Team page (new `active` guard on owned, member, sessions, details and share-member reads). The user id in the key means account B can never join account A's read, with or without a store; the registry sweeper additionally empties the map on a real identity change.

## Appendix B: exports of this resource

| Export (`lib/api`) | Disposition |
|---|---|
| `fetchAccountData` | Adapted: called only through `state/api/accounts/account.ts` (`readAccountData`); signature unchanged. |
| `updateProfile` | Retained (write, called by `AuthContext.completeProfile`). |
| `fetchCurrentTeams` | Adapted: `readCurrentTeams`. Also called directly by `useManageSessionForm` (session code, not edited, see below). |
| `fetchOwnedTeams`, `fetchMemberTeams`, `fetchTeamDetails`, `fetchTeamMembers` | Adapted: through `state/api/staffing/teams.ts`. |
| `searchInvitableProfiles` | Retained: called by `TeamOwnerView` into `AccountSearch`; never cached. |
| `createTeam`, `updateTeam`, `removeTeamMember` | Retained (writes), followed by invalidation. |
| `createTeamInvite`, `revokeTeamInvite` | Retained, followed by invalidation. |
| `acceptTeamInvite` | Retained, followed by the refresh above. |
| `declineTeamInvite` | Retained, followed by invalidation. |
| `AccountProfile`, `AccountDataResponse` (types) | Retained. |
| Removed | none |

## Raw console logging sites (not changed; proposal)

| Site | Line | What it logs |
|---|---|---|
| `AuthContext.tsx` `loadProfile` | `console.error("Failed to load profile", error)` | the error object of `/api/account` (server text) |
| `AuthContext.tsx` bootstrap | `console.error("Failed to bootstrap auth session", error)` | the error object of the session bootstrap |
| `AuthContext.tsx` `completeProfile` | `console.error("Failed to save profile", error)` | the error object of `PUT /api/profile` |
| `useCurrentTeam.ts` | `console.error("Failed to load teams", error)` | the error object of `/api/teams/current` |

Proposal: log a fixed message only (or `error.name`), never the object, because the server answers with plain text that may name a user or team; keep the user-visible behaviour (loading ends, profile null, teams empty). Not done here: the task says not to change behaviour silently, and `teams.characterization.test.tsx` pins the two-argument form of the teams call.

## Existing tests edited

| File | Lines | Change | Reason |
|---|---|---|---|
| `app/__tests__/store/store.privacy.test.tsx` | 107-108 | Expected `auth.capabilities` after sign-in: `{false,false}` to `{true,true}`, with a comment | F3 pinned "no source wired"; this step wires it (task requirement). The profile is still not in the store, and the same test still scans for markers. |
| `app/layout/Layout.effects.characterization.test.tsx` | 387-393, 396-399 | Expected team requests: 2 to 1, and 4 (StrictMode) to 1 | Plan F5 dedupe of concurrent identical reads. Only in 4e3b00f (see the history caveat above). |
| `app/layout/Layout.sessionContext.characterization.test.tsx` | 204-213 | Expected team requests: 2 to 1, 4 to 2 | Same. |

No existing test gained or lost anything else; no fixture changed. These are assertion changes, which the common brief forbids unless licensed: they are licensed by the plan lines above but are listed here for the coordinator to accept or revert.

## Behaviour changes and their license

| Change | Plan line |
|---|---|
| Overlapping identical reads of account and current teams are one request | F5 intro: "request deduplication"; task: deduplicate concurrent identical reads. |
| Account page and Team page drop an answer that arrives after an account switch or unmount. **User-visible bug fix:** before, the Account page showed the previous account's invitations and memberships, and the Team page briefly showed the previous account's owned teams, after an account switch with a slow read | F5 intro: "stale-response protection"; brief: "a late answer is never shown". |
| Accept invitation also reloads every current-team list | F5 row 1: "refresh affected lists, membership, permissions and invitations after changes". |
| Create team and update locations make every `useCurrentTeam` reload | same |
| `auth.capabilities` follows the profile | F3/F4 open item, task. |

## Deviations a reviewer may dispute

- No RTK Query endpoint, no tag, no store selection gate and no UUID mirror tests: nothing here is cached in the store and no read depends on a selection, so the F4 gate (`selectIdentityAndSelectionReady`, `select*Selection`) has nothing to guard. The loader's scope is the user id and the F3 sweeper. If a reviewer requires the gate, an endpoint for ids only would have to be added first.
- No abort signal: the loader shares one promise among joiners; aborting would reject every joiner with an `AbortError` text. Late answers are dropped by the callers' guards instead.
- `useManageSessionForm` calls `fetchCurrentTeams()` directly (session worker's file, unchanged). It is a read of the same resource that does not join; route it through `readCurrentTeams(user.id)` in that worker's change.
- `searchLinkableProfiles` (sessions group) is not part of this resource.
- The decline and Team writes keep their local patches (see "Not done").
- A joined read hands the same object to several callers. No caller mutates it (checked); they copy through `setState`.

## Unverified

Real browser behaviour; the real `Layout` under the synthetic backend; any account with several hundred teams.
