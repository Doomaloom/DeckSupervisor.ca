#!/usr/bin/env bash
# Negative controls for the M5-5 results and tablet guards: for each important guard, build a scratch database from
# a template, apply a deliberately WEAKENING patch (the patch text lives in this file; nothing in
# the repository is changed), run the test file that covers the guard, and require that it FAILS
# with the named assertion. A control that does not make its test fail is itself a failure.
#
#   t05_negative_controls.sh --host <socket dir> --port <port>
#
# Called by scripts/test-schema.sh against its own disposable server; it creates and drops only
# databases named swimtest_nc5_*.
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
tmp=$(mktemp -d /tmp/cob-schema-nc5.XXXXXX)
current_db=""
cleanup() {
  [ -z "$current_db" ] || psql_db postgres -c "drop database if exists $current_db with (force)" >/dev/null 2>&1 || true
  psql_db postgres -c "drop database if exists swimtest_nc5_template with (force)" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

psql_db postgres -c "create database swimtest_nc5_template" >/dev/null
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname swimtest_nc5_template --with-auth-stub >"$tmp/build.log" 2>&1 \
  || { cat "$tmp/build.log" >&2; exit 1; }
psql_db swimtest_nc5_template -f "$here/t00_support.sql" >/dev/null
# t_nc.weaken(signature, from, to): rewrites a function body; fails if the pattern is not found.
psql_db swimtest_nc5_template >/dev/null <<'SQL'
create schema t_nc;
create function t_nc.weaken(p_sig text, p_from text, p_to text) returns void language plpgsql as $$
declare d text; d2 text;
begin
  d := pg_get_functiondef(p_sig::regprocedure);
  d2 := replace(d, p_from, p_to);
  if d2 = d then raise exception 'weaken: pattern not found in %: %', p_sig, p_from; end if;
  execute d2;
end $$;
SQL

count=0
failed=0
control() { # name, test file, expected failing assertion fragment; patch SQL on stdin
  local name=$1 file=$2 expect=$3
  count=$((count + 1))
  current_db="swimtest_nc5_$count"
  cat >"$tmp/patch.sql"
  psql_db postgres -c "create database $current_db template swimtest_nc5_template" >/dev/null
  if ! psql_db "$current_db" -f "$tmp/patch.sql" >"$tmp/patch.log" 2>&1; then
    printf 'FAIL control %s: the weakening patch itself did not apply\n' "$name"; sed 's/^/    /' "$tmp/patch.log"; failed=$((failed + 1))
  elif psql_db "$current_db" -f "$here/$file" >"$tmp/test.log" 2>&1 && ! grep -q 'FAIL:' "$tmp/test.log"; then
    printf 'FAIL control %s: %s still passes with the guard weakened\n' "$name" "$file"; failed=$((failed + 1))
  elif grep -q -F "$expect" "$tmp/test.log"; then
    printf 'PASS control %s: %s fails at "%s"\n' "$name" "$file" "$expect"
  else
    printf 'FAIL control %s: %s failed, but not at "%s"\n' "$name" "$file" "$expect"; tail -n 5 "$tmp/test.log" | sed 's/^/    /'; failed=$((failed + 1))
  fi
  psql_db postgres -c "drop database $current_db with (force)" >/dev/null
  current_db=""
}

control "grant expiry made inclusive" t05_50_live_authority.sql \
  "t05_expiry at the expiry instant it is not (exclusive)" <<'SQL'
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$p_at < g.expires_at$w$, $w$p_at <= g.expires_at$w$);
SQL

control "grant expiry ignored" t05_50_live_authority.sql \
  "t05_expiry at the expiry instant it is not (exclusive)" <<'SQL'
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and p_at < g.expires_at$w$, $w$$w$);
SQL

control "read expiry ignored" t05_20_basic_port.sql \
  "read expires separately" <<'SQL'
select t_nc.weaken('app_private.result_use_grant(text,boolean,uuid,boolean)', $w$(p_reading and v_at >= g.read_expires_at) or$w$, $w$$w$);
SQL

