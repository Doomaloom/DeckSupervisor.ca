-- SWITCH BACK on the SYNTHETIC OLD database: remove the pause triggers and their function. The
-- legacy database is then exactly as it was before the pause. Whatever was created in the NEW
-- system meanwhile stays there; nothing is carried back.
\set ON_ERROR_STOP on
begin;
do $back$
declare
  t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') order by c.relname
  loop
    execute format('drop trigger if exists rehearsal_pause_writes on public.%I', t.relname);
  end loop;
end
$back$;
drop schema if exists rehearsal_pause cascade;
commit;
