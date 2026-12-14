# M5-9: account and API authorization core, session hardening

Status: implemented on branch `sr/m5-go-authz`, local and synthetic only. Scope is the owner's: origin and
anti-forgery checks, and server-side idle and absolute session limits. The password minimum is unchanged, no MFA
exists anywhere, and recent-password re-authentication is not built (open owner question, section 10).

Everything here is active only in the explicit new-schema mode. In the default mode the 100-route inventory,
every handler, every golden and the legacy binary are unchanged (`go test ./tests/contract/...` passes untouched).

## 1. The mode switch

| Setting | Meaning |
| --- | --- |
| `DATA_VERSION` | empty or `1`: legacy behaviour, none of the settings below is read. `2`: new-schema mode. Anything else stops the process at start-up. |
| `LOOKUP_RATE_PER_MINUTE`, `LOOKUP_RATE_PER_HOUR` | default 10 and 60 targeted lookups per account (whole numbers, minute not above hour). |
| `ALLOWED_ORIGINS` | new mode, required: an entry naming the default port (`https://host:443`, `http://host:80`) is refused with a clear error (browsers never send it, so it would never match); comma-separated exact origins (`scheme://host[:port]`). No wildcard, path, query or user info; scheme and host are lower-cased. Also becomes the CORS allow-list unless the caller supplied one. |
| `SESSION_ENVELOPE_KEY` | new mode, required: 32 random bytes, base64; all-zero or a repeated 1, 2, 4, 8 or 16 byte block is refused. HMAC key of the session envelope. |
| `SESSION_IDLE_TIMEOUT` | default `10m` (Go duration, at least 1 s). |
| `SESSION_ABSOLUTE_TIMEOUT` | default `12h`, at most 30 days, never below the idle limit. |

Validation (`config.Config.NewMode`) happens once at start-up in `app.New` and `candidate.NewStandalone`
(both return the error, so `cmd/server` and `cmd/candidate` stop with it). `newmode.Check` logs one line,
`data mode: new schema (DATA_VERSION=2); idle=... absolute=... origins=N`. If a router is nevertheless built over an
invalid configuration, every route answers 500 (fail closed, tested).

In the new mode the server talks only to the new schema: the routes that read old tables are replaced by a fixed
`501 {"error":"not_available_in_new_schema_mode"}` until the feature batch that ports them registers its own
handler (section 8). Kept as they are: sign-in, sign-up, session, sign-out, the four recovery routes (provider and
the new `*_recovery_grant` functions), `/api/health`, `/api/session-planner/analyze`, `/api/schematic-maker` and
`/api/planner-shares*` (no database). Served by this task: the eight routes of section 5, plus the replaced
`GET /api/account` and `PUT /api/profile`.

## 2. Packages

