#!/usr/bin/env bash
# Build the NEW Swimming schema from empty in a disposable local PostgreSQL and run every test.
# Disposable local PostgreSQL only: initdb in a temp dir, trust auth, unix socket in that dir,
# no TCP listener, port 55441 (this suite's own). No Supabase credentials or existing DB used.
#
#   bash scripts/test-schema.sh [--upgrade-k K] [--skip-negative-controls]
#
# Steps: build from empty with the auth stub; run backend/tests/schema/t*.sql in name order
# (t00_support.sql first creates the helpers); run final_*.sql audits over the finished schema;
# runner checks (guards, dry run, failed file rolled back, ordering); upgrade test (apply the
# first K files, insert synthetic rows, apply the rest, assert); replay test (nothing applied,
# tampered checksum refused); negative controls. The temp directory and the server are removed
# on every exit path.
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
port=55441
tests_dir="$repo_root/backend/tests/schema"
migrations_dir="$repo_root/backend/migrations"
build="$repo_root/scripts/db-build.sh"
upgrade_k=4
run_negative=1

while [ $# -gt 0 ]; do
  case "$1" in
    --upgrade-k) upgrade_k="${2-}"; shift 2 ;;
    --skip-negative-controls) run_negative=0; shift ;;
    -h|--help) sed -n '2,15p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) printf 'unknown option: %s\n' "$1" >&2; exit 2 ;;
  esac
done
[[ "$upgrade_k" =~ ^[0-9]+$ ]] || { echo '--upgrade-k takes a number' >&2; exit 2; }

for command_name in initdb pg_ctl psql sha256sum; do
  command -v "$command_name" >/dev/null || { printf 'Required command not found: %s\n' "$command_name" >&2; exit 1; }
done

started=$(date +%s)
root=$(mktemp -d "${TMPDIR:-/tmp}/cob-schema-test.XXXXXX")
server_up=0
cleanup() {
  status=$?
  if [ "$server_up" -eq 1 ]; then
    pg_ctl -D "$root/data" -m immediate -w stop >/dev/null 2>&1 || true
  fi
  rm -rf "$root"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

initdb -D "$root/data" -U postgres --auth=trust --no-locale --encoding=UTF8 >"$root/initdb.log" 2>&1
if ! pg_ctl -D "$root/data" -l "$root/postgres.log" -o "-k $root -p $port -c listen_addresses=''" -w start >/dev/null; then
  sed -n '1,60p' "$root/postgres.log" >&2
  exit 1
fi
server_up=1

# Explicit connection flags ignore any PGHOST/PGDATABASE set for a real project.
psql_db() { local db=$1; shift; psql -X -q -h "$root" -p "$port" -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
build_db() { local db=$1; shift; bash "$build" --host "$root" --port "$port" --user postgres --dbname "$db" "$@"; }
new_db() { psql_db postgres -c "create database $1"; }

failures=0
passes=0
files_run=0
summary() { printf '%-5s %s\n' "$1" "$2"; }
fail() { failures=$((failures + 1)); summary FAIL "$1"; if [ -n "${2-}" ] && [ -f "${2}" ]; then tail -n 25 "$2" | sed 's/^/        /' >&2; fi; }

# ---- 1. build from empty, run the tests ------------------------------------------------------
migration_files=$(find "$migrations_dir" -maxdepth 1 -name '[0-9][0-9][0-9][0-9]_*.sql' | wc -l)
new_db swimtest_main
if build_db swimtest_main --with-auth-stub >"$root/build.log" 2>&1; then
  summary PASS "build from empty: $migration_files migration files applied"
else
  fail "build from empty" "$root/build.log"
  exit 1
fi

run_sql_file() { # file label
  local f=$1 name
  name=$(basename "$f")
  files_run=$((files_run + 1))
  if psql_db swimtest_main -f "$f" >"$root/$name.log" 2>&1 \
     && ! grep -q 'FAIL:' "$root/$name.log"; then
    local n
    n=$(grep -c 'PASS:' "$root/$name.log" || true)
    case "$name" in
      t00_*) summary PASS "$name (setup)" ;;
      *) if [ "$n" -eq 0 ]; then fail "$name ran no assertions" "$root/$name.log"; else
           passes=$((passes + n)); summary PASS "$name ($n assertions)"; fi ;;
    esac
  else
    fail "$name" "$root/$name.log"
  fi
}

