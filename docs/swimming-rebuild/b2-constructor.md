# B2.2: production-stack constructor and typed configuration

Scope: no observable HTTP change. The contract suite (`backend/tests/contract`)
passes unchanged and now builds its server through the same constructor as
`cmd/server`.

## Packages

| Package | Role |
| --- | --- |
| `internal/config` | `Load(lookup) Config`, `Source` (`FromLookup`, `FromOS`, `Static`). Never fails; invalid values surface from accessors. |
| `internal/transport` | `Factory`: the one place outbound clients are made (15 s timeout, default redirects, a private clone of `http.DefaultTransport`: env proxy, keep-alive reuse, idempotent retry). `Close` releases idle connections. |
| `internal/app` | `New(cfg config.Source, deps Deps) (*App, error)`, `Handler()`, `Close()`. Composes router, static fallback (`http.FileServer`), CORS, in that order. |
| `internal/http` | `NewRouterFor(api)` is the single route inventory. `NewRouter()` remains as a convenience (a fresh default API) for tests that walk or exercise routes. |
| `internal/http/handlers` | Handlers are methods on `*API` (`Deps`: config source, outbound client, planner store, device store). |
| `internal/services/supabase` | `Factory` (`FromRequest`, `ForSession`, `Service`, `AuthService`) replaces the env-reading constructors. |

## Environment decision: live source, not a start-up snapshot

Many handlers read the environment per request and fail only their feature
(sign-in 500, recovery 503/400, data routes 401, session create 500 after the
team check, custom rosters 500 before anything else). The contract suite and
existing tests also change the environment per test and per scenario. So the
app holds a `config.Source`, not a `Config`: `config.FromOS()` (production and
the contract suite) re-reads the environment each time a feature asks, and an
injected lookup (`config.FromLookup(fn)`) gives two apps different
configurations in one process. `config.Static` freezes a value for callers that
want that. Nothing is validated at start-up and nothing refuses to boot.

## Environment inventory

| Variable | Alias / default | Read | Used by | When missing/invalid |
| --- | --- | --- | --- | --- |
| `PORT` | default `8080` when empty (not trimmed) | once at start-up, `main` | listen address | n/a |
| `SUPABASE_URL` | trimmed; trailing `/` removed by consumers after the emptiness check | per use | auth, user client, service client, custom rosters | feature error: auth-config error -> per-route status |
| `SUPABASE_ANON_KEY` | alias `VITE_SUPABASE_ANON_KEY` when the first is empty after trimming | per use | auth service, user client | same as above |
| `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SERVICE_KEY` | first value that is `sb_secret_...` or a JWT with role `service_role` wins; anon/publishable keys never qualify | per use | service client (device results, sync), custom rosters | "missing supabase service env config" / custom rosters 500 |
| `CUSTOM_ROSTER_PEPPER` | none | per use | custom rosters | 500 before anything else |
| `AUTH_RECOVERY_KEY` | base64 (std), must decode to 32 bytes | per use | recovery cookie seal/open | 503 (request/verify), 400 (status/reset) |
| `SUPABASE_RECOVERY_REDIRECT_URL` | https, or http on localhost/127.0.0.1; path exactly `/reset-password`; no query/fragment | per use | recovery request | 503 |

`cmd/instructor-qa` still sets its own variables with `os.Setenv` and serves
`httpapi.NewRouter()` unchanged.

## Process-scoped vs per-request

Process-scoped, fields of one `App`: outbound transport, planner share store,
device share store (with its expiry timers and rate-limit tables), recovery
limiter. Removed package globals: `recoveryLimits`, `deviceShareService`,
`plannerShareService`. Per request, never stored on a shared object: cookies,
bearer, user id, the per-user `supabase.Client`, the auth service built from the
current configuration snapshot, the custom-roster service (pepper and
service-role key are configuration, not caller credentials).

`Close` stops device-share timers, drops both share stores and closes idle
upstream connections. It does not wait for in-flight requests and the server
entry point has no graceful shutdown (unchanged).
