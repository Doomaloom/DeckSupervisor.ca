# Fake Auth provider v2 (test only)

A standard-library Python 3 server that speaks the subset of Supabase Auth (GoTrue) the backend uses, plus test controls. It replaces nothing in production and talks to nothing outside the machine.

The old provider `backend/tests/instructor-qa/provider.py` is untouched and still used by `scripts/instructor-qa.sh`. This one does **not** duplicate that provider's PostgREST adapter (real PostgreSQL with row-level security). It serves only the one-use recovery-grant ledger the password reset needs, from the same origin, with in-memory rows (see "Minimal PostgREST").

Files: `provider.py`, `selftest.py`, `go_integration.py`, this file, and `scripts/fake-auth.sh`.

## Run

```
python3 backend/tests/fake-auth/selftest.py          # exit 0 = pass; about 6 s (including the PostgreSQL mirror check when initdb is on PATH)
python3 backend/tests/fake-auth/go_integration.py    # builds backend/cmd/server, drives it through the real HTTP API; exit 0 = pass
scripts/fake-auth.sh --port 18083 --seed-personas    # foreground provider, per-run keys written to a private file under /tmp
```

Directly: set `FAKE_AUTH_ANON_KEY`, `FAKE_AUTH_SERVICE_KEY` (synthetic, different from each other; `sb_publishable_…`/`sb_secret_…` shaped values work with the Go configuration) and optionally `FAKE_AUTH_CONTROL_TOKEN` (at least 16 characters, different from both keys), then `python3 provider.py --port N`. Point the backend at it with `SUPABASE_URL=http://127.0.0.1:N`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. The provider prints `fake-auth listening on http://127.0.0.1:PORT …` and nothing secret. SIGTERM or SIGINT stops it cleanly (exit 0).

Options: `--port` (default 18083, `0` = ephemeral; refuses 8080, 5432, 5193, 18080-18082 and 55439-55444), `--frozen-clock`, `--start-time`, `--seed-personas` (the four QA accounts of the old provider with the same fixed ids and synthetic password), `--state-dir` (accounts only; must be under `/tmp` or the system temp dir; file mode 0600), every runtime setting below as `--setting-name`, and the mirror flags.

## Safety

- Binds 127.0.0.1 only (not configurable). No outbound network calls; the only subprocess is `psql` to a socket directory or loopback, and only when the mirror is on.
- State is in memory. The JWT signing secret is random per run, so tokens from an earlier run never validate.
- Every address must be `…@example.test`, `…@*.example.test` or `…@*.invalid` (including sign-in and recovery). Anything else gets 422 `validation_failed` naming the rule, so a real address can never be entered.
- The request log records method, path, status, the names of query parameters (the values only of `grant_type`, `scope`, `type`), and the credential class of `apikey` (`anon|service|invalid|none`) and `Authorization` (`user|anon|service|invalid|none`). Never tokens, passwords, emails or bodies. Control calls are not logged.

## Endpoints

"Go uses" = the backend sends it today (`internal/services/auth`, `customrosters`).

| Endpoint | Behaviour | Go uses |
| --- | --- | --- |
| `GET /auth/v1/health` | no key needed | no |
| `GET /auth/v1/settings` | `mailer_autoconfirm` reflects `signup_mode` | no |
| `POST /auth/v1/signup` | `signup_mode=immediate`: session JSON (`access_token`, `refresh_token`, `expires_in`, `expires_at`, `user`). `confirm`: the bare user object, no session, confirmation mail in the outbox. Duplicate: 422 `user_already_exists` "User already registered". `data` is stored as `user_metadata` and never affects `role`. | yes |
| `POST /auth/v1/token?grant_type=password` | wrong password and unknown user give the same 400 `invalid_credentials` / `invalid_grant` "Invalid login credentials"; unconfirmed 400 `email_not_confirmed`; disabled 403 `user_banned` | yes |
| `POST /auth/v1/token?grant_type=refresh_token` | rotation, reuse detection, grace interval, session limits | yes |
| `GET /auth/v1/user` | needs `Authorization: Bearer <access token>`; checks signature, `exp`, session, user, ban | yes (also `customrosters` with the service key as `apikey`) |
| `PUT /auth/v1/user` | `password` (same-password 422, minimum length 422), `data` merged into `user_metadata`; `email` change answers 422 (not emulated) | yes (password only) |
| `POST /auth/v1/logout?scope=global\|local\|others` | default `global`; 204; invalid scope 400 | yes (`local`, and default for reset) |
| `POST /auth/v1/recover` | always 200 `{}`; mail to the outbox only for an existing, enabled account; `redirect_to` recorded | yes |
| `POST /auth/v1/verify` | JSON body `type` = `recovery` or `signup` and `token_hash`; returns a session; bad, expired, spent or superseded token: 403 `otp_expired` "Email link is invalid or has expired" | yes (`recovery`) |
| `GET/POST /auth/v1/admin/users`, `GET/PUT /auth/v1/admin/users/{id}` | service key only (anon: 403 `not_admin`); create, read, list, `email_confirm`, `ban_duration` (`none`, `24h`, …), `password`, `user_metadata`. DELETE is not emulated (404): accounts are only ever disabled | no (none found in the Go code) |
| any other `/auth/v1/…` | 404 `not_found` | |

