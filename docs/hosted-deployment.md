# Hosted backend releases

| Target | Branch | Private file | Fly app |
| --- | --- | --- | --- |
| develop | develop | `.env.develop` | `decksupervisor-develop` |
| production | main | `.env.production` | `decksupervisor` |

Use the repository root on Linux with Git, Python 3.10+, Bash 5, Go matching
`backend/go.mod`, sha256sum, PostgreSQL 17+ client tools, system CA certificates,
curl and Fly CLI (`fly`). Authenticate Fly with an account or token scoped to
the intended app. The app must already exist. Keep separate projects, credentials
and backups for each environment.

See the [development verification record](qa/hosted-supabase.md) and [release review](qa/hosted-deployment-review.md) for the initial checks and open dashboard steps.

## Set up development

Use only `https://test.decksupervisor.ca` to test the hosted development frontend.
The [Vercel rewrites](../frontend/vercel.json) route that hostname to the
development API. Other hostnames, including generated preview aliases, fall
through to the production API. Verify the custom domain points to the intended
frontend revision before testing. The backend release helper never publishes
the frontend or changes these routes.

1. Compare the Supabase dashboard project reference and **session** pooler host
   against `scripts/hosted/develop`. These tracked pins are independent of the
   credentials. Use the dedicated project for this schema. Never point the
   runner at an older application database or import archived SQL.
2. For a **new** file only, run `install -m 600 .env.example .env.develop`.
   Edit privately. Use one unquoted `NAME=value` per line without whitespace,
   shell expansion, duplicate names or inline comments. The helper never sources
   the file or merges it with local settings. Keep these files out of Git,
   Docker, frontend builds, support tickets and logs.
3. Set `SUPABASE_URL` to `https://<ref>.supabase.co` and copy that project's
   publishable and secret keys into the matching fields. Only the server gets
   the secret key. Existing backend installations can still use
   `SUPABASE_ANON_KEY`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   or `SUPABASE_SERVICE_KEY`. Prefer modern keys. The helper accepts these aliases and legacy JWT keys with matching project and role claims. Supply one name per setting.
4. Set `DATABASE_URL` to
   `postgresql://postgres.<ref>:<encoded-password>@<session-pooler>:5432/postgres?sslmode=verify-full`.
   Replace the entire password placeholder, including any brackets, with
   the password after percent-encoding reserved characters. This credential
   stays on the migration host. The runner verifies the pooler hostname and
   certificate using the tracked [Supabase public CA](../scripts/hosted/prod-ca-2021.crt).
   Transaction pooling on port 6543 cannot hold the lock.
5. Generate three independent 32-byte random values with a password manager,
   standard base64 encoded, for `CUSTOM_ROSTER_PEPPER`, `SESSION_ENVELOPE_KEY`
   and `AUTH_RECOVERY_KEY`. Preserve existing values across releases. Changing
   them can invalidate roster lookups, active sessions or recovery cookies.
6. Set `ALLOWED_ORIGINS=https://test.decksupervisor.ca` and
   `SUPABASE_RECOVERY_REDIRECT_URL=https://test.decksupervisor.ca/reset-password`.
   Set Supabase Auth's site URL to the browser origin and allow that exact
   recovery URL. Keep email confirmation enabled. Confirm signup by email,
   then sign in. Never enable synthetic auth flags for hosted users.
7. In Supabase Auth, use this link in the **Reset Password** email template.
   The reset form reads the token hash and recovery type from the query
   string and verifies them when the user submits a new password.

   ```html
   <a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&amp;type=recovery">Reset password</a>
   ```

8. Configure the project's email delivery provider. Before opening the site
   to users, use a disposable account with a real mailbox to check signup
   confirmation and password reset delivery. Verify that expired and reused
   links fail, the password policy is enforced and the new password works.
   Keep links and tokens private. See the [recovery checklist](qa/cycle-2/DEC-66.md#required-configuration-before-use)
   for the mailbox checks. Use this guide's ordered migrations for the schema.

## Routine releases

```bash
python3 scripts/test-deploy.py
./scripts/deploy.sh develop --dry-run
./scripts/deploy.sh develop
```

A dry run runs backend tests, verifies both keys against the pinned project with read-only Auth requests and reads the real migration ledger.
It makes no database or Fly changes. Development dry runs also work on
`optimize`. A real release requires a clean checkout on the expected branch.
Confirm the printed target and migration list, verify the backup and coordinate
one release at a time. The helper tests the backend, validates the Fly app,
applies pending migrations, stages only runtime secrets via stdin and deploys
the Go backend using `fly.toml` and `backend/Dockerfile`. It checks
`https://<app>.fly.dev/api/health` for the expected JSON. Verify sign-in,
an authorized read, signup confirmation and recovery through the matching
frontend after release. The health endpoint only checks HTTP service availability.
Frontend publishing, administrator provisioning and account imports are separate.

The API's rate limits are per process. The release checks the Fly app's
Machine count before applying migrations and again after deploying. An empty
app is allowed for the first rollout. Otherwise keep exactly one Machine,
including suspended Machines. If the count is wrong, inspect the app's scale
before retrying. The helper never automatically removes Machines.

## Schema changes and recovery

Add a new higher-numbered `backend/migrations/NNNN_name.sql` following the
[migration guide](../backend/migrations/README.md). Test with
`bash scripts/test-schema.sh`. Use backwards-compatible changes because the
previous server runs during migration. The first run requires no application
objects in public or app_private, a real auth.users table and no synthetic data.
The runner seals API defaults before creating application objects. Every file
and its SHA-256 ledger entry commit together under the existing migration locks.
Successful release logs show migration versions, names and counts. SQL query
results stay private. Before staging Fly secrets, the runner requires zero rows
from `app_private.grants_audit()`, `app_private.policy_audit()`,
`app_private.migration_order_check()` and `app_private.definer_exposure_audit()`.
This check also runs when there are no pending migrations. If it fails, review
the four checks privately and resolve the cause before retrying.

On failure, stop and inspect the failed stage. Subprocess output is limited
to avoid disclosing secrets. Reproduce test failures with `cd backend && go test ./...`.
For connection failures check the project, password encoding and session
pooler. If the database certificate changes, check the project's CA against
[Supabase's SSL guidance](https://supabase.com/docs/guides/platform/ssl-enforcement)
and review any required CA update. Never disable TLS. Restore missing or changed migration
files from release history. Never edit applied checksums or clear the ledger.
Earlier migrations remain committed after a failed file. Fix the cause and
repeat the dry run before retrying. For a failed Fly rollout check app status,
staged secrets and logs privately. Reapply the intended values before retrying.
Restore a compatible prior image if necessary and use forward migrations for
schema fixes. Coordinate any database restore from a verified backup separately.
If a credential is exposed, rotate it at its source, update the private file
and redeploy. Review the impact of key rotation first.

## Production transition

Production is deliberately disabled until the owner verifies a separate
Supabase project. Review its backup and restore plan, existing schema and data
migration needs before cutover. A nonempty legacy database requires a separate
migration plan. Replace the two placeholders in `scripts/hosted/production` with
the verified project reference and session pooler host separated by one space
in a reviewed commit. Prepare `.env.production` as above with distinct credentials,
production origins and the matching Auth URLs. Check existing Fly secrets for
obsolete overrides. Promote the tested revision to `main` through normal review.

```bash
./scripts/deploy.sh production --dry-run
./scripts/deploy.sh production
```

The real command requires an interactive confirmation naming the production
project before changes. Check the deployed backend before switching frontend
traffic. Never copy development data, account sessions or secrets into production.
