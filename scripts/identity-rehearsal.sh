#!/usr/bin/env bash
# Identity-only cutover rehearsal (M5-8): a local, synthetic, repeatable rehearsal.
#
#   bash scripts/identity-rehearsal.sh [--skip-controls]
#
# Starts two PostgreSQL instances of its own (initdb in a temp directory, trust auth,
# listen_addresses='' so there is NO TCP listener, unix socket inside the temp directory):
#   old instance: synthetic OLD database built from the legacy archive/backend/supabase_*.sql files
#   new instance: two NEW databases built ONLY through scripts/db-build.sh (A: uninterrupted
#                 import; B: abrupt stop, real kill -9, rerun)
# then: import -> interrupted import -> rerun -> replay x2 -> assertions -> pause writes /
# switch back on the old database -> negative controls. Prints PASS / FAIL / SKIPPED / FINDING
# lines and a summary; exit status is non-zero on any failure. A trap stops both servers and
# deletes the temp directory on every exit path. Nothing connects to port 5432 or to any other
# database; no credentials are read. See backend/rehearsal/README.md.
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
reh="$repo_root/backend/rehearsal"
fix="$repo_root/backend/tests/schema/fixtures"
build="$repo_root/scripts/db-build.sh"
export PYTHONDONTWRITEBYTECODE=1

run_controls=1
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-controls) run_controls=0; shift ;;
    -h|--help) sed -n '2,17p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) printf 'unknown option: %s\n' "$1" >&2; exit 2 ;;
  esac
done

for c in initdb pg_ctl psql pg_dump python3 sha256sum pkill; do
  command -v "$c" >/dev/null || { printf 'Required command not found: %s\n' "$c" >&2; exit 1; }
done
# only the explicit flags decide the target: drop every libpq variable of the caller
for v in $(compgen -e | grep '^PG' || true); do unset "$v"; done

