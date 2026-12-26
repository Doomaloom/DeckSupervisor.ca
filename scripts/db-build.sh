#!/usr/bin/env bash
# Build the NEW Swimming schema from the ordered files in backend/migrations/ into one database.
#
#   scripts/db-build.sh --host /path/to/socket-dir --port 55441 --dbname swimtest_x [--with-auth-stub]
#
# Guards (see backend/migrations/README.md):
#   * an explicit host is always required and passed on; the port must be plain digits and, taken
#     numerically, not 5432 ("05432" is refused too);
#   * a --db-prefix shorter than 6 characters is refused;
#   * one run at a time per database (a session advisory lock held for the whole run);
#   * the database name must start with the disposable prefix (default "swimtest_");
#     --allow-non-disposable is the explicit, documented override for a hosted database;
#   * port 5432 and any TCP host are refused unless --allow-port-5432 / --allow-tcp is given;
#   * no password is read, stored or printed; connection settings come from flags or PG* variables.
set -euo pipefail

# libpq variables that redirect or reconfigure a connection (to another host, another server by
# service name, another config tree, extra session options) are cleared: what the flags and the
# validated PGHOST/PGPORT/PGUSER/PGDATABASE say is the only target. Passwords and the PGSSL*
# settings are not touched (a hosted target needs them).
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGSYSCONFDIR PGOPTIONS PGTARGETSESSIONATTRS PGLOADBALANCEHOSTS

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
migrations_dir="$repo_root/backend/migrations"
auth_stub="$repo_root/backend/tests/schema/bootstrap_auth.sql"

host="${PGHOST:-}"
port="${PGPORT:-}"
user="${PGUSER:-}"
dbname="${PGDATABASE:-}"
prefix="swimtest_"
with_auth_stub=0
dry_run=0
to_version=""
allow_non_disposable=0
allow_tcp=0
allow_port_5432=0
hosted=""

usage() {
  cat <<'USAGE'
Usage: db-build.sh [options]
  --hosted ENV          deploy helper only, pinned Supabase session pooler and real auth
  --host DIR|HOST       unix socket directory (a path starting with "/"); or PGHOST
  --port N              server port; or PGPORT (required: there is no default, 5432 is refused)
  --user NAME           database role that owns the schema; or PGUSER
  --dbname NAME         target database, must already exist and be empty on first use; or PGDATABASE
  --with-auth-stub      first apply backend/tests/schema/bootstrap_auth.sql (local/test only)
  --to NNNN             apply files up to and including version NNNN (upgrade tests)
  --dry-run             verify checksums and print what would be applied; change nothing
  --db-prefix PREFIX    required database-name prefix (default swimtest_)
  --allow-non-disposable  skip the prefix check (hosted or non-disposable databases; deliberate)
  --allow-tcp           permit a TCP host (default: unix sockets only)
  --allow-port-5432     permit port 5432 (default: refused)
  --migrations-dir DIR  override backend/migrations (tests only)
USAGE
}

die() { printf 'db-build: %s\n' "$*" >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --hosted) hosted="$2"; shift 2 ;;
    --host) host="${2-}"; shift 2 ;;
    --port) port="${2-}"; shift 2 ;;
    --user) user="${2-}"; shift 2 ;;
    --dbname) dbname="${2-}"; shift 2 ;;
    --with-auth-stub) with_auth_stub=1; shift ;;
    --to) to_version="${2-}"; shift 2 ;;
    --dry-run) dry_run=1; shift ;;
    --db-prefix) prefix="${2-}"; shift 2 ;;
    --allow-non-disposable) allow_non_disposable=1; shift ;;
    --allow-tcp) allow_tcp=1; shift ;;
    --allow-port-5432) allow_port_5432=1; shift ;;
    --migrations-dir) migrations_dir="${2-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
done

command -v psql >/dev/null || die "psql not found"
command -v sha256sum >/dev/null || die "sha256sum not found"