control "revoked flag ignored" t05_20_basic_port.sql \
  "revocation checked on retry" <<'SQL'
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$select not g.revoked and$w$, $w$select true and$w$);
drop trigger result_entry_changed on public.session_instructors; drop trigger result_class_changed on public.classes;
SQL

control "holder link not re-checked (no trigger either)" t05_50_live_authority.sql \
  "t05_unlink after unlinking Jo the upload is refused" <<'SQL'
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and si.account_id = g.holder_account_id$w$, $w$$w$);select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and app_private.class_assigned(g.holder_account_id, cl.id, p_at)$w$, $w$$w$);
drop trigger result_entry_changed on public.session_instructors;
SQL

control "relink revives (stamp and trigger removed)" t05_50_live_authority.sql \
  "t05_unlink relinking the same account does not revive the grant" <<'SQL'
drop trigger result_entry_changed on public.session_instructors;
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and si.linked_at is not distinct from g.link_stamp$w$, $w$$w$);
SQL

control "class moved away and back revives (trigger removed)" t05_50_live_authority.sql \
  "t05_move putting the class back to Jo does not revive the grant" <<'SQL'
drop trigger result_class_changed on public.classes;
SQL

control "archived session not checked" t05_50_live_authority.sql \
  "t05_archive an archived session refuses the device upload (even a duplicate receipt)" <<'SQL'
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and exists (select 1 from public.sessions s where s.id = g.session_id and s.archived_at is null)$w$, $w$$w$);
drop trigger result_session_changed on public.sessions;
SQL

control "creator authority not re-checked" t05_50_live_authority.sql \
  "t05_ban a grant whose supervisor-creator is banned is refused" <<'SQL'
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and (g.creator_id = g.holder_account_id or app_private.can_open_supervisor(g.creator_id, g.session_id, p_at))$w$, $w$$w$);
drop trigger result_session_changed on public.sessions;
SQL

control "holder's confirmed email and ban not checked" t05_50_live_authority.sql \
  "t05_ban a banned holder: the device upload is refused" <<'SQL'
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and app_private.account_confirmed(g.holder_account_id)$w$, $w$$w$);select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and app_private.class_assigned(g.holder_account_id, cl.id, p_at)$w$, $w$and true$w$);
SQL

control "coverage not re-checked at use" t05_50_live_authority.sql \
  "t05_cover after the window the device upload is refused with no row changed" <<'SQL'
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and app_private.coverage_in_force(g.holder_account_id, m.id, 'instructor', p_at)$w$, $w$and true$w$);
SQL

control "coverage not checked and coverage-end trigger removed" t05_50_live_authority.sql \
  "t05_cover coverage ended (revoked): the device upload is refused" <<'SQL'
drop trigger result_coverage_changed on public.coverage_requests;
select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and cm.request_id = g.coverage_request_id$w$, $w$$w$);select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and cm.holds$w$, $w$$w$);select t_nc.weaken('app_private.result_grant_live(public.result_grants,timestamptz)', $w$and app_private.coverage_in_force(g.holder_account_id, m.id, 'instructor', p_at)$w$, $w$and true$w$);
SQL

control "a grant's rows can change" t05_50_live_authority.sql \
  "t05_immutable an expiry cannot be extended" <<'SQL'
drop trigger result_grants_guard on public.result_grants;
SQL

control "a revoked grant can be reinstated" t05_50_live_authority.sql \
  "t05_immutable a revoked grant is never reinstated" <<'SQL'
select t_nc.weaken('app_private.result_grants_guard()', $w$if old.revoked and not new.revoked then$w$, $w$if false then$w$);
SQL

control "history can be edited" t05_50_live_authority.sql \
  "t05_immutable history is append-only" <<'SQL'
drop trigger result_history_append_only on public.result_history;
SQL

control "grants can be deleted" t05_50_live_authority.sql \
  "t05_immutable grants are never deleted" <<'SQL'
drop trigger result_grants_no_delete on public.result_grants;
SQL

