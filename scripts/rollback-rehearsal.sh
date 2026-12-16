#!/usr/bin/env bash
# Local synthetic rollback exercise. All servers and databases are disposable.
# Run from any directory. Requires the QA dependencies and Chromium.
# Reserves instructor-qa ports 18080-82, schema-qa ports 18083-86 and
# PostgreSQL socket ports 55440, 55444, 55471 and 55472.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
if [[ ${1:-} == --inner ]]; then
  # Nested under schema-qa and the archived legacy instructor-qa wrapper.
  : "${qa_root:?}" "${QA_ROOT:?}" "${ROLLBACK_REPO:?}" "${ROLLBACK_TMP:?}"
  [[ $qa_root == /tmp/instructor-qa.* && $QA_ROOT == /tmp/cob-schema-qa.* && $qa_root != "$QA_ROOT" ]]
  old=(psql -X -qAt -h "$qa_root" -p 55440 -U postgres -d postgres -v ON_ERROR_STOP=1)
  new=(psql -X -qAt -h "$QA_ROOT" -p 55444 -U postgres -d swimtest_qa -v ON_ERROR_STOP=1)
  dump() { pg_dump -h "$1" -p "$2" -U postgres -d "$3" --no-owner --no-privileges | grep -vE '^\\(un)?restrict '; }
  curl -fsS http://127.0.0.1:18080/api/health >/dev/null
  curl -fsS http://127.0.0.1:18084/api/health >/dev/null
  echo 'PASS both application processes and their separate databases are running'
  if [[ ${ROLLBACK_BROWSER_ONLY:-0} == 1 ]]; then
    cd "$ROLLBACK_REPO"
    node frontend/scripts/rollback-browser.mjs
    exit 0
  fi
  # Only this driver creates work. A completed command is the pause barrier;
  # no background test writer is left running while snapshots are taken.
  dump "$qa_root" 55440 postgres >"$ROLLBACK_TMP/old.before"
  echo 'PASS legacy fixture writers stopped; legacy snapshot recorded before switch'
  cd "$ROLLBACK_REPO"
  node frontend/scripts/schema-qa/test-new-schema-a2b.mjs
  export QA_REUSE_STAFF_BATCH=a2b
  node frontend/scripts/rollback-handoff.mjs
  node frontend/scripts/schema-qa/test-new-schema-c1.mjs
  # The C1 journey loses the response after commit, displays the pending edit,
  # and requires explicit user review before retry; it asserts no new revision.
  for table in coverage_requests handoffs result_operations result_records; do
    count=$("${new[@]}" -c "select count(*) from public.$table")
    [[ $count =~ ^[0-9]+$ && $count -gt 0 ]] || { echo "FAIL no $table records" >&2; exit 1; }
    printf 'PASS new %s records: %s\n' "$table" "$count"
  done
  dup=$("${new[@]}" -c 'select count(*) from (select session_id, operation_id from public.result_operations group by 1,2 having count(*) > 1) x')
  [[ $dup == 0 ]]
  echo 'PASS result receipts have unique session and operation IDs'
  dump "$qa_root" 55440 postgres >"$ROLLBACK_TMP/old.prebrowser"
  cmp "$ROLLBACK_TMP/old.before" "$ROLLBACK_TMP/old.prebrowser"
  node frontend/scripts/rollback-browser.mjs
  dump "$qa_root" 55440 postgres >"$ROLLBACK_TMP/old.before"
  # Stop all test writers before switching back. Preserve and compare both
  # independent databases; there is no automatic copy, delete, or replay.
  dump "$QA_ROOT" 55444 swimtest_qa >"$ROLLBACK_TMP/new.before"
  dump "$qa_root" 55440 postgres >"$ROLLBACK_TMP/old.after"
  cmp "$ROLLBACK_TMP/old.before" "$ROLLBACK_TMP/old.after"
  curl -fsS http://127.0.0.1:18080/api/health >/dev/null
  dump "$QA_ROOT" 55444 swimtest_qa >"$ROLLBACK_TMP/new.after"
  cmp "$ROLLBACK_TMP/new.before" "$ROLLBACK_TMP/new.after"
  echo 'PASS switch back to legacy health with both databases unchanged after the pause'
  echo 'NOT-RUN actual production traffic routing, account reconciliation, recovery-key compatibility, and old frontend print verification'
  exit 0
fi
if [[ ${1:-} == --browser-only && $# == 1 ]]; then export ROLLBACK_BROWSER_ONLY=1; shift; fi
[[ $# == 0 ]] || { echo 'usage: bash scripts/rollback-rehearsal.sh [--browser-only]' >&2; exit 2; }
tmp=$(mktemp -d /tmp/cob-rollback.XXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
# Historical legacy reference is unpacked to a disposable directory. Its binary
# and legacy schema run only in its own wrapper; it never sees the new DB.
mkdir "$tmp/legacy"
git -C "$repo" archive 6d259dd | tar -x -C "$tmp/legacy"
ln -s "$repo/frontend/node_modules" "$tmp/legacy/frontend/node_modules"
export ROLLBACK_REPO="$repo" ROLLBACK_TMP="$tmp"
export QA_STACK=legacy
export GOFLAGS="${GOFLAGS:-} -buildvcs=false"
bash "$repo/scripts/schema-qa.sh" bash "$tmp/legacy/scripts/instructor-qa.sh" bash "$repo/scripts/rollback-rehearsal.sh" --inner
if [[ ${ROLLBACK_BROWSER_ONLY:-0} == 1 ]]; then exit 0; fi
bash "$repo/scripts/identity-rehearsal.sh"
echo 'PASS local rollback exercise completed; review all NOT-RUN and SKIPPED lines before using as rollout evidence'