# ---- guards: nothing below connects before all of these pass --------------------------------
[ -n "$dbname" ] || die "no database name (--dbname or PGDATABASE)"
[[ "$dbname" =~ ^[A-Za-z0-9_]+$ ]] || die "database name must match [A-Za-z0-9_]+"
if [ -n "$hosted" ]; then
  [[ "$hosted" = develop || "$hosted" = production ]] || die "unknown hosted environment"
  read -r ref pooler <"$repo_root/scripts/hosted/$hosted"
  [[ "$ref" =~ ^[a-z]{20}$ && "$pooler" =~ ^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$ ]] || die "unconfigured Supabase target"
  read -r dev_ref _ <"$repo_root/scripts/hosted/develop"
  read -r prod_ref _ <"$repo_root/scripts/hosted/production"
  [[ "$dev_ref" != "$prod_ref" ]] || die "production and development targets must differ"
  if [ "$hosted" = production ]; then
    [[ "$dry_run" = 1 || "${CONFIRMED_PRODUCTION_REF:-}" = "$ref" ]] || die "production confirmation required"
  fi
  [[ "$dbname" = postgres && "$host" = "$pooler" && "$port" = 5432 && "$user" = "postgres.$ref" ]] || die "hosted database target mismatch"
  [[ "$with_auth_stub" = 0 && -z "$to_version" && "$migrations_dir" = "$repo_root/backend/migrations" ]] || die "test options forbidden on hosted targets"
  export PGSSLMODE=verify-full PGSSLROOTCERT="$repo_root/scripts/hosted/prod-ca-2021.crt" PGCONNECT_TIMEOUT=10
  [[ -s "$PGSSLROOTCERT" ]] || die "missing Supabase root certificate"
  allow_non_disposable=1
  allow_port_5432=1
  allow_tcp=1
fi
case "$dbname" in
  postgres) [ -n "$hosted" ] || die "database '$dbname' is never a build target in local mode" ;;
  template0|template1) die "database '$dbname' is never a build target" ;;
esac
if [ "$allow_non_disposable" -ne 1 ]; then
  [ -n "$prefix" ] || die "empty --db-prefix needs --allow-non-disposable"
  [ "${#prefix}" -ge 6 ] || die "--db-prefix must be at least 6 characters (got '${prefix}')"
  [ "${#dbname}" -gt "${#prefix}" ] || die "database name must have at least one character after the prefix '$prefix'"
  case "$dbname" in
    "$prefix"*) ;;
    *) die "database '$dbname' does not start with the disposable prefix '$prefix' (override: --allow-non-disposable)" ;;
  esac