for f in $(find "$tests_dir" -maxdepth 1 -name 't*.sql' | LC_ALL=C sort); do run_sql_file "$f"; done
for f in $(find "$tests_dir" -maxdepth 1 -name 'final_*.sql' | LC_ALL=C sort); do run_sql_file "$f"; done

# ---- 1b. migration file lint ---------------------------------------------------------------------
# Files carry no transaction control (the runner wraps each file and its ledger row), no
# IF NOT EXISTS papering, no extension. Checked on every file in backend/migrations/.
lint_fail=0
for f in "$migrations_dir"/[0-9][0-9][0-9][0-9]_*.sql; do
  if grep -inE '^[[:space:]]*(begin|commit|rollback|start transaction)[[:space:]]*;' "$f" >"$root/lint.log" \
     || grep -inE '^[[:space:]]*(create|alter|drop)[[:space:]].*if (not )?exists|create extension' "$f" >>"$root/lint.log"; then
    lint_fail=1; fail "migration lint: $(basename "$f")" "$root/lint.log"
  fi
done
if [ "$lint_fail" -eq 0 ]; then passes=$((passes + 1)); summary PASS "migration lint: no BEGIN/COMMIT, no IF NOT EXISTS, no extension in $migration_files files"; fi

# ---- 2. runner checks --------------------------------------------------------------------------
expect_refused() { # label, expected message fragment, command...
  local label=$1 want=$2; shift 2
  if "$@" >"$root/refuse.log" 2>&1; then fail "runner: $label (it ran)" "$root/refuse.log"
  elif ! grep -q -- "$want" "$root/refuse.log"; then fail "runner: $label (wrong reason)" "$root/refuse.log"
  else passes=$((passes + 1)); summary PASS "runner: $label"; fi
}
expect_refused "database name without the disposable prefix is refused" "disposable prefix" \
  bash "$build" --host "$root" --port "$port" --user postgres --dbname scratch_noprefix
expect_refused "the names postgres, template0 and template1 are refused outright" "never a build target" \
  bash "$build" --host "$root" --port "$port" --user postgres --dbname postgres --allow-non-disposable
expect_refused "template1 is refused even with the override" "never a build target" \
  bash "$build" --host "$root" --port "$port" --user postgres --dbname template1 --allow-non-disposable
expect_refused "a name that is only the prefix is refused" "at least one character after the prefix" \
  bash "$build" --host "$root" --port "$port" --user postgres --dbname swimtest_
expect_refused "port 5432 is refused" "5432 refused" \
  bash "$build" --host "$root" --port 5432 --user postgres --dbname swimtest_main
expect_refused "a missing port is refused (no implicit 5432)" "no port given" \
  env -u PGPORT bash "$build" --host "$root" --user postgres --dbname swimtest_main
expect_refused "a port written 05432 is refused like 5432" "5432 refused" \
  bash "$build" --host "$root" --port 05432 --user postgres --dbname swimtest_main
expect_refused "a port that is not plain digits is refused" "plain digits" \
  bash "$build" --host "$root" --port "55441 " --user postgres --dbname swimtest_main
expect_refused "a port with a sign is refused" "plain digits" \
  bash "$build" --host "$root" --port +55441 --user postgres --dbname swimtest_main
expect_refused "a missing host is refused (no default socket)" "no host given" \
  env -u PGHOST bash "$build" --port "$port" --user postgres --dbname swimtest_main
expect_refused "a --db-prefix shorter than 6 characters is refused" "at least 6 characters" \
  bash "$build" --host "$root" --port "$port" --user postgres --dbname posttest --db-prefix post
