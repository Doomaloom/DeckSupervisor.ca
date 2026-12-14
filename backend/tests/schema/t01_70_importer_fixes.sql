-- t01_70 importer fixes (M5-1, third round): the three defects the identity-only rehearsal found.
-- Baseline for accounts the import does not link; run-independent hold reasons on replay; stale runs.
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();

-- ---- 1. baseline gap (t01_baseline_unlinked_accounts) ------------------------------------------------------------
-- Accounts that existed in Auth before the schema: inserted with the sign-up trigger off.
set local session_replication_role = replica;
select t_support.mk_user(40);                                   -- confirmed, usable
select t_support.mk_user(41, false);                            -- unconfirmed
select t_support.mk_user(42);                                   -- banned
update auth.users set banned_until = now() + interval '30 days' where id = t_support.uid(42);
set local session_replication_role = origin;
select t_support.eq((select count(*) from public.profiles where id in (t_support.uid(40), t_support.uid(41), t_support.uid(42))), 0::bigint,
  't01_baseline_unlinked_accounts the pre-existing accounts start without profile or role (no trigger fired)');
select t_support.as_service();
select public.begin_identity_import(repeat('c', 64)) as r1 \gset
select t_support.denies($$select public.finish_identity_import((select id from public.identity_import_runs where status = 'running'), 'complete', '{}')$$, 'any',
  't01_baseline_unlinked_accounts this check runs as service_role and cannot read the table');
select t_support.denies(format('select public.finish_identity_import(%L::uuid, ''complete'', ''{}'')', :'r1'), '55000',
  't01_baseline_unlinked_accounts finish refuses a run whose baseline step has not completed', 'baseline');
select t_support.eq((public.import_account_baselines(:'r1'::uuid, 4) ->> 'done')::boolean, false, 't01_baseline_unlinked_accounts a full batch is not the end');
select t_support.eq((public.import_account_baselines(:'r1'::uuid, 4) ->> 'done')::boolean, false, 't01_baseline_unlinked_accounts the second full batch is not the end either');
select t_support.eq((public.import_account_baselines(:'r1'::uuid, 4) ->> 'done')::boolean, true, 't01_baseline_unlinked_accounts the short batch ends the step (resumed by cursor)');
select t_support.eq((public.import_account_baselines(:'r1'::uuid, 4) -> 'profiles_created')::int, 0, 't01_baseline_unlinked_accounts calling again creates nothing');
select public.finish_identity_import(:'r1'::uuid, 'complete', '{"applied": 0}');
select t_support.as_owner();
select t_support.eq((select count(*) from public.profiles where id in (t_support.uid(40), t_support.uid(41), t_support.uid(42))), 3::bigint,
  't01_baseline_unlinked_accounts usable, unconfirmed and banned accounts all get a profile');
select t_support.eq((select string_agg(distinct role_code || '/' || source, ',') from public.account_roles
  where account_id in (t_support.uid(40), t_support.uid(41), t_support.uid(42))), 'instructor/import',
  't01_baseline_unlinked_accounts each has the Instructor role and nothing else');
select t_support.eq((select count(*) from public.account_roles where account_id in (t_support.uid(40), t_support.uid(41), t_support.uid(42))), 3::bigint,
  't01_baseline_unlinked_accounts exactly one role row per account');
select t_support.eq((select count(*) from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)
  or not exists (select 1 from public.account_roles r where r.account_id = u.id and r.role_code = 'instructor')), 0::bigint,
  't01_baseline_unlinked_accounts every account in Auth has a profile and an Instructor role after the step');
select t_support.eq((select count(*) from public.audit_events where action = 'account_baselines_applied'), 1::bigint,
  't01_baseline_unlinked_accounts the batch that created rows is audited, the others are not');
select t_support.check(not exists (select 1 from public.audit_events where action = 'account_baselines_applied' and (scope <> '{}'::jsonb or actor_account_id is not null))
  and (select to_jsonb(e)::text from public.audit_events e where action = 'account_baselines_applied') !~* 'example\.test',
  't01_baseline_unlinked_accounts the audit row holds the run id only');
select t_support.check(not app_private.account_usable(t_support.uid(42)) and not app_private.account_confirmed(t_support.uid(41))
  and app_private.has_staff_role(t_support.uid(42), 'programmer', t_support.id('swimming')) is null,
  't01_baseline_unlinked_accounts the baseline row does not make a banned or unconfirmed account usable');
