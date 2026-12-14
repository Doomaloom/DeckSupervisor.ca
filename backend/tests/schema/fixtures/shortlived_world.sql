-- fixtures/shortlived_world.sql (M5-6): helpers on top of fixtures/schedule_world.sql for the
-- short-lived data tests. Included (\ir) after schedule_world.sql inside the transaction of each
-- t06 test file, so everything is rolled back with it. Helpers live in schema t_sl.
--   t_sl.send(key, sender n, recipient n, class keys)   prepares, issues the key and stores content as
--   the sender; saves the handoff id under t_support.ids key 'h_<key>' and the reference in t_sl.refs.
--   t_sl.ref(key)  the reference text of a saved handoff.
-- Who can hand off what (world of schedule_world): Casey (7) runs S1 and holds classes A, B, C by
-- the supervisor path; Jo (5) holds A and B, Dana (10) holds C; Kim (15) holds X of S3; Sam (9) holds
-- nothing until coverage is accepted.
\set ON_ERROR_STOP on

create schema t_sl;
-- Only test helpers need to be callable across role switches.
alter default privileges in schema t_sl grant execute on functions to public;
grant usage on schema t_sl to public;
create table t_sl.refs (k text primary key, ref text not null);
grant select, insert on t_sl.refs to public;

create function t_sl.ref(p_key text) returns text language sql stable security definer set search_path = pg_catalog as
$$ select ref from t_sl.refs where k = p_key $$;

create function t_sl.send(p_key text, p_sender integer, p_recipient integer, p_classes text[], p_content bytea default '\x0102030405'::bytea)
returns void language plpgsql as $$
declare v_h uuid; v_ref text; v_session uuid;
begin
  perform t_support.as_owner();
  select c.session_id into v_session from public.classes c where c.id = t_support.id(p_classes[1]);
  perform t_support.as_user(t_support.uid(p_sender));
  select h.handoff_id, h.ref into v_h, v_ref from public.prepare_handoff(v_session,
    (select array_agg(t_support.id(x)) from unnest(p_classes) x), t_support.uid(p_recipient)) h;
  perform public.issue_handoff_key(v_h);
  perform public.store_handoff_content(v_h, p_content);
  insert into t_support.ids values ('h_' || p_key, v_h);
  insert into t_sl.refs values (p_key, v_ref);
end $$;

-- Rows of a table as the owner, for assertions (definer so any persona may ask).
create function t_sl.n(p_sql text) returns bigint language plpgsql security definer set search_path = pg_catalog as $$
declare v bigint; begin execute 'select count(*) from (' || p_sql || ') q' into v; return v; end $$;

-- Moves app_private.clock() forward by whole seconds from wherever it is now. Because the offset is
-- whole seconds, a handoff prepared at clock c expires at c + 15 min and clock = expires_at is
-- reached by advance(900) exactly.
create function t_sl.advance(p_seconds bigint) returns void language plpgsql security definer set search_path = pg_catalog as $$
begin update app_private.clock_offset set offset_seconds = offset_seconds + p_seconds; end $$;

-- Freezes (or releases) app_private.clock_now(): while frozen it returns clock(), a fixed instant for the
-- whole transaction, so boundary assertions in a long test do not drift with the seconds the test has
-- run. Every t06 SQL test calls t_sl.freeze(true); the real-session concurrency checks never do.
create function t_sl.freeze(p_on boolean) returns void language plpgsql security definer set search_path = pg_catalog as $$
begin update app_private.clock_freeze set frozen = p_on where id = 1; end $$;