expect_refused "a TCP host is refused" "TCP host" \
  bash "$build" --host 127.0.0.1 --port "$port" --user postgres --dbname swimtest_main
expect_refused "a bad --to is refused" "four digit" \
  bash "$build" --host "$root" --port "$port" --user postgres --dbname swimtest_main --to 12
expect_refused "building into a non-empty database without a ledger is refused" "no migration ledger" \
  bash -c "psql -X -q -h '$root' -p $port -U postgres -d postgres -c 'create database swimtest_dirty' && psql -X -q -h '$root' -p $port -U postgres -d swimtest_dirty -c 'create table public.t (a int)' && bash '$build' --host '$root' --port $port --user postgres --dbname swimtest_dirty"
# A database whose name lacks the prefix works only with the explicit override.
psql_db postgres -c "create database scratch_override" >/dev/null
if bash "$build" --host "$root" --port "$port" --user postgres --dbname scratch_override --allow-non-disposable --dry-run >"$root/override.log" 2>&1; then
  passes=$((passes + 1)); summary PASS "runner: --allow-non-disposable is the explicit override"
else fail "runner: override" "$root/override.log"; fi

# libpq redirect variables in the environment are cleared: with PGHOSTADDR pointing at a dead
# address, a bogus PGSERVICE and a read-only PGOPTIONS, the build still goes to the flagged socket.
new_db swimtest_env
mkdir -p "$root/env_mig"; printf 'create table public.env_one (id int);\n' >"$root/env_mig/0001_one.sql"
if PGHOSTADDR=192.0.2.1 PGSERVICE=nonexistent_service PGSERVICEFILE=/nonexistent/pg_service.conf \
   PGSYSCONFDIR=/nonexistent PGOPTIONS='-c default_transaction_read_only=on' \
   build_db swimtest_env --migrations-dir "$root/env_mig" >"$root/env.log" 2>&1 \
   && [ "$(psql_db swimtest_env -At -c "select count(*) from app_private.schema_migrations")" = "1" ]; then
  passes=$((passes + 1)); summary PASS "runner: PGHOSTADDR, PGSERVICE, PGSERVICEFILE, PGSYSCONFDIR and PGOPTIONS are ignored"
else fail "runner: libpq redirect variables were honoured" "$root/env.log"; fi

# An empty ledger is valid. Failed reads must stop before planning or applying a file.
new_db swimtest_reads
read_args=(swimtest_reads --migrations-dir "$root/env_mig")
build_db "${read_args[@]}" --to 0000 >/dev/null
if build_db "${read_args[@]}" --dry-run >"$root/reads.log" 2>&1 \
   && grep -q '^would apply 0001 one$' "$root/reads.log"; then
  passes=$((passes + 1)); summary PASS "runner: empty ledger allows planning"
else fail "runner: empty ledger" "$root/reads.log"; fi

mkdir "$root/bad_find"
cat >"$root/bad_find/find" <<'SH'
#!/usr/bin/env bash
echo "$1/0001_one.sql"
exit 1
SH
chmod +x "$root/bad_find/find"
check_read_failure() {
  local reason=$1 mode
  local -a flags
  for mode in dry apply; do
    flags=()
    if [ "$mode" = dry ]; then flags=(--dry-run); fi
    expect_refused "$reason ($mode)" "$reason" build_db "${read_args[@]}" "${flags[@]}"
    if grep -Eq '^(would apply|dry run|applied|db-build: [0-9])' "$root/refuse.log" \
       || [ "$(psql_db swimtest_reads -At -c "select to_regclass('public.env_one') is null and not exists (select from app_private.schema_migrations)")" != "t" ]; then
      fail "runner: planned or applied after read failure ($mode)" "$root/refuse.log"
    fi
  done
}
PATH="$root/bad_find:$PATH" check_read_failure "could not discover migration files"
psql_db swimtest_reads -c "alter table app_private.schema_migrations rename checksum to unreadable"
check_read_failure "could not read migration ledger"

