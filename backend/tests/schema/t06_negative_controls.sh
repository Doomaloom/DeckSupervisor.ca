#!/usr/bin/env bash
# Negative controls for the M5-6 short-lived data guards: for each important guard, build a scratch database from
# a template, apply a deliberately WEAKENING patch (the patch text lives in this file; nothing in
# the repository is changed), run the test file that covers the guard, and require that it FAILS
# with the named assertion. A control that does not make its test fail is itself a failure.
#
#   t06_negative_controls.sh --host <socket dir> --port <port>
#
# Called by scripts/test-schema.sh against its own disposable server; it creates and drops only
# databases named swimtest_nc6_*.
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
tmp=$(mktemp -d /tmp/cob-schema-nc6.XXXXXX)
current_db=""
cleanup() {
  [ -z "$current_db" ] || psql_db postgres -c "drop database if exists $current_db with (force)" >/dev/null 2>&1 || true
  psql_db postgres -c "drop database if exists swimtest_nc6_template with (force)" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

psql_db postgres -c "create database swimtest_nc6_template" >/dev/null
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname swimtest_nc6_template --with-auth-stub >"$tmp/build.log" 2>&1 \
  || { cat "$tmp/build.log" >&2; exit 1; }
psql_db swimtest_nc6_template -f "$here/t00_support.sql" >/dev/null
# t_nc.weaken(signature, from, to): rewrites a function body; fails if the pattern is not found.
psql_db swimtest_nc6_template >/dev/null <<'SQL'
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
  current_db="swimtest_nc6_$count"
  cat >"$tmp/patch.sql"
  psql_db postgres -c "create database $current_db template swimtest_nc6_template" >/dev/null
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

# Removes a table constraint whose definition matches a pattern (names are generated).
psql_db swimtest_nc6_template >/dev/null <<'SQL'
create function t_nc.drop_check(p_table regclass, p_like text) returns void language plpgsql as $$
declare c record; n integer := 0;
begin
  for c in select conname from pg_constraint where conrelid = p_table and contype = 'c' and pg_get_constraintdef(oid) like p_like loop
    execute format('alter table %s drop constraint %I', p_table, c.conname); n := n + 1;
  end loop;
  if n = 0 then raise exception 'drop_check: nothing matched %', p_like; end if;
end $$;
SQL

W() { echo "select t_nc.weaken('$1', \$w\$$2\$w\$, \$w\$$3\$w\$);"; }

# ---- claim ---------------------------------------------------------------------------------------------------------------
control "claim ignores the expiry (the table check still stands behind it)" t06_30_handoffs.sql \
  "t06_exact15 a claim at exactly 15:00 fails" <<SQL
$(W 'public.claim_handoff(text)' 'or v_now >= h.expires_at' 'or false')
SQL

control "claim ignores who the recipient is" t06_30_handoffs.sql \
  "t06_wrong_recipient a third account (Dana) is refused" <<SQL
$(W 'public.claim_handoff(text)' 'or h.recipient_account_id <> v_me' 'or false')
SQL

control "claim does not require content and key to exist" t06_30_handoffs.sql \
  "t06_draft a prepared handoff without content cannot be claimed" <<SQL
$(W 'public.claim_handoff(text)' 'or h.content_stored_at is null or h.key_issued_at is null' 'or false')
SQL

control "claim does not test the parties' live authority" t06_40_invalidation.sql \
  "t06_live_designation at the end date the recipient supervisor's claim is refused by the live predicate" <<SQL
$(W 'public.claim_handoff(text)' 'if not exists (select 1 from app_private.handoff_standing(h.sender_account_id, h.session_id, v_classes, v_now))
     or not exists (select 1 from app_private.handoff_standing(h.recipient_account_id, h.session_id, v_classes, v_now)) then' 'if false then')
SQL

control "claim does not test a cancelled shift" t06_40_invalidation.sql \
  "t06_live_shift the claim is still refused" <<SQL
$(W 'public.claim_handoff(text)' 'if h.shift_id is not null and exists' 'if false and exists')
SQL

control "a revoked handoff can be claimed (revocation flag ignored)" t06_30_handoffs.sql \
  "t06_uniform a cancelled (revoked) reference" <<SQL
$(W 'public.claim_handoff(text)' 'or h.revoked_at is not null' 'or false')
SQL

control "claim does not test that the row is still unclaimed (the table guard stands behind it)" t06_30_handoffs.sql \
  "t06_flow a second claim of the same reference is refused" <<SQL
$(W 'public.claim_handoff(text)' 'if not found or h.claimed_at is not null' 'if not found')
SQL

control "claim does not release the key by deleting it" t06_30_handoffs.sql \
  "t06_flow the key is deleted at claim" <<SQL
$(W 'app_private.key_hk_take(uuid)' 'delete from public.handoff_keys where handoff_id = p_handoff returning key_material' 'select key_material from public.handoff_keys where handoff_id = p_handoff')
SQL

# ---- invalidation: one control per trigger -------------------------------------------------------------------------------
control "no invalidation on session_instructors" t06_40_invalidation.sql \
  "t06_unlink unlinking the sender revokes the handoff and deletes its key and ciphertext" <<'SQL'
drop trigger handoffs_invalidate on public.session_instructors;
SQL
control "no invalidation on coverage_requests" t06_40_invalidation.sql \
  "t06_coverage_cancelled ending the substitute's coverage revokes the handoff she sent" <<'SQL'
drop trigger handoffs_invalidate on public.coverage_requests;
SQL
control "no invalidation on staff_roles" t06_40_invalidation.sql \
  "t06_designation a revoked designation ends a handoff addressed to the supervisor" <<'SQL'
drop trigger handoffs_invalidate on public.staff_roles;
SQL
control "no invalidation on shifts and duties" t06_40_invalidation.sql \
  "t06_shift_cancelled cancelling the shift revokes the handoff of its class" <<'SQL'
drop trigger handoffs_invalidate on public.shifts;
drop trigger handoffs_invalidate on public.duties;
SQL
control "no invalidation on sessions (supervisor replacement)" t06_40_invalidation.sql \
  "t06_replaced replacing the session's supervisor revokes a handoff addressed to the old one" <<'SQL'
drop trigger handoffs_invalidate on public.sessions;
SQL
control "no invalidation on auth.users (ban)" t06_40_invalidation.sql \
  "t06_ban banning the sender revokes her handoff" <<'SQL'
drop trigger handoffs_invalidate on auth.users;
SQL
control "a revoked handoff can be revived by the table" t06_40_invalidation.sql \
  "t06_reinstate the table refuses to un-revoke a row" <<'SQL'
drop trigger handoffs_no_revival on public.handoffs;
SQL
control "revalidation tests only the sender" t06_40_invalidation.sql \
  "t06_unlink unlinking the recipient revokes it too" <<SQL
$(W 'app_private.revalidate_handoffs()' 'elsif not exists (select 1 from app_private.handoff_standing(h.recipient_account_id, h.session_id, v_classes, v_now)) then' 'elsif false then')
SQL

# ---- the 15 minute and size constraints, bounds ----------------------------------------------------------------------------
control "the 15 minute table constraint removed" t06_10_catalog.sql \
  "t06_16min the table constraint refuses an expiry 16 minutes after creation" <<'SQL'
select t_nc.drop_check('public.handoffs', '%00:15:00%');
SQL
control "the ciphertext size check removed from the RPC" t06_30_handoffs.sql \
  "t06_size empty ciphertext is refused" <<SQL
$(W 'public.store_handoff_content(uuid,bytea)' 'if pg_catalog.octet_length(p_ciphertext) not between 1 and 1048576 then' 'if false then')
select t_nc.drop_check('public.handoff_content', '%1048576%');
SQL
control "the outstanding bound per sender raised" t06_50_bounds_purge.sql \
  "t06_bound_sender a sixth outstanding handoff of one sender is refused" <<SQL
$(W 'public.prepare_handoff(uuid,uuid[],uuid)' 'and h.expires_at > v_now) >= 5' 'and h.expires_at > v_now) >= 500')
SQL

# ---- workspace keys ---------------------------------------------------------------------------------------------------------
control "key release ignores the 8 hour expiry (release and the pre-check both weakened)" t06_20_workspace_keys.sql \
  "t06_roster_8h at exactly 8 hours the key is refused" <<SQL
$(W 'app_private.key_ws_meta(uuid,text,text,timestamptz)' 'and p_now < least(k.expires_at, coalesce(k.not_after, '"'"'infinity'"'"'::timestamptz))' '')
$(W 'app_private.key_ws_release(uuid,text,text,timestamptz)' 'and p_now < least(k.expires_at, coalesce(k.not_after, '"'"'infinity'"'"'::timestamptz))' '')
SQL
control "key release ignores the owner of the key" t06_20_workspace_keys.sql \
  "t06_pending_24h another account (Dana) cannot release it" <<SQL
$(W 'app_private.key_ws_release(uuid,text,text,timestamptz)' 'where k.account_id = p_account and k.kind' 'where k.kind')
$(W 'app_private.key_ws_meta(uuid,text,text,timestamptz)' 'where k.account_id = p_account and k.kind' 'where k.kind')
SQL
control "key release does not check live authority" t06_20_workspace_keys.sql \
  "t06_roster_revoked a roster key is refused after access is revoked (unlinked)" <<SQL
$(W 'public.release_workspace_key(text,text)' 'if not exists (select 1 from app_private.handoff_standing(v_me, v_meta.o_session,
                   app_private.work_classes(v_meta.o_session, v_meta.o_class), v_now)) then' 'if false then')
SQL
control "a known end of coverage is not recorded on the key" t06_20_workspace_keys.sql \
  "t06_coverage_end the substitute's key is capped at the coverage end" <<SQL
$(W 'public.issue_workspace_key(text,uuid,uuid,timestamptz)' 'case when p_kind = '"'"'roster'"'"' then v_st.o_ends end' 'null::timestamptz')
SQL
control "re-issuing a pending-edit key restarts the 24 hours" t06_20_workspace_keys.sql \
  "t06_keys it is the same key" <<SQL
$(W 'app_private.key_ws_issue(uuid,text,uuid,uuid,timestamptz,timestamptz,timestamptz,timestamptz)' 'if p_kind = '"'"'pending_edits'"'"'' 'if false')
SQL
control "sign-out does not zero or revoke roster keys" t06_20_workspace_keys.sql \
  "t06_roster_signout sign-out revokes the roster keys of the caller (two)" <<SQL
$(W 'app_private.key_ws_revoke(uuid,text,text,text,timestamptz)' 'where k.account_id = p_account and k.revoked_at is null' 'where false and k.account_id = p_account and k.revoked_at is null')
SQL
control "revoked key bytes are not zeroed" t06_20_workspace_keys.sql \
  "t06_roster_signout the revoked key bytes are zeroed" <<SQL
$(W 'app_private.key_ws_revoke(uuid,text,text,text,timestamptz)' 'set key_material = pg_catalog.decode(pg_catalog.repeat('"'"'00'"'"', 32), '"'"'hex'"'"'), revoked_at' 'set revoked_at')
SQL

# ---- separation of keys and ciphertext ------------------------------------------------------------------------------------------
control "the key custodian may read ciphertext" t06_10_catalog.sql \
  "t06_separate exact table privileges on the three secret tables for every role" <<'SQL'
grant select on public.handoff_content to app_key_custodian;
SQL
control "authenticated may read handoff keys" t06_10_catalog.sql \
  "t06_separate exact table privileges on the three secret tables for every role" <<'SQL'
grant select on public.handoff_keys to authenticated;
SQL
control "service_role may read workspace keys" t06_10_catalog.sql \
  "t06_separate exact table privileges on the three secret tables for every role" <<'SQL'
grant select on public.workspace_keys to service_role;
SQL
control "ref hash readable by authenticated" t06_10_catalog.sql \
  "t06_grants authenticated reads 14 columns of handoffs" <<'SQL'
grant select (ref_hash) on public.handoffs to authenticated;
SQL

# ---- purge ------------------------------------------------------------------------------------------------------------------------
control "purge leaves expired ciphertext" t06_50_bounds_purge.sql \
  "t06_purge after expiry the purge removes ciphertext, whether or not a claim happened" <<SQL
$(W 'public.purge_short_lived()' 'if v_blob is not null then v_cts := app_private.blob_delete(v_blob); end if;
  v_cts := v_cts + app_private.blob_purge(v_now);' 'v_cts := 0;')
SQL
control "purge never clears drafts" t06_50_bounds_purge.sql \
  "t06_purge a draft with no content after 5 minutes is cleared" <<SQL
$(W 'public.purge_short_lived()' '(x.content_stored_at is null and x.created_at + interval '"'"'5 minutes'"'"' <= v_now) or ' '')
SQL

# ---- the double claim: both claims win without the row lock and the conditional ---------------------------------------------------
count=$((count + 1))
current_db="swimtest_nc6_$count"
psql_db postgres -c "create database $current_db template swimtest_nc6_template" >/dev/null
psql_db "$current_db" -f "$here/fixtures/schedule_world.sql" >/dev/null
psql_db "$current_db" -f "$here/fixtures/shortlived_world.sql" >/dev/null
psql_db "$current_db" >/dev/null <<'SQL'
begin;
select t_sched.world();
commit;
select t_sched.at('2040-01-07 10:00');
begin;
select t_sl.send('dc', 5, 7, array['cA']);
commit;
SQL
race_two() { # returns the number of sessions that got a row back
  local ref
  ref=$(psql_db "$current_db" -At -c "select t_sl.ref('dc')")
  local until_ts
  until_ts=$(psql_db "$current_db" -At -c "select extract(epoch from clock_timestamp()) + 0.6")
  local sql="begin; select t_support.as_user(t_support.uid(7)); select pg_sleep_until(to_timestamp($until_ts)); select count(*) from public.claim_handoff('$ref'); commit;"
  psql_db "$current_db" -At -v ON_ERROR_STOP=0 >"$tmp/ra.out" 2>/dev/null <<<"$sql" &
  local pa=$!
  psql_db "$current_db" -At -v ON_ERROR_STOP=0 >"$tmp/rb.out" 2>/dev/null <<<"$sql" &
  local pb=$!
  wait "$pa" || true; wait "$pb" || true
  echo $(( $(grep -c '^1$' "$tmp/ra.out" || true) + $(grep -c '^1$' "$tmp/rb.out" || true) ))
}
# make the window wide and deterministic: a sleep after the read, no row lock, no conditional (the
# key is no longer deleted by the claim and a missing key no longer refuses it)
psql_db "$current_db" >/dev/null <<SQL
$(W 'public.claim_handoff(text)' "'hex') for update;" "'hex'); perform pg_catalog.pg_sleep(1);")
$(W 'public.claim_handoff(text)' 'if v_key is null then perform app_private.deny(); end if;' '')
$(W 'app_private.key_hk_take(uuid)' 'delete from public.handoff_keys where handoff_id = p_handoff returning key_material' 'select key_material from public.handoff_keys where handoff_id = p_handoff')
drop trigger handoffs_no_revival on public.handoffs;
SQL
winners=$(race_two)
if [ "$winners" = "2" ]; then
  printf 'PASS control row lock and conditional claim removed: two simultaneous claims both succeed (the concurrency check t06_concurrency.sh "exactly one succeeded in every one of 50 runs" would fail)\n'
else
  printf 'FAIL control row lock and conditional claim removed: expected a double claim, %s session(s) won\n' "$winners"; failed=$((failed + 1))
fi
psql_db postgres -c "drop database $current_db with (force)" >/dev/null
current_db=""

printf '%d controls, %d failed\n' "$count" "$failed"
[ "$failed" -eq 0 ]