fi
[ -n "$port" ] || die "no port given (--port or PGPORT); the default 5432 is never used implicitly"
[[ "$port" =~ ^[0-9]+$ ]] || die "port must be plain digits"
[ "${#port}" -le 5 ] || die "port must be at most five digits"
port=$((10#$port))
{ [ "$port" -ge 1 ] && [ "$port" -le 65535 ]; } || die "port out of range"
if [ "$port" -eq 5432 ] && [ "$allow_port_5432" -ne 1 ]; then
  die "port 5432 refused (override: --allow-port-5432)"
fi
[ -n "$host" ] || die "no host given (--host or PGHOST): a unix socket directory is always passed explicitly"
if [ "${host:0:1}" != "/" ] && [ "$allow_tcp" -ne 1 ]; then
  die "TCP host '$host' refused; use a unix socket directory (override: --allow-tcp)"
fi
if [ -n "$to_version" ]; then
  [[ "$to_version" =~ ^[0-9]{4}$ ]] || die "--to takes a four digit version"
fi

psql_args=(-X -q -v ON_ERROR_STOP=1 -h "$host" -p "$port" -d "$dbname")
[ -n "$user" ] && psql_args+=(-U "$user")
# Explicit flags win over PGHOST/PGPORT/PGUSER/PGDATABASE, so what was validated is what is used.
run_psql() { psql "${psql_args[@]}" "$@"; }

# Hosted SQL may return private rows. Only the runner writes release progress.
apply_sql() {
  if [ -n "$hosted" ]; then
    run_psql "$@" >/dev/null
  else
    run_psql "$@"
  fi
}

if [ -n "$hosted" ]; then
  identity=$(run_psql -w -At -c "select current_database() = 'postgres' and current_user = 'postgres' and to_regclass('auth.users') is not null")
  [ "$identity" = t ] || die "expected hosted postgres database, owner and Supabase auth schema"
fi

# ---- one run at a time: a session advisory lock held until this script exits ---------------------
# (a second run waits here, then sees the first run's ledger and applies nothing twice).
cleanup_build() {
  [ -z "${tmp_ledger:-}" ] || rm -f "$tmp_ledger"
  [ -z "${tmp_lock:-}" ] || rm -f "$tmp_lock"
  if [ -n "${lock_pid:-}" ]; then
    exec {lock_in}>&- 2>/dev/null || true
    kill "$lock_pid" 2>/dev/null || true
  fi
}
trap cleanup_build EXIT
if [ "$dry_run" -ne 1 ]; then
  lock_line=""
  coproc LOCKER { psql "${psql_args[@]}" -At 2>&1; }
  lock_pid=$LOCKER_PID
  lock_in=${LOCKER[1]}
  lock_out=${LOCKER[0]}
  printf "select 'locked' from (select pg_advisory_lock(hashtext('swimming-rebuild:db-build'))) l;\n" >&"$lock_in"
  IFS= read -r lock_line <&"${LOCKER[0]}" || true
  [ "$lock_line" = "locked" ] || die "could not take the build lock on database '$dbname' (is the server reachable?): $lock_line"
fi

# ---- the ordered file list -------------------------------------------------------------------
[ -d "$migrations_dir" ] || die "no migrations directory: $migrations_dir"
declare -a files=() versions=() names=() sums=()
declare -A seen=()
# Finish each producer before parsing so a partial result can never become a plan.
tmp_ledger=$(mktemp "${TMPDIR:-/tmp}/db-build-ledger.XXXXXX")
find "$migrations_dir" -maxdepth 1 -type f -name '*.sql' | LC_ALL=C sort >"$tmp_ledger" \
  || die "could not discover migration files"
while IFS= read -r path; do
  base=$(basename "$path")
  [[ "$base" =~ ^([0-9]{4})_([a-z0-9_]+)\.sql$ ]] || die "bad migration file name: $base (want NNNN_snake_name.sql)"
  v="${BASH_REMATCH[1]}"; n="${BASH_REMATCH[2]}"
  [ -z "${seen[$v]:-}" ] || die "two files share version $v: ${seen[$v]} and $base"
  seen[$v]="$base"
  files+=("$path"); versions+=("$v"); names+=("$n")
  sums+=("$(sha256sum "$path" | cut -d' ' -f1)")
done <"$tmp_ledger"

# ---- database state --------------------------------------------------------------------------
ledger_exists=$(run_psql -At -c "select to_regclass('app_private.schema_migrations') is not null")
declare -A applied_sum=()
max_applied=""
if [ "$ledger_exists" = "t" ]; then
  run_psql -At -c "select version, checksum from app_private.schema_migrations order by version" >"$tmp_ledger" \
    || die "could not read migration ledger"
  while IFS='|' read -r v s; do
    [[ "$v" =~ ^[0-9]{4}$ && "$s" =~ ^[a-f0-9]{64}$ ]] || die "invalid migration ledger row"
    applied_sum[$v]="$s"; max_applied="$v"
  done <"$tmp_ledger"
else
  nonempty=$(run_psql -At -c "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','app_private') and c.relkind in ('r','p','v','m','f','S')")
  [ "$nonempty" = "0" ] || die "database '$dbname' has objects in public/app_private but no migration ledger; refusing to build into a non-empty database"
fi

# applied files must still exist, unchanged
for v in "${!applied_sum[@]}"; do
  idx=-1
  for i in "${!versions[@]}"; do [ "${versions[$i]}" = "$v" ] && idx=$i; done
  [ "$idx" -ge 0 ] || die "version $v is applied but its file is missing from $migrations_dir"
  [ "${sums[$idx]}" = "${applied_sum[$v]}" ] || die "checksum mismatch for applied migration $v (${names[$idx]}): the file changed after it was applied; refusing to continue"
done

# ---- plan ------------------------------------------------------------------------------------
declare -a plan=()
for i in "${!versions[@]}"; do
  v="${versions[$i]}"
  [ -z "${applied_sum[$v]:-}" ] || continue
  if [ -n "$to_version" ] && [[ "$v" > "$to_version" ]]; then continue; fi
  if [ -n "$max_applied" ] && [[ "$v" < "$max_applied" ]]; then
    die "migration $v (${names[$i]}) is older than the newest applied version $max_applied; out-of-order files are refused"
  fi
  plan+=("$i")
done

if [ "$dry_run" -eq 1 ]; then
  for i in "${plan[@]+"${plan[@]}"}"; do printf 'would apply %s %s\n' "${versions[$i]}" "${names[$i]}"; done
  printf 'dry run: %d to apply, %d already applied, nothing changed\n' "${#plan[@]}" "${#applied_sum[@]}"
  exit 0
fi

# ---- apply -----------------------------------------------------------------------------------
if [ "$ledger_exists" != "t" ]; then
  bootstrap_args=()
  if [ "$with_auth_stub" -eq 1 ]; then
    [ -f "$auth_stub" ] || die "auth stub not found: $auth_stub"
    has_auth=$(run_psql -At -c "select to_regnamespace('auth') is not null")
    [ "$has_auth" = "f" ] || die "schema auth already exists; --with-auth-stub is for empty local databases only"
    bootstrap_args=(-f "$auth_stub")
  fi
  # Supabase grants new public objects to API roles by default. Seal before
  # any migration can commit, including when a later migration fails.
  seal=""
  if [ -n "$hosted" ]; then
    seal="
      alter default privileges revoke execute on functions from public, anon, authenticated, service_role;
      alter default privileges in schema public, app_private revoke all on tables from public, anon, authenticated, service_role;
      alter default privileges in schema public, app_private revoke all on sequences from public, anon, authenticated, service_role;
      alter default privileges in schema public, app_private revoke all on functions from public, anon, authenticated, service_role;"
  fi
  # The ledger lives where the contract puts it; migration 0001 completes its constraints.
  apply_sql -1 "${bootstrap_args[@]}" -c "
    create schema app_private;
    $seal
    create table app_private.schema_migrations (
      version text primary key check (version ~ '^[0-9]{4}\$'),
      name text not null,
      checksum text not null check (checksum ~ '^[0-9a-f]{64}\$'),
      applied_at timestamptz not null default now()
    );"
  if [ "$with_auth_stub" -eq 1 ]; then printf 'applied auth stub\n'; fi
elif [ "$with_auth_stub" -eq 1 ]; then
  printf 'ledger exists; auth stub not applied again\n'
fi

tmp_lock=$(mktemp "${TMPDIR:-/tmp}/db-build-lock.XXXXXX")
count=0
for i in "${plan[@]+"${plan[@]}"}"; do
  printf "insert into app_private.schema_migrations (version, name, checksum) values ('%s', '%s', '%s');\n" \
    "${versions[$i]}" "${names[$i]}" "${sums[$i]}" >"$tmp_ledger"
  # One transaction per file: the file and its ledger row commit together or not at all.
  # The lock is also taken INSIDE the transaction (first statement), so a migration backend that
  # outlives a killed runner still excludes the next runner; the next runner then sees the ledger
  # row (if the first one committed) and stops instead of applying the file twice.
  printf "select pg_advisory_xact_lock(hashtext('swimming-rebuild:db-apply'));\ndo \$\$ begin if exists (select 1 from app_private.schema_migrations where version = '%s') then raise exception 'migration %s was already applied by a concurrent run'; end if; end \$\$;\n" \
    "${versions[$i]}" "${versions[$i]}" >"$tmp_lock"
  # (the migration psql does not inherit the lock session's pipe: when the runner is killed the lock
  # session ends and only the in-transaction lock remains)
  if ! apply_sql -1 -f "$tmp_lock" -f "${files[$i]}" -f "$tmp_ledger" {lock_in}>&- {lock_out}<&-; then
    die "migration ${versions[$i]} (${names[$i]}) failed; its transaction was rolled back"
  fi
  printf 'applied %s %s\n' "${versions[$i]}" "${names[$i]}"
  count=$((count + 1))
done
if [ -n "$hosted" ]; then
  # Keep the session lock until the deployed schema passes all four checks.
  audits=$(run_psql -w -At -c "
    select (select count(*) from app_private.grants_audit()),
           (select count(*) from app_private.policy_audit()),
           (select count(*) from app_private.migration_order_check()),
           (select count(*) from app_private.definer_exposure_audit())") \
    || die "could not run hosted schema audits"
  [[ "$audits" = '0|0|0|0' ]] || die "hosted schema audits failed. Review the four schema checks before retrying."
fi
printf 'db-build: %d applied, %d already applied\n' "$count" "${#applied_sum[@]}"
