-- Canonical text of the identity-relevant state of a NEW database (identity rehearsal). No
-- timestamps, no generated ids (staff ids, link ids, run ids, hold ids): two databases that
-- reached the same state print byte-identical text. Run with: psql -X -At -f canon_new.sql
select 'profile|' || id || '|' || email || '|' || coalesce(first_name, '') || '|' || coalesce(last_name, '') from public.profiles order by id;
select 'role|' || account_id || '|' || role_code || '|' || source || '|' || (revoked_at is not null) from public.account_roles order by account_id, role_code;
select 'staff|' || staff_ref || '|' || display_name || '|' || employment_status || '|' || active || '|' || source from public.staff order by staff_ref;
select 'link|' || s.staff_ref || '|' || l.provider || '|' || l.subject || '|' || l.account_id || '|' || l.verified_at || '|' || l.verified_via || '|' || (l.retired_at is not null)
  from public.staff_identity_links l join public.staff s on s.id = l.staff_id order by s.staff_ref, l.subject;
select 'hold|' || staff_ref || '|' || provider || '|' || subject || '|' || coalesce(account_id::text, '') || '|' || reason || '|' || (resolved_at is not null)
  from public.staff_identity_link_holds order by staff_ref, subject, reason;
select 'audit|' || action || '|' || subject_kind || '|' || outcome || '|' || scope::text || '|' || (actor_account_id is null) || '|' || count(*)
  from public.audit_events group by action, subject_kind, outcome, scope, (actor_account_id is null) order by 1;
select 'rows|' || table_schema || '.' || table_name || '|' ||
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables
  where table_type = 'BASE TABLE' and table_schema in ('public', 'app_private')
    and table_name not in ('identity_import_runs', 'schema_migrations')
  order by table_schema, table_name;
