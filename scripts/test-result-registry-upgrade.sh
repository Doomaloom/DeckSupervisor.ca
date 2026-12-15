#!/usr/bin/env bash
# Local synthetic 0909 -> 0910 migration regression. No network or hosted services.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
root=$(mktemp -d /tmp/cob-registry-upgrade.XXXXXX)
port=55447
started=0
cleanup() { if (( started )); then pg_ctl -D "$root/data" -m immediate -w stop >/dev/null 2>&1 || true; fi; rm -rf "$root"; }
trap cleanup EXIT
initdb -D "$root/data" -U postgres --auth=trust --no-locale --encoding=UTF8 >"$root/initdb.log" 2>&1
pg_ctl -D "$root/data" -l "$root/pg.log" -o "-k $root -p $port -c listen_addresses=''" -w start >/dev/null
started=1
psqlcmd=(psql -X -q -h "$root" -p "$port" -U postgres -d postgres -v ON_ERROR_STOP=1)
"${psqlcmd[@]}" -c 'create database swimtest_registry_upgrade'
psqlcmd=(psql -X -q -h "$root" -p "$port" -U postgres -d swimtest_registry_upgrade -v ON_ERROR_STOP=1)
bash "$repo/scripts/db-build.sh" --host "$root" --port "$port" --user postgres --dbname swimtest_registry_upgrade --with-auth-stub --to 0909 >/dev/null
"${psqlcmd[@]}" -f "$repo/backend/tests/schema/t00_support.sql" >/dev/null
cat >"$root/setup.sql" <<SQL
begin;
\\ir $repo/backend/tests/schema/fixtures/schedule_world.sql
\\ir $repo/backend/tests/schema/fixtures/results_world.sql
select t_sched.world();
select t_res.act('postgres');
insert into public.enrolments(id,session_id,class_id,created_by_account_id) values(t_res.enr(1),t_res.sid(),t_res.cls(1),t_res.acct('2'));
insert into public.enrolment_aliases values(t_res.sid(),t_res.cls(1),t_res.enr(1),repeat('a',64));
select t_res.act('2');
select public.replace_result_roster(t_res.cls(1),0,array[t_res.enr(1)]);
select public.prepare_result_registry(t_res.sid());
select t_res.act('postgres');
insert into public.result_aliases values(t_res.sid(),t_res.enr(1),repeat('b',64));
do \$\$begin if (select count(*) from public.result_aliases where session_id=t_res.sid())<>2 then raise exception 'precondition: both aliases required'; end if; end\$\$;
commit;
SQL
"${psqlcmd[@]}" -f "$root/setup.sql" >/dev/null
bash "$repo/scripts/db-build.sh" --host "$root" --port "$port" --user postgres --dbname swimtest_registry_upgrade >/dev/null
cat >"$root/verify.sql" <<'SQL'
begin;
do $$begin
 if exists(select 1 from public.result_aliases where session_id=t_res.sid() and match_key=repeat('a',64)) then raise exception 'copied HMAC survived upgrade'; end if;
 if not exists(select 1 from public.result_aliases where session_id=t_res.sid() and match_key=repeat('b',64)) then raise exception 'unrelated legacy alias removed'; end if;
 if not exists(select 1 from public.enrolment_aliases where session_id=t_res.sid() and match_key=repeat('a',64)) then raise exception 'source alias changed'; end if;
end$$;
select t_res.act('7');
select public.prepare_result_registry(t_res.sid());
select t_support.check(position(repeat('a',64) in public.result_registry(t_res.sid())::text)=0 and position(repeat('b',64) in public.result_registry(t_res.sid())::text)=0 and position('matchKey' in public.result_registry(t_res.sid())::text)=0,'no matching values exposed');
select t_res.act('postgres');
do $$begin if exists(select 1 from public.result_aliases where session_id=t_res.sid() and match_key=repeat('a',64)) then raise exception 'preparation recopied HMAC'; end if; end$$;
commit;
SQL
"${psqlcmd[@]}" -f "$root/verify.sql" >/dev/null
printf '%s\n' 'PASS: 0909 -> 0910 removes copied aliases, preserves unrelated data, and keeps registry responses free of matching values'