-- sign-up parity: a new account gets the same profile and role shape (source differs by design)
select t_support.mk_user(43);
select t_support.eq((select string_agg(role_code, ',') from public.account_roles where account_id = t_support.uid(43)), 'instructor', 't01_baseline_unlinked_accounts sign-up gives the same single Instructor role');
-- unbanning later needs no import
update auth.users set banned_until = null where id = t_support.uid(42);
select t_support.as_user(t_support.uid(42));
select t_support.eq((select r ->> 'role' from jsonb_array_elements(public.my_capabilities() -> 'roles') r), 'instructor', 't01_baseline_unlinked_accounts after unbanning the account is an Instructor without a new import');
-- a replay run creates nothing and audits nothing
select t_support.as_service();
select public.begin_identity_import(repeat('c', 64)) as r2 \gset
select t_support.eq((public.import_account_baselines(:'r2'::uuid) ->> 'profiles_created')::int, 0, 't01_baseline_replay a replay run creates no profile');
select public.finish_identity_import(:'r2'::uuid, 'complete', '{}');
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'account_baselines_applied'), 1::bigint, 't01_baseline_replay and writes no audit row');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.import_account_baselines(gen_random_uuid())$$, '42501', 't01_baseline_unlinked_accounts authenticated cannot call the baseline step', 'permission denied');
select t_support.as_anon();
select t_support.denies($$select public.import_account_baselines(gen_random_uuid())$$, '42501', 't01_baseline_unlinked_accounts anon cannot call it', 'permission denied');
select t_support.as_service();
select t_support.denies($$select public.import_account_baselines(gen_random_uuid())$$, '55000', 't01_baseline_unlinked_accounts an unknown or closed run is refused', 'not found or not running');

-- ---- 2. replays are idempotent (t01_import_replay_stable_reason) -------------------------------------------------
select t_support.as_owner();
select t_support.mk_user(50);
select t_support.as_service();
select public.begin_identity_import(repeat('d', 64)) as d1 \gset
select t_support.eq(public.import_staff_link(:'d1'::uuid, 'S-021', 'Dup One', 'part_time', 'supabase_auth', t_support.uid(50)::text, t_support.uid(50), now()), 'applied',
  't01_import_replay_stable_reason first row of the duplicate pair applies');
select t_support.eq(public.import_staff_link(:'d1'::uuid, 'S-022', 'Dup Two', 'part_time', 'supabase_auth', t_support.uid(50)::text, t_support.uid(50), now()), 'held:duplicate_input',
  't01_import_replay_stable_reason the second row of the same file is a duplicate input');
select public.import_account_baselines(:'d1'::uuid);
select public.finish_identity_import(:'d1'::uuid, 'complete', '{}');
select t_support.as_owner();
select t_support.eq((select count(*) from public.staff_identity_link_holds where staff_ref = 'S-022' and resolved_at is null), 1::bigint, 't01_import_replay_stable_reason one open hold after the first run');
select t_support.eq((select count(*) from public.audit_events where action = 'staff_link_held'), 1::bigint, 't01_import_replay_stable_reason one hold audit row after the first run');
select t_support.as_service();
select public.begin_identity_import(repeat('d', 64)) as d2 \gset
select t_support.eq(public.import_staff_link(:'d2'::uuid, 'S-021', 'Dup One', 'part_time', 'supabase_auth', t_support.uid(50)::text, t_support.uid(50), now()), 'unchanged',
  't01_import_replay_stable_reason replay: the first row is unchanged');
select t_support.eq(public.import_staff_link(:'d2'::uuid, 'S-022', 'Dup Two', 'part_time', 'supabase_auth', t_support.uid(50)::text, t_support.uid(50), now()), 'held:duplicate_input',
  't01_import_replay_stable_reason replay: the same row gets the same status and the same reason');
select public.import_account_baselines(:'d2'::uuid);
select public.finish_identity_import(:'d2'::uuid, 'complete', '{}');
select public.begin_identity_import(repeat('d', 64)) as d3 \gset
select t_support.eq(public.import_staff_link(:'d3'::uuid, 'S-022', 'Dup Two', 'part_time', 'supabase_auth', t_support.uid(50)::text, t_support.uid(50), now()), 'held:duplicate_input',
  't01_import_replay_stable_reason a second replay agrees');
