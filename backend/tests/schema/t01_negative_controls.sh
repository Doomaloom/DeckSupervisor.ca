#!/usr/bin/env bash
# Negative controls for the M5-1 guards: for each important guard, build a scratch database from
# a template, apply a deliberately WEAKENING patch (the patch text lives in this file; nothing in
# the repository is changed), run the test file that covers the guard, and require that it FAILS
# with the named assertion. A control that does not make its test fail is itself a failure.
#
#   t01_negative_controls.sh --host <socket dir> --port <port>
#
# Called by scripts/test-schema.sh against its own disposable server; it creates and drops only
# databases named swimtest_nc_*.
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
tmp=$(mktemp -d /tmp/cob-schema-nc.XXXXXX)
current_db=""
cleanup() {
  [ -z "$current_db" ] || psql_db postgres -c "drop database if exists $current_db with (force)" >/dev/null 2>&1 || true
  psql_db postgres -c "drop database if exists swimtest_nc_template with (force)" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

psql_db postgres -c "create database swimtest_nc_template" >/dev/null
bash "$repo_root/scripts/db-build.sh" --host "$host" --port "$port" --user postgres --dbname swimtest_nc_template --with-auth-stub >"$tmp/build.log" 2>&1 \
  || { cat "$tmp/build.log" >&2; exit 1; }
psql_db swimtest_nc_template -f "$here/t00_support.sql" >/dev/null
# t_nc.weaken(signature, from, to): rewrites a function body; fails if the pattern is not found.
psql_db swimtest_nc_template >/dev/null <<'SQL'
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
  current_db="swimtest_nc_$count"
  cat >"$tmp/patch.sql"
  psql_db postgres -c "create database $current_db template swimtest_nc_template" >/dev/null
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

control "signup trigger exactly-once (unique key and ON CONFLICT removed)" t01_20_accounts.sql \
  "retry and import replay keep one instructor row" <<'SQL'
alter table public.account_roles drop constraint account_roles_account_id_role_code_key;
select t_nc.weaken('app_private.ensure_account_baseline(uuid,text)', 'on conflict (account_id, role_code) do nothing', 'on conflict do nothing');
SQL

control "metadata ignored (trigger reads raw_user_meta_data, guard dropped)" t01_20_accounts.sql \
  "metadata role/programmer grants nothing but instructor" <<'SQL'
drop trigger account_roles_guard on public.account_roles;
select t_nc.weaken('app_private.handle_new_auth_user()',
  'perform app_private.ensure_account_baseline(new.id, ''signup'');',
  'perform app_private.ensure_account_baseline(new.id, ''signup'');
   insert into public.account_roles (account_id, role_code, source)
     select new.id, new.raw_user_meta_data ->> ''role'', ''signup''
     where (new.raw_user_meta_data ->> ''role'') in (select code from public.roles) on conflict do nothing;');
SQL

control "profile guard (trigger dropped, column grant widened)" t01_20_accounts.sql \
  "email is not writable" <<'SQL'
drop trigger profiles_guard on public.profiles;
grant update on public.profiles to authenticated;
SQL

control "provisioning closed after use (consumed check and closing trigger removed)" t01_20_accounts.sql \
  "the second call fails" <<'SQL'
drop trigger admin_setup_closed on public.admin_setup;
select t_nc.weaken('public.provision_central_admin(uuid,timestamptz,text)', 'if v_setup.consumed_at is not null then', 'if false then');
SQL

control "unconfirmed email still gets shared access (confirmation test removed)" t01_20_accounts.sql \
  "an unconfirmed account cannot be provisioned" <<'SQL'
select t_nc.weaken('app_private.account_confirmed(uuid)', 'and u.email_confirmed_at is not null', 'and true');
select t_nc.weaken('app_private.account_confirmed(uuid)', 'and u.email_confirmed_at <= app_private.clock())', 'and true)');
SQL

control "scope match (program and place no longer on the same scope row)" t01_40_appointments.sql \
  "but not Cedar Camps" <<'SQL'
select t_nc.weaken('app_private.manages(uuid,uuid,uuid,timestamptz)',
  'where ms.staff_role_id = app_private.has_staff_role(p_account, ''programmer'', p_program, p_at)',
  'where ms.staff_role_id in (select r.id from public.staff_roles r where r.staff_id = app_private.staff_for_account(p_account) and r.role_code = ''programmer'' and r.revoked_at is null)');
select t_nc.weaken('app_private.manages(uuid,uuid,uuid,timestamptz)', 'and ms.program_id = p_program', 'and true');
SQL

control "programmer can appoint a programmer (admin check removed)" t01_40_appointments.sql \
  "a programmer cannot appoint a programmer" <<'SQL'
select t_nc.weaken('public.appoint_programmer(uuid,uuid)', 'if v_actor is null or not app_private.is_central_admin(v_actor) then', 'if v_actor is null then');
SQL

control "designation without part-time confirmation (check removed)" t01_40_appointments.sql \
  "designation without the part-time confirmation is refused" <<'SQL'
select t_nc.weaken('public.designate_supervisor(uuid,uuid,uuid,boolean)', 'if p_part_time_confirmed is distinct from true then', 'if false then');
SQL

control "revocation after the scope ended (scope activity no longer checked)" t01_40_appointments.sql \
  "the appointing programmer is denied once the scope ended" <<'SQL'
select t_nc.weaken('app_private.can_revoke_designation(uuid,uuid,timestamptz)', 'and ms.revoked_at is null', 'and true');
SQL

control "former programmer keeps revocation right (programmer row no longer checked)" t01_40_appointments.sql \
  "cannot revoke the designation they made" <<'SQL'
select t_nc.weaken('app_private.can_revoke_designation(uuid,uuid,timestamptz)', 'and ms.staff_role_id = app_private.has_staff_role(p_actor, ''programmer'', ms.program_id, p_at)', 'and true');
SQL

control "Team ownership no longer needs the programmer role" t01_40_appointments.sql \
  "owning a Team grants nothing once the role ended" <<'SQL'
select t_nc.weaken('app_private.is_team_owner(uuid)', 'and app_private.has_staff_role(auth.uid(), ''programmer'', t.program_id) is not null', 'and true');
SQL

control "one active link per staff (unique index dropped)" t01_30_staff_links.sql \
  "the active-staff unique index refuses a second link" <<'SQL'
drop index public.staff_identity_links_active_staff;
SQL

control "lookup_account matches by prefix instead of exact email" t01_50_audit_teams_access.sql \
  "a wildcard matches nothing" <<'SQL'
select t_nc.weaken('public.lookup_account(text,text,uuid)', 'where pg_catalog.lower(p.email) = v_email', 'where pg_catalog.lower(p.email) like v_email || ''%''');
SQL

control "forced RLS removed from a table" t01_10_catalog.sql \
  "every table has RLS enabled and forced" <<'SQL'
alter table public.audit_events no force row level security;
SQL

control "audit immutability (append-only trigger dropped)" t01_50_audit_teams_access.sql \
  "the owner cannot update audit rows" <<'SQL'
drop trigger audit_events_append_only on public.audit_events;
SQL

control "clock offset writable by clients (grant added)" t01_50_audit_teams_access.sql \
  "cannot move the clock" <<'SQL'
grant update on app_private.clock_offset to authenticated;
SQL

control "definer function loses its pinned search_path" t01_10_catalog.sql \
  "no security definer function without a pinned search_path" <<'SQL'
alter function app_private.manages_place(uuid,uuid,uuid,timestamptz) reset search_path;
SQL

control "anon may execute a function" t01_10_catalog.sql \
  "no function executable by PUBLIC or anon" <<'SQL'
grant execute on function public.admin_upsert_staff(text,text,text) to anon;
SQL

control "anon may read a table" t01_10_catalog.sql \
  "no PUBLIC/anon table privilege" <<'SQL'
grant select on public.profiles to anon;
SQL

control "always-true write policy" t01_10_catalog.sql \
  "no always-true write policy" <<'SQL'
create policy zz_bad on public.staff_roles for update to authenticated using (true);
SQL

control "service_role may read admin_setup" t01_10_catalog.sql \
  "exact least-privilege grants" <<'SQL'
grant select on public.admin_setup to service_role;
SQL

control "helper predicate executable by authenticated (oracle)" t01_60_review_fixes.sql \
  "is_central_admin(account) is closed" <<'SQL'
grant execute on function app_private.is_central_admin(uuid) to authenticated;
SQL

control "central admin no longer requires a confirmed email" t01_60_review_fixes.sql \
  "an admin with an unconfirmed email cannot use admin tools" <<'SQL'
select t_nc.weaken('app_private.is_central_admin(uuid)', 'app_private.account_confirmed(p_account)', 'app_private.account_usable(p_account)');
SQL

control "regular list: direct insert path restored" t01_60_review_fixes.sql \
  "the table has no direct insert path" <<'SQL'
grant insert (staff_id, centre_id, family_id, effective_from, effective_to) on public.staff_regular_lists to authenticated;
create policy zz_rl_insert on public.staff_regular_lists for insert to authenticated
  with check (app_private.me_manages_place(centre_id, family_id));
SQL

control "regular list: full-time staff may be listed" t01_60_review_fixes.sql \
  "a full-time programmer cannot be listed" <<'SQL'
select t_nc.weaken('public.add_regular_list_member(uuid,uuid,uuid,timestamptz)', ' and s.employment_status = ''part_time''', '');
SQL

control "regular list: staff_ref readable through the list" t01_60_review_fixes.sql \
  "staff_ref is not readable" <<'SQL'
grant select (staff_ref, source) on public.staff to authenticated;
SQL

control "regular list: membership makes the supervisor's appointment visible" t01_60_review_fixes.sql \
  "the listed supervisor's staff_roles row stays hidden" <<'SQL'
select t_nc.weaken('app_private.can_see_staff_role(uuid,uuid)', 'r.staff_id = app_private.staff_for_account(p_account)', 'r.staff_id = app_private.staff_for_account(p_account) or app_private.covers_staff(p_account, r.staff_id)');
SQL

control "search: an ended scope still opens the directory" t01_60_review_fixes.sql \
  "search needs an active scope" <<'SQL'
select t_nc.weaken('public.search_part_time_staff(uuid,text,integer)', 'not app_private.has_scope_in_program(v_uid, p_program)', 'app_private.has_staff_role(v_uid, ''programmer'', p_program) is null');
SQL

control "search: substring match instead of exact term" t01_60_review_fixes.sql \
  "a prefix is not a match" <<'SQL'
select t_nc.weaken('public.search_part_time_staff(uuid,text,integer)', 'v_term = any (pg_catalog.regexp_split_to_array(pg_catalog.lower(s.display_name), ''[^[:alnum:]]+''))', 'pg_catalog.strpos(pg_catalog.lower(s.display_name), v_term) > 0');
SQL

control "create_team: an ended scope still creates a Team" t01_60_review_fixes.sql \
  "create_team needs an active scope" <<'SQL'
select t_nc.weaken('public.create_team(text,uuid,uuid[])', 'not app_private.has_scope_in_program(v_uid, p_program)', 'app_private.has_staff_role(v_uid, ''programmer'', p_program) is null');
SQL

control "relink: the admin path inherits appointments" t01_60_review_fixes.sql \
  "the admin cannot link a record that still holds appointments" <<'SQL'
select t_nc.weaken('public.admin_link_staff_account(uuid,uuid)', 'and app_private.staff_has_active_appointment(p_staff)', 'and false');
SQL

control "relink: the importer path inherits appointments" t01_60_review_fixes.sql \
  "the importer holds the same relink" <<'SQL'
select t_nc.weaken('public.import_staff_link(uuid,text,text,text,text,text,uuid,timestamptz)', 'and app_private.staff_has_active_appointment(v_staff.id)', 'and false');
SQL

control "retire: employment_ended leaves the appointments standing" t01_60_review_fixes.sql \
  "no active appointment remains" <<'SQL'
select t_nc.weaken('public.admin_retire_staff_link(uuid,text)', 'if p_reason in (''employment_ended'', ''account_closed'') then', 'if false then');
SQL

control "recovery grants: no cap on pending grants" t01_60_review_fixes.sql \
  "a sixth pending grant is refused" <<'SQL'
select t_nc.weaken('public.register_recovery_grant(text,timestamptz)', ') >= 5 then', ') >= 500 then');
SQL

control "recovery grants: a duplicate id raises (existence oracle)" t01_60_review_fixes.sql \
  "registering an id that exists elsewhere answers like a fresh one" <<'SQL'
select t_nc.weaken('public.register_recovery_grant(text,timestamptz)', 'on conflict (id) do nothing', '');
SQL

control "recovery grants: claim ignores a banned account" t01_60_review_fixes.sql \
  "a banned account cannot claim" <<'SQL'
select t_nc.weaken('public.claim_recovery_grant(text)', 'if auth.uid() is null or not app_private.me_usable() then', 'if auth.uid() is null then');
SQL

control "holds: direct update restored" t01_30_staff_links.sql \
  "there is no direct update on holds" <<'SQL'
grant update (resolved_at, resolved_by_account_id) on public.staff_identity_link_holds to authenticated;
SQL

control "holds: resolved_by without resolved_at allowed" t01_60_review_fixes.sql \
  "a hold cannot have resolved_by without resolved_at" <<'SQL'
alter table public.staff_identity_link_holds drop constraint staff_identity_link_holds_check;
SQL

control "appointments: staff_roles update guard dropped" t01_60_review_fixes.sql \
  "staff_roles identity columns are immutable" <<'SQL'
drop trigger staff_roles_immutable_guard on public.staff_roles;
SQL

control "appointments: management_scopes update guard dropped" t01_60_review_fixes.sql \
  "management_scopes place is immutable" <<'SQL'
drop trigger management_scopes_immutable_guard on public.management_scopes;
SQL

control "teams: centres outside the owner's scopes accepted" t01_60_review_fixes.sql \
  "create_team refuses a centre outside" <<'SQL'
select t_nc.weaken('public.create_team(text,uuid,uuid[])', 'not app_private.manages(v_uid, p_program, c.id)', 'false');
SQL

control "appointments: truncate guard dropped" t01_60_review_fixes.sql \
  "staff_roles cannot be truncated" <<'SQL'
drop trigger staff_roles_no_truncate on public.staff_roles;
drop trigger management_scopes_no_truncate on public.management_scopes;
drop trigger supervisor_designations_no_truncate on public.supervisor_designations;
SQL

control "recovery grants: cap counts pending only again" t01_60_review_fixes.sql \
  "a claimed grant still counts against the cap" <<'SQL'
select t_nc.weaken('public.register_recovery_grant(text,timestamptz)', 'where g.user_id = auth.uid()) >= 5', 'where g.user_id = auth.uid() and g.state = ''pending'') >= 5');
SQL

control "importer: finish completes a run whose baseline step is not done" t01_70_importer_fixes.sql \
  "finish refuses a run whose baseline step has not completed" <<'SQL'
select t_nc.weaken('public.finish_identity_import(uuid,text,jsonb)', 'and not r.baseline_done', 'and false');
SQL

control "importer: baseline step creates nothing" t01_70_importer_fixes.sql \
  "usable, unconfirmed and banned accounts all get a profile" <<'SQL'
select t_nc.weaken('public.import_account_baselines(uuid,integer)', 'perform app_private.ensure_account_baseline(v_id, ''import'');', 'null;');
SQL

control "importer: baseline step skips unconfirmed and banned accounts" t01_70_importer_fixes.sql \
  "usable, unconfirmed and banned accounts all get a profile" <<'SQL'
select t_nc.weaken('public.import_account_baselines(uuid,integer)', 'perform app_private.ensure_account_baseline(v_id, ''import'');', 'if app_private.account_confirmed(v_id) then perform app_private.ensure_account_baseline(v_id, ''import''); end if;');
SQL

control "importer: the conflict reason depends on the run again (replay flips)" t01_70_importer_fixes.sql \
  "replay: the same row gets the same status and the same reason" <<'SQL'
select t_nc.weaken('public.import_staff_link(uuid,text,text,text,text,text,uuid,timestamptz)', 'if v_reason in (''subject_conflict'', ''staff_conflict'', ''duplicate_input'') then', 'if false then');
SQL

control "importer: begin ignores an open run" t01_70_importer_fixes.sql \
  "another import run is still open" <<'SQL'
select t_nc.weaken('public.begin_identity_import(text)', 'if v_run.input_digest = p_input_digest then', 'if false then');
SQL

printf '%d controls, %d failed\n' "$count" "$failed"
[ "$failed" -eq 0 ]
