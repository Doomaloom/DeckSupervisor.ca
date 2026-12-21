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
cat >"$tmp/nc_lib.sql" <<'SQL'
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
psql_db swimtest_nc6_template -f "$tmp/nc_lib.sql" >/dev/null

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
cat >"$tmp/nc_lib2.sql" <<'SQL'
create function t_nc.drop_check(p_table regclass, p_like text) returns void language plpgsql as $$
declare c record; n integer := 0;
begin
  for c in select conname from pg_constraint where conrelid = p_table and contype = 'c' and pg_get_constraintdef(oid) like p_like loop
    execute format('alter table %s drop constraint %I', p_table, c.conname); n := n + 1;
  end loop;
  if n = 0 then raise exception 'drop_check: nothing matched %', p_like; end if;
end $$;
SQL
psql_db swimtest_nc6_template -f "$tmp/nc_lib2.sql" >/dev/null
cat "$tmp/nc_lib2.sql" >>"$tmp/nc_lib.sql"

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
$(W 'public.claim_handoff(text)' 'or h.claimed_at is not null' 'or false')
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
$(W 'app_private.revalidate_handoffs(uuid[],uuid[],boolean)' 'elsif not exists (select 1 from app_private.handoff_standing(h.recipient_account_id, h.session_id, v_classes, v_now)) then' 'elsif false then')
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
$(W 'public.release_workspace_key(text,text)' 'if v_now >= v_meta.o_end then perform app_private.deny(); end if;' '')
$(W 'app_private.key_ws_release(uuid,text,text,timestamptz)' 'and p_now < least(k.expires_at, coalesce(k.not_after, '"'"'infinity'"'"'::timestamptz))' '')
SQL
control "key release ignores the owner of the key" t06_20_workspace_keys.sql \
  "t06_pending_24h another account (Dana) cannot release it" <<SQL
$(W 'app_private.key_ws_release(uuid,text,text,timestamptz)' 'where k.account_id = p_account and k.kind' 'where k.kind')
$(W 'app_private.key_ws_meta(uuid,text,text)' 'where k.account_id = p_account and k.kind' 'where k.kind')
SQL
control "key release does not check live authority" t06_20_workspace_keys.sql \
  "t06_roster_revoked a roster key is refused after access is revoked (unlinked)" <<SQL
