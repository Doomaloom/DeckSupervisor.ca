# Hosted backend deployment review

All five findings were accepted on `optimize`.

| Finding | Decision and evidence |
| --- | --- |
| High · QA could inherit hosted credentials | `backend/internal/config/config.go` prefers modern keys. Clear inherited provider settings before `scripts/schema-qa.sh` and `scripts/release-rehearsal.sh` launch children. The regression test supplies conflicting synthetic keys to both launchers. |
| High · Recovery setup omitted the email link | The reset form needs the token hash in the query string. [Hosted setup](../hosted-deployment.md#set-up-development) now includes the Reset Password template from [DEC-66](cycle-2/DEC-66.md) and real mailbox checks for delivery, expiry, reuse, password policy and login. |
| Medium · A Fly release could leave multiple Machines | Each process has independent rate limits. `scripts/deploy.py` checks the count before applying migrations and after rollout. The first release can start with zero Machines. A suspended Machine counts. Automatic downscaling could remove a running Machine, so the script stops on a mismatch. |
| Medium · Signup promised immediate access | `SignIn.component.tsx` explains that the user may need email confirmation. `SignIn.test.tsx` checks the hosted hint, local testing instructions and both signup outcomes. |
| Medium · Successful migrations exposed query output | `scripts/db-build.sh` suppresses hosted SQL output. `scripts/deploy.py` prints only migration names, versions and counts from the runner. The `psql` stub emits synthetic query results, including a row formatted like progress. |

## Additional findings during verification

- A bracketed database password placeholder triggered a generic parser error. The release now names `DATABASE_URL` and gives encoding guidance without printing the input. The session pooler uses the tracked Supabase public root certificate with full hostname verification.
- After applying migrations, the runner checks grants, policies, migration order and definer exposure while it still holds the build lock. Missing, malformed or nonzero results stop the release before secrets are staged.
- The authorization suite caught different signup responses for pending and existing accounts. `backend/internal/services/auth/service.go` treats a structured `user_already_exists` signup refusal like a pending email confirmation. Both return the same HTTP 202 body without cookies. Weak passwords and malformed errors still return 400. Provider outages and rate limits return 503.

## Local checks

The synthetic release suite in `scripts/test-deploy.py`, all 27 SignIn tests and focused Go tests in `internal/http`, `internal/services/auth` and `tests/authz-qa` passed. Both routers were exercised. The disposable PostgreSQL suite built all 95 migrations and passed its migration runner, upgrade and replay checks. Mock release tests use isolated files and stub commands. Real mailbox delivery and the Fly rollout require separate verification.
