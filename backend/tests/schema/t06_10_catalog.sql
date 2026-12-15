-- t06_10 catalog of the short-lived data block (M5-6): tables, RLS, grants, custodian roles
-- (separation of keys and ciphertext tested with real roles), function grants, triggers, the
-- 15 minute constraint, size bounds, append-only events.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/shortlived_world.sql
select t_sl.freeze(true);   -- clock_now() = clock(): boundary assertions cannot drift while the test runs
select t_sched.world();

select t_support.eq((select string_agg(relname, ',' order by relname) from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'r'
    and relname in ('workspace_keys','handoffs','handoff_classes','handoff_keys','handoff_content','handoff_events')),
  'handoff_classes,handoff_content,handoff_events,handoff_keys,handoffs,workspace_keys', 't06_catalog the six tables exist');
select t_support.eq((select count(*) from pg_class where relnamespace = 'public'::regnamespace
  and relname in ('workspace_keys','handoffs','handoff_classes','handoff_keys','handoff_content','handoff_events')
  and relrowsecurity and relforcerowsecurity), 6::bigint, 't06_catalog RLS enabled and forced on all six');
select t_support.eq((select string_agg(relname || ':' || pg_get_userbyid(relowner), ',' order by relname) from pg_class
  where relnamespace = 'public'::regnamespace and relname in ('workspace_keys','handoff_keys','handoff_content')),
  'handoff_content:app_blob_custodian,handoff_keys:app_key_custodian,workspace_keys:app_key_custodian', 't06_catalog keys are owned by the key custodian, ciphertext by the blob custodian');
select t_support.check((select not rolcanlogin and not rolbypassrls and not rolsuper and not rolinherit from pg_roles where rolname = 'app_key_custodian')
  and (select not rolcanlogin and not rolbypassrls and not rolsuper and not rolinherit from pg_roles where rolname = 'app_blob_custodian'),
  't06_catalog both custodian roles are NOLOGIN, NOBYPASSRLS, not superuser');