root=$(mktemp -d /tmp/identity-rehearsal.XXXXXX)
case "$root" in /tmp/identity-rehearsal.*) ;; *) echo "unexpected temp dir" >&2; exit 1 ;; esac
work="$root/work"; mkdir -p "$work"
old_port=55471; new_port=55472
old_sock="$root/sock-old"; new_sock="$root/sock-new"
mkdir -p "$old_sock" "$new_sock"
started_old=0; started_new=0
log="$work/out.log"; : >"$log"
mig_hash_before=$(cd "$repo_root/backend/migrations" && sha256sum ./* | sha256sum | cut -d' ' -f1)

cleanup() {
  local rc=$?
  trap - EXIT INT TERM HUP
  # clients first (drivers, psql sessions), then the servers, then whatever still names the temp directory
  pkill -9 -f "identity_import.py.*$root" 2>/dev/null || true
  pkill -9 -f "psql.*$root" 2>/dev/null || true
  if [ "$started_new" = 1 ]; then pg_ctl -D "$root/data-new" -m immediate -w stop >/dev/null 2>&1 || true; fi
  if [ "$started_old" = 1 ]; then pg_ctl -D "$root/data-old" -m immediate -w stop >/dev/null 2>&1 || true; fi
  pkill -9 -f "$root" 2>/dev/null || true
  rm -rf -- "$root"
  printf 'Both disposable PostgreSQL instances stopped and the temp directory removed.\n'
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

say() { printf '\n== %s\n' "$*"; }
start_pg() { # name port
  initdb -D "$root/data-$1" -U postgres --auth=trust --no-locale --encoding=UTF8 >"$root/initdb-$1.log" 2>&1
  pg_ctl -D "$root/data-$1" -l "$root/pg-$1.log" -o "-k $root/sock-$1 -p $2 -c listen_addresses='' -c fsync=off" -w start >/dev/null
  if [ "$1" = old ]; then started_old=1; else started_new=1; fi
}
oldpsql() { psql -X -q -h "$old_sock" -p "$old_port" -U postgres -v ON_ERROR_STOP=1 "$@"; }
newpsql() { psql -X -q -h "$new_sock" -p "$new_port" -U postgres -v ON_ERROR_STOP=1 "$@"; }

# ---- 1. the OLD database ---------------------------------------------------------------------------------
say "1. synthetic OLD database (legacy SQL + auth stub + synthetic accounts and work)"
start_pg old "$old_port"
oldpsql -d postgres -c "create database swimtest_old" >/dev/null
# build order follows scripts/instructor-qa.sh and scripts/test-rls.sh (tables, RLS, RPCs, instructor, plans, links, results, recovery)
legacy_files=(
  "$fix/legacy_00_auth_stub.sql"
  "$repo_root/archive/backend/supabase_tables.sql" "$repo_root/archive/backend/supabase_tables_update.sql"
  "$repo_root/archive/backend/supabase_rls.sql" "$repo_root/archive/backend/supabase_invite_rpc.sql" "$repo_root/archive/backend/supabase_rls_reset.sql"
  "$repo_root/archive/backend/supabase_instructor.sql" "$repo_root/archive/backend/supabase_lesson_plans.sql"
  "$repo_root/archive/backend/supabase_lesson_plan_curriculum.sql" "$repo_root/archive/backend/supabase_lesson_plan_workouts.sql"
  "$repo_root/archive/backend/supabase_session_instructors.sql" "$repo_root/archive/backend/supabase_lesson_plan_activities.sql"
  "$repo_root/archive/backend/supabase_lesson_plan_equipment.sql" "$repo_root/archive/backend/supabase_results_sync.sql"
  "$repo_root/archive/backend/supabase_results_outcomes.sql" "$repo_root/archive/backend/supabase_recovery.sql"
  "$repo_root/archive/backend/supabase_roster_print_updates.sql"
  "$fix/legacy_10_accounts.sql" "$fix/legacy_20_work.sql"
)
for f in "${legacy_files[@]}"; do
  oldpsql -d swimtest_old -f "$f" >"$work/old-build.log" 2>&1 || { cat "$work/old-build.log" >&2; echo "legacy build failed at $f" >&2; exit 1; }
done
printf 'old database: %s accounts, %s sessions, %s teams, %s session-instructor links, %s result rows\n' \
  "$(oldpsql -d swimtest_old -At -c 'select count(*) from auth.users')" "$(oldpsql -d swimtest_old -At -c 'select count(*) from public.sessions')" \
  "$(oldpsql -d swimtest_old -At -c 'select count(*) from public.teams')" "$(oldpsql -d swimtest_old -At -c 'select count(*) from public.session_instructors')" \
  "$(oldpsql -d swimtest_old -At -c 'select count(*) from public.result_records')"
pg_dump -h "$old_sock" -p "$old_port" -U postgres -d swimtest_old --no-owner >"$work/old.before.sql"
# (pg_dump 17+ writes a random \restrict token line; checks.py drops those two lines before comparing)
printf 'dump of the old database before the rehearsal: %s bytes, sha256 of the dump without the random token lines %s\n' \
  "$(wc -c <"$work/old.before.sql")" "$(grep -v '^.\(un\)\?restrict ' "$work/old.before.sql" | sha256sum | cut -c1-16)"

# ---- 2. the NEW databases ------------------------------------------------------------------------------------
new_db() { # name [migrations dir]  -- built only through scripts/db-build.sh, then the SAME auth.users rows as the old one
  newpsql -d postgres -c "create database $1" >/dev/null
  local extra=()
  [ -z "${2:-}" ] || extra=(--migrations-dir "$2")
  bash "$build" --host "$new_sock" --port "$new_port" --user postgres --dbname "$1" --with-auth-stub "${extra[@]}" >"$work/build-$1.log" 2>&1 \
    || { cat "$work/build-$1.log" >&2; exit 1; }
  # Accounts STAY in place in the hosted project: model it by loading the very same auth.users rows into the
  # stub BEFORE the import. session_replication_role = replica keeps the signup trigger from firing, because
  # in production these accounts exist before the new schema (and its trigger) does.
  { echo "set session_replication_role = replica;"
    echo "copy auth.users (id, email, email_confirmed_at, raw_user_meta_data, banned_until, created_at) from stdin;"
    oldpsql -d swimtest_old -c "copy (select id, email, email_confirmed_at, raw_user_meta_data, banned_until, created_at from auth.users order by id) to stdout"
    echo '\.'
  } | newpsql -d "$1" -f - >/dev/null
}
say "2. NEW databases (scripts/db-build.sh, auth stub, same auth.users rows as the old database)"
start_pg new "$new_port"
new_db swimtest_new_a
new_db swimtest_new_b
seed_snapshot() { # exact seeded forms and maps, captured before any import
  local db=$1 dir=$2 table
  for table in report_card_forms report_card_form_maps; do
    newpsql -d "$db" -At -c "select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), '[]'::jsonb)::text from public.$table t" >"$dir/seed.$table.json"
  done
}
seed_snapshot swimtest_new_b "$work"
printf 'built swimtest_new_a and swimtest_new_b: %s migrations each, %s auth.users rows, 0 profiles before the import\n' \
  "$(newpsql -d swimtest_new_b -At -c 'select count(*) from app_private.schema_migrations')" "$(newpsql -d swimtest_new_b -At -c 'select count(*) from auth.users')"

links="$reh/fixtures/links.csv"; follow="$reh/fixtures/links_followup.csv"; dupes="$reh/fixtures/links_duplicates.csv"
main_digest=$(sha256sum "$links" | cut -d' ' -f1)

# ---- driver wrappers ------------------------------------------------------------------------------------------
drive() { # db tag links statefile [extra args]; summary goes to $work/<tag>.json
  local db=$1 tag=$2 file=$3 state=$4; shift 4
  python3 "$reh/identity_import.py" --host "$new_sock" --port "$new_port" --dbname "$db" --links "$file" \
    --state-file "$work/$state" --summary-json "$work/$tag.json" "$@"
}
canon() { newpsql -d "$1" -At -f "$reh/sql/canon_new.sql" >"$work/$2.txt"; } # db name

# ---- 3. import, interruption, rerun, replay ------------------------------------------------------------------------
say "3a. database A: uninterrupted import of the links file, then the conflicting follow-up file"
drive swimtest_new_a A.main0 "$links" A.main.state.json 2>>"$log" | tee -a "$log"
drive swimtest_new_a A.follow0 "$follow" A.follow.state.json 2>>"$log" | tee -a "$log"
canon swimtest_new_a A.canon.after0
for r in 1 2; do
  say "3a. database A: full replay $r"
  drive swimtest_new_a "A.main_r$r" "$links" A.main.state.json 2>>"$log" | tee -a "$log"
  drive swimtest_new_a "A.follow_r$r" "$follow" A.follow.state.json 2>>"$log" | tee -a "$log"
  canon swimtest_new_a "A.canon.r$r"
done

say "3b. database B: abrupt stop after 4 rows (--stop-after), real kill -9 mid-run, then rerun"
set +e
drive swimtest_new_b B.stop "$links" B.main.state.json --stop-after 4 2>>"$log"
stop_rc=$?
set -e
printf '%s\n' "--stop-after 4 exited with $stop_rc (75 = abrupt stop, run left open)"
[ "$stop_rc" = 75 ] || { echo "expected exit 75" >&2; exit 1; }
prev_run=$(sed -n 's/.*"run": "\([^"]*\)".*/\1/p' "$work/B.main.state.json")
setsid python3 "$reh/identity_import.py" --host "$new_sock" --port "$new_port" --dbname swimtest_new_b --links "$links" \
  --state-file "$work/B.main.state.json" --summary-json "$work/B.killed.json" --row-delay 0.4 >/dev/null 2>>"$log" &
victim=$!
for _ in $(seq 1 400); do
  # the victim RESUMES the run the --stop-after run left open (same run id; the state file restarts at 0 rows),
  # so wait until the state file says exactly 3 rows (the --stop-after run had left it at 4)
  done_rows=$(sed -n 's/.*"done": \([0-9]*\).*/\1/p' "$work/B.main.state.json" 2>/dev/null || true)
  [ "${done_rows:-0}" = 3 ] && break
  sleep 0.05
done
[ "${done_rows:-0}" = 3 ] || { echo "the victim run never reached 3 rows" >&2; exit 1; }
kill -9 "$victim" 2>/dev/null || true
pkill -9 -f "state-file $work/B.main.state.json" 2>/dev/null || true
pkill -9 -f "psql -X -q -At -v ON_ERROR_STOP=1 -h $new_sock" 2>/dev/null || true
wait "$victim" 2>/dev/null || true
cp "$work/B.main.state.json" "$work/B.kill.state.json"
printf 'kill -9 sent after the driver had processed %s of 10 rows; state file: %s\n' "${done_rows:-?}" "$(tr -d '\n' <"$work/B.kill.state.json")"
# the run is still open and the state file is about to be lost: a different input must be refused, and the
# rerun must find the open run by the input digest alone
set +e
drive swimtest_new_b B.refuse "$follow" B.follow.state.json 2>"$work/B.refuse.err" >/dev/null
printf '%s\n' "$?" >"$work/B.refuse.rc"
set -e
printf 'a different input while the killed run is open: exit %s, "%s"\n' "$(cat "$work/B.refuse.rc")" "$(tr -d '\n' <"$work/B.refuse.err" | cut -c1-110)"
rm -f "$work/B.main.state.json"
say "3b. database B: state file deleted; rerun to completion (resumes the killed run), follow-up file, two full replays"
drive swimtest_new_b B.main0 "$links" B.main.state.json 2>>"$log" | tee -a "$log"
drive swimtest_new_b B.follow0 "$follow" B.follow.state.json 2>>"$log" | tee -a "$log"
canon swimtest_new_b B.canon.after0
for r in 1 2; do
  drive swimtest_new_b "B.main_r$r" "$links" B.main.state.json 2>>"$log" | tee -a "$log"
  drive swimtest_new_b "B.follow_r$r" "$follow" B.follow.state.json 2>>"$log" | tee -a "$log"
  canon swimtest_new_b "B.canon.r$r"
done

# ---- 4. assertions on the new databases -----------------------------------------------------------------------------
say "4. assertions: import, identity, nothing inherited, audit, privacy"
check_new_args=(new --host "$new_sock" --port "$new_port" --db-a swimtest_new_a --db-b swimtest_new_b
  --old-host "$old_sock" --old-port "$old_port" --old-db swimtest_old --work "$work" --links "$links"
  --links-extra "$follow" --links-extra "$dupes" --main-digest "$main_digest")
for d in A B; do for s in main0 follow0 main_r1 follow_r1 main_r2 follow_r2; do [ -f "$work/$d.$s.json" ] || { echo "missing $d.$s.json" >&2; exit 1; }; done; done
rc_new=0
python3 "$reh/checks.py" "${check_new_args[@]}" 2>&1 | tee -a "$log" || rc_new=$?

say "4b. duplicate rows inside one file: replays are idempotent"
dupes_probe() { # db  -- first run, replay 1, replay 2 of the file with two rows for one account; prints PASS or FAIL
  local db=$1 tag=P.$1
  new_db "$db" "${2:-}"
  drive "$db" "$tag.d0" "$dupes" "$tag.state.json" 2>>"$log" >/dev/null || true
  local h0 h1 h2 au
  h0=$(newpsql -d "$db" -At -c 'select count(*) from public.staff_identity_link_holds')
  drive "$db" "$tag.d1" "$dupes" "$tag.state.json" 2>>"$log" >/dev/null || true
  h1=$(newpsql -d "$db" -At -c 'select count(*) from public.staff_identity_link_holds')
  drive "$db" "$tag.d2" "$dupes" "$tag.state.json" 2>>"$log" >/dev/null || true
  h2=$(newpsql -d "$db" -At -c 'select count(*) from public.staff_identity_link_holds')
  au=$(newpsql -d "$db" -At -c "select count(*) from public.audit_events where action = 'staff_link_held'")
  if [ "$h0" = 1 ] && [ "$h1" = 1 ] && [ "$h2" = 1 ] && [ "$au" = 1 ]; then
    echo "PASS     duplicate rows inside one file: one hold and one audit row across the first run and two replays ($h0 -> $h1 -> $h2)"
  else
    echo "FAIL     duplicate rows inside one file: open holds go $h0 -> $h1 -> $h2, hold audit rows $au (want 1, 1, 1 and 1)"
  fi
}
dupes_probe swimtest_new_p | tee -a "$log"

# ---- 5. legacy side: pause writes, switch back, new work present --------------------------------------------------------------
say "5. old database: pause writes, new work in the new system, switch back"
rc_legacy=0
python3 "$reh/checks.py" legacy --old-host "$old_sock" --old-port "$old_port" --old-db swimtest_old \
  --new-host "$new_sock" --new-port "$new_port" --new-db swimtest_new_b \
  --dump-before "$work/old.before.sql" --sql-dir "$reh/sql" 2>&1 | tee -a "$log" || rc_legacy=$?

# ---- 6. negative controls ---------------------------------------------------------------------------------------------------------
controls_ok=0; controls_bad=0
expect_fail() { # control-name output-file pattern...  (every pattern must appear as a FAIL line)
  local name=$1 file=$2; shift 2
  local missing=0 p
  for p in "$@"; do
    if grep -q "^FAIL     $p" "$file"; then printf '   expected failure seen: FAIL  %s\n' "$p"; else printf '   MISSING expected failure: %s\n' "$p"; missing=1; fi
  done
  printf '   all checks that failed in this control (%s):\n' "$(grep -c '^FAIL ' "$file" || true)"
  grep '^FAIL ' "$file" | cut -c1-150 | sed 's/^/     /' || true
  if [ "$missing" = 0 ]; then printf 'CONTROL OK   %s: the weakened variant is caught\n' "$name"; controls_ok=$((controls_ok + 1))
  else printf 'CONTROL BAD  %s: the weakened variant was NOT caught\n' "$name"; controls_bad=$((controls_bad + 1)); fi
}
patch_migration() { # destdir python-expression-key
  local dest=$1 key=$2
  rm -rf "$dest"; cp -r "$repo_root/backend/migrations" "$dest"
  python3 - "$dest/0010_identity_rpcs.sql" "$key" <<'PY'
import sys
path, key = sys.argv[1], sys.argv[2]
s = open(path).read()
if key == "no-confirmed-check":
    old = ("  elsif not app_private.account_confirmed(p_account_id) then\n    v_reason := 'account_unconfirmed';\n")
    new = ""
elif key == "reinsert":
    old = "        return 'unchanged';\n"
    new = ("        insert into public.staff_identity_links (staff_id, provider, subject, account_id, verified_at, verified_via, import_run_id)\n"
           "          values (v_staff.id, p_provider, p_subject, p_account_id, p_verified_at, 'import', p_run);\n        return 'applied';\n")
elif key == "no-baseline":
    old = "    perform app_private.ensure_account_baseline(v_id, 'import');\n  end loop;"
    new = "    null;\n  end loop;"
elif key == "run-dependent-reason":
    old = "    if v_reason in ('subject_conflict', 'staff_conflict', 'duplicate_input') then\n      select h.reason"
    new = "    if false then\n      select h.reason"
else:
    sys.exit("unknown patch")
if s.count(old) != 1:
    sys.exit("patch does not apply exactly once: the control would be ineffective")
open(path, "w").write(s.replace(old, new))
PY
}
control_cycle() { # db tag  -- main, follow-up, two replays (driver exit codes are recorded, not fatal), then the new-database checks
  local db=$1 t=$2; shift 2
  local cwork="$work/ctl-$t"; mkdir -p "$cwork"
  seed_snapshot "$db" "$cwork"
  local w="$work"; work="$cwork"
  set +e
  drive "$db" "A.main0" "$links" st-main.json "$@" >/dev/null 2>&1; drive "$db" "A.follow0" "$follow" st-follow.json "$@" >/dev/null 2>&1
  canon "$db" "A.canon.after0"
  for r in 1 2; do
    drive "$db" "A.main_r$r" "$links" st-main.json "$@" >/dev/null 2>&1; drive "$db" "A.follow_r$r" "$follow" st-follow.json "$@" >/dev/null 2>&1
    canon "$db" "A.canon.r$r"
  done
  set -e
  for s in main0 follow0 main_r1 follow_r1 main_r2 follow_r2; do [ -f "$cwork/A.$s.json" ] || echo '{"failed_row": 0}' >"$cwork/A.$s.json"; cp "$cwork/A.$s.json" "$cwork/B.$s.json"; done
  for s in after0 r1 r2; do cp "$cwork/A.canon.$s.txt" "$cwork/B.canon.$s.txt"; done
  cp "$work/../B.kill.state.json" "$cwork/B.kill.state.json" 2>/dev/null || true
  work="$w"
  python3 "$reh/checks.py" new --control --host "$new_sock" --port "$new_port" --db-a "$db" --db-b "$db" \
    --old-host "$old_sock" --old-port "$old_port" --old-db swimtest_old --work "$cwork" --links "$links" \
    --links-extra "$follow" --links-extra "$dupes" --main-digest "$main_digest" >"$cwork/checks.txt" 2>&1 || true
}
if [ "$run_controls" = 1 ]; then
  say "6. negative controls (each weakened variant must be caught; the real code is never changed)"
  # C1: an importer driver that matches by e-mail derived from the name
  new_db swimtest_ctl_email
  control_cycle swimtest_ctl_email email --negative-control-variant email-match
  expect_fail "C1 importer matches by e-mail" "$work/ctl-email/checks.txt" \
    "name/email-only candidate" "same-name pair" "email change"
  # C2: an importer function that skips the confirmed-account check (patched temp copy of migration 0010)
  patch_migration "$work/mig-c2" no-confirmed-check
  new_db swimtest_ctl_unconf "$work/mig-c2"
  control_cycle swimtest_ctl_unconf unconf
  expect_fail "C2 importer skips the confirmed-account check" "$work/ctl-unconf/checks.txt" "unconfirmed account"
  # C3: an importer function that is not idempotent (re-inserts instead of answering 'unchanged')
  patch_migration "$work/mig-c3" reinsert
  new_db swimtest_ctl_idem "$work/mig-c3"
  control_cycle swimtest_ctl_idem idem
  expect_fail "C3 importer is not idempotent" "$work/ctl-idem/checks.txt" "replay: "
  # C5: a baseline step that creates nothing (unlisted, held, banned and unconfirmed accounts stay without a role)
  patch_migration "$work/mig-c5" no-baseline
  new_db swimtest_ctl_base "$work/mig-c5"
  control_cycle swimtest_ctl_base base
  expect_fail "C5 baseline step creates nothing" "$work/ctl-base/checks.txt" "baseline: all 12 synthetic accounts"
  # C6: a conflict reason that depends on the run (the replay flips it and adds holds)
  patch_migration "$work/mig-c6" run-dependent-reason
  dupes_probe swimtest_ctl_flip "$work/mig-c6" >"$work/ctl-flip.txt" 2>&1 || true
  expect_fail "C6 conflict reason flips on replay" "$work/ctl-flip.txt" "duplicate rows inside one file"
  # C4: no pause on the old database
  python3 "$reh/checks.py" legacy --skip-pause --old-host "$old_sock" --old-port "$old_port" --old-db swimtest_old \
    --dump-before "$work/old.before.sql" --sql-dir "$reh/sql" >"$work/ctl-pause.txt" 2>&1 || true
  expect_fail "C4 no pause on the old database" "$work/ctl-pause.txt" "pause: write refused while paused"
  grep -q "^PASS     old database byte-for-byte unchanged" "$work/ctl-pause.txt" \
    && { echo "CONTROL OK   C4 restore: the old database is byte-for-byte unchanged after the control too"; controls_ok=$((controls_ok + 1)); } \
    || { echo "CONTROL BAD  C4 restore: the old database changed during the control"; controls_bad=$((controls_bad + 1)); }
  mig_hash_after=$(cd "$repo_root/backend/migrations" && sha256sum ./* | sha256sum | cut -d' ' -f1)
  if [ "$mig_hash_before" = "$mig_hash_after" ] && [ -z "$(cd "$repo_root" && git status --porcelain -- backend/migrations scripts/db-build.sh 2>/dev/null)" ]; then
    echo "CONTROL OK   restore: committed migrations and db-build.sh untouched by the controls"; controls_ok=$((controls_ok + 1))
  else
    echo "CONTROL BAD  restore: committed migrations changed"; controls_bad=$((controls_bad + 1))
  fi
fi

# ---- 7. summary ---------------------------------------------------------------------------------------------------------------------------
n_pass=$(grep -c '^PASS ' "$log" || true); n_fail=$(grep -c '^FAIL ' "$log" || true)
n_skip=$(grep -c '^SKIPPED' "$log" || true); n_find=$(grep -c '^FINDING' "$log" || true)
say "summary"
printf 'import summaries (database A, uninterrupted path):\n'
for s in main0 follow0 main_r1 main_r2 follow_r1 follow_r2; do printf '  %-10s %s\n' "$s" "$(tr -d '\n' <"$work/A.$s.json")"; done
printf 'import summaries (database B, interrupted path):\n'
for s in main0 main_r1 main_r2; do printf '  %-10s %s\n' "$s" "$(tr -d '\n' <"$work/B.$s.json")"; done
grep '^SKIPPED' "$log" | sed 's/^/  /' | head -80 || true
printf '\nPASS=%s FAIL=%s SKIPPED=%s FINDING=%s' "$n_pass" "$n_fail" "$n_skip" "$n_find"
[ "$run_controls" = 1 ] && printf ' CONTROLS_OK=%s CONTROLS_BAD=%s' "$controls_ok" "$controls_bad"
printf '\n'
cat <<'EOF'

NOT DONE (needs the Go service, deferred to M7): old browser data and old sessions rejected by the new service;
old tablet grants and queued uploads rejected by the new service; recovery links of the old system rejected;
stale tab and shared-browser legacy roster data; a disconnected tablet returning under another instructor.
NOT REHEARSED here: real data volumes, real provider ids, real auth.users semantics on the hosted project,
hosted roles, the timing of the real cutover. See backend/rehearsal/README.md.
EOF
if [ "$n_fail" != 0 ] || [ "$controls_bad" != 0 ] || [ "$rc_new" != 0 ] || [ "$rc_legacy" != 0 ]; then
  echo "RESULT: FAILED"; exit 1
fi
echo "RESULT: PASSED"