$(W 'public.release_workspace_key(text,text)' 'if not found then
    perform app_private.deny();
  end if;' 'if false then
    perform app_private.deny();
  end if;')
SQL
control "a known end of coverage is not recorded on the key" t06_20_workspace_keys.sql \
  "t06_coverage_end the substitute's key is capped at the coverage end" <<SQL
$(W 'public.issue_workspace_key(text,uuid,uuid,timestamptz)' 'case when p_kind = '"'"'roster'"'"' then v_st.o_ends end' 'null::timestamptz')
SQL
control "re-issuing a live key replaces it and restarts the period (any kind)" t06_20_workspace_keys.sql \
  "t06_keys it is the same key" <<SQL
$(W 'app_private.key_ws_issue(uuid,text,uuid,uuid,timestamptz,timestamptz,timestamptz,timestamptz)' 'if p_now < least(v_row.expires_at, coalesce(v_row.not_after, '"'"'infinity'"'"'::timestamptz)) then' 'if false then')
SQL
control "sign-out does not zero or revoke roster keys" t06_20_workspace_keys.sql \
  "t06_roster_signout sign-out revokes the roster keys of the caller (two)" <<SQL
$(W 'app_private.key_ws_revoke(uuid,text,text,text,timestamptz)' 'where k.account_id = p_account and k.revoked_at is null' 'where false and k.account_id = p_account and k.revoked_at is null')
SQL
control "revoked key bytes are not zeroed" t06_20_workspace_keys.sql \
  "t06_roster_signout the revoked key bytes are zeroed" <<SQL
$(W 'app_private.key_ws_revoke(uuid,text,text,text,timestamptz)' 'set key_material = pg_catalog.decode(pg_catalog.repeat('"'"'00'"'"', 32), '"'"'hex'"'"'), revoked_at' 'set revoked_at')
SQL

# ---- review round: S4 idempotent roster issue, S5 revocation on loss of authority ----------------------------------------------------
control "a roster re-issue replaces the live key (a second tab destroys the first tab's key)" t06_60_review_fixes.sql \
  "t06_idempotent a roster re-issue at 7 h 59 min returns the same key" <<SQL
$(W 'app_private.key_ws_issue(uuid,text,uuid,uuid,timestamptz,timestamptz,timestamptz,timestamptz)' 'if p_now < least(v_row.expires_at, coalesce(v_row.not_after, '"'"'infinity'"'"'::timestamptz)) then' 'if false then')
SQL
control "a future original time is an error for a roster key (it is meant to be ignored)" t06_60_review_fixes.sql \
  "t06_original a future original time for a roster is ignored, not an error" <<SQL
$(W 'public.issue_workspace_key(text,uuid,uuid,timestamptz)' 'v_orig := least(coalesce(p_original_at, v_now), v_now);' 'v_orig := coalesce(p_original_at, v_now);')
SQL
control "the triggers do not revoke roster keys" t06_60_review_fixes.sql \
  "t06_loss_unlink unlinking the instructor revokes and zeroes her roster key and leaves the pending-edit key" <<SQL
$(W 'app_private.invalidate_handoffs()' 'perform app_private.revalidate_roster_keys(v_s, v_a, v_all);' '')
SQL
control "roster revalidation never finds a key without authority" t06_60_review_fixes.sql \
  "t06_loss_unlink unlinking the instructor revokes and zeroes her roster key and leaves the pending-edit key" <<SQL
$(W 'app_private.revalidate_roster_keys(uuid[],uuid[],boolean)' 'if not exists (select 1 from app_private.handoff_standing(k.o_account' 'if false and not exists (select 1 from app_private.handoff_standing(k.o_account')
SQL
control "revalidation also revokes pending-edit keys" t06_60_review_fixes.sql \
  "t06_loss_unlink unlinking the instructor revokes and zeroes her roster key and leaves the pending-edit key" <<SQL
$(W 'app_private.key_ws_candidates(uuid[],uuid[],boolean,timestamptz)' "where k.kind = 'roster' and k.revoked_at is null" "where k.revoked_at is null")
SQL
control "the scheduled run does not revoke roster keys (revoke_invalid_handoffs)" t06_60_review_fixes.sql \
  "t06_expiry revoke_invalid_handoffs revokes and zeroes the roster key" <<SQL
$(W 'public.revoke_invalid_handoffs()' "app_private.revalidate_roster_keys('{}'::uuid[], '{}'::uuid[], true) as k" "0 as k")
SQL
control "the purge does not revoke roster keys" t06_60_review_fixes.sql \
  "t06_expiry purge_short_lived revokes the roster key too" <<SQL
$(W 'public.purge_short_lived()' "perform app_private.revalidate_roster_keys('{}'::uuid[], '{}'::uuid[], true);" "")
SQL

# ---- review round: S6 guards -----------------------------------------------------------------------------------------------------
control "revoke_workspace_keys without the account filter (anyone revokes everyone's keys)" t06_60_review_fixes.sql \
  "t06_revoke_filter a sign-out revokes exactly the caller's own roster key" <<SQL
$(W 'app_private.key_ws_revoke(uuid,text,text,text,timestamptz)' 'where k.account_id = p_account and k.revoked_at is null' 'where k.revoked_at is null')
SQL
control "cancel_handoff without the party check" t06_60_review_fixes.sql \
  "t06_cancel_party an account that is neither sender nor recipient cannot cancel" <<SQL
$(W 'public.cancel_handoff(uuid)' 'if not found or v_me not in (h.sender_account_id, h.recipient_account_id)' 'if not found or false')
SQL
control "claim without the sender's live authority" t06_60_review_fixes.sql \
  "t06_sender_live claim: the sender's lost authority refuses the claim" <<SQL
$(W 'public.claim_handoff(text)' 'if not exists (select 1 from app_private.handoff_standing(h.sender_account_id, h.session_id, v_classes, v_now))
     or not exists' 'if false
     or not exists')
SQL
control "content store without the sender's live authority" t06_60_review_fixes.sql \
  "t06_sender_live store: the sender's lost authority refuses the content" <<SQL
$(W 'public.store_handoff_content(uuid,bytea)' 'if not exists (select 1 from app_private.handoff_standing(h.sender_account_id' 'if false and not exists (select 1 from app_private.handoff_standing(h.sender_account_id')
SQL
control "handoff key issue without the sender's live authority" t06_60_review_fixes.sql \
  "t06_sender_live issue: the sender's lost authority refuses the key" <<SQL
$(W 'public.issue_handoff_key(uuid)' 'if not exists (select 1 from app_private.handoff_standing(h.sender_account_id' 'if false and not exists (select 1 from app_private.handoff_standing(h.sender_account_id')
SQL
control "content read without the recipient's live authority" t06_60_review_fixes.sql \
  "t06_recipient_live read: the recipient whose authority ended cannot read the content" <<SQL
$(W 'public.read_handoff_content(uuid)' 'if not exists (select 1 from app_private.handoff_standing(h.recipient_account_id' 'if false and not exists (select 1 from app_private.handoff_standing(h.recipient_account_id')
SQL
control "the sessions trigger ignores archiving" t06_60_review_fixes.sql \
  "t06_archived archiving the session revokes its open handoffs through the trigger" <<'SQL'
drop trigger handoffs_invalidate on public.sessions;
create constraint trigger handoffs_invalidate after update of supervisor_designation_id on public.sessions
  deferrable initially deferred for each row
  when (old.supervisor_designation_id is distinct from new.supervisor_designation_id)
  execute function app_private.invalidate_handoffs();
SQL
control "the 100-key cap removed" t06_60_review_fixes.sql \
  "t06_cap the 101st live key is refused" <<SQL
$(W 'app_private.key_ws_issue(uuid,text,uuid,uuid,timestamptz,timestamptz,timestamptz,timestamptz)' 'and k.expires_at > p_now) >= 100 then' 'and k.expires_at > p_now) >= 100000 then')
SQL
control "a second content store is not refused by the RPC (only the table stops it)" t06_60_review_fixes.sql \
  "t06_second_store a second store is refused with the uniform denial" <<SQL
$(W 'public.store_handoff_content(uuid,bytea)' 'or h.content_stored_at is not null' 'or false')
SQL
control "a second handoff key is not refused by the RPC (only the table stops it)" t06_60_review_fixes.sql \
  "t06_second_key a second key is refused with the uniform denial" <<SQL
$(W 'public.issue_handoff_key(uuid)' 'or h.key_issued_at is not null' 'or false')
SQL
control "prepare does not cap the expiry at the permission deadline (the table check removed too)" t06_60_review_fixes.sql \
  "t06_deadline_rpc prepare caps the expiry at the permission deadline itself" <<SQL
$(W 'public.prepare_handoff(uuid,uuid[],uuid)' "v_exp := least(v_now + interval '15 minutes', coalesce(v_deadline, 'infinity'::timestamptz));" "v_exp := v_now + interval '15 minutes';")
select t_nc.drop_check('public.handoffs', '%permission_deadline%');
SQL
control "a full recipient is answered differently from an ineligible one" t06_50_bounds_purge.sql \
  "t06_bound_recipient an eleventh outstanding handoff for one recipient is refused with the uniform denial" <<SQL
$(W 'public.prepare_handoff(uuid,uuid[],uuid)' "where h.recipient_account_id = p_recipient and h.claimed_at is null and h.revoked_at is null and h.expires_at > v_now) >= 10 then
    perform app_private.deny();" "where h.recipient_account_id = p_recipient and h.claimed_at is null and h.revoked_at is null and h.expires_at > v_now) >= 10 then
    raise exception 'limit reached' using errcode = '54000';")
SQL

# ---- review round: nits, scope, deferral, events ---------------------------------------------------------------------------------
control "revalidation ignores the scope (every open handoff is re-tested and locked)" t06_40_invalidation.sql \
  "t06_scope and does not even look at the handoffs of another session" <<SQL
$(W 'app_private.revalidate_handoffs(uuid[],uuid[],boolean)' 'and (p_all or x.session_id = any (p_sessions)' 'and (true or x.session_id = any (p_sessions)')
SQL
control "invalidation triggers fire at statement time, not at commit" t06_40_invalidation.sql \
  "t06_deferred before commit the trigger has not run" <<'SQL'
update pg_trigger set tgdeferrable = false, tginitdeferred = false where tgname = 'handoffs_invalidate';
SQL
control "invalidation triggers have no WHEN clause (an update of nothing fires them)" t06_10_catalog.sql \
  "t06_triggers all ten are deferred row constraint triggers with a WHEN clause" <<'SQL'
update pg_trigger set tgqual = null where tgname = 'handoffs_invalidate' and tgrelid = 'auth.users'::regclass;
SQL
control "the classes trigger does not watch a reassignment" t06_40_invalidation.sql \
  "t06_reassign reassigning the class to another instructor revokes the old instructor's handoff" <<'SQL'
drop trigger handoffs_invalidate on public.classes;
create constraint trigger handoffs_invalidate after update of active on public.classes
  deferrable initially deferred for each row when (old.active is distinct from new.active)
  execute function app_private.invalidate_handoffs();
SQL
control "a failure inside the auth.users trigger fails the auth update" t06_60_review_fixes.sql \
  "t06_authusers a failure inside the trigger does not fail the auth update" <<SQL
$(W 'app_private.invalidate_handoffs_auth()' 'exception when others then' 'exception when no_data_found then')
SQL
control "the trigger-written revocation event names whoever fired the trigger" t06_40_invalidation.sql \
  "t06_actor every event a trigger wrote carries no actor" <<SQL
$(W 'app_private.revalidate_handoffs(uuid[],uuid[],boolean)' "write_handoff_event(h.id, null, 'revoked'" "write_handoff_event(h.id, auth.uid(), 'revoked'")
SQL
control "handoff events readable by any signed-in account" t06_30_handoffs.sql \
  "t06_visible nor events" <<'SQL'
drop policy handoff_events_select on public.handoff_events;
create policy handoff_events_select on public.handoff_events for select to authenticated using (true);
SQL
control "the vocabulary still holds claim_denied" t06_10_catalog.sql \
  "t06_events the vocabulary has no never-written claim_denied action" <<'SQL'
alter table public.handoff_events drop constraint handoff_events_action_check;
alter table public.handoff_events add constraint handoff_events_action_check check (action in ('prepared','content_stored','claimed','claim_denied','content_delivered','cancelled','revoked','expired','purged'));
SQL
control "clock_now reads the transaction start" t06_60_review_fixes.sql \
  "t06_clock_now clock_now() moves while a transaction runs" <<SQL
$(W 'app_private.clock_now()' 'pg_catalog.clock_timestamp()' 'pg_catalog.now()')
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

# ---- concurrency controls: the real races, with a weakened function or trigger -------------------------------------------------------
control_conc() { # name, sections, expected FAIL labels separated by '|'; patch SQL on stdin
  local name=$1 sections=$2 expect=$3 label ok=1
  count=$((count + 1))
  { cat "$tmp/nc_lib.sql"; echo "select 1 from (select 1) x where false;"; cat; } >"$tmp/cpatch.sql"
  # a race can occasionally not line up (a loaded machine): the weakened guard has to be caught in at least one of 3 attempts
  local attempt caught=0
  for attempt in 1 2 3; do
    T06_PATCH="$tmp/cpatch.sql" T06_SECTIONS="$sections" bash "$here/t06_concurrency.sh" --host "$host" --port "$port" >"$tmp/conc.log" 2>&1 || { caught=1; break; }
  done
  if [ "$caught" -eq 0 ]; then
    printf 'FAIL control %s: t06_concurrency.sh still passes with the guard weakened\n' "$name"; failed=$((failed + 1)); return
  fi
  local IFS='|'
  for label in $expect; do
    grep -q -F "FAIL concurrency: $label" "$tmp/conc.log" || { ok=0; printf 'FAIL control %s: no failure at "%s"\n' "$name" "$label"; }
  done
  unset IFS
  if [ "$ok" -eq 1 ]; then printf 'PASS control %s: t06_concurrency.sh fails at "%s"\n' "$name" "$expect"; else failed=$((failed + 1)); tail -n 5 "$tmp/conc.log" | sed 's/^/    /'; fi
}
# the old invalidation: one statement trigger per table that re-tests and locks EVERY open handoff immediately
old_invalidation=$(cat <<'SQL'
create function app_private.invalidate_all() returns trigger language plpgsql security definer set search_path = '' as $f$
begin perform app_private.revalidate_handoffs('{}'::uuid[], '{}'::uuid[], true); return null; end $f$;
drop trigger handoffs_invalidate on public.sessions;
drop trigger handoffs_invalidate on public.duties;
create trigger handoffs_invalidate after update on public.sessions for each statement execute function app_private.invalidate_all();
create trigger handoffs_invalidate after update on public.duties for each statement execute function app_private.invalidate_all();
SQL
)
control_conc "immediate global invalidation brings back the deadlock" 3 "deadlock: assign_session_supervisor then cancel_duty: no deadlock, both completed" <<<"$old_invalidation"
control_conc "immediate global invalidation couples unrelated centres" 3 "coupling: a Lake duty cancelled while a Cedar handoff row was locked finished at once (no wait, no error)" <<<"$old_invalidation"
control_conc "handoffs are not revalidated at all by the schedule writes" 2 "unlink of the sender: revocation first: revoked, never claimed, key and ciphertext gone|supervisor replaced (recipient): revocation first: revoked, never claimed, key and ciphertext gone" <<'SQL'
drop trigger handoffs_invalidate on public.session_instructors;
drop trigger handoffs_invalidate on public.sessions;
SQL
control_conc "expiry judged on the transaction start clock in all five functions" 5 "stale clock: a claim that began before the expiry and got the lock after it is refused|stale clock: a content read that waited past the expiry is refused|stale clock: a content store that waited past the expiry is refused|stale clock: a key issue that waited past the expiry is refused|stale clock: a key release that began before the 8 hours and got the row after them is refused" <<SQL
$(W 'public.claim_handoff(text)' 'v_now := app_private.clock_now();' 'v_now := app_private.clock();')
$(W 'public.read_handoff_content(uuid)' 'v_now := app_private.clock_now();' 'v_now := app_private.clock();')
$(W 'public.store_handoff_content(uuid,bytea)' 'v_now := app_private.clock_now();' 'v_now := app_private.clock();')
$(W 'public.issue_handoff_key(uuid)' 'v_now := app_private.clock_now();' 'v_now := app_private.clock();')
$(W 'public.release_workspace_key(text,text)' 'v_now := app_private.clock_now();' 'v_now := app_private.clock();')
SQL
control_conc "the purge judges expiry on its transaction start" 4 "purge racing a claim after the expiry: the purge expired it and removed key and ciphertext" <<SQL
$(W 'public.purge_short_lived()' 'v_now := app_private.clock_now();' 'v_now := app_private.clock();')
SQL

# ---- final round: every scope component, the full pass for account events, freeze, audit of a swallowed failure ------------------
IW() { echo "select t_nc.weaken('app_private.invalidate_handoffs()', \$w\$$1\$w\$, \$w\$$2\$w\$);"; }
control "the staff trigger leaves the account change to the narrow pass (a duty holder's substitute stays live)" t06_70_scope_compare.sql \
  "t06_compare E03 staff7 inactive (owner SQL)" <<SQL
$(IW 'v_all := true;   -- see staff_identity_links' 'null;')
SQL
control "the auth.users trigger runs only the narrow pass" t06_70_scope_compare.sql \
  "t06_compare E04 ban Casey" <<SQL
$(W 'app_private.invalidate_handoffs_auth()' "perform app_private.revalidate_handoffs('{}'::uuid[], '{}'::uuid[], true);
    perform app_private.revalidate_roster_keys('{}'::uuid[], '{}'::uuid[], true);" "perform app_private.revalidate_handoffs('{}'::uuid[], array[new.id], false);
    perform app_private.revalidate_roster_keys('{}'::uuid[], array[new.id], false);")
SQL
control "scope: coverage_requests names no accounts" t06_70_scope_compare.sql \
  "t06_compare E09 revoke designation des7 (Casey)" <<SQL
$(IW 'v_a := array[new.arranger_account_id, new.substitute_account_id];' 'null;')
SQL
control "scope: shifts name no sessions" t06_70_scope_compare.sql \
  "t06_compare E23 shift cancelled owner SQL" <<SQL
$(IW 'from public.meetings m join public.classes c on c.id = m.class_id where m.shift_id = new.id;' 'from public.meetings m join public.classes c on c.id = m.class_id where false and m.shift_id = new.id;')
SQL
control "scope: duties name no sessions" t06_70_scope_compare.sql \
  "t06_compare E28 duty d_casey cancelled (owner SQL)" <<SQL
$(IW 'from public.meetings m join public.classes c on c.id = m.class_id where m.shift_id = new.shift_id;' 'from public.meetings m join public.classes c on c.id = m.class_id where false and m.shift_id = new.shift_id;')
SQL
control "scope: staff_roles name no holder account" t06_70_scope_compare.sql \
  "t06_compare E10 revoke designation des4 (Alex)" <<SQL
$(IW 'where l.staff_id = new.staff_id;' 'where false and l.staff_id = new.staff_id;')
SQL
control "scope: session_instructors name no session" t06_70_scope_compare.sql \
  "t06_compare E21 roster removal of Jo" <<SQL
$(IW 'v_s := array[new.session_id, old.session_id];' 'null;')
SQL
control "scope: classes name no session" t06_70_scope_compare.sql \
  "t06_compare E19 class A reassigned to Dana (owner SQL)" <<SQL
$(IW 'v_s := array[new.session_id];
    when '"'"'session_instructors'"'"'' 'null;
    when '"'"'session_instructors'"'"'')
SQL
control "scope: sessions name no session" t06_70_scope_compare.sql \
  "t06_compare E18 archive S1" <<SQL
$(IW 'v_s := array[new.id];' 'null;')
SQL
control "the scheduled pass does not revoke the roster keys of an expired designation" t06_70_scope_compare.sql \
  "t06_compare_expiry and the pass leaves nothing further" <<SQL
$(W 'public.revoke_invalid_handoffs()' "app_private.revalidate_roster_keys('{}'::uuid[], '{}'::uuid[], true) as k" "0 as k")
SQL
control "clock_now ignores the freeze" t06_60_review_fixes.sql \
  "t06_freeze while frozen clock_now() is a fixed instant equal to clock()" <<SQL
$(W 'app_private.clock_now()' 'case when coalesce((select f.frozen from app_private.clock_freeze f where f.id = 1), false)' 'case when false')
SQL
control "a signed-in account can lift the freeze" t06_60_review_fixes.sql \
  "t06_freeze a signed-in account cannot lift the freeze" <<'SQL'
grant update on app_private.clock_freeze to authenticated;
SQL
control "the swallowed auth failure is not recorded" t06_60_review_fixes.sql \
  "t06_authusers the swallowed failure is recorded" <<SQL
$(W 'app_private.invalidate_handoffs_auth()' "perform app_private.write_audit(null, 'handoff_invalidation_failed', 'account', new.id, '{}'::jsonb, 'failed');" 'null;')
SQL
control "a failing audit write fails the auth update" t06_60_review_fixes.sql \
  "t06_authusers if the audit row cannot be written either" <<SQL
$(W 'app_private.invalidate_handoffs_auth()' "    exception when others then
      null;
    end;" "    exception when no_data_found then
      null;
    end;")
SQL
control_conc "the single issue account lock removed" 6 "single issue waits on the batch account lock" <<SQL
$(W 'public.issue_workspace_key(text,uuid,uuid,timestamptz)' "perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('roster-keys:' || v_me::text, 0));" 'null;')
SQL
control_conc "the unique-violation fallback of the first roster issue removed" 6 "first issue from two sessions: the second one did not fail" <<SQL
$(W 'app_private.key_ws_issue(uuid,text,uuid,uuid,timestamptz,timestamptz,timestamptz,timestamptz)' 'exception when unique_violation then' 'exception when no_data_found then')
SQL
control_conc "cancel_handoff stamps the revocation before the lock" 6 "stamps after the lock: a cancel that waited stamps its revocation after the wait began" <<SQL
$(W 'public.cancel_handoff(uuid)' 'v_now := app_private.clock_now();' 'v_now := app_private.clock();')
SQL
control_conc "revalidation stamps the revocation before the lock" 6 "stamps after the lock: a revalidation that waited stamps its revocation after the wait began" <<SQL
$(W 'app_private.revalidate_handoffs(uuid[],uuid[],boolean)' 'v_now := app_private.clock_now();' 'v_now := app_private.clock();')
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
