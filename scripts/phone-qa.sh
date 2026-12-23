#!/usr/bin/env bash
# Run from any directory. The QA launcher owns the temporary database lifecycle.
set -euo pipefail
cd "$(dirname -- "$0")/.."
preview=frontend/scripts/schema-qa/phone-preview.mjs
node "$preview" --build
export SCHEMA_QA_DIST="$PWD/frontend/dist-phone" SCHEMA_QA_PREVIEW=1
exec bash scripts/schema-qa.sh node "$preview" --seed