# A conflict after the stub succeeds must roll back the entire bootstrap and permit a retry.
new_db swimtest_bootstrap
psql_db swimtest_bootstrap -c "create schema app_private"
bootstrap_args=(swimtest_bootstrap --with-auth-stub --migrations-dir "$root/env_mig")
if build_db "${bootstrap_args[@]}" >"$root/bootstrap.log" 2>&1 \
   || grep -q '^applied auth stub' "$root/bootstrap.log" \
   || [ "$(psql_db swimtest_bootstrap -At -c "select to_regnamespace('auth') is null and to_regclass('app_private.schema_migrations') is null")" != "t" ]; then
  fail "runner: ledger conflict must roll back auth" "$root/bootstrap.log"
elif psql_db swimtest_bootstrap -c "drop schema app_private" \
   && build_db "${bootstrap_args[@]}" >>"$root/bootstrap.log" 2>&1 \
   && [ "$(psql_db swimtest_bootstrap -At -c "select to_regclass('auth.users') is not null and count(*) = 1 from app_private.schema_migrations")" = "t" ]; then
  passes=$((passes + 1)); summary PASS "runner: ledger conflict rolls back auth and allows retry"
else fail "runner: bootstrap retry" "$root/bootstrap.log"; fi

# The auth stub is applied in a transaction: a stub that fails half way leaves no auth schema.
mkdir -p "$root/stub_repo/backend/tests/schema" "$root/stub_repo/scripts"
cp "$build" "$root/stub_repo/scripts/db-build.sh"
printf 'create schema auth;\nselect 1/0;\n' >"$root/stub_repo/backend/tests/schema/bootstrap_auth.sql"
new_db swimtest_stub
if bash "$root/stub_repo/scripts/db-build.sh" --host "$root" --port "$port" --user postgres --dbname swimtest_stub \
     --with-auth-stub --migrations-dir "$root/env_mig" >"$root/stub.log" 2>&1; then
  fail "runner: a failing auth stub must stop the build" "$root/stub.log"
elif [ "$(psql_db swimtest_stub -At -c "select to_regnamespace('auth') is null")" = "t" ]; then
  passes=$((passes + 1)); summary PASS "runner: a failing auth stub is rolled back as a whole"
else fail "runner: auth stub left a half-applied schema" "$root/stub.log"; fi

# One run at a time: while another session holds the build lock, a build waits and changes nothing;
# once the lock is released it runs.
new_db swimtest_lock
psql_db swimtest_lock -At -c "select pg_advisory_lock(hashtext('swimming-rebuild:db-build')), pg_sleep(4)" >/dev/null 2>&1 &
holder=$!
sleep 1
build_db swimtest_lock --migrations-dir "$root/env_mig" >"$root/lock.log" 2>&1 &
builder=$!
sleep 1
blocked_ok=0
if kill -0 "$builder" 2>/dev/null && [ "$(psql_db swimtest_lock -At -c "select to_regnamespace('app_private') is null")" = "t" ]; then blocked_ok=1; fi
wait "$holder" || true
if wait "$builder" && [ "$blocked_ok" -eq 1 ] \
   && [ "$(psql_db swimtest_lock -At -c "select count(*) from app_private.schema_migrations")" = "1" ]; then
  passes=$((passes + 1)); summary PASS "runner: a build waits while another holds the lock, then runs once"
else fail "runner: the build lock is not honoured (blocked=$blocked_ok)" "$root/lock.log"; fi
# Two builds started together: exactly one applies, the other finds nothing to do.
new_db swimtest_race
build_db swimtest_race --migrations-dir "$root/env_mig" >"$root/race1.log" 2>&1 &
r1=$!
build_db swimtest_race --migrations-dir "$root/env_mig" >"$root/race2.log" 2>&1 &
r2=$!
if wait "$r1" && wait "$r2" \
   && [ "$(psql_db swimtest_race -At -c "select count(*) from app_private.schema_migrations")" = "1" ] \
   && [ "$(cat "$root/race1.log" "$root/race2.log" | grep -c '^applied 0001')" = "1" ]; then
  passes=$((passes + 1)); summary PASS "runner: two concurrent builds apply the file exactly once"
