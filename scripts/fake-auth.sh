#!/usr/bin/env bash
# Runs the fake Auth provider (test only) in the foreground on 127.0.0.1.
#   scripts/fake-auth.sh [provider options]      e.g. --port 18083 --seed-personas
#   scripts/fake-auth.sh --selftest              runs the provider's own self test
#   scripts/fake-auth.sh --go-integration        runs the real Go server against it
# Synthetic keys and a control token are generated per run into a private file under /tmp
# (its path is printed, its content is not); export FAKE_AUTH_* yourself to choose them.
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
dir="$here/backend/tests/fake-auth"
case "${1:-}" in
 --selftest) exec python3 "$dir/selftest.py" ;;
 --go-integration) exec python3 "$dir/go_integration.py" ;;
esac
work=$(mktemp -d /tmp/fake-auth.XXXXXX)
child=
cleanup() { [[ -n "$child" ]] && kill "$child" 2>/dev/null || true; rm -rf -- "$work"; }
trap cleanup EXIT
trap 'exit 143' TERM INT
umask 077
export FAKE_AUTH_ANON_KEY="${FAKE_AUTH_ANON_KEY:-sb_publishable_$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
export FAKE_AUTH_SERVICE_KEY="${FAKE_AUTH_SERVICE_KEY:-sb_secret_$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
export FAKE_AUTH_CONTROL_TOKEN="${FAKE_AUTH_CONTROL_TOKEN:-ctl-$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
printf 'export FAKE_AUTH_ANON_KEY=%q FAKE_AUTH_SERVICE_KEY=%q FAKE_AUTH_CONTROL_TOKEN=%q\n' \
 "$FAKE_AUTH_ANON_KEY" "$FAKE_AUTH_SERVICE_KEY" "$FAKE_AUTH_CONTROL_TOKEN" >"$work/env"
printf 'Keys for this run are in %s (source it in another shell).\n' "$work/env"
python3 "$dir/provider.py" "$@" & child=$!
wait "$child"
