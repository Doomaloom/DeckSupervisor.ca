-- t00 support (M5-1): helpers shared by every schema test, created once in the scratch database
-- in the schema t_support (never in public or app_private). Later blocks use the same helpers.
-- Personas: t_support.as_user(uuid) / as_anon() / as_service() / as_owner() switch role and
-- request.jwt.claims for the rest of the current transaction (SET LOCAL semantics).
-- Assertions raise on failure and emit "NOTICE: PASS: <label>" on success.
-- Fixed synthetic identities: account n has id 00000000-0000-0000-0001-<n padded to 12>,
-- email user<nn>@example.test; centres Cedar and Maple; programs swimming (5001) and camps (5002).
\set ON_ERROR_STOP on

create schema t_support;
-- Only test helpers need to be callable across role switches.
alter default privileges in schema t_support grant execute on functions to public;
grant usage on schema t_support to public;

-- Named ids made by t_support.world(); rolled back with the test transaction.
create table t_support.ids (k text primary key, v uuid not null);
grant select, insert on t_support.ids to public;

create function t_support.uid(n integer) returns uuid language sql immutable as
$$ select ('00000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid $$;

create function t_support.id(p_key text) returns uuid language sql stable as
$$ select v from t_support.ids where k = p_key $$;

create function t_support.mk_user(n integer, p_confirmed boolean default true, p_meta jsonb default '{}'::jsonb)
returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (t_support.uid(n), 'user' || lpad(n::text, 2, '0') || '@example.test',
          case when p_confirmed then now() end, p_meta, now());
  return t_support.uid(n);
end $$;

create function t_support.as_owner() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;

create function t_support.as_user(p_account uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_account, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

create function t_support.as_anon() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
end $$;

create function t_support.as_service() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  execute 'set local role service_role';
end $$;

create function t_support.check(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is not true then
    raise exception 'FAIL: %', p_label;
  end if;
  raise notice 'PASS: %', p_label;
end $$;

create function t_support.eq(p_actual anyelement, p_expected anyelement, p_label text) returns void
language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (got %, want %)', p_label, p_actual, p_expected;
  end if;
  raise notice 'PASS: %', p_label;
end $$;

-- Statement must raise; p_sqlstate 'any' accepts every error. p_fragment, when given, must occur
-- in the error message (case-insensitive): guard-specific cases use it so that another 42501
-- (a missing grant, an RLS refusal) cannot satisfy them.
create function t_support.denies(p_sql text, p_sqlstate text, p_label text, p_fragment text default null)
returns void
language plpgsql as $$
declare
  v_state text;
  v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if p_sqlstate <> 'any' and v_state <> p_sqlstate then
      raise exception 'FAIL: % (raised % "%", wanted %)', p_label, v_state, v_msg, p_sqlstate;
    end if;
    if p_fragment is not null and position(lower(p_fragment) in lower(v_msg)) = 0 then
      raise exception 'FAIL: % (raised % "%", wanted a message containing "%")', p_label, v_state, v_msg, p_fragment;
    end if;
    raise notice 'PASS: % [%]', p_label, v_state;
    return;
  end;
  raise exception 'FAIL: % (the statement succeeded)', p_label;
end $$;

create function t_support.succeeds(p_sql text, p_label text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise notice 'PASS: %', p_label;
exception when others then
  raise exception 'FAIL: % (raised %)', p_label, sqlerrm;
end $$;

create function t_support.count_of(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from (' || p_sql || ') q' into n;
  return n;
end $$;

-- Rows changed by a DML statement (RLS filters silently, so tests count).
create function t_support.changed(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;

-- A baseline world built through the real interface: the first admin is provisioned by the owner;
-- then, as that admin, staff are created and linked and programmers appointed with scopes.
--   1 admin, 2 programmer (Cedar, swimming), 3 programmer (Maple, swimming),
--   4 and 7 part-time staff accounts (eligible supervisors), 5 plain instructor (no staff),
--   6 unconfirmed account, 8 full-time staff account without an appointment.
create function t_support.world() returns void language plpgsql as $$
declare
  i integer;
  v_cedar uuid;
  v_maple uuid;
  v_sw constant uuid := '00000000-0000-0000-0000-000000005001';
  v_staff uuid;
  v_role uuid;
begin
  for i in 1..8 loop
    perform t_support.mk_user(i, i <> 6);
  end loop;
  insert into public.centres (name) values ('Cedar') returning id into v_cedar;
  insert into public.centres (name) values ('Maple') returning id into v_maple;
  insert into t_support.ids values ('cedar', v_cedar), ('maple', v_maple), ('swimming', v_sw);
  perform public.provision_central_admin(t_support.uid(1), now() + interval '1 day', 'synthetic');

  perform t_support.as_user(t_support.uid(1));
  for i in 2..8 loop
    continue when i in (5, 6);
    v_staff := public.admin_upsert_staff('S-' || lpad(i::text, 3, '0'), 'Staff ' || i,
                 case when i in (4, 7) then 'part_time' else 'full_time' end);
    insert into t_support.ids values ('staff' || i, v_staff);
    insert into t_support.ids values ('link' || i, public.admin_link_staff_account(v_staff, t_support.uid(i)));
  end loop;
  v_role := public.appoint_programmer(t_support.id('staff2'), v_sw);
  insert into t_support.ids values ('prog2', v_role);
  insert into t_support.ids values ('scope2', public.add_management_scope(v_role, v_cedar, null));
  v_role := public.appoint_programmer(t_support.id('staff3'), v_sw);
  insert into t_support.ids values ('prog3', v_role);
  insert into t_support.ids values ('scope3', public.add_management_scope(v_role, v_maple, null));
  perform t_support.as_owner();
end $$;

-- ---- generic catalog audit (written over the whole schema; later blocks are subject to it) ----
-- Each function returns one row per problem; an empty result means clean.

create function t_support.audit_rls() returns table (problem text) language sql stable as $$
  select 'RLS not enabled and forced: ' || n.nspname || '.' || c.relname
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'p')
    and not (c.relrowsecurity and c.relforcerowsecurity)
$$;

create function t_support.audit_policies() returns table (problem text) language sql stable as $$
  select 'always-true write policy: ' || schemaname || '.' || tablename || ' ' || policyname
  from pg_policies
  where schemaname in ('public', 'app_private') and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    and (regexp_replace(coalesce(qual, ''), '[() ]', '', 'g') = 'true'
      or regexp_replace(coalesce(with_check, ''), '[() ]', '', 'g') = 'true')
  union all
  select 'policy open to public/anon: ' || schemaname || '.' || tablename || ' ' || policyname
  from pg_policies
  where schemaname in ('public', 'app_private') and (roles && array['public', 'anon']::name[])
$$;

create function t_support.audit_definers() returns table (problem text) language sql stable as $$
  select 'security definer without pinned search_path: ' || n.nspname || '.' || p.proname
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app_private') and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
$$;

create function t_support.audit_function_exposure() returns table (problem text) language sql stable as $$
  select 'executable by PUBLIC: ' || n.nspname || '.' || p.oid::regprocedure::text
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app_private')
    and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                where a.grantee = 0 and a.privilege_type = 'EXECUTE')
  union all
  select 'executable by anon: ' || n.nspname || '.' || p.oid::regprocedure::text
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app_private') and has_function_privilege('anon', p.oid, 'execute')
$$;

create function t_support.audit_table_grants() returns table (problem text) language sql stable as $$
  select 'privilege for ' || coalesce(nullif(a.grantee::regrole::text, '-'), 'PUBLIC') || ' on '
         || n.nspname || '.' || c.relname || ': ' || a.privilege_type
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
  where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and a.grantee <> c.relowner
    and (a.grantee = 0 or a.grantee = 'anon'::regrole::oid
         or a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER') or a.is_grantable)
  union all
  select 'column privilege for anon/PUBLIC on ' || n.nspname || '.' || c.relname || '.' || att.attname
  from pg_attribute att join pg_class c on c.oid = att.attrelid join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(att.attacl) a
  where n.nspname in ('public', 'app_private') and att.attacl is not null
    and (a.grantee = 0 or a.grantee = 'anon'::regrole::oid)
  union all
  select 'schema privilege: ' || r || ' ' || s || ' ' || p
  from (values ('anon', 'app_private', 'USAGE'), ('authenticated', 'app_private', 'CREATE'),
               ('anon', 'app_private', 'CREATE'), ('authenticated', 'public', 'CREATE'),
               ('anon', 'public', 'CREATE'), ('service_role', 'public', 'CREATE'),
               ('service_role', 'app_private', 'CREATE')) v(r, s, p)
  where has_schema_privilege(r, s, p)
  union all
  select 'PUBLIC has CREATE on schema public'
  where exists (select 1 from pg_namespace n cross join lateral aclexplode(n.nspacl) a
                where n.nspname = 'public' and a.grantee = 0 and a.privilege_type = 'CREATE')
$$;

-- A table-level grant to authenticated needs a policy for that command, else it is dead or a
-- sign that a policy was forgotten.
create function t_support.audit_grant_policy_pairs() returns table (problem text) language sql stable as $$
  select 'authenticated may ' || cmd.c || ' ' || c.relname || ' but no policy applies'
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join (values ('select'), ('insert'), ('update'), ('delete')) cmd(c)
  where n.nspname = 'public' and c.relkind in ('r', 'p')
    and has_any_column_privilege('authenticated', c.oid, case cmd.c when 'select' then 'select'
          when 'insert' then 'insert' when 'update' then 'update' else 'select' end)
    and (cmd.c <> 'delete' or has_table_privilege('authenticated', c.oid, 'delete'))
    and (cmd.c <> 'select' or has_any_column_privilege('authenticated', c.oid, 'select'))
    and not exists (select 1 from pg_policies p
                    where p.schemaname = n.nspname and p.tablename = c.relname
                      and (p.cmd = upper(cmd.c) or p.cmd = 'ALL')
                      and (p.roles && array['authenticated', 'public']::name[]))
$$;

create function t_support.audit_clock() returns table (problem text) language sql stable as $$
  select 'clock offset is not zero: ' || offset_seconds from app_private.clock_offset where offset_seconds <> 0
$$;