else fail "runner: concurrent builds interleaved" "$root/race2.log"; fi

# Killing the runner does not release the exclusion: the migration backend keeps its transaction
# (and its in-transaction lock), so the next runner waits for it and then stops instead of applying
# the same file twice.
mkdir -p "$root/kill_mig"
printf 'select pg_sleep(4);\ncreate table public.kill_one (id int);\n' >"$root/kill_mig/0001_slow.sql"
new_db swimtest_kill
bash "$build" --host "$root" --port "$port" --user postgres --dbname swimtest_kill --migrations-dir "$root/kill_mig" >"$root/kill1.log" 2>&1 &
killed=$!
sleep 1.5
kill -9 "$killed" 2>/dev/null || true
sleep 0.5
if build_db swimtest_kill --migrations-dir "$root/kill_mig" >"$root/kill2.log" 2>&1; then
  fail "runner: a second build after a killed runner must not re-apply the file" "$root/kill2.log"
elif grep -q "already applied by a concurrent run" "$root/kill2.log" \
   && [ "$(psql_db swimtest_kill -At -c "select count(*) from app_private.schema_migrations")" = "1" ]; then
  passes=$((passes + 1)); summary PASS "runner: the lock outlives a killed runner (in-transaction lock); the file is applied once"
else fail "runner: killed-runner exclusion" "$root/kill2.log"; fi
wait "$killed" 2>/dev/null || true

# Dry run changes nothing.
new_db swimtest_dry
if build_db swimtest_dry --with-auth-stub --dry-run >"$root/dry.log" 2>&1 \
   && [ "$(grep -c '^would apply' "$root/dry.log")" -eq "$migration_files" ] \
   && [ "$(psql_db swimtest_dry -At -c "select to_regnamespace('app_private') is null")" = "t" ]; then
  passes=$((passes + 1)); summary PASS "runner: --dry-run lists $migration_files files and changes nothing"
else fail "runner: dry run" "$root/dry.log"; fi

# A failing file rolls back with its ledger row; ordering and --to.
work="$root/mini"; mkdir -p "$work"
printf 'create table public.mini_one (id int);\n' >"$work/0001_one.sql"
printf 'create table public.mini_two (id int);\nselect 1/0;\n' >"$work/0002_two_fails.sql"
new_db swimtest_mini
if build_db swimtest_mini --migrations-dir "$work" >"$root/mini.log" 2>&1; then
  fail "runner: a failing migration must stop the build" "$root/mini.log"
elif [ "$(psql_db swimtest_mini -At -c "select string_agg(version, ',') from app_private.schema_migrations")" = "0001" ] \
  && [ "$(psql_db swimtest_mini -At -c "select to_regclass('public.mini_two') is null")" = "t" ]; then
  passes=$((passes + 1)); summary PASS "runner: a failing file is rolled back with its ledger row; earlier files stay"
else fail "runner: failed file not rolled back" "$root/mini.log"; fi
printf 'create table public.mini_two (id int);\n' >"$work/0002_two_fails.sql"
if build_db swimtest_mini --migrations-dir "$work" >"$root/mini2.log" 2>&1 \
   && [ "$(psql_db swimtest_mini -At -c "select count(*) from app_private.schema_migrations")" = "2" ]; then
  passes=$((passes + 1)); summary PASS "runner: the failed file was never recorded, so a corrected file applies on the next run"
else fail "runner: corrected file" "$root/mini2.log"; fi
printf 'create table public.mini_zero (id int);\n' >"$work/0000_late.sql"
expect_refused "an out-of-order (older) file is refused" "out-of-order" build_db swimtest_mini --migrations-dir "$work"
rm -f "$work/0000_late.sql"
printf 'create table public.mini_three (id int);\n' >"$work/0003_three.sql"
if build_db swimtest_mini --migrations-dir "$work" --to 0002 >"$root/mini3.log" 2>&1 \
   && [ "$(psql_db swimtest_mini -At -c "select count(*) from app_private.schema_migrations")" = "2" ] \
   && build_db swimtest_mini --migrations-dir "$work" >>"$root/mini3.log" 2>&1 \
   && [ "$(psql_db swimtest_mini -At -c "select count(*) from app_private.schema_migrations")" = "3" ]; then
  passes=$((passes + 1)); summary PASS "runner: --to stops at the given version, a later run continues"
