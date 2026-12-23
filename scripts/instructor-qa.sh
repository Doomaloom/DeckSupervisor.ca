#!/usr/bin/env bash
# Run instructor QA against the same guarded API and disposable database
# as other browser checks. QA_STACK selects the router in schema-qa.sh.
set -euo pipefail
qa_repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
launcher="$qa_repo/scripts/schema-qa.sh"

# Historical clients use fixed ports 18080–18082 and fixture accounts
# from the archived database. Do not send them to unrelated local services.
for arg in "$@"; do
  case "/$arg" in
    */scripts/release-rehearsal.sh|*/scripts/test-results-roundtrip.sh|\
    */scripts/browser-tests/test-instructor-browser.mjs|*/scripts/browser-tests/test-instructor-links.mjs|\
    */scripts/browser-tests/test-results-browser.mjs|*/scripts/benchmarks/capture-baseline-metrics.mjs)
      printf '%s requires the matching historical checkout and its archived QA fixture.\n' "${arg##*/}" >&2
      exit 2
      ;;
  esac
done

# A caller can still supply a command for the local stack, or keep it
# open for interactive QA with --serve.
if [[ ${1:-} == --serve ]]; then
  exec bash "$launcher"
elif (( $# )); then
  exec bash "$launcher" "$@"
fi

# Direct links, temporary coverage, results and lesson plans each build
# their own account grants and schedules. Give each a clean database.
for scenario in a2a a2b c1-instructor c2; do
  printf 'Running instructor QA %s\n' "$scenario"
  bash "$launcher" node "$qa_repo/frontend/scripts/schema-qa/test-new-schema-$scenario.mjs"
done
