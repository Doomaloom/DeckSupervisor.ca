# New-Schema Local QA Gateway (`schema-qa`)

Test-only local harness for exercising the new database schema (`backend/migrations/`), `backend/cmd/candidate` (`DATA_VERSION=2`), `backend/tests/fake-auth/provider.py`, and the frontend SPA together against a disposable PostgreSQL cluster.

## Port Allocation

| Component | Address | Purpose |
| --- | --- | --- |
| Disposable PostgreSQL | unix socket (`55444`) | `swimtest_qa` database built with `scripts/db-build.sh --with-auth-stub` |
| `fake-auth` provider | `127.0.0.1:18086` | GoTrue auth stub with `--mirror-*` syncing to `auth.users` |
| `gateway.py` | `127.0.0.1:18083` | Proxies `/auth/v1/*` & `/__control/*` to `fake-auth`; serves `public` `/rest/v1/*` over `psql` |
| `cmd/candidate` | `127.0.0.1:18084` | Go API running with `DATA_VERSION=2` |
| Vite dev server | `127.0.0.1:18085` | Serves the SPA and proxies `/api` to `127.0.0.1:18084` |

Forbidden ports (`5432`, `8080`, `5193`, `18080-18082`, `55439-55443`) are never touched.

## Gateway Rules (`gateway.py`)

- Binds strictly to `127.0.0.1`.
- Never logs tokens, passwords, emails, or request/response bodies.
- Validates `apikey` (`ANON_KEY` or `SERVICE_KEY`).
- Verifies non-service bearer tokens via `fake-auth` `GET /auth/v1/user` and sets `SET LOCAL ROLE authenticated` + `request.jwt.claims` (`sub`, `role`) inside each `psql` transaction. Uses `SET LOCAL ROLE service_role` when `SERVICE_KEY` is presented.
- Strictly limits `/rest/v1/*` and `/rest/v1/rpc/*` to unqualified `public` schema objects; `app_private.*` and non-public schemas or profile headers (`Accept-Profile` / `Content-Profile`) are refused with `403`/`404`.
- Maps PostgreSQL SQLSTATE errors (`42501`, `23505`, `23503`, `23514`, `40001`, `22023`, `55000`, etc.) to PostgREST `{code, message, details, hint}` JSON and HTTP statuses.

## Usage

Run the automated end-to-end auth/authz + browser journey:

```bash
bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-auth.mjs
```

Or run the disposable stack interactively:

```bash
bash scripts/schema-qa.sh
```

Requires local PostgreSQL tools (initdb, pg_ctl and psql), Python 3, Go, Node,
the installed frontend dependencies including playwright-core, and Chromium
at /usr/bin/chromium. Linked worktrees may reuse the main checkout's node_modules.
The wrapper applies a temporary Go build overlay to bind the candidate to
loopback. It leaves the production entry point unchanged and disables Vite
.env loading. Run one instance at a time using the ports above.

The browser test checks sign-in, a directly linked Swimming class and profile
persistence. A second class in the same session stays hidden. After unlinking,
the API returns no classes and the browser reload finds no assigned session.
The schedule fixture uses the supervisor’s database role and claims.