else fail "runner: --to" "$root/mini3.log"; fi

# ---- 2b. two-session race: appoint versus relink of the same staff record -----------------------------
# Session A appoints a programmer and holds its transaction open; session B links the same (once
# linked) record to a new account meanwhile. The staff row lock makes B wait, then refuse.
new_db swimtest_conc
build_db swimtest_conc --with-auth-stub >"$root/conc_build.log" 2>&1
psql_db swimtest_conc -f "$tests_dir/t00_support.sql" >/dev/null 2>&1
psql_db swimtest_conc >/dev/null <<'SQL'
select t_support.mk_user(1); select t_support.mk_user(2); select t_support.mk_user(3);
select public.provision_central_admin(t_support.uid(1), now() + interval '1 day');
begin;
select t_support.as_user(t_support.uid(1));
select public.admin_upsert_staff('C-1', 'Conc One', 'full_time') as sid \gset
select public.admin_link_staff_account(:'sid', t_support.uid(2)) as lid \gset
select public.admin_retire_staff_link(:'lid', 'relinked');
commit;
SQL
conc_staff=$(psql_db swimtest_conc -At -c "select id from public.staff where staff_ref = 'C-1'")
psql_db swimtest_conc -v sid="$conc_staff" >"$root/conc_a.log" 2>&1 <<'SQL' &
begin;
select t_support.as_user(t_support.uid(1));
select public.appoint_programmer(:'sid', '00000000-0000-0000-0000-000000005001') is not null;
select pg_sleep(3);
commit;
SQL
conc_a=$!
sleep 1.2
if psql_db swimtest_conc -v sid="$conc_staff" >"$root/conc_b.log" 2>&1 <<'SQL'; then
begin;
select t_support.as_user(t_support.uid(1));
select public.admin_link_staff_account(:'sid', t_support.uid(3));
commit;
SQL
  fail "runner: a relink racing an appointment must be refused" "$root/conc_b.log"
  wait "$conc_a" || true
else
  wait "$conc_a" || true
  if grep -q "before relinking" "$root/conc_b.log" \
     && [ "$(psql_db swimtest_conc -At -c "select count(*) from public.staff_roles where staff_id = '$conc_staff' and revoked_at is null")" = "1" ] \
     && [ "$(psql_db swimtest_conc -At -c "select count(*) from public.staff_identity_links where staff_id = '$conc_staff' and retired_at is null")" = "0" ]; then
    passes=$((passes + 1)); summary PASS "concurrency: a relink racing an appointment waits on the staff row lock, then is refused"
  else fail "concurrency: unexpected outcome" "$root/conc_b.log"; fi
fi

if bash "$tests_dir/t01_invite_race.sh" "$root" "$port" >"$root/invite.log" 2>&1; then
  passes=$((passes + 1)); summary PASS "concurrency: an owner retry cannot reopen an accepted invitation"
else fail "concurrency: team invitation retry" "$root/invite.log"; fi