control "a second receipt per session and operation id is possible" t05_50_live_authority.sql \
  "t05_receipt the table itself refuses a second receipt for the session and operation id" <<'SQL'
alter table public.result_operations drop constraint result_operations_pkey;
SQL

control "device may write outcomes" t05_40_outcomes_port.sql \
  "tablet upload token cannot write an outcome" <<'SQL'
select t_nc.weaken('public.result_apply(uuid,jsonb,text)', $w$if op->>'kind' is not distinct from 'outcome' or v_class is null$w$, $w$if v_class is null$w$);
SQL

control "device snapshot includes outcome records" t05_40_outcomes_port.sql \
  "tablet read token receives no outcome record, conflict or history" <<'SQL'
select t_nc.weaken('public.result_snapshot(uuid,uuid,text)', $w$and not (device and record->>'kind' = 'outcome')$w$, $w$$w$);
SQL

control "device snapshot includes outcome conflicts" t05_40_outcomes_port.sql \
  "tablet read token receives no outcome record, conflict or history" <<'SQL'
select t_nc.weaken('public.result_snapshot(uuid,uuid,text)', $w$and not (device and operation->>'kind' = 'outcome')$w$, $w$$w$);
SQL

control "device snapshot includes outcome history" t05_40_outcomes_port.sql \
  "tablet read token receives no outcome record, conflict or history" <<'SQL'
select t_nc.weaken('public.result_snapshot(uuid,uuid,text)', $w$and not (device and record->>'kind' = 'outcome')))$w$, $w$))$w$);
SQL

control "stale revision applied instead of recorded as a conflict" t05_30_audit_port.sql \
  "stale baseRevision is pending_review at the current revision" <<'SQL'
select t_nc.weaken('public.result_apply(uuid,jsonb,text)', $w$if rev <> (op->>'baseRevision')::integer then$w$, $w$if false then$w$);
SQL

control "operation id reuse with another body accepted" t05_30_audit_port.sql \
  "changed reuse of an operationId is rejected" <<'SQL'
select t_nc.weaken('public.result_apply(uuid,jsonb,text)', $w$if prior.operation_hash <> encode(sha256(convert_to(op::text, 'UTF8')), 'hex') then$w$, $w$if false then$w$);
SQL

control "transient errors stored as rejections" t05_50_live_authority.sql \
  "t05_transient a serialization failure inside an apply is raised to the caller (it can retry), not stored as a rejection" <<'SQL'
select t_nc.weaken('public.result_apply(uuid,jsonb,text)', $w$if sqlstate in ('40001','40P01','55P03','57014') or sqlstate like '53%' or sqlstate like '57P%' or sqlstate like 'XX%' then$w$, $w$if false then$w$);
SQL

control "device scope: enrollment not limited to the grant" t05_30_audit_port.sql \
  "capability cannot write an enrollment outside the grant" <<'SQL'
select t_nc.weaken('public.result_apply(uuid,jsonb,text)', $w$or not (v_enr = any (g.enrollment_ids))$w$, $w$$w$);
SQL

control "device scope: class not limited to the grant" t05_50_live_authority.sql \
  "t05_token a class outside the grant is refused even with an enrollment inside it" <<'SQL'
select t_nc.weaken('public.result_apply(uuid,jsonb,text)', $w$or not (v_class = any (g.class_ids))$w$, $w$$w$);
SQL

control "tokens accepted from any role" t05_50_live_authority.sql \
  "t05_token a signed-in holder presenting his own valid token is refused: tokens are for the server client only" <<'SQL'
create or replace function app_private.result_is_service() returns boolean language sql stable set search_path = '' as $$ select true $$;
SQL

control "website class access for everyone" t05_20_basic_port.sql \
  "unassigned cannot read" <<'SQL'
select t_nc.weaken('app_private.result_class_access(uuid,uuid,uuid,timestamptz)', $w$and app_private.can_open_class(p_account, p_class, p_at)$w$, $w$and true$w$);
SQL

control "programmer oversight counts as supervisor" t05_50_live_authority.sql \
  "t05_cover an overseeing programmer has no results access (supervisor tools only)" <<'SQL'