select public.import_account_baselines(:'d3'::uuid);
select public.finish_identity_import(:'d3'::uuid, 'complete', '{}');
select t_support.as_owner();
select t_support.eq((select count(*) from public.staff_identity_link_holds where staff_ref = 'S-022'), 1::bigint, 't01_import_replay_stable_reason replays add no hold');
select t_support.eq((select count(*) from public.audit_events where action = 'staff_link_held'), 1::bigint, 't01_import_replay_stable_reason replays add no audit row');
-- a resolved hold may be raised again (the dedupe looks at open holds only)
select t_support.as_user(t_support.uid(1));
select public.resolve_identity_hold((select id from public.staff_identity_link_holds where staff_ref = 'S-022'));
select t_support.as_service();
select public.begin_identity_import(repeat('d', 64)) as d4 \gset
select t_support.eq(public.import_staff_link(:'d4'::uuid, 'S-022', 'Dup Two', 'part_time', 'supabase_auth', t_support.uid(50)::text, t_support.uid(50), now()), 'held:subject_conflict',
  't01_import_replay_stable_reason once the hold is resolved the row is judged afresh');
select public.abandon_identity_import(:'d4'::uuid);

-- ---- 3. stale runs (t01_import_run_resume_abandon) ---------------------------------------------------------------
select public.begin_identity_import(repeat('e', 64)) as e1 \gset
select t_support.eq(public.begin_identity_import(repeat('e', 64)), :'e1'::uuid, 't01_import_run_resume_abandon the same digest resumes the open run');
select t_support.denies($$select public.begin_identity_import(repeat('f', 64))$$, '55000', 't01_import_run_resume_abandon another digest is refused while a run is open', 'still open');
select t_support.eq(public.import_staff_link(:'e1'::uuid, 'S-031', 'Stale One', 'part_time', 'supabase_auth', t_support.uid(31)::text, null, now()), 'held:account_missing',
  't01_import_run_resume_abandon the open run accepts rows');
select t_support.as_owner();
select t_support.eq((select count(*) from public.identity_import_runs where status = 'running'), 1::bigint, 't01_import_run_resume_abandon one open run');
select t_support.as_service();
select t_support.eq(public.abandon_identity_import(), :'e1'::uuid, 't01_import_run_resume_abandon abandon without an id closes the open run');
select t_support.eq(public.abandon_identity_import(), null::uuid, 't01_import_run_resume_abandon nothing open: null');
select t_support.denies($$select public.abandon_identity_import(gen_random_uuid())$$, 'P0002', 't01_import_run_resume_abandon an unknown run id is refused');
select t_support.denies(format('select public.import_staff_link(%L::uuid, ''S-032'', ''x'', ''part_time'', ''supabase_auth'', ''x'', null, now())', :'e1'), '55000',
  't01_import_run_resume_abandon an abandoned run accepts no rows', 'not running');
select t_support.denies(format('select public.finish_identity_import(%L::uuid, ''complete'', ''{}'')', :'e1'), 'P0002', 't01_import_run_resume_abandon an abandoned run cannot be finished');
select t_support.as_owner();
select t_support.eq((select status from public.identity_import_runs where id = :'e1'::uuid), 'abandoned', 't01_import_run_resume_abandon the run is marked abandoned');
select t_support.eq((select count(*) from public.staff_identity_link_holds where staff_ref = 'S-031'), 1::bigint, 't01_import_run_resume_abandon what the run applied is not undone');
select t_support.eq((select count(*) from public.audit_events where action = 'identity_import_abandoned' and subject_id = :'e1'::uuid), 1::bigint, 't01_import_run_resume_abandon the abandonment is audited');
select t_support.as_service();
select t_support.check(public.begin_identity_import(repeat('f', 64)) <> :'e1'::uuid, 't01_import_run_resume_abandon after abandoning, a different input begins a new run');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.abandon_identity_import()$$, '42501', 't01_import_run_resume_abandon the central admin cannot abandon runs', 'permission denied');
select t_support.as_owner();
-- at most one open run, even for the owner
select t_support.denies($$insert into public.identity_import_runs (input_digest) values (repeat('9', 64))$$, '23505', 't01_import_run_resume_abandon the table itself allows one open run');

rollback;
