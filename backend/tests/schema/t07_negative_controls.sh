#!/usr/bin/env bash
# Negative controls for the M5-7 policy seal & cross-scope deny matrix:
#   1. Adding a public table without a matrix_manifest row fails policy_audit().
#   2. Injecting a permissive using (true) policy fails policy_audit() (both FOR ALL and non-ref SELECT).
#   3. Adding a public table without RLS enabled+forced fails policy_audit().
#   4. Granting anon execute on a SECURITY DEFINER function fails definer_exposure_audit().
#   5. Granting app_key_custodian access on handoff_content fails grants_audit().
#   6. Setting app_private.clock_offset.offset_seconds <> 0 fails migration_order_check().
#   7. An interrupted migration transaction rolls back cleanly with no ledger row recorded.
#   8. Flipping a deny cell grant (SELECT on closed table, INSERT on read-only table, SELECT to anon)
#      fails t07_20_deny_matrix.sql at the named matrix cell.
#
#   t07_negative_controls.sh --host <socket dir> --port <port>
#
# Called by scripts/test-schema.sh against its own disposable server; creates and drops only
# databases named swimtest_nc7_*.
set -euo pipefail

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd -- "$here/../../.." && pwd)
host=""; port=""
while [ $# -gt 0 ]; do
  case "$1" in
    --host) host="${2-}"; shift 2 ;;
    --port) port="${2-}"; shift 2 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
[ -n "$host" ] && [ -n "$port" ] || { echo "usage: $0 --host DIR --port N" >&2; exit 2; }
[ "$port" != "5432" ] || { echo "refusing port 5432" >&2; exit 2; }