-- ---- t06_separate: keys and ciphertext are never both readable by one role -----------------------------
select t_support.eq((select string_agg(r || ' ' || t || ' ' ||
    (case when has_table_privilege(r, 'public.' || t, 'select,insert,update,delete') then 'rw' else '' end) ||
    (case when has_any_column_privilege(r, 'public.' || t, 'select') then 'r' else '-' end), E'\n' order by r, t)
  from unnest(array['anon','authenticated','service_role','app_key_custodian','app_blob_custodian']) r
  cross join unnest(array['workspace_keys','handoff_keys','handoff_content']) t),
  'anon handoff_content -
anon handoff_keys -
anon workspace_keys -
app_blob_custodian handoff_content rwr
app_blob_custodian handoff_keys -
app_blob_custodian workspace_keys -
app_key_custodian handoff_content -
app_key_custodian handoff_keys rwr
app_key_custodian workspace_keys rwr
authenticated handoff_content -
authenticated handoff_keys -
authenticated workspace_keys -
service_role handoff_content -
service_role handoff_keys -
service_role workspace_keys -', 't06_separate exact table privileges on the three secret tables for every role');
select t_support.eq((select count(*) from pg_roles r where not r.rolsuper
  and r.rolname !~ '^pg_'
  and has_table_privilege(r.oid, 'public.handoff_content', 'select')
  and has_table_privilege(r.oid, 'public.handoff_keys', 'select')), 0::bigint, 't06_separate no non-superuser role can read both handoff keys and ciphertext');
select t_support.eq((select count(*) from pg_roles r where not r.rolsuper and r.rolname !~ '^pg_'
  and has_table_privilege(r.oid, 'public.handoff_content', 'select')
  and has_table_privilege(r.oid, 'public.workspace_keys', 'select')), 0::bigint, 't06_separate nor workspace keys and ciphertext');
-- real role switches
set local role app_key_custodian;
select t_support.denies($$select count(*) from public.handoff_content$$, '42501', 't06_separate the key custodian cannot read ciphertext', 'permission denied');
select t_support.succeeds($$select count(*) from public.handoff_keys$$, 't06_separate the key custodian reads its own table');
reset role;
set local role app_blob_custodian;
select t_support.denies($$select count(*) from public.handoff_keys$$, '42501', 't06_separate the blob custodian cannot read handoff keys', 'permission denied');
select t_support.denies($$select count(*) from public.workspace_keys$$, '42501', 't06_separate nor workspace keys', 'permission denied');
select t_support.denies($$select count(*) from public.handoffs$$, '42501', 't06_separate nor the handoff rows', 'permission denied');
select t_support.succeeds($$select count(*) from public.handoff_content$$, 't06_separate the blob custodian reads its own table');
reset role;
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select count(*) from public.workspace_keys$$, '42501', 't06_separate authenticated has no privilege on workspace_keys', 'permission denied');
select t_support.denies($$select key_material from public.handoff_keys$$, '42501', 't06_separate nor on handoff_keys', 'permission denied');
select t_support.denies($$select ciphertext from public.handoff_content$$, '42501', 't06_separate nor on handoff_content', 'permission denied');
select t_support.denies($$insert into public.workspace_keys (account_id, kind, work_id, session_id, key_material, original_at, expires_at) values (t_support.uid(5), 'roster', gen_random_uuid()::text, t_support.id('S1'), '\x00', now(), now())$$, '42501', 't06_separate nor insert', 'permission denied');
select t_support.as_service();
select t_support.denies($$select count(*) from public.handoff_keys$$, '42501', 't06_separate service_role has no privilege on handoff_keys', 'permission denied');
select t_support.denies($$select count(*) from public.workspace_keys$$, '42501', 't06_separate nor workspace_keys', 'permission denied');
select t_support.denies($$select count(*) from public.handoff_content$$, '42501', 't06_separate nor handoff_content', 'permission denied');
select t_support.as_anon();
select t_support.denies($$select count(*) from public.handoffs$$, '42501', 't06_separate anon has no privilege on handoffs', 'permission denied');
select t_support.denies($$select public.claim_handoff(repeat('a', 64))$$, '42501', 't06_separate anon cannot execute claim_handoff', 'permission denied');
select t_support.as_owner();
-- no function reads both secret tables: each function body mentions at most one of the two
select t_support.eq((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace)
  and p.prokind = 'f' and p.prosrc ~ 'handoff_content' and p.prosrc ~ 'handoff_keys'), 0::bigint, 't06_separate no function body touches both handoff_keys and handoff_content');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace)
  and p.prokind = 'f' and p.proowner in ('app_key_custodian'::regrole, 'app_blob_custodian'::regrole)), 16::bigint, 't06_separate sixteen custodian helper functions');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace)
  and p.proowner = 'app_key_custodian'::regrole and p.prosrc ~ 'handoff_content'), 0::bigint, 't06_separate key custodian functions never mention ciphertext');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace)
  and p.proowner = 'app_blob_custodian'::regrole and p.prosrc ~ '(handoff_keys|workspace_keys)'), 0::bigint, 't06_separate blob custodian functions never mention keys');

select t_support.check((select p.proowner='app_key_custodian'::regrole from pg_proc p where p.oid='app_private.tablet_key_preview(uuid)'::regprocedure)
 and (select p.proowner='app_blob_custodian'::regrole from pg_proc p where p.oid='app_private.tablet_blob_preview(uuid)'::regprocedure)
 and not has_function_privilege('authenticated','app_private.tablet_key_preview(uuid)','execute')
 and not has_function_privilege('service_role','app_private.tablet_blob_preview(uuid)','execute'),
 't06_separate preview helpers remain isolated by custodian and are not public');

-- ---- grants and policies on the readable tables ---------------------------------------------------------
select t_support.eq((select string_agg(x, ',' order by x) from (
  select c.relname || ' ' || a.privilege_type || ' ' || pg_get_userbyid(a.grantee) as x
  from pg_class c cross join lateral aclexplode(c.relacl) a
  where c.relnamespace = 'public'::regnamespace and c.relname in ('handoffs','handoff_classes','handoff_events','workspace_keys','handoff_keys','handoff_content')
    and a.grantee <> c.relowner) s), 'handoff_classes SELECT authenticated,handoff_events SELECT authenticated', 't06_grants table-level grants: select on two tables, nothing else');
