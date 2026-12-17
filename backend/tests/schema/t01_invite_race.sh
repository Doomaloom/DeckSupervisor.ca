#!/usr/bin/env bash
# Run in test-schema.sh's disposable swimtest_conc database after the relink race.
set -euo pipefail
root=$1
port=$2
query() {
  psql -X -q -h "$root" -p "$port" -U postgres -d swimtest_conc -v ON_ERROR_STOP=1 "$@"
}

query <<'SQL'
begin;
insert into public.centres (name) values ('Crew Pool') returning id as centre_id \gset
select t_support.as_user(t_support.uid(1));
select public.admin_upsert_staff('C-2', 'Team Owner', 'full_time') as sid \gset
select public.admin_link_staff_account(:'sid', t_support.uid(3));
select public.appoint_programmer(:'sid', '00000000-0000-0000-0000-000000005001') as role_id \gset
select public.add_management_scope(:'role_id', :'centre_id', null);
select t_support.as_user(t_support.uid(3));
insert into t_support.ids values ('team', public.create_team('Crew', '00000000-0000-0000-0000-000000005001', array[]::uuid[]));
insert into t_support.ids values ('invite', public.create_team_invite(t_support.id('team'), t_support.uid(2)));
commit;
SQL

# Release the acceptance only once the retry is waiting on this transaction.
cd "$root"
query <<'SQL' &
begin;
select t_support.as_user(t_support.uid(2));
select public.accept_team_invite(t_support.id('invite'));
select t_support.as_owner();
\! touch invite-ready
do $$
begin
  for i in 1..500 loop
    if exists (select from pg_stat_activity where application_name = 'invite_retry'
               and pg_backend_pid() = any(pg_blocking_pids(pid))) then
      return;
    end if;
    perform pg_stat_clear_snapshot();
    perform pg_sleep(0.02);
  end loop;
  raise exception 'retry did not block on acceptance';
end $$;
commit;
SQL
accept_pid=$!
for ((i=0; i<500; i++)); do
  [ ! -f invite-ready ] || break
  sleep 0.02
done
[ -f invite-ready ] || { echo 'acceptance did not start'; exit 1; }
query <<'SQL'
set application_name = 'invite_retry';
begin;
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.create_team_invite(t_support.id('team'), t_support.uid(2))$$,
  '55000', 'owner retry refuses existing member', 'already a member');
commit;
SQL
wait "$accept_pid"
query <<'SQL'
select t_support.eq((select count(*) from public.team_members where team_id = t_support.id('team')
  and account_id = t_support.uid(2)), 1::bigint, 'one membership');
select t_support.eq((select status::text from public.team_invites where id = t_support.id('invite')), 'accepted', 'invite stays accepted');
select t_support.eq((select count(*) from public.team_invites where status = 'pending'), 0::bigint, 'no pending invite');
SQL