select t_nc.weaken('app_private.result_supervisor(uuid,uuid,timestamptz)', $w$app_private.can_open_supervisor(p_account, p_session, p_at)$w$, $w$app_private.can_manage_session(p_account, p_session, p_at)$w$);select t_nc.weaken('app_private.result_class_access(uuid,uuid,uuid,timestamptz)', $w$app_private.can_open_supervisor(p_account, p_session, p_at)$w$, $w$app_private.can_manage_session(p_account, p_session, p_at)$w$);
SQL

control "registry replaced by anyone who can open a class" t05_20_basic_port.sql \
  "unassigned cannot read" <<'SQL'
select t_nc.weaken('public.result_snapshot(uuid,uuid,text)', $w$if scope is null and not app_private.result_supervisor(v_uid, p_session, v_at) then$w$, $w$if false then$w$);
SQL

control "conflict review without the revision guard" t05_30_audit_port.sql \
  "review of revision 2 cannot overwrite unseen revision 3" <<'SQL'
select t_nc.weaken('public.result_admin(uuid,text,jsonb)', $w$if coalesce(rev, 0) <> coalesce($w$, $w$if false and coalesce(rev, 0) <> coalesce($w$);
SQL

control "grant administration open to class holders" t05_30_audit_port.sql \
  "result-classes is supervisor-only" <<'SQL'
select t_nc.weaken('public.result_admin(uuid,text,jsonb)', $w$or not app_private.result_supervisor(v_uid, p_session, app_private.clock())$w$, $w$$w$);select t_nc.weaken('public.result_admin(uuid,text,jsonb)', $w$if not app_private.result_supervisor(v_uid, p_session, v_at) then$w$, $w$if false then$w$);
SQL

control "mint without creator authority" t05_30_audit_port.sql \
  "mint requires a creator who is a supervisor of the session or the holder of that very entry" <<'SQL'
select t_nc.weaken('public.result_mint(uuid,uuid,jsonb)', $w$if not v_super and coalesce($w$, $w$if false and coalesce(rev, 0) <> coalesce($w$);select t_nc.weaken('public.result_mint(uuid,uuid,jsonb)', $w$if not (app_private.result_supervisor(p_creator, p_session, v_at) or p_creator = v_holder) then$w$, $w$if false then$w$);
SQL

control "mint without the hash format check" t05_30_audit_port.sql \
  "mint refuses anything that is not a SHA-256 hex digest" <<'SQL'
select t_nc.weaken('public.result_mint(uuid,uuid,jsonb)', $w$coalesce(p_body->>'uploadHash', '') !~ '^[a-f0-9]{64}$'$w$, $w$false$w$);
alter table public.result_grants alter column upload_hash type text;
SQL

control "mint without the course bound" t05_50_live_authority.sql \
  "t05_mint at most 50 courses" <<'SQL'
select t_nc.weaken('public.result_mint(uuid,uuid,jsonb)', $w$not between 1 and 50$w$, $w$not between 1 and 5000$w$);
SQL

control "a result RPC executable by authenticated (mint)" t05_10_catalog.sql \
  "t05_catalog authenticated may execute exactly registry, apply, snapshot and admin" <<'SQL'
grant execute on function public.result_mint(uuid,uuid,jsonb) to authenticated;
revoke execute on function public.result_mint(uuid,uuid,jsonb) from service_role;
SQL

control "direct table privilege for authenticated" t05_10_catalog.sql \
  "t05_catalog anon, authenticated and service_role hold no table or column privilege on a result table" <<'SQL'
grant select on public.result_grants to authenticated;
SQL

control "uniform refusal text changed" t05_50_live_authority.sql \
  "t05_unlink after unlinking Jo the upload is refused" <<'SQL'
create or replace function app_private.result_denied() returns void language plpgsql set search_path = '' as $$ begin raise exception 'unknown grant' using errcode = '42501'; end $$;
SQL

printf 'negative controls: %d run, %d failed\n' "$count" "$failed"
[ "$failed" -eq 0 ]
