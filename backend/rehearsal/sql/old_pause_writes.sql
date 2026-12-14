-- PAUSE WRITES on the SYNTHETIC OLD database (identity rehearsal M5-8). Never applied anywhere
-- else. A statement-level trigger on every ordinary table in schema public refuses INSERT, UPDATE,
-- DELETE and TRUNCATE for every role (SECURITY DEFINER functions included, which a plain REVOKE
-- would not stop). Reads are untouched. Nothing in the legacy files is edited; switch back with
-- old_switch_back.sql, which removes exactly what this file adds.
-- Limits: the table owner or a superuser can still disable triggers, and a superuser session with
-- session_replication_role = replica skips them. They are not the API roles' tools.
\set ON_ERROR_STOP on
begin;
create schema rehearsal_pause;
create function rehearsal_pause.refuse() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'legacy database is paused for cutover: writes are refused' using errcode = '55000';
end
$$;
do $pause$
declare
  t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') order by c.relname
  loop
    execute format('create trigger rehearsal_pause_writes before insert or update or delete or truncate on public.%I for each statement execute function rehearsal_pause.refuse()', t.relname);
  end loop;
end
$pause$;
commit;