Missing `apikey`: 401 `{"message":"No API key found in request",…}`; wrong: 401 `{"message":"Invalid authentication credentials"}`. The anon and service keys are both accepted on every keyed endpoint, as the Go code sends either. Responses carry `Cache-Control: no-store`.

### Minimal PostgREST (synthetic, in memory)

Needed only by the recovery flow (`archive/backend/supabase_recovery.sql`): `POST /rest/v1/rpc/register_recovery_grant`, `POST /rest/v1/rpc/claim_recovery_grant`, `POST /rest/v1/rpc/finish_recovery_grant`, `GET /rest/v1/password_recovery_grants?id=eq.X&state=eq.pending`. They need a valid user token (else 401 `PGRST301`) and implement the one-use ledger (pending, claimed, used; owner only; 15 minute cap). The Go server stamps `p_expires` with wall time; the fake keeps only the lifetime and applies it on its virtual clock. Every other `/rest/v1/…` path is 404. Nothing else is served: no profile read happens in sign-up, sign-in, session or sign-out.

## Tokens and sessions

- Access token: `header.payload.signature`, HS256, claims `iss`, `aud` (`authenticated`), `iat`, `exp`, `sub`, `email`, `phone`, `app_metadata`, `user_metadata`, `role` (always `authenticated`), `aal`, `amr` (`[{method, timestamp}]`, `password` or `otp`), `session_id`, `is_anonymous`, plus `auth_time` (extension, see differences). `auth_time` and `amr` stay at the original sign-in across refreshes.
- Refresh token: opaque 12 character string, one live token per session. Using it rotates it and sets the session's `refreshed_at`.
- **Reuse interval** (default 10 s, GoTrue's own default; the Go code assumes no value): presenting an already rotated token within the interval returns a new access token and the same new refresh token, so two parallel refreshes both succeed. After the interval, or when the child was already rotated again, the token is a replay: the whole session family is revoked and the answer is 400 `refresh_token_already_used`. Every other session of the user is untouched.
- **Session limits** (default off, both optional like GoTrue's timebox and inactivity timeout): `session_timebox` (absolute, from sign-in) and `session_inactivity` (since the last refresh; token use is not activity). A session past either limit gets 400 `session_expired` at refresh and 403 `session_expired` at `/user`. The backend's own idle and absolute limits (M5-9) are a separate server-side layer.
- Logout deletes sessions and their refresh tokens (later refresh: 400 `refresh_token_not_found`; later `/user` with the old access token: 403 `session_not_found`).
- Access-token lifetime default 3600 s (`access_ttl`). A token issued in the same virtual second to the same session is byte-identical, as in GoTrue.

## Recovery and confirmation

`recover` and `signup` (confirm mode) create a mail in the outbox: `{id, to, kind, token_hash, redirect_to, created_at, expires_at}`. `token_hash` is what the real mail link carries and what the backend posts to `/verify`. Lifetime `recovery_ttl` / `confirm_ttl` (3600 s); single use; a newer mail of the same kind to the same account supersedes the older. Verifying confirms the address (as GoTrue does) and returns a session with `amr` method `otp`. A password update does not end other sessions by itself (GoTrue default); the backend's reset does that by calling logout with the default global scope, which this provider honours. `revoke_sessions_on_password_update` switches on the stricter behaviour. `email_min_interval` (default off; GoTrue uses about 60 s) returns 429 `over_email_send_rate_limit`.

## Control API

Enabled only when a control token is configured; absent then (404). Every call needs the header `X-Control-Token: <token>` (401 otherwise; the anon and service keys are never accepted). Bodies are JSON.

| Call | Effect |
| --- | --- |
| `GET /__control/state` | virtual time, `frozen`, `bind`, config, counts, pending faults |
| `POST /__control/clock` | `{advance_seconds}`, `{set: ISO or epoch}`, `{frozen: bool}`; combinable |
| `POST /__control/config` | any of `signup_mode` (`immediate`\|`confirm`), `access_ttl`, `reuse_interval`, `recovery_ttl`, `confirm_ttl`, `session_timebox`, `session_inactivity`, `min_password_length` (default 6), `duplicate_signup` (`error`\|`obfuscate`), `email_min_interval`, `revoke_sessions_on_password_update` |
| `GET /__control/outbox[?to=addr]`, `DELETE` | read or clear the mail stand-in |
| `GET /__control/accounts`, `POST` | create `{email, password, confirmed=true, user_metadata, app_metadata, id, ban_duration}` |
| `POST /__control/accounts/{id-or-email}/confirm\|disable\|enable` | `disable` sets `banned_until` far in the future (soft, never deletes) |
| `GET /__control/sessions` | session ids, owners, state (no tokens) |
| `POST /__control/fail` | `{count=1, status=503, drop=false, path_prefix="", method="", body}`: the next `count` matching calls answer the status/body, or `drop` closes the connection without a response. `DELETE` clears |
| `GET /__control/log`, `DELETE` | the request log |
| `POST /__control/reset` | `{keep_accounts, keep_config}` clears sessions, mail, log, faults (and accounts, settings unless kept) |

The clock is virtual: with `--frozen-clock` it moves only through `/__control/clock`; without it, it runs with real time from `--start-time` (default now) and the control moves it. All issue, expiry, idle, grace and mail-lifetime logic reads it. The Go server itself uses wall time for its own cookies and limits, so integration runs use the default running clock and only advance it.

## Mirror writer

`--mirror-host <socket dir or loopback> [--mirror-port N --mirror-user U --mirror-db D]` upserts every account change into `auth.users (id uuid, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb, banned_until timestamptz, created_at timestamptz)` using `psql`. Off by default. At start it checks the table and its six columns and exits with a clear message if missing (the table is created by the schema task). A failed write returns 500 `mirror_failed` instead of pretending. Rows are never deleted, not even by `/__control/reset`. Passwords and sessions are not mirrored.

## Where this differs from real GoTrue, and from the goldens

Frozen goldens win where they disagree with public documentation; these are the differences found.

- Wrong password: public documentation shows `{"code":400,"error_code":"invalid_credentials","msg":…}`; the goldens record `{"error":"invalid_grant","error_description":"Invalid login credentials"}`. The token endpoint therefore answers a superset carrying both (`code`, `error_code`, `msg`, `error`, `error_description`). The backend reads `msg`, then `error_description`, then `error`, so it behaves the same either way.
- Duplicate sign-up: the goldens freeze 422 `user_already_exists` "User already registered"; GoTrue with confirmation on answers 200 with an obfuscated user. The default follows the goldens; `duplicate_signup=obfuscate` gives the other.
- Refresh failures use GoTrue's texts (`Invalid Refresh Token: Already Used`, `…Refresh Token Not Found`); the contract fake used the shorter `Invalid Refresh Token`. The backend maps both to the same 401.
- The contract fake lets a spent recovery token reach `claim_recovery_grant` (golden `recovery_flow_reset_replay_rejected` records 9 upstream calls). Here the global logout has already revoked that session, so `GET /auth/v1/user` answers 403 and the backend stops after 8 calls. Status, body and cookies are identical. `go_integration.py` asserts exactly this.
- Reuse of a rotated refresh token revokes the session family (GoTrue); the contract fake had no sessions. The backend then clears cookies on the next read of every browser holding that family.
- `auth_time` is not a GoTrue claim (GoTrue has only `amr[].timestamp`); it is added because the M5 recent-password check wants a plain claim. Do not rely on it against the hosted provider.
- Not emulated: email change, OTP/magic link/invite/email-change verification types, GET `/verify` redirect links, OAuth, MFA, anonymous users, phone, `jwks`, `signout` of the admin API, admin DELETE, password strength beyond length, rate limits other than `email_min_interval`, redirect allow-lists (`redirect_to` is recorded as sent).
- Recovery mail is sent to unconfirmed accounts too; real GoTrue may send a confirmation mail instead.
- Password hashing is PBKDF2 with 2,000 rounds (speed over strength, synthetic data only).

## Unverified

Nothing here was checked against a hosted project. Not verified: real email delivery and confirmation or recovery links (the outbox stands in), provider rate limits and abuse protection, real token signing (HS256 with a random secret here; asymmetric keys and JWKS are not emulated), MFA factors (none required by D23), hosted lifetimes and configuration (token and session lifetimes, redirect allow-list, templates, registration setting), the exact status codes and texts of rare GoTrue errors (e.g. `user_banned` status), and behaviour of GoTrue releases other than the one the goldens were recorded against.