* `internal/authz`: policy layer. A `Caller` (the per-request client holding the signed-in user's own token) is
  passed in; every operation calls a foundation RPC as that user. No role table, no decision in Go beyond refusing
  malformed input earlier.
* `internal/http/guard`: origin rule, session envelope and limits, response hygiene.
* `internal/http/newmode`: composition. `Install(router, api)` registers the new routes, replaces handlers, and puts
  every handler behind one `guard.Guard`. Both stacks (the legacy router and `internal/candidate`) read their
  inventory from that router, so both serve the same behaviour (every end-to-end test runs on both).

## 3. Origin and anti-forgery rule

Applies to POST, PUT, PATCH, DELETE. Required when the request carries any session cookie (access, refresh,
recovery, envelope), and always for sign-in, sign-up, sign-out and the recovery routes (login CSRF needs no cookie).
A request with no cookie to any other route carries no ambient authority and is not checked (tablets and scripts).

1. `Origin` present (exactly one header): allowed only if equal, byte for byte, to a configured origin. `null`,
   another scheme, port or host, a trailing slash, a different case, a suffix or parent domain are refused.
   `Sec-Fetch-Site` and `Referer` are ignored when `Origin` is present.
2. `Origin` absent, `Sec-Fetch-Site` present: allowed only for `same-origin`; `same-site`, `cross-site`, `none`
   and unknown values are refused (the header cannot be set by page scripts).
3. Both absent: the `Referer` decides, by its origin matching a configured origin exactly (user info, other
   schemes and unparsable values are refused). Nothing at all: refused.

Refusal: `403`, `Content-Type: application/json`, `Cache-Control: no-store`, body exactly
`{"error":"origin_not_allowed"}` plus a newline.

Bearer-only tablet routes (exactly `GET /api/device-results` and `POST /api/device-results/upload`): exempt only when
an `Authorization: Bearer` header is present; the guard removes the `Cookie` header before the handler runs, so
cookies cannot be their authority (`TestTabletRouteNeverSeesCookies`). With cookies and no bearer the origin rule
applies. In the new mode these two routes currently answer 501 (old tables); batch D1 must keep them registered
through the guard.

Hygiene: `Cache-Control: no-store` on every response of the API in the new mode unless the handler set its own
value, and always when a response sets or clears a session cookie. The envelope cookie is `HttpOnly`,
`SameSite=Lax`, path `/`, and `Secure` under the same rule as the existing cookies (`r.TLS` or
`X-Forwarded-Proto: https`; unverified behind a real proxy, section 10).

## 4. Server-side session limits

### Design: a signed envelope, not a table

Cookies hold only the provider's tokens and nothing is signed by the server. The guard adds one cookie,
`decksupervisor_session`: `base64url(JSON) . base64url(HMAC-SHA256)` with the configured key (domain-separated).
Payload: `v`, `sid` (random), `ps` (the provider session id read from the access token), `iat` (start), `act` (last
foreground activity), unix milliseconds. It holds no token and no personal data.

Why an envelope: (a) the server keeps no state, so a restart, a second instance or a rolling deploy neither loses
nor grants anything, and no table (and no SQL, which this task may not add) is needed; (b) tamper proof, because a
client can read it but not change it, and replaying an older copy only has less time left, so a client can never
extend its own session by editing or replaying a cookie; (c) it fails closed: any missing, malformed, mis-signed,
oversized, future-dated or mismatched envelope on a request that carries tokens ends the session.
Why not a table: needs shared storage (new schema work) and a lookup per request, and a lost in-memory table would
sign everyone out or, worse, grant fresh time. Cost of the envelope: sign-out cannot revoke a copy held elsewhere
(the provider's local sign-out still kills the tokens, which the envelope never replaces), and each foreground
response re-issues the cookie.

The `ps` binding stops a stolen token pair from borrowing another person's fresh envelope: the request is refused if
the access token's `session_id` differs, and a refresh that yields tokens of another provider session is answered
401 with all cookies cleared. (The claim is read unverified; the provider verifies the token on every use.)

### Rules

* Sign-in and sign-up with a session create the envelope (`iat = act = now`; cookie lifetime = remaining absolute time).
* Every request carrying an access or refresh token is checked: valid while strictly less than the limit has
  elapsed. At exactly idle after `act`, or exactly absolute after `iat`, the session is over (tested to the
  millisecond with the injected clock, `Deps.Now`, which `app.New` and `candidate.NewStandalone` hand to the API).
* **Activity is an explicit allow-list.** `newmode.Routes` (`internal/http/newmode/routes.go`) classifies every
  route template as Stub, Replaced, Added or Retained, with an `Activity` flag. Only the ten routes of section 5
  (account, profile, staff link, lookup, the six appointment routes) are foreground. A request extends `act` only if
  its route is foreground, it arrived with a valid envelope, and the answer is not 401, 403, 501 or 5xx. Everything
  else is checked against the limits but never counted: `GET /api/auth/session` (the background refresh),
  `/api/health`, all `/api/planner-shares*` (the frontend polls and sends heartbeats), the 501 stubs, the retained
  analyse routes, static files and unknown paths (not behind the guard at all). A route missing from the table is a
  fixed 501 and not activity; `TestEveryRouteIsClassified` fails until it is listed, and
  `TestClassificationMatchesBehaviour` checks the table against what is served (100 legacy pairs: 4 replaced
  (account, profile, sign-in, sign-up), 22 retained, 74 stubs; plus 8 added).
* **Ending a session also ends it at the provider.** On idle, absolute or invalid-envelope expiry the guard calls the
  provider's local logout with the access token (if that fails, with a token refreshed from the refresh token), bounded
  to 3 s and best effort; the 401 is the same whatever happens, and a failure logs only the fixed text
  `guard: provider logout after expiry failed`. Residual: if the provider is unreachable at that moment, the refresh
  token stays valid at the provider until its own lifetime; the Go API still refuses it (the envelope is gone), but the
  provider would accept it directly. A tampered envelope presented with real tokens therefore also ends that
  session (an attacker holding the tokens can end it, not extend it).
* Expiry or any invalid envelope: all three cookies cleared (`Max-Age<0`), `401`, `Content-Type: text/plain`, body
  `Unauthorized\n`: the shape every existing 401 has. Two tabs share one cookie jar, so the first request of either
  tab clears it and both end; the other tab's next call finds no cookies.
* Sign-in, sign-up, sign-out and recovery are not blocked by stale cookies; sign-out and any response that clears
  the access cookie also clear the envelope.
* Clock skew between instances: a timestamp up to one minute in the future is tolerated, more is refused.

### Restart, several instances, rollback

* Restart: nothing is lost and nothing is granted. Elapsed time is in the cookie, so a restarted server enforces the
  same remaining time (`TestRestartDoesNotGrantFreshTime`, including a long outage).
* Several instances: all must share `SESSION_ENVELOPE_KEY` and have clocks within about a minute. A rotated or
  different key signs everyone out (fail closed); there is no dual-key window yet.
* First start in the new mode: legacy cookies have no envelope, so every browser is signed out once and signs in again.
* Rollback to the legacy binary: it ignores the unknown cookie; the limits stop applying (the legacy session lives
  as long as the provider's tokens, refresh renewed for 30 days), and the stale envelope cookie lapses at its own
  expiry. Signing in again after a roll-forward creates a fresh envelope. Nothing stored in the database is involved.
* Limits bind only the Go API: a holder of the tokens who talks to the provider or to PostgREST directly is not
  limited by the envelope; the provider's own lifetimes govern that.
* `X-Forwarded-Proto` is trusted for the `Secure` flag, as the existing cookies do, so the proxy must overwrite it.
* No key rotation: one key, no dual-key window; changing it signs everyone out.
* Not covered: a client that bypasses Go and calls the provider with a stolen refresh token (HttpOnly keeps it
  out of page scripts); the provider's own lifetimes are unverified.

## 5. Endpoints (new mode, JSON)

Sign-in and sign-up keep their legacy provider calls and cookies, but in the new mode answer with fixed codes and
cap the body at 8 KiB (`400 invalid_request`): every sign-in refusal (wrong password, unknown, unconfirmed, disabled)
is `401 {"error":"invalid_credentials"}`, an outage is `503 {"error":"unavailable"}`, sign-up refusals are
`400 {"error":"sign_up_rejected"}`, and an address that already exists gets the same `200 {"message":"Check your email
for a confirmation link."}` as a new address awaiting confirmation. What remains distinguishable: when the provider
auto-confirms (no email step) a new address gets a session and cookies while an existing one gets the message; with
confirmation required the two responses are identical in status, headers and body, but only the new address receives a
mail, and timing was not equalised. A weak password is distinguishable (it says nothing about existence). An
unconfirmed user can no longer be told apart from a wrong password (a usability cost, owner decision if unwanted).

All need a signed-in cookie session (else `401 {"error":"unauthorized"}`, or `503 {"error":"unavailable"}` when the
provider is down). Bodies are one JSON object of at most 8 KiB with unknown fields refused (except `PUT /api/profile`,
whose legacy contract ignores extras). Each calls the named RPC with the user's own token; the database decides.
Ids are lower-case UUIDs; anything else is `400 invalid_request` before any call.

| Route | Request | Success | RPC |
| --- | --- | --- | --- |
| `GET /api/account` | none | `200 {"profile":{id,email,first_name,last_name,preferred_location}\|null,"capabilities":{accountId,emailConfirmed,roles[{role,programId,scopes[{centreId}\|{familyId}]}],designations[{programId}],staffLinked}}`. `workflow_capabilities`, `account_type`, `invites`, `memberships` are gone (invites and memberships belong to batch A1). Capabilities describe screens; they never authorize. | `my_capabilities`, `profiles` row read |
| `PUT /api/profile` | `first_name`, `last_name`, `location?` | `200 {"profile":{...}}`; role fields cannot be written | `update_my_profile` |
| `GET /api/staff/link` | none | `200 {"linked":false}` or `{"linked":true,"employmentStatus","active"}`; `staff_ref` never returned | `my_staff_record` |
| `GET /api/accounts/lookup?email=&purpose=team_invite\|session_link&context=<uuid>` | query | `200 {"account":{"id","display_name"}}`; no match, unconfirmed target or wildcard: `404 not_found` | `lookup_account` |
| `POST /api/admin/appointments/programmers` | `staff_id`, `program_id` | `200 {"staffRole":{"id"}}`; retry returns the same id | `appoint_programmer` |
| `POST /api/admin/appointments/programmers/{id}/end` | `reason` (`ended`, `local_change`, `citywide_revocation`, `appointment_ended`) | `204`; repeat is a no-op | `end_staff_role` |
| `POST /api/admin/management-scopes` | `staff_role_id`, exactly one of `centre_id`, `family_id`, `effective_to?` | `200 {"scope":{"id"}}`; retry returns the same id | `add_management_scope` |
| `POST /api/admin/management-scopes/{id}/end` | `reason` | `204`; repeat is a no-op | `end_management_scope` |
| `POST /api/appointments/supervisors` | `staff_id`, `program_id`, `scope_id`, `part_time_confirmed` (must be `true`) | `200 {"designation":{"id"}}`; retry by the same programmer returns the same id | `designate_supervisor` |
| `POST /api/appointments/supervisors/{id}/revoke` | `{}` or `reason` | `204`; repeat is a no-op | `revoke_designation` |

Lookups are limited per account before the database is asked: by default 10 a minute and 60 an hour
(`LOOKUP_RATE_PER_MINUTE`, `LOOKUP_RATE_PER_HOUR`), sliding windows, injectable clock. Every attempt counts, refused
ones included, so a client that keeps hammering stays locked out. Refusal: `429 {"error":"rate_limited"}` with
`Retry-After`. The counters are process memory: a restart or a second instance starts from zero (residual risk;
a shared limiter is later work). `search_part_time_staff` has no endpoint yet; whoever adds one must use the same limiter.

The first call and a retry are both `200` (the RPCs return the existing id and do not say which it was).
Not built here: N-01 to N-05 (admin staff and link tools), N-07 staff search, N-15 to N-17, appointments list.

## 6. Database errors to API errors

The body of an error depends only on its code, never on the database message or the id, so an unknown and a
forbidden id are byte-identical (`TestUniformDenialBodies`).

| Database signal | Status and body | Meaning |
| --- | --- | --- |
| `42501` | `403 {"error":"not_allowed"}` | any refusal of authority (admin only, no scope, not the appointing programmer, unusable account, unknown id seen by a caller without authority) |
| `P0002` | `404 {"error":"not_found"}` | reached only by a caller who already holds the authority (an admin naming an unknown id) |
| `22023` | `400 {"error":"invalid_request"}` | bad argument |
| `55000`, `23xxx` | `409 {"error":"conflict"}` | wrong state (full-time target for a supervisor, part-time programmer, unknown or inactive designation target) |
| `40001` | `409 {"error":"stale"}` | stale revision (none of these RPCs raises it yet) |
| `PGRST301/302`, HTTP 401 | `401 {"error":"unauthorized"}` | token not accepted |
| provider outage | `503 {"error":"unavailable"}` | |
| anything else | `502 {"error":"upstream_error"}` | no detail |

Origin refusal and the limit expiry have their own shapes (sections 3 and 4). `lookup_account` answers a caller who
may not look up with `403` whatever the address, so the answer reveals nothing about the address.

## 7. Lines changed outside the new packages

* `internal/http/router.go`: import and one line before `return r`: `newmode.Install(r, api)` (no-op by default).
* `internal/app/app.go` (+8 / -1): import, `newmode.Check` (returns the error), CORS origins from the mode when
  none were supplied, and `Now: deps.Now` into `handlers.Deps`.
* `internal/candidate/candidate.go` (+8 / -1): the same in `NewStandalone`.
* `internal/config/config.go`: two lines (`newMode` field and its load); the rest is the new `config/newmode.go`.
* `internal/http/handlers/api.go`: `Deps.Now`, `API.now`; new file `handlers/newmode_access.go` (accessors).
* `internal/services/supabase/client.go`: `APIError.Code` (the SQLSTATE of the error body), set only where the
  message was already parsed. No message or status changed.

## 8. What later feature batches must call

```go
// internal/authz
func GetCapabilities(ctx context.Context, c Caller) (*Capabilities, error)
func GetStaffLink(ctx context.Context, c Caller) (*StaffLink, error)
func AppointProgrammer(ctx context.Context, c Caller, staffID, programID string) (string, error)
func EndProgrammerAppointment(ctx context.Context, c Caller, staffRoleID, reason string) error
func AddManagementScope(ctx context.Context, c Caller, staffRoleID, centreID, familyID string, effectiveTo *time.Time) (string, error)
func EndManagementScope(ctx context.Context, c Caller, scopeID, reason string) error
func DesignateSupervisor(ctx context.Context, c Caller, staffID, programID, scopeID string, partTimeConfirmed bool) (string, error)
func RevokeDesignation(ctx context.Context, c Caller, designationID, reason string) error
func LookupAccount(ctx context.Context, c Caller, email, purpose, contextID string) (*Account, error)
func Map(err error) *Error // any Caller error -> uniform *Error{Status, Code}; Body() is the fixed JSON
```

`Caller` is satisfied by `*supabase.Client` from `api.Clients().FromRequest(r)`: always the user's own token, never
the service key, for anything the database should authorize. A batch ports a route by editing `router.go`'s handler
for it and adding its template to `newmode`'s `own` set (or the `retained` list if the old handler is still valid);
until then the route answers 501. Handlers must answer failures through `authz.Map`, never with the database text.

## 9. Tests (all `go test`; no server outside loopback and the temp socket)

`backend/tests/authz-qa/` builds a real PostgreSQL (`initdb` in `/tmp/authz-qa.*`, unix socket, port 55446),
runs `scripts/db-build.sh --with-auth-stub` into `swimtest_authz`, starts the fake Auth provider v2 (mirror into
`auth.users`, so the database trigger gives the roles), and `postgrest.py`, a copy-and-extend of the QA wrapper
idea (generic RPC and two tables, the user's token checked with the provider, role `authenticated` with the real
claims). One reverse proxy gives the Go server a single `SUPABASE_URL`. The synthetic world: central admin, two
programmers (Cedar and Maple scopes), a designated supervisor, two eligible part-time staff, a plain Instructor,
an unconfirmed and a disabled account. Everything is removed at the end.

| Acceptance item | Tests |
| --- | --- |
| sign-up gives one Instructor, retry does not duplicate, metadata ignored | `TestSignUpOneInstructorRetryNoDuplicate` |
| four roles sign in with password only | `TestFourRolesSignInPasswordOnly` (x2 stacks) |
| programmer cannot appoint; supervisor cannot designate | `TestProgrammerCannotAppointProgrammer`, `TestSupervisorCannotDesignate` (x2) |
| Cedar-Swimming programmer denied elsewhere | `TestCedarProgrammerDeniedElsewhere` (x2) |
| admin operations, idempotent retries | `TestCentralAdminAppointsEndsAndScopes`, `TestProgrammerDesignatesRevokesIdempotent` |
| revocation effective on the next request | `TestRevocationEffectiveOnNextRequest` |
| unconfirmed gives no shared access; disabled gives nothing | `TestUnconfirmedAndDisabledAccounts` |
| uniform denial bodies, byte for byte | `TestUniformDenialBodies` (x2), `TestErrorMappingTable` |
| lookup exact match only | `TestLookupExactMatchForTeamOwner` (x2) |
| origin matrix (method x origin x cookie x route class) | `TestOriginMatrix` (1,200 subtests over 25 header cases, 12 routes, cookie or none, 2 stacks), `TestOriginAllowedTable`, `TestSafeMethodsIgnoreOrigin` |
| tablet bearer-only exempt, cookies not authority | `TestTabletRoutesBearerOnly` (x2), `TestTabletRouteNeverSeesCookies` |
| no-store, Secure behind proxy | `TestSessionResponsesAreNoStoreAndSecureBehindProxy` (x2) |
| idle expiry at exactly the limit | `TestIdleExpiryAtExactLimit` (x2), `TestEnvelopeSealOpenAndLimits` |
| activity extends, background refresh does not | `TestForegroundActivityExtendsIdle`, `TestBackgroundRefreshIsNotActivity` (x2) |
| absolute limit regardless of activity | `TestAbsoluteLimitEndsSessionDespiteActivity` (x2) |
| two tabs both end | `TestTwoTabsBothEnd` |
| tampered or foreign envelope; replay; binding | `TestTamperedOrForeignEnvelopeRejected` (9 variants), `TestOldEnvelopeCannotExtendSession`, `TestEnvelopeBoundToItsProviderSession` |
| restart, sign-out, configuration | `TestRestartDoesNotGrantFreshTime`, `TestSignOutEndsSessionAndReplayFails`, `TestEnvelopeCookieAttributesAndConfig`, `TestNewModeSwitch` |
| default mode unchanged, bad mode refuses to start | `TestDefaultModeInventoryUnchangedAndNewModeAdds`, `TestInvalidModeRefusesToStart` |
| no private data in logs | `TestNoPrivateDataInLogs` (runs last; emails, names, ids, password, tokens, keys) |

Added after review: `TestBackgroundTrafficNeverKeepsSession` (8 background classes x 2 stacks, plus static),
`TestFailedForegroundRequestsDoNotExtend`, `TestLookupRateLimit`, `TestExpiryEndsProviderSession`,
`TestSignInAndSignUpFixedCodes`, `TestTabletProbeNeverSeesCookies` (a test-only handler mounted on the exempt routes
through `newmode.SetTestHandler`, a seam that is empty in production), `TestLogScannerDetectsPlantedLeaks`,
`TestEveryRouteIsClassified`, `TestClassificationMatchesBehaviour`, `TestUnclassifiableRouteFailsClosed`,
`TestNewRefusesInvalidNewModeConfiguration`.

Without `initdb`, `psql` or `python3` the end-to-end tests skip with a message (they do not pass silently).

## 10. Not done, unverified, open

* Real GoTrue (token `session_id` claim, `/user` and refresh behaviour, ban semantics), hosted lifetimes and
  provider configuration: not observed. The fake provider's `auth_time` claim is not a GoTrue claim.
* Reverse proxy: `X-Forwarded-Proto` is trusted exactly as the existing cookies trust it; real proxy header handling,
  `Host` rewriting and real `Origin` values of the hosted front end were not seen. The production `ALLOWED_ORIGINS`
  must list the real front-end origin (same-origin production still sends an `Origin` on POST).
* **Open owner question (Q6):** recent-password re-authentication for appointments, designations and revocations is
  not built and nothing in these endpoints reads `auth_time`.
* Rate limits (lookup, recovery, sign-in), reset or appointment notifications to the account owner, and
  cross-instance recovery throttling: none; counters remain process-local.
* Out by owner decision: password policy (minimum unchanged), MFA, the sign-up "User already registered" reply and
  the sign-in outage-to-401 mapping (frozen defects).
* Simultaneous refresh (a rotated token discarded by `supabase/client.go`) is not fixed: legacy handlers other than
  `GET /api/auth/session` still drop rotated tokens. Sign-out interruption is client-side.
* Recovery in the new mode keeps its legacy handlers; its flow against the new `password_recovery_grants`
  functions was not run end to end here, and "recovery preserves roles" is not among these tests.
* Candidate and legacy stacks are tested with the guard; the candidate's own request logging was captured in the
  log scan only for the requests these tests made.
* Two sessions of one account in two browsers have independent envelopes; revoking the provider session of one does
  not end the other (provider semantics).
* Legacy-table routes answer 501 in the new mode until each batch ports them; the two tablet routes included.
* Design choice to revisit: an unknown id is `404 not_found` only for a caller who already holds the authority (an admin);
  every caller without it gets the identical `403`. If the owner prefers one body for both even for admins, map `P0002` to 403 in `authz.Map`.
* No schema gaps were found for this task: every function used exists with the granted EXECUTE for `authenticated`
  (`my_capabilities`, `my_staff_record`, `update_my_profile`, the appointment RPCs, `lookup_account`).
  Observed, not a gap: `lookup_account('session_link')` needs the schedule block's `session_responsible`, which exists
  in the 0100-0199 block and was not exercised here.
