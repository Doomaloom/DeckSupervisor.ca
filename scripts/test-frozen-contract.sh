#!/usr/bin/env bash
# Replay the original 100-route contract and its historical defect checks.
# The archived tests, server and fixtures must come from the same commit.
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
revision=32533a028f79d5f679fe668892e408e9e8539855
if ! git -C "$repo" cat-file -e "$revision^{commit}" 2>/dev/null; then
  printf 'Historical contract requires %s in local Git history.\n' "$revision" >&2
  exit 1
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/aquatics-contract.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
git -C "$repo" archive "$revision" backend/go.mod backend/go.sum backend/internal \
  backend/tasks backend/cmd backend/tests/contract | tar -xC "$work"
(
  cd "$work/backend"
  go test -count=1 ./tests/contract "$@"
)