# ---- 3. upgrade test ---------------------------------------------------------------------------
if [ "$migration_files" -gt "$upgrade_k" ] && [ "$upgrade_k" -ge 1 ]; then
  to_version=$(find "$migrations_dir" -maxdepth 1 -name '[0-9][0-9][0-9][0-9]_*.sql' | LC_ALL=C sort | sed -n "${upgrade_k}p" | xargs basename | cut -c1-4)
  new_db swimtest_upgrade
  if build_db swimtest_upgrade --with-auth-stub --to "$to_version" >"$root/up1.log" 2>&1 \
     && psql_db swimtest_upgrade -f "$tests_dir/upgrade_before.sql" >"$root/up2.log" 2>&1 \
     && build_db swimtest_upgrade >"$root/up3.log" 2>&1 \
     && psql_db swimtest_upgrade -f "$tests_dir/t00_support.sql" >"$root/up4.log" 2>&1 \
     && psql_db swimtest_upgrade -v expected_migrations="$migration_files" -f "$tests_dir/upgrade_after.sql" >"$root/up5.log" 2>&1 \
     && ! grep -q 'FAIL:' "$root/up5.log"; then
    n=$(grep -c 'PASS:' "$root/up5.log" || true)
    passes=$((passes + n)); summary PASS "upgrade: first $upgrade_k files (to $to_version), synthetic rows, remaining files, $n assertions"
  else
    fail "upgrade test (K=$upgrade_k)" "$(for l in up5 up4 up3 up2 up1; do [ -s "$root/$l.log" ] && { echo "$root/$l.log"; break; }; done)"
  fi
else
  summary SKIP "upgrade: needs more than $upgrade_k migration files"
fi

# ---- 4. replay test ----------------------------------------------------------------------------
before=$(psql_db swimtest_main -At -c "select md5(string_agg(version || name || checksum || applied_at::text, ',' order by version)) from app_private.schema_migrations")
if build_db swimtest_main >"$root/replay.log" 2>&1 && grep -q ' 0 applied' "$root/replay.log" \
   && [ "$before" = "$(psql_db swimtest_main -At -c "select md5(string_agg(version || name || checksum || applied_at::text, ',' order by version)) from app_private.schema_migrations")" ]; then
  passes=$((passes + 1)); summary PASS "replay: a second build applies nothing, exits 0, leaves the ledger unchanged"