select t_support.eq((select string_agg(att.attname, ',' order by att.attname) from pg_attribute att
  cross join lateral aclexplode(att.attacl) a
  where att.attrelid = 'public.handoffs'::regclass and a.grantee = 'authenticated'::regrole and a.privilege_type = 'SELECT'),
  'claimed_at,content_delivered_at,content_stored_at,created_at,expires_at,field_scope,id,key_issued_at,kind,recipient_account_id,revoke_reason,revoked_at,sender_account_id,session_id',
  't06_grants authenticated reads 14 columns of handoffs: not the reference hash, bases, shift or claimant');
select t_support.eq((select count(*) from pg_policies where schemaname = 'public' and tablename in ('handoffs','handoff_classes','handoff_events','workspace_keys','handoff_keys','handoff_content')),
  6::bigint, 't06_grants six policies (three for authenticated, three for the custodians)');
select t_support.eq((select string_agg(tablename || ':' || roles::text, ',' order by tablename) from pg_policies where schemaname = 'public'
  and tablename in ('workspace_keys','handoff_keys','handoff_content')), 'handoff_content:{app_blob_custodian},handoff_keys:{app_key_custodian},workspace_keys:{app_key_custodian}', 't06_grants custodian policies are for the custodian role only');

-- ---- functions --------------------------------------------------------------------------------------------
select t_support.eq((select string_agg(x, E'\n' order by x) from (
  select p.proname || ' ' || (case when has_function_privilege('authenticated', p.oid, 'execute') then 'a' else '' end)
         || (case when has_function_privilege('service_role', p.oid, 'execute') then 's' else '' end) as x
  from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace) and p.prokind = 'f'
    and p.proname in ('issue_workspace_key','release_workspace_key','revoke_workspace_keys','prepare_handoff','issue_handoff_key',
      'store_handoff_content','claim_handoff','read_handoff_content','cancel_handoff','revoke_invalid_handoffs','purge_short_lived',
      'handoff_standing','work_classes','deny','write_handoff_event','revalidate_handoffs','revalidate_roster_keys','invalidate_handoffs',
      'invalidate_handoffs_auth','clock_now','key_ws_candidates','key_ws_revoke_ids',
      'handoffs_no_revival','short_lived_no_truncate','handoff_events_append_only',
      'key_ws_meta','key_ws_issue','key_ws_release','key_ws_revoke','key_ws_purge','key_hk_issue','key_hk_take','key_hk_delete',
      'blob_store','blob_take','blob_delete','blob_purge')) s),
'blob_delete 
blob_purge 
blob_store 
blob_take 
cancel_handoff a
claim_handoff a
clock_now 
deny 
handoff_events_append_only 
handoff_standing s
handoffs_no_revival 
invalidate_handoffs 
invalidate_handoffs_auth 
issue_handoff_key a
issue_workspace_key a
key_hk_delete 
key_hk_issue 
key_hk_take 
key_ws_candidates 
key_ws_issue 
key_ws_meta 
key_ws_purge 
key_ws_release 
key_ws_revoke 
key_ws_revoke_ids 
prepare_handoff a
purge_short_lived s
read_handoff_content a
release_workspace_key a
revalidate_handoffs 
revalidate_roster_keys 
revoke_invalid_handoffs s
revoke_workspace_keys a
short_lived_no_truncate 
store_handoff_content a
work_classes 
write_handoff_event ', 't06_functions exact EXECUTE grants of the 37 functions of the block');
select t_support.eq((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace)
  and p.prosecdef and p.proname in ('claim_handoff','prepare_handoff','release_workspace_key','purge_short_lived')
  and exists (select 1 from unnest(p.proconfig) c where c = 'search_path=""')), 4::bigint, 't06_functions definer functions pin an empty search_path');
select t_support.eq((select count(*) from pg_trigger where not tgisinternal and tgname = 'handoffs_invalidate'), 10::bigint, 't06_triggers ten invalidation triggers');
select t_support.eq((select count(*) from pg_trigger t where not t.tgisinternal and t.tgname = 'handoffs_invalidate' and t.tgconstraint <> 0
  and t.tgdeferrable and t.tginitdeferred and (t.tgtype & 1) = 1 and t.tgqual is not null), 10::bigint,
  't06_triggers all ten are deferred row constraint triggers with a WHEN clause (no handoff lock until commit, no work when nothing watched changed)');
