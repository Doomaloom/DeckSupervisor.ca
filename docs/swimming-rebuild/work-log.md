# Swimming rebuild work log

Coordinator record for the seven-milestone assignment in [the agent handoff](../architecture/handoff.md).

## Setup

- **Review branch.** `swimming-rebuild`, created from `develop` at `69061f96b7265046209a200e857f344b7dadaed4` on 13 December 2026. The guide names `codex/swimming-rebuild`. The owner chose `swimming-rebuild`.
- **Tablet.** `../rec-tablet` at `a202064`, read-only. Worker worktrees reach it through a symlink.
- **Worktrees.** `/home/frank/Documents/rec-tec/.swimming-worktrees/<name>`, one branch each, named `sr/<milestone>-<task>`. The three existing worktrees under `.implementation-worktrees/` are unrelated and untouched.
- **Planning files.** Guide, audits and revised plans matched the supplied archive byte for byte. `python3 docs/architecture/build.py --check` passed (10 chapters, 113 sections). D1-D34 present.
- **Tools.** Node 26.14.0, npm 11.21.3, Go 1.27.4, Python 3.14.10, PostgreSQL 18.7, Chromium 159.0.8154.58, Poppler 26.11.0, ImageMagick 7.1.2-36.

## Owner decisions for this run

| Topic | Decision |
| --- | --- |
| Concurrency | Up to five Sonnet subagents at a time. The guide suggests three. |
| Local Supabase | No Supabase CLI or Docker access. Use disposable PostgreSQL and an extended fake Auth provider. Real email confirmation, recovery email and the Docker image build are reported as unverified. |
| Sign-in hardening | Implement origin and anti-forgery checks and server-side idle and absolute session limits. Leave the password minimum unchanged. |
| Checkpoints | Run all seven milestones. Stop only for an unresolved product decision or an in-scope blocker. |

## Known environment limits

- Port 8080 and PostgreSQL on 5432 are in use by unrelated local services. Leave them alone.
- Docker is unreachable from the coordinator shell. Container build checks in B2 and B3 are unverified until that changes.

## Milestone 1

| Task | Owner branch | Paths | Worker commits | Merge | Result |
| --- | --- | --- | --- | --- | --- |