else fail "replay" "$root/replay.log"; fi
psql_db swimtest_main -c "update app_private.schema_migrations set checksum = repeat('0', 64) where version = '0001'" >/dev/null
expect_refused "a tampered ledger checksum is refused" "checksum mismatch" build_db swimtest_main
psql_db swimtest_main -c "update app_private.schema_migrations set checksum = '$(sha256sum "$(ls "$migrations_dir"/0001_*.sql)" | cut -d' ' -f1)' where version = '0001'" >/dev/null
tampered="$root/tampered"; mkdir -p "$tampered"; cp "$migrations_dir"/*.sql "$tampered"/
printf -- '-- edited after it was applied\n' >>"$(ls "$tampered"/0001_*.sql)"
expect_refused "an edited migration file is refused" "checksum mismatch" build_db swimtest_main --migrations-dir "$tampered"
rm -rf "$tampered"
if build_db swimtest_main >"$root/replay2.log" 2>&1 && grep -q ' 0 applied' "$root/replay2.log"; then
  passes=$((passes + 1)); summary PASS "replay: after restoring the checksum the build is a no-op again"
else fail "replay after restore" "$root/replay2.log"; fi

# ---- 5. negative controls ----------------------------------------------------------------------
negative_ran=0
if [ "$run_negative" -eq 1 ] && [ ! -f "$tests_dir/t01_negative_controls.sh" ]; then
  summary SKIP "negative controls: $tests_dir/t01_negative_controls.sh not present"
elif [ "$run_negative" -eq 1 ]; then
  if bash "$tests_dir/t01_negative_controls.sh" --host "$root" --port "$port" >"$root/negative.log" 2>&1; then
    negative_ran=1
    n=$(grep -c '^PASS' "$root/negative.log" || true)
    passes=$((passes + n)); summary PASS "negative controls: $n guards each made a named test fail when weakened"
  else
    fail "negative controls" "$root/negative.log"
  fi
  if bash "$tests_dir/t03_negative_controls.sh" --host "$root" --port "$port" >"$root/negative3.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/negative3.log" || true)
    passes=$((passes + n)); summary PASS "negative controls (schedule block): $n guards each made a named test fail when weakened"
  else
    fail "negative controls (schedule block)" "$root/negative3.log"
  fi
  if bash "$tests_dir/t03_concurrency.sh" --host "$root" --port "$port" >"$root/concurrency3.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/concurrency3.log" || true)
    passes=$((passes + n)); summary PASS "concurrency (schedule block): $n checks"
  else
    fail "concurrency (schedule block)" "$root/concurrency3.log"
  fi
  if bash "$tests_dir/t04_negative_controls.sh" --host "$root" --port "$port" >"$root/negative4.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/negative4.log" || true)
    passes=$((passes + n)); summary PASS "negative controls (content block): $n guards each made a named test fail when weakened"
  else
    fail "negative controls (content block)" "$root/negative4.log"
  fi
  if bash "$tests_dir/t04_upgrade.sh" --host "$root" --port "$port" >"$root/upgrade4.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/upgrade4.log" || true)
    passes=$((passes + n)); summary PASS "upgrade (content block): $n checks"
  else
    fail "upgrade (content block)" "$root/upgrade4.log"
  fi
  if bash "$tests_dir/t04_concurrency.sh" --host "$root" --port "$port" >"$root/concurrency4.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/concurrency4.log" || true)
    passes=$((passes + n)); summary PASS "concurrency (content block): $n checks"
  else
    fail "concurrency (content block)" "$root/concurrency4.log"
  fi
  if bash "$tests_dir/t05_negative_controls.sh" --host "$root" --port "$port" >"$root/negative5.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/negative5.log" || true)
    passes=$((passes + n)); summary PASS "negative controls (results block): $n guards each made a named test fail when weakened"
  else
    fail "negative controls (results block)" "$root/negative5.log"
  fi
  if bash "$tests_dir/t05_concurrency.sh" --host "$root" --port "$port" >"$root/concurrency5.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/concurrency5.log" || true)
    passes=$((passes + n)); summary PASS "concurrency (results block): $n checks"
  else
    fail "concurrency (results block)" "$root/concurrency5.log"
  fi
  if bash "$tests_dir/t05_upgrade.sh" --host "$root" --port "$port" >"$root/upgrade5.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/upgrade5.log" || true)
    passes=$((passes + n)); summary PASS "upgrade (results block): $n checks"
  else
    fail "upgrade (results block)" "$root/upgrade5.log"
  fi
  if bash "$tests_dir/t06_negative_controls.sh" --host "$root" --port "$port" >"$root/negative6.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/negative6.log" || true)
    passes=$((passes + n)); summary PASS "negative controls (short-lived block): $n guards each made a named test fail when weakened"
  else
    fail "negative controls (short-lived block)" "$root/negative6.log"
  fi
  if bash "$tests_dir/t06_concurrency.sh" --host "$root" --port "$port" >"$root/concurrency6.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/concurrency6.log" || true)
    passes=$((passes + n)); summary PASS "concurrency (short-lived block): $n checks"
  else
    fail "concurrency (short-lived block)" "$root/concurrency6.log"
  fi
  if bash "$tests_dir/t06_upgrade.sh" --host "$root" --port "$port" >"$root/upgrade6.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/upgrade6.log" || true)
    passes=$((passes + n)); summary PASS "upgrade (short-lived block): $n checks"
  else
    fail "upgrade (short-lived block)" "$root/upgrade6.log"
  fi
  if bash "$tests_dir/t07_negative_controls.sh" --host "$root" --port "$port" >"$root/negative7.log" 2>&1; then
    n=$(grep -c '^PASS' "$root/negative7.log" || true)
    passes=$((passes + n)); summary PASS "negative controls (policy seal block): $n guards each made a named test fail when weakened"
  else
    fail "negative controls (policy seal block)" "$root/negative7.log"
  fi
fi

elapsed=$(( $(date +%s) - started ))
printf '\nschema suite: %d migration files, %d test files, %d checks passed, %d failed, %d s\n' \
  "$migration_files" "$files_run" "$passes" "$failures" "$elapsed"
if [ "$failures" -ne 0 ]; then
  exit 1
fi
printf 'Schema suite passed (build, tests, runner checks, upgrade, replay%s).\n' "$([ "$negative_ran" -eq 1 ] && echo ', negative controls')"
