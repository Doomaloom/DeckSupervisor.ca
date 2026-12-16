# Backend and integrations

A swimming supervisor imports a roster, prints changes and sends a class to a tablet. Each action needs different data. The [decision record](decisions.md) selects browser-side CSV processing under D7. The proposed API changes below would let each action share only the fields it needs.

## Which Laravel did we plan for?

The [original rewrite](../backend-rewrite/backend-rewrite-plan-2026-12.md) selected **Laravel Go** to replace the HTTP layer. The [revised plan](../backend-rewrite/backend-rewrite-plan-2026-12-revised.md) requires a compatibility trial of the selected framework before it handles the full route set. Both proposals assumed a separate framework change with the schema held fixed. The [current server](../../backend/cmd/server/main.go) still runs Go with Gorilla Mux.

**Resolved · 13 December 2026 · [D18 and D19](decisions.md#q5-backend-and-delivery).** Adopt Laravel Go, retain Supabase Auth and PostgreSQL, and rebuild the application schema. Preserve the existing Go service as a comparison target. The owner accepted the beta upgrade risk. The following is a design comparison, with no framework prototype or deployment yet.

| Option | What it offers | Cost for DeckSupervisor |
| --- | --- | --- |
| Current Go and Gorilla Mux | Keeps today's HTTP stack, handlers and tablet code. Can use the same [versioned SQL migrations](https://supabase.com/docs/guides/deployment/database-migrations). | Smallest port. The team would maintain its own conventions for validation, access checks and service wiring. |
| **Laravel Go · selected** | Reuse Go services through standard HTTP handlers, with consistent routing, middleware and [authorization policies](https://laravel.com/go/docs/authorization). | The [installation guide](https://laravel.com/go/docs/installation) requires Go 1.27 or later and warns of breaking beta changes. Check framework defaults for cookies, decoding, request limits and logging. |
| PHP Laravel | Offers a [published support cycle](https://laravel.com/php/docs/13.x/releases), [migrations](https://laravel.com/php/docs/13.x/migrations) and [resource policies](https://laravel.com/php/docs/13.x/authorization). | Requires a PHP runtime. Reimplement or keep a second service for Go logic such as imports, exports, sharing and tablet sync. Verify all existing website and tablet operations. |

### What the framework owns

Laravel Go handles routing, common middleware and request validation. Go services own staffing, coverage, imports, reports and results. A coverage policy asks whether this user can arrange coverage for this duty. The service checks the current assignment, replacement and timing, and records the coverage event atomically. Keep the policy shared across workspaces.

Supabase Auth continues to identify [independent DeckSupervisor accounts](authentication.md#personal-decksupervisor-accounts). Keep the browser cookie boundary and pass the verified caller's token to PostgREST for ordinary operations. Use a transactional PostgreSQL function where checks, writes and history must succeed together. Enforce resource and field limits in the service and row policies. Do not add a parallel Laravel login or a second migration history. The [schema](database.md#one-migration-history) owns session IDs and constraints, including the fix for [same-day totals](#two-sessions-on-the-same-weekday).

### Qualify one pinned build

1. Test the current module first. The [Go module](../../backend/go.mod) and [container build](../../backend/Dockerfile) target Go 1.21. Upgrade them together in a dedicated change and rerun the reference suite. Select and record an exact compatible Laravel Go release and Go toolchain. The [audit](../backend-rewrite/backend-rewrite-audit-2026-12.md) studied v0.3.0. Recheck the chosen version before relying on those findings.
2. Run the revised backend plan's B3 checks against the full HTTP entry point. Exercise cookies, middleware, auth outages, paths, upload limits, downloads and tablet credentials. Mount unchanged Go handlers first. Keep the old binary buildable, compare operations on isolated fixtures and select exactly one handler before any write.
3. Move route families in B4 order. If a check fails, fix the incompatibility or isolate and report the blocked family. Keep unrelated work moving. No automatic framework substitution, live traffic or production migration belongs in this exercise.

**End-to-end check.** After the compatibility port, run the new staffing flow on the redesigned schema. Arrange coverage for an instructor and a supervisor, verify the substitute's access ends, check the responsible manager's history and retry a tablet correction. Verify that the same login cannot open a different program.

## How requests travel today

The repository at `69061f9` describes these paths. Production settings were outside the review.

| Component | Current responsibility |
| --- | --- |
| Browser and Vercel | Vercel serves the web app. [Rewrites](../../frontend/vercel.json) forward `/api` requests to Fly, with a separate destination for the test site. The browser generates PDFs. |
| Go on Fly | The [router](../../backend/internal/http/router.go) connects the website and tablet to the same API. Go handles sign-in, CSV analysis, sharing, spreadsheet generation and saved work. |
| Supabase Auth and Postgres | Go uses Supabase Auth for browser sessions. The [database client](../../backend/internal/services/supabase/client.go) normally passes the caller's token through PostgREST, the database HTTP interface. Row-level security (RLS) limits which records that person can read or change. |
| Temporary rooms | Go keeps [planner rooms](../../backend/internal/services/plannershare/service.go) and [device shares](../../backend/internal/services/deviceshare/service.go) in process memory. A server restart can end both. Saved results survive in Postgres. |
| rec-tablet | The tablet defaults to the Fly API directly. It redeems a code for an instructor package and can sync results when the package has a verified session binding. |

The [Fly configuration](../../fly.toml) enables suspension. [Fly documents encrypted snapshots of suspended memory](https://fly.io/legal/security-questionnaire/). This matters when setting retention rules for temporary rooms. The application cannot infer a precise physical deletion time from a room's expiry timer.

One exception to the usual user-scoped database calls is [session creation](../../backend/internal/http/handlers/sessions.go#L143). Go identifies the creator and checks membership or ownership for a selected Team before using a privileged database client. That check matters because [service-role requests can bypass RLS](https://supabase.com/docs/guides/database/postgres/row-level-security#bypassing-row-level-security).

## Registration and role changes

Today [profiles](../../archive/backend/supabase_tables.sql#L8) default to `part_time`. The [account response](../../backend/internal/http/handlers/account.go#L13) sets both workflow flags for both employment types. Those flags describe available screens. They cannot establish who appointed a supervisor or where a programmer works.

**Contract for D12–D15.** Apply these rules when the new staffing and identity services replace the old Team model.

1. **Register.** Provision Instructor once per account, including on a retry. Keep employment, roles, staff IDs and management assignments outside the [editable profile fields](https://cheatsheetseries.owasp.org/cheatsheets/Mass_Assignment_Cheat_Sheet.html). A person's preferred location confers no authority.
2. **Appoint.** Use a separate operation for each allowed appointment. Check the actor, target staff record, employment and applicable program and place. Only a central admin can appoint a programmer. A programmer can designate a part-time employee as supervisor. For [Swimming](decisions.md#q2-permissions-and-coverage), the designation applies citywide while the programmer's own management scope stays local. Save each grant and its audit entry together. Handle retries without issuing duplicate grants.
3. **Open a workspace.** For a Swimming supervisor, check eligibility and a current assignment or coverage for the requested shift. An eligible substitute can work outside their regular centres. Return permitted actions for this assignment. Enforce them again on the server and in database policies. A client presenting a role name, an old Team membership or a previous appointment cannot use that as proof of access.

**Check before rollout.** The repository's [request assignment policy](../../archive/backend/supabase_rls_reset.sql#L409-L417) lets every signed-in account read [event, location, term and instructor fields](../../archive/backend/supabase_tables.sql#L60-L69). Confirm the deployed policy separately. Limit these records to authorized work and test both API and database access with a new public account. Repeat for a [new Camps role](database.md#role-catalogue) with no permission to view Swimming.

**Schedule links and Teams.** Keep the [two operations independent](staffing.md#accounts-schedules-and-teams). A designated supervisor can create a session, link instructor accounts and assign classes without a Team. On creation bind the supervisor to the new session only. Choosing a centre cannot grant access to existing work at that centre. A programmer's invitation changes membership only after acceptance. A class link works without a citywide staff record and never adds the person to a Team. Test a withdrawn invitation, a removed membership and an unlinked class separately.

## Proposed import and matching flow

Today [roster analysis](../../backend/internal/http/handlers/csv_analyze.go) combines parsing, instructor lookup and session matching. Moving parsing to the browser changes what the API must accept and return.

1. The browser validates the file and groups classes by schedule. It keeps participant rows local. A guest can inspect a file without querying saved sessions.
2. For a signed-in user, the API returns permitted schedules and instructor assignments for the selected program, location and term. The browser compares dates, times, locations and course codes. If two Saturday sessions fit, show both and ask the supervisor to choose.
3. On save, the API rechecks the selected session and action against current assignments. Coverage may have ended since the file opened. A rejected save leaves the change visibly unconfirmed.

## Proposed contracts after import

| Action | Data exchanged and behaviour to preserve |
| --- | --- |
| Count report cards | Replace [booked student rows](../../frontend/src/lib/api/results/reportCardSync.ts) with counts by instructor and session context. Apply saved schematic assignments, exclude the waitlist and block replacement if anyone lacks an instructor. Validate scope and counts together. An empty class and an incomplete assignment need different responses. |
| Queue print changes | Reproduce the [Go hash](../../backend/internal/services/rosterupdates/hash.go) locally. Send class metadata and a versioned hash. The first import sets a baseline. Later imports ignore row order, flag changed phone numbers and treat absent classes as empty. Confirming revision 2 must leave revision 3 queued. |
| Save custom groups | The [current service](../../backend/internal/services/customrosters/service.go) matches names using a server-only secret. Keep that secret on the server. Propose session-specific enrolment IDs for group membership. Create groups from fresh imports. Flag duplicate names for review before associating an enrolment. |
| Collaborate on a plan | Join both files locally. Share class references, moves and lane changes explicitly. Treat contact work as a separate permission. Require sign-in and explicit plan access to collaborate. A guest can plan locally in the open page. |
| Export a schematic | If Go retains [workbook generation](../../backend/internal/services/schematic/service.go), send class codes, labels, location, schedule, capacity and registration figures. Preserve one workbook for a single location and a ZIP for several. |

For each action, the API should [check access on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html#validate-the-permissions-on-every-request), reject fields outside the contract and scope writes to the authorized session. With counts and hashes alone, Go cannot independently recount students or recompute changes. Compare both implementations on synthetic rosters before accepting that tradeoff.

## Proposed access and recovery checks

### Two sessions on the same weekday

The [current totals update](../../backend/internal/http/handlers/report_cards.go#L38) clears a group of rows by author, term label, weekday and Team before saving counts. The [unique index](../../archive/backend/supabase_tables.sql) adds instructor name. Neither includes the session ID.

In an isolated PostgreSQL trial using the [repository fixtures](../../backend/tests/rls/rls_bootstrap.sql), Saturday lessons at 09:00 and 13:00 were distinct sessions. The two counts below shared a term, author, Team and instructor.

| Trial | Morning | Afternoon | Independent totals |
| --- | --- | --- | --- |
| Direct insert using the current index | 7 | Second insert conflicts | Cannot keep both rows separately |
| Example table keyed by session and teacher IDs | 7 | 5 | Two rows, 12 in total |

The trial checked the key design. The live handler's delete-then-insert sequence can replace a previous total instead of returning that conflict. No production losses were measured. Use a stable session ID and replace a session's totals atomically. Start with fresh counts under [D11](decisions.md#q6-database-strategy).

### Access from a second device

For protected refresh, verify identity, current work permissions and expiry online before helping unlock a temporary local copy. This is separate from [password recovery](../../backend/internal/http/handlers/recovery.go). For a programmer on a second device, [D8](decisions.md#q1-rosters-on-another-device) calls for schedules and totals immediately. Keep participant fields out of the summary response. Named rosters require a local import or a separate explicit handoff. The [website lifecycle](privacy.md#proposed-lifecycle-for-a-shift) defines the separate 8-hour roster and 24-hour pending-edit limits.

Use separate operations for preparing, claiming and cancelling a [handoff](privacy.md#boundaries-for-an-explicit-handoff). Under D31 verify the recipient and both parties' permissions at claim time. Use the server clock and a single conditional transaction to enforce one claim before 15 minutes, even across competing requests. A sender signing out after sending leaves the transfer active. Revoking the underlying authority invalidates it. Make no participant fields available to list or audit operations.

### Publishing a session report

Under [D32](decisions.md#q2-permissions-and-coverage), check a programmer's current responsibility for the template's entire program and place. Separate draft edits from publication. Publish one immutable version per successful revision and validate submissions against that version. A supervisor can submit for their assigned session. Recheck scope on every preview, publish, submission and export. Test a departing author and competing publications against the [database rules](database.md#program-content-and-reports).

## Keep results compatible with tablets

The [current results contract](../results-sync-contract.md) gives the browser and tablet a shared history within each system. Under [D11](decisions.md#q6-database-strategy), the new system starts without prior participant identities, results, tablet grants or queued edits. Devices need fresh class packages. Apply the compatibility rules below to records created in the same system.

A [class package](../../frontend/src/features/decksupervisor/DeviceExport/services/exportPackage.ts) contains participant names. At tablet revision `a202064`, the importer in `src/workflows/swimming/repository/transfer.go` writes them to local SQLite. Website sign-out cannot erase an imported tablet database. The [results tables](../../archive/backend/supabase_results_sync.sql) retain linkable enrolment IDs, matching hashes, marks and history. These records still require access controls.

- **Identity.** Keep dataset, class and enrolment IDs stable across reimports. Preserve inactive enrolments and explicit corrections to matching. A renamed swimmer should retain earlier attendance.
- **Grants.** Go [checks package bindings](../../backend/internal/http/handlers/results_sharing.go) against the registry. An unbound package permits import only. Each bound redemption issues separate read and upload credentials. Closing a share leaves issued grants in force. Expiry, revocation and current assignments still apply.
- **Revisions.** Each operation carries a unique ID and the revision edited. Retrying an accepted operation must not duplicate it. Competing edits go to review. The server rejects a supervisor's resolution if a newer revision arrived during review. Preserve deletion history and [website-only outcomes](../../archive/backend/supabase_results_outcomes.sql).

[Delivery and verification](delivery.md) covers testing these contracts before changing either client.
