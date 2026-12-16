# Authentication and sessions

**Partly up to date.** DeckSupervisor keeps sign-in tokens out of application JavaScript and separates password recovery from ordinary sign-in. The target protects shared computers between shifts and strengthens passwords and recovery. No account type will require a second factor.

## Personal DeckSupervisor accounts

Under [D10 and D12](decisions.md#q7-identity-and-sign-in-policy), **anyone can register and everyone receives the Instructor role at signup**. Each person uses an independent DeckSupervisor account without employer single sign-on. [D19](decisions.md#q6-database-strategy) keeps Supabase Auth as the sign-in provider. Laravel Go verifies the session and applies the app's staffing rules.

**Proposed access limits.** Instructor status begins even if email confirmation is pending. As an implementation default, verify control of the email address before shared access. A verified address alone gives no staff authority. [D21](staffing.md#accounts-schedules-and-teams) allows account use without joining a Team. Registration alone creates no staff directory link or entitlement to other people's schedules. A deck supervisor can link an instructor directly to their assigned classes. A programmer can separately invite the person to a Team. Signing in, accepting an invitation and linking classes remain independent operations.

Under [D11](decisions.md#q6-database-strategy), only accounts and verified staff identity links carry into a [new schema](database.md). The proposal gives each retained account a fresh Instructor role. Elevated roles, assignments, tablet grants and operational records do not carry over. No migration or account changes are authorized.

**Proposed implementation.** Have the server assign Instructor exactly once per provider and account ID, including when signup retries. Ignore role requests in [user-editable metadata](https://supabase.com/docs/guides/database/postgres/row-level-security). Keep schedule links independent of Team membership. The [profile schema](../../archive/backend/supabase_tables.sql) makes email unique, but matching addresses alone cannot establish a staff link.

**Test with synthetic accounts.** Repeat signup, confirm email and reset the password. Check for one Instructor role and no shared records at each step. Repeat with a retained former programmer. Their verified staff link should survive without restoring elevated access.

## What the review establishes

At `69061f9`, 12 focused frontend tests and 21 Go service and handler tests passed with local fixtures. The disposable PostgreSQL permissions and rollback suite also passed. They cover [background refresh](../../frontend/src/lib/auth/authClient.test.ts), [provider outages](../../backend/internal/http/handlers/auth_outage_test.go), [sign-out](../../backend/internal/http/handlers/auth_test.go) and [recovery](../../backend/internal/http/handlers/recovery_test.go). The review did not inspect production. NIST and [OWASP ASVS 5.0](https://owasp.org/www-project-application-security-verification-standard/) provide benchmarks for [Q7](decisions.md#q7-identity-and-sign-in-policy). City requirements still need confirmation.

**Before a future rollout, verify the hosted configuration.** The local branch uses isolated fixtures and records hosted settings as unverified. Check registration against D12. Record confirmation requirements, password rules, enabled factors, token and session lifetimes, rate limits, reset templates and allowed redirects. Compare deployed database policies with the SQL in this repository. Keep secrets out of the record.

## First priority · Shared computers

The [sign-in form](../../frontend/src/shared/pages/SignIn/SignIn.component.tsx) offers email and password registration and sign-in. [Go](../../backend/internal/http/handlers/auth.go) sends credentials to Supabase and returns user and expiry details to JavaScript. The [authentication service](../../backend/internal/services/auth/service.go) checks the user with Supabase and can refresh the session. It sets HttpOnly, SameSite=Lax cookies, with Secure conditional on HTTPS detection.

The refresh cookie gets another 30 days when reissued. An [open tab](../../frontend/src/lib/auth/authClient.ts) schedules a session check after access expiry, even if the user walked away. [Supabase inactivity](https://supabase.com/docs/guides/auth/sessions) measures time between refreshes. An unattended tab can therefore keep a session alive.

| Risk | Proposed change and acceptance check |
| --- | --- |
| A second employee inherits an open shift | Enforce [idle and absolute limits on the server](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). Exclude background refresh from user activity. Leave two tabs unattended through a refresh. Both must lock and require fresh verification. Apply the [10-minute idle lock, 15-minute offline lock and 8-hour maximum roster recovery window](privacy.md#proposed-lifecycle-for-a-shift). |
| Sign-out is interrupted | The browser clears in-memory identity even if the request fails. Go attempts local provider sign-out and ignores provider errors. Lock immediately, clear roster copies, isolate encrypted pending edits under D30 and retry unresolved sign-out before restoring access. Disconnect during logout, reload, reconnect and switch users. No old roster should appear. |
| Two requests refresh at once | The [data client](../../backend/internal/services/supabase/client.go) discards a rotated refresh token while the session handler writes cookies. Coordinate refresh and cookie updates. Test simultaneous requests from two tabs at expiry and a late response after logout. |

The [server](../../backend/cmd/server/main.go) allows cross-origin browser access for localhost. The [router](../../backend/internal/http/router.go) shows no central check against cross-site request forgery. Test [server-side origin checks and anti-forgery tokens](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) on browser changes, including sign-in. Handle tablet credentials separately. Verify Secure cookies through the proxy, prevent caching of session responses and reject changes from untrusted origins.

## Second priority · Passwords and recovery

The [reset form](../../frontend/src/shared/pages/ResetPassword/ResetPassword.component.tsx) and [Go handler](../../backend/internal/http/handlers/recovery.go) set a six-character minimum. Registration delegates password policy to Supabase. The provider may reject passwords that pass these local checks.

Use [NIST SP 800-63B-4, section 3.1.1](https://pages.nist.gov/800-63-4/sp800-63b.html) as the baseline. Require 15 characters wherever a password alone can sign someone in. The eight-character minimum applies only when a second factor is always required. Support at least 64 characters, spaces, paste and password managers. Reject common, predictable and compromised passwords. Avoid mandatory character combinations and routine password changes. Require a change if there is evidence of compromise. Check [provider capabilities](https://supabase.com/docs/guides/auth/password-security) and test identical rules at registration and reset, including long Unicode passphrases.

Keep the generic recovery reply, [server-selected redirect](../../backend/internal/services/auth/recovery.go), encrypted recovery cookie and [single-use grant](../../archive/backend/supabase_recovery.sql). The grant lasts at most 15 minutes after verification. The original email link has its own provider lifetime.

- Recovery counters live in one Go process. Verify [provider rate limits](https://supabase.com/docs/guides/auth/rate-limits) behind the proxy and coordinate account throttling across instances. Check that several staff sharing one connection can still sign in.
- The [reset page](../../frontend/src/shared/pages/ResetPassword/ResetPassword.logic.ts) removes the link secret after verification. Exclude it from logs, analytics and referrers. Test [consistent responses and timing](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html), concurrent submissions, expired links and a reset notification to the account owner.
- After a successful reset, Go requests sign-out on every device and ignores provider errors. [Issued access tokens can outlive sign-out](https://supabase.com/docs/guides/auth/signout). Verify earlier sessions and outstanding recovery grants lose access after reset, including on a second device. Require a live session check for sensitive actions.

## Third priority · Stronger sign-in

**Resolved · [D23](decisions.md#q7-identity-and-sign-in-policy).** No Instructor, supervisor, programmer or central admin must enrol in MFA. Keep password sign-in available for every role. No personal phone, hardware key or second-factor enrolment is a condition of using the app.

**Tradeoff.** A stolen password can let another person sign in. A password-only flow lacks the [phishing resistance of a cryptographic authenticator](https://pages.nist.gov/800-63-4/sp800-63b.html). For the implementation, require a recent password check for sensitive account changes and elevated appointments. Rate-limit retries, notify the account owner of security changes, log role changes without confidential contents and revoke affected sessions after recovery. A password recheck is still one factor.

Test all four roles without MFA enrolment. Verify that recovery preserves current permissions and never reactivates a removed assignment. Respect any existing provider factors on retained accounts. Check the actual provider settings before rollout. Never silently disable an enrolled factor or claim the site meets a two-factor standard.

## Who can work a shift

Today [React](../../frontend/src/app/providers/AuthContext.tsx) exposes both workflows to both account types. [Database policies](../../archive/backend/supabase_instructor.sql) check session editing rights or active instructor links for class reads.

Under [D13 and D14](decisions.md#q2-permissions-and-coverage), a central administrator designates programmers. Programmers can mark part-time staff as supervisors. Programs can add roles as they grow. Camps may need a different structure.

**Proposed checks.** Enforce the grant rules on the server. Store roles separately from assignments. Record who granted or revoked each role, when and for what scope. [Check permissions on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html). Test that someone with only the Instructor role cannot designate a programmer, a supervisor without an assignment sees no roster, the next online request reflects a revoked appointment and a new Camps role inherits no Swimming permissions.

Under [D15](decisions.md#q2-permissions-and-coverage), Swimming supervisor eligibility applies citywide. Check the active designation and the assignment or coverage for the requested shift. Ending coverage removes access to that shift while keeping the designation. Only the appointing programmer while still responsible, or a central admin, can revoke the designation under [D22](staffing.md#accounts-schedules-and-teams).

Under [D9 and D25–D27](decisions.md#q2-permissions-and-coverage), only an accepted arrangement grants substitute access. Check it on every request, including exports and handoff claims. Enforce the covered role and interval from 30 minutes before to 30 minutes after the shift. Test a cancellation after the preparation window begins. Retain the review history.

A [tablet code](../../backend/internal/http/handlers/device_shares.go) retrieves a package. It establishes no individual staff identity. [Results grants](../../archive/backend/supabase_results_sync.sql) default to 12 hours for reads and 30 days for uploads. As documented in the sibling tablet project's `README.md` under “Shift login and logout” at `a202064`, logout retains local work. Queued uploads can retry at another instructor's login. On reassignment or offboarding, remove affected assignments, revoke related tablet grants and verify that each access path closes. Keep pending work attributed to its original assignment and require review if authorization has ended.