select t_support.eq((select count(*) from pg_trigger t where t.tgname = 'handoffs_invalidate' and t.tgrelid = 'auth.users'::regclass
  and pg_get_triggerdef(t.oid) ~ 'UPDATE OF banned_until, email_confirmed_at ON auth.users' and pg_get_triggerdef(t.oid) ~ 'invalidate_handoffs_auth'), 1::bigint,
  't06_triggers the auth.users trigger watches only banned_until and email_confirmed_at');
select t_support.eq((select count(*) from pg_trigger t where t.tgname = 'handoffs_invalidate' and t.tgrelid = 'public.classes'::regclass
  and pg_get_triggerdef(t.oid) ~ 'UPDATE OF active, session_instructor_id'), 1::bigint, 't06_triggers a class reassignment to another instructor fires the trigger');
select t_support.eq((select count(*) from pg_trigger t where t.tgname = 'handoffs_invalidate' and t.tgrelid = 'public.session_instructors'::regclass
  and pg_get_triggerdef(t.oid) ~ 'UPDATE OF account_id, active, session_id'), 1::bigint, 't06_triggers moving a roster line to another session fires the trigger');
select t_support.check(pg_get_constraintdef((select c.oid from pg_constraint c where c.conrelid = 'public.handoff_events'::regclass and c.contype = 'c' and c.conname like '%action%')) !~ 'claim_denied',
  't06_events the vocabulary has no never-written claim_denied action');
select t_support.eq((select count(*) from pg_trigger where not tgisinternal and tgname in
  ('handoffs_no_revival','handoffs_no_truncate','handoff_events_append_only','handoff_events_no_truncate')), 4::bigint, 't06_triggers four guard triggers');

-- ---- constraints on the raw tables (as the owner, bypassing the RPCs) -------------------------------------------
select t_sched.at('2040-01-07 10:00');
select t_sl.send('c1', 5, 7, array['cA']);
select t_support.as_owner();
select t_support.denies($$update public.handoffs set expires_at = created_at + interval '16 minutes' where id = t_support.id('h_c1')$$, 'any', 't06_16min an update cannot lengthen a handoff (identity is immutable)');
select t_support.denies($$insert into public.handoffs (ref_hash, sender_account_id, recipient_account_id, session_id, sender_basis_kind, sender_basis_id, recipient_basis_kind, recipient_basis_id, created_at, expires_at)
  values (repeat('b', 64), t_support.uid(5), t_support.uid(7), t_support.id('S1'), 'class_link', gen_random_uuid(), 'class_link', gen_random_uuid(), '2040-01-07 10:00:00-05', '2040-01-07 10:16:00-05')$$,
  '23514', 't06_16min the table constraint refuses an expiry 16 minutes after creation');
select t_support.succeeds($$insert into public.handoffs (ref_hash, sender_account_id, recipient_account_id, session_id, sender_basis_kind, sender_basis_id, recipient_basis_kind, recipient_basis_id, created_at, expires_at)
  values (repeat('c', 64), t_support.uid(5), t_support.uid(7), t_support.id('S1'), 'class_link', gen_random_uuid(), 'class_link', gen_random_uuid(), '2040-01-07 10:00:00-05', '2040-01-07 10:15:00-05')$$,
  't06_16min exactly 15 minutes is accepted by the same constraint');
select t_support.denies($$insert into public.handoffs (ref_hash, sender_account_id, recipient_account_id, session_id, sender_basis_kind, sender_basis_id, recipient_basis_kind, recipient_basis_id, created_at, expires_at, permission_deadline)
  values (repeat('d', 64), t_support.uid(5), t_support.uid(7), t_support.id('S1'), 'class_link', gen_random_uuid(), 'class_link', gen_random_uuid(), '2040-01-07 10:00:00-05', '2040-01-07 10:15:00-05', '2040-01-07 10:10:00-05')$$,
  '23514', 't06_16min a known permission deadline caps the expiry too');
select t_support.denies($$update public.handoffs set claimed_at = expires_at, claimed_by_account_id = recipient_account_id where id = t_support.id('h_c1')$$, '23514', 't06_16min a claim stamped at exactly the expiry is refused by the table');
rollback;