psql_db() { local db=$1; shift; psql -X -q -h "$host" -p "$port" -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
tmp=$(mktemp -d /tmp/cob-schema-nc7.XXXXXX)
current_db=""
cleanup() {
  [ -z "$current_db" ] || psql_db postgres -c "drop database if exists $current_db with (force)" >/dev/null 2>&1 || true
  psql_db postgres -c "drop database if exists swimtest_nc7_template with (force)" >/dev/null 2>&1 || true
  psql_db postgres -c "drop database if exists swimtest_nc7_rollback with (force)" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

psql_db postgres -c "create database swimtest_nc7_template" >/dev/null
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname swimtest_nc7_template --with-auth-stub >"$tmp/build.log" 2>&1 \
  || { cat "$tmp/build.log" >&2; exit 1; }
psql_db swimtest_nc7_template -f "$here/t00_support.sql" >/dev/null

count=0
failed=0
control() { # name, test file, expected failing assertion fragment; patch SQL on stdin
  local name=$1 file=$2 expect=$3
  count=$((count + 1))
  current_db="swimtest_nc7_$count"
  cat >"$tmp/patch.sql"
  psql_db postgres -c "create database $current_db template swimtest_nc7_template" >/dev/null
  if ! psql_db "$current_db" -f "$tmp/patch.sql" >"$tmp/patch.log" 2>&1; then
    printf 'FAIL control %s: the weakening patch itself did not apply\n' "$name"; sed 's/^/    /' "$tmp/patch.log"; failed=$((failed + 1))
  elif psql_db "$current_db" -f "$here/$file" >"$tmp/test.log" 2>&1 && ! grep -q 'FAIL:' "$tmp/test.log"; then
    printf 'FAIL control %s: %s still passes with the guard weakened\n' "$name" "$file"; failed=$((failed + 1))
  elif grep -q -F "FAIL: $expect" "$tmp/test.log"; then
    printf 'PASS control %s: %s fails at "%s"\n' "$name" "$file" "$expect"
  else
    printf 'FAIL control %s: %s failed, but not at "%s"\n' "$name" "$file" "$expect"; grep -m3 'FAIL:\|ERROR' "$tmp/test.log" | sed 's/^/    /'; failed=$((failed + 1))
  fi
  psql_db postgres -c "drop database $current_db with (force)" >/dev/null
  current_db=""
}

# 1. Public table without a matrix_manifest row fails policy_audit()
control "public table missing from matrix_manifest" t07_10_policy_seal.sql \
  "t07_seal policy_audit returns 0 rows" <<'SQL'
create table public.rogue_unlisted_table (id integer primary key);
alter table public.rogue_unlisted_table enable row level security;
alter table public.rogue_unlisted_table force row level security;
revoke all on public.rogue_unlisted_table from public, anon, authenticated, service_role;
SQL

# 2a. Permissive FOR ALL using (true) with check (true) policy fails policy_audit()
control "forgotten permissive FOR ALL using(true) policy" t07_10_policy_seal.sql \
  "t07_seal policy_audit returns 0 rows" <<'SQL'
create policy forgotten_permissive_policy on public.sessions for all to authenticated using (true) with check (true);
SQL

# 2b. Permissive FOR SELECT using (true) on a non-reference table fails policy_audit()
control "permissive FOR SELECT using(true) policy on protected table" t07_10_policy_seal.sql \
  "t07_seal policy_audit returns 0 rows" <<'SQL'
create policy rogue_select_all on public.sessions for select to authenticated using (true);
SQL

control "implicit unrestricted SELECT on protected table" t07_10_policy_seal.sql \
  "t07_seal policy_audit returns 0 rows" <<'SQL'
create policy rogue_select_implicit on public.sessions for select to authenticated;
SQL

control "scoped UPDATE with unrestricted WITH CHECK" t07_10_policy_seal.sql \
  "t07_seal policy_audit returns 0 rows" <<'SQL'
create policy rogue_update on public.profiles for update to authenticated using (id = auth.uid()) with check (true);
SQL

# 3. Public table without RLS enabled+forced fails policy_audit()
control "public table without forced RLS" t07_10_policy_seal.sql \
  "t07_seal policy_audit returns 0 rows" <<'SQL'
alter table public.sessions no force row level security;
SQL

# 4. Granting anon EXECUTE on a SECURITY DEFINER function fails definer_exposure_audit()
control "anon execute on SECURITY DEFINER function" t07_10_policy_seal.sql \
  "t07_seal definer_exposure_audit returns 0 rows" <<'SQL'
grant execute on function public.create_session(jsonb) to anon;
SQL

# 5. Granting app_key_custodian privilege on handoff_content fails grants_audit()
control "custodian separation violated on handoff_content" t07_10_policy_seal.sql \
  "t07_seal grants_audit returns 0 rows" <<'SQL'
grant select on public.handoff_content to app_key_custodian;
SQL

# 6. Non-zero app_private.clock_offset fails migration_order_check()
control "non-zero clock_offset fails migration_order_check" t07_10_policy_seal.sql \
  "t07_seal migration_order_check returns 0 rows" <<'SQL'
update app_private.clock_offset set offset_seconds = 60 where id = 1;
SQL

control "missing migration within schedule block" t07_10_policy_seal.sql \
  "t07_seal migration_order_check returns 0 rows" <<'SQL'
delete from app_private.schema_migrations where version = '0110';
SQL

# 7. Flipping a deny cell grant (SELECT on closed table) fails matrix check
control "flipping deny SELECT cell on closed table result_grants" t07_20_deny_matrix.sql \
  "t07_matrix p17 closed SELECT denied on result_grants" <<'SQL'
grant select on public.result_grants to authenticated;
SQL

# 8. Flipping a deny cell grant (INSERT on read-only table) fails matrix check
control "flipping deny INSERT cell on read-only table sessions" t07_20_deny_matrix.sql \
  "t07_matrix p17 INSERT denied on sessions" <<'SQL'
grant insert on public.sessions to authenticated;
SQL

# 9. Flipping a deny cell grant (SELECT to anon) fails matrix check
control "flipping deny SELECT cell for anon on centres" t07_20_deny_matrix.sql \
  "t07_matrix anon SELECT denied on centres" <<'SQL'
grant select on public.centres to anon;
SQL

# 10. Interrupted migration transaction rolls back cleanly with no ledger row recorded
count=$((count + 1))
mig_dir="$tmp/mig_rollback"
mkdir -p "$mig_dir"
cp "$repo_root"/backend/migrations/[0-9][0-9][0-9][0-9]_*.sql "$mig_dir"/
# Choose the next unused version so a real migration never masks the
# injected failure with a duplicate-version error.
interrupted_version=$(psql_db swimtest_nc7_template -At -c \
  "select to_char(max(version::integer) + 1, 'FM0000') from app_private.schema_migrations")
cat >"$mig_dir/${interrupted_version}_interrupted_test.sql" <<'SQL'
create table public.interrupted_should_rollback (id int primary key);
create policy forgotten_permissive_policy on public.sessions for all to authenticated using (true) with check (true);
grant select on public.result_grants to anon;
select 1 / 0;
SQL
psql_db postgres -c "create database swimtest_nc7_rollback template swimtest_nc7_template" >/dev/null
if bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname swimtest_nc7_rollback --migrations-dir "$mig_dir" >"$tmp/rb.log" 2>&1; then
  printf 'FAIL control interrupted migration rollback: build succeeded unexpectedly\n'
  failed=$((failed + 1))
else
  if ! grep -q 'division by zero' "$tmp/rb.log"; then
    cat "$tmp/rb.log" >&2
    echo 'FAIL interrupted migration did not reach the injected error' >&2
    exit 1
  fi
  rb_state=$(psql_db swimtest_nc7_rollback -At -c "
    select (to_regclass('public.interrupted_should_rollback') is null)
       and not exists (select 1 from pg_policies where schemaname = 'public' and policyname = 'forgotten_permissive_policy')
       and not exists (select 1 from app_private.schema_migrations where version = '$interrupted_version')
       and (select count(*) from app_private.policy_audit()) = 0
       and (select count(*) from app_private.grants_audit()) = 0
       and (select count(*) from app_private.definer_exposure_audit()) = 0
       and (select count(*) from app_private.migration_order_check()) = 0
  ")
  if [ "$rb_state" = "t" ]; then
    printf 'PASS control interrupted migration rollback: failed %s left no table, no policy, no grant, and no ledger row\n' "$interrupted_version"
  else
    printf 'FAIL control interrupted migration rollback: partial state remained (%s)\n' "$rb_state"
    failed=$((failed + 1))
  fi
fi
psql_db postgres -c "drop database if exists swimtest_nc7_rollback with (force)" >/dev/null

printf 'negative controls (policy seal): %d run, %d failed\n' "$count" "$failed"
[ "$failed" -eq 0 ]
