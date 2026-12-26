# Hosted development verification

Project `sjfkrqjhsjnzkkibuhqj` matched both the Supabase MCP project URL and
the development pooler username. Before initialization it had no application
tables, no application ledger and no Auth users. The only existing public
function was Supabase's automatic RLS event trigger. The project runs
PostgreSQL 17.

## Database and permissions

The initial MCP migration installed the ordered files through 0959 in one
transaction. A second migration added 0960 after hosted testing. Each file
has its own version, name and SHA-256 in `app_private.schema_migrations`.
Use this ledger for releases. Supabase's dashboard migration count reflects
the two batches. The session pooler connection verified the server's hostname
and certificate. A repeat of the hosted runner applied zero of 95 files and
passed all four owner checks under the build lock.

| Check | Observed result |
| --- | --- |
| Schema | 80 application tables with RLS enabled and forced, 69 public policies |
| Access | Zero anonymous executable routines in public and app_private. Policy, grant, definer exposure and migration order audits returned no rows. |
| Reference data | Four roles, Swimming, two curriculum versions, 716 skills, 716 result curriculum rows, one report card form and 21 mappings |
| Role and scope checks | The ten-persona deny matrix passed for guests, administrators, scoped programmers, supervisors, instructors, a substitute, a team member and a former programmer. |
| Privileged operations | An authenticated instructor could not run the maintenance RPC. The backend secret could. The handoff cleanup and expiry checks passed. |

The hosted SQL probes ran in transactions with a deliberate exception after
the final assertion to guarantee rollback. They used the fixtures from
`backend/tests/schema` and the cases below. Do not run the local bootstrap
or destructive negative controls against a hosted project.

- `t01_20_accounts.sql` exercised the signup baseline, metadata, email changes,
  disabled accounts and the single-use setup path. The hosted Auth table allows
  a missing creation time. Migration 0960 rejects that case before granting
  the first administrator role.
- `t03_55_review_fixes.sql` and `t07_20_deny_matrix.sql` checked cross-account,
  cross-centre and cross-program access, including the restricted session view.
- `t06_50_bounds_purge.sql` used a transaction-local setting in place of the
  psql capture variable for the draft handoff ID.
- `t07_10_policy_seal.sql` checked the migration owner's defaults. Supabase's
  separate managed `supabase_admin` defaults were excluded from that one
  catalog assertion. Actual object grants and new function probes were checked.
  Use the pinned `postgres` migration owner for application DDL.

## Supabase advisor findings

The advisor still flags `public.session_public_fields` as an owner view.
The owner projection is deliberate. A linked instructor can read schedule
fields without gaining access to the underlying session row, creator or
supervisor designation. The view retains its security barrier and checks
`me_can_see_session_public` for the caller. The hosted matrix verified permitted
rows and exclusions. Recheck both the projected columns and the predicate
whenever the view changes.

The 103 authenticated definer warnings correspond to the application RPC
surface. Execution grants matched the signature allowlist. The 20 notices
about policy-free tables reflect closed tables accessed through authorized
functions or by their owners. Keep these findings visible during review.
Any new routines, policy changes or unexpected direct grants need a fresh
check against the access matrix.

## Auth and application

Email signup was enabled and automatic confirmation was off. A synthetic
signup link generated without email verified the change from refused login
to confirmed login and exactly one Instructor role. Two separate synthetic
accounts tested anonymous refusal, self-only reads, filtered cross-account
updates and rejection of elevated role metadata. The local Go HTTP stack
used the hosted provider for sign-in, profile update, account reload,
sign-out, recovery verification, password reset and login with the new password.

All synthetic users were removed. Auth users, profiles, account grants,
recovery grants, audit rows and sessions returned to zero. The first-admin
slot remains available. There are no operational centres or staff yet.
Provisioning real people and linking staff require a separate owner decision.

**Before inviting users**, complete the [Auth dashboard and delivery checks](../hosted-deployment.md#set-up-development).
The generated recovery link did not return the requested development
redirect. The synthetic test verified token handling without sending mail.
No real mailbox delivery, production environment or live Fly release was tested.

The existing local preview retained 19 users, 19 profiles and two scheduled
sessions through migrations 0959 and 0960. Desktop and phone-sized browser
checks on the local and private URLs opened the signup form, signed in as
supervisor and instructor, and loaded the existing session.

## Release checks

The disposable PostgreSQL suite passed 6,579 checks across 74 test files,
including replay, upgrade, checksum tampering, concurrency and negative
controls. The development dry run passed the full Go suite, both hosted
API key checks and the read-only ledger check with zero pending migrations.
All 17 isolated release simulations passed, including refusal of shared
project pins, incorrect branch, missing confirmation and a simulated
production release with an interactive confirmation. TypeScript checking,
the frontend preview build and the signup tests passed.
