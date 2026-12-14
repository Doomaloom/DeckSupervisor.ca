-- t01_30 staff and links (M5-1): staff records, verified links, holds, the importer, regular
-- lists, the staff directory. Built on t_support.world(), which itself runs the admin RPCs.
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();

-- ---- admin tools are central-admin only -----------------------------------------------------------
select t_support.as_user(t_support.uid(2));   -- programmer
select t_support.denies($$select public.admin_upsert_staff('S-900', 'Nobody', 'part_time')$$, '42501', 't01_link_requires_confirmed_account a programmer cannot create staff', 'central admin only');
select t_support.denies($$select public.admin_link_staff_account(t_support.id('staff8'), t_support.uid(5))$$, '42501', 't01_link_requires_confirmed_account a programmer cannot link accounts', 'central admin only');
select t_support.denies($$select public.admin_retire_staff_link(t_support.id('link8'), 'error')$$, '42501', 't01_link_requires_confirmed_account a programmer cannot retire links', 'central admin only');
select t_support.as_user(t_support.uid(5));   -- plain instructor
select t_support.denies($$select public.admin_upsert_staff('S-900', 'Nobody', 'part_time')$$, '42501', 't01_link_requires_confirmed_account an instructor cannot create staff', 'central admin only');
select t_support.as_anon();
select t_support.denies($$select public.admin_upsert_staff('S-900', 'Nobody', 'part_time')$$, '42501', 't01_link_requires_confirmed_account anon cannot create staff', 'permission denied');
select t_support.as_owner();

-- ---- links: confirmed, enabled, one active per staff and per account --------------------------------------
select t_support.as_user(t_support.uid(1));
insert into t_support.ids values ('staff_new', public.admin_upsert_staff('S-100', 'Staff 100', 'part_time'));
select t_support.denies($$select public.admin_link_staff_account(t_support.id('staff_new'), t_support.uid(6))$$, '55000',
  't01_link_requires_confirmed_account an unconfirmed account cannot be linked');
select t_support.as_owner();
select t_support.mk_user(30);
update auth.users set banned_until = now() + interval '100 years' where id = t_support.uid(30);
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.admin_link_staff_account(t_support.id('staff_new'), t_support.uid(30))$$, '55000',
  't01_link_requires_confirmed_account a disabled account cannot be linked');
select t_support.denies($$select public.admin_link_staff_account(t_support.id('staff_new'), gen_random_uuid())$$, '55000',
  't01_link_requires_confirmed_account an unknown account cannot be linked');
select t_support.denies($$select public.admin_link_staff_account(t_support.id('staff_new'), t_support.uid(4))$$, '55000',
  't01 one active link per account: an already linked account is refused');
select t_support.denies($$select public.admin_link_staff_account(t_support.id('staff4'), t_support.uid(5))$$, '55000',
  't01 one active link per staff record: an already linked staff record is refused');
select t_support.eq(public.admin_link_staff_account(t_support.id('staff4'), t_support.uid(4)), t_support.id('link4'),
  't01 repeating the same link is idempotent');
select t_support.as_owner();
select t_support.denies($$insert into public.staff_identity_links (staff_id, subject, account_id, verified_at, verified_via)
  values (t_support.id('staff_new'), t_support.uid(4)::text, t_support.uid(4), now(), 'admin')$$, '23505',
  't01 the active-account unique index refuses a second link even for the owner');
select t_support.denies($$insert into public.staff_identity_links (staff_id, subject, account_id, verified_at, verified_via)
  values (t_support.id('staff4'), t_support.uid(5)::text, t_support.uid(5), now(), 'admin')$$, '23505',
  't01 the active-staff unique index refuses a second link even for the owner');
select t_support.denies($$insert into public.staff_identity_links (staff_id, subject, account_id, verified_at, verified_via)
  values (t_support.id('staff_new'), 'not-the-account-id', t_support.uid(5), now(), 'admin')$$, '23514',
  't01 a supabase_auth subject must equal the account id');
select t_support.denies($$insert into public.staff_identity_links (staff_id, subject, account_id, verified_at, verified_via, retired_at)
  values (t_support.id('staff_new'), t_support.uid(5)::text, t_support.uid(5), now(), 'admin', now())$$, '23514',
  't01 a retired link needs a reason');
select t_support.eq((select verified_via from public.staff_identity_links where id = t_support.id('link4')), 'admin', 't01 admin links record verified_via admin');
select t_support.eq((select count(*) from public.audit_events where action = 'staff_linked'), 5::bigint, 't01 every link wrote one audit row (5 world links)');

-- ---- staff guard ---------------------------------------------------------------------------------------
select t_support.denies($$update public.staff set staff_ref = 'X' where id = t_support.id('staff4')$$, '42501', 't01 staff_ref is immutable', 'immutable');
select t_support.denies($$update public.staff set source = 'import' where id = t_support.id('staff4')$$, '42501', 't01 staff source is immutable', 'immutable');
select t_support.denies($$update public.staff set employment_status = 'full_time' where id = t_support.id('staff4')$$, '42501',
  't01 employment_status cannot be updated directly, not even by the owner', 'only through admin_upsert_staff');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$update public.staff set employment_status = 'full_time' where id = t_support.id('staff4')$$, '42501',
  't01 a profile owner cannot change employment through the table', 'permission denied');
select t_support.denies($$update public.staff_identity_links set retired_at = now(), retired_reason = 'error' where account_id = t_support.uid(4)$$, '42501',
  't01 a profile owner cannot change the staff link through the table');
select t_support.denies($$insert into public.staff (staff_ref, display_name, employment_status, source) values ('Z', 'Z', 'full_time', 'admin_tool')$$, '42501',
  't01 a client cannot insert staff');
select t_support.denies($$select public.admin_upsert_staff('S-004', 'Staff 4', 'full_time')$$, '42501', 't01 a profile owner cannot change employment through an RPC', 'central admin only');
select t_support.as_user(t_support.uid(1));
select t_support.eq(public.admin_upsert_staff('S-004', 'Staff 4', 'part_time'), t_support.id('staff4'), 't01 admin_upsert_staff is idempotent for unchanged data');
select t_support.eq((select count(*) from public.audit_events where action in ('staff_updated')), 0::bigint, 't01 an unchanged upsert writes no audit row');
select t_support.eq(public.admin_upsert_staff('S-004', 'Staff Four', 'part_time'), t_support.id('staff4'), 't01 admin_upsert_staff updates the display name');
select t_support.eq((select count(*) from public.audit_events where action = 'staff_updated'), 1::bigint, 't01 a real change writes one staff_updated row');
select t_support.eq(public.admin_upsert_staff('S-008', 'Staff 8', 'part_time'), t_support.id('staff8'), 't01 employment of an unappointed staff member can change through admin_upsert_staff');
select t_support.denies($$select public.admin_upsert_staff('S-002', 'Staff 2', 'part_time')$$, '55000', 't01 employment cannot change while a programmer appointment is active');
select t_support.denies($$select public.admin_upsert_staff('', 'x', 'part_time')$$, '22023', 't01 empty staff_ref refused');
select t_support.denies($$select public.admin_upsert_staff('S-900', 'x', 'contractor')$$, '22023', 't01 unknown employment status refused');
select t_support.as_owner();
select t_support.eq((select employment_status from public.staff where id = t_support.id('staff8')), 'part_time', 't01 the change is stored');
select t_support.eq((select source from public.staff where id = t_support.id('staff4')), 'admin_tool', 't01 admin-created staff have source admin_tool');

-- ---- t01_retire_link_keeps_duty_history -----------------------------------------------------------------------
select t_support.check(app_private.staff_for_account(t_support.uid(7)) = t_support.id('staff7'), 't01_retire_link_keeps_duty_history linked account resolves its staff record');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.admin_retire_staff_link(t_support.id('link7'), 'whatever')$$, '22023', 't01_retire_link_keeps_duty_history an unknown reason is refused');
select public.admin_retire_staff_link(t_support.id('link7'), 'employment_ended');
select public.admin_retire_staff_link(t_support.id('link7'), 'employment_ended');
select t_support.as_owner();
select t_support.eq((select count(*) from public.staff_identity_links where id = t_support.id('link7') and retired_at is not null and retired_reason = 'employment_ended'),
  1::bigint, 't01_retire_link_keeps_duty_history the link row is kept, marked retired');
select t_support.check(app_private.staff_for_account(t_support.uid(7)) is null, 't01_retire_link_keeps_duty_history a retired link resolves no staff record');
select t_support.eq((select count(*) from public.audit_events where action = 'staff_link_retired'), 1::bigint, 't01_retire_link_keeps_duty_history retiring twice audits once');
select t_support.eq((select count(*) from public.staff where id = t_support.id('staff7')), 1::bigint, 't01_retire_link_keeps_duty_history the staff record stays');
select t_support.as_user(t_support.uid(1));
select t_support.denies($$delete from public.staff_identity_links where id = t_support.id('link7')$$, 'any', 't01_retire_link_keeps_duty_history a link cannot be deleted by a client, not even the central admin');
select t_support.as_owner();
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.staff_identity_links), 0::bigint, 't01_retire_link_keeps_duty_history the account sees no active link any more');
select t_support.as_user(t_support.uid(1));
select t_support.check(public.admin_link_staff_account(t_support.id('staff_new'), t_support.uid(7)) is not null,
  't01 after retirement the same account can be linked to another staff record (relinking)');
select t_support.as_owner();

-- ---- t01_hold_never_authorizes / importer ----------------------------------------------------------------------
select t_support.mk_user(31);                    -- confirmed, unlinked
select t_support.mk_user(32);                    -- confirmed, unlinked
select t_support.mk_user(33, false);             -- unconfirmed
select t_support.as_service();
select t_support.check(public.begin_identity_import(repeat('a', 64)) is not null, 't01 the importer opens a run');
select t_support.as_owner();
select t_support.eq((select count(*) from public.identity_import_runs), 1::bigint, 't01 one run row');
insert into t_support.ids select 'run', id from public.identity_import_runs;
select t_support.as_service();
select t_support.eq(public.import_staff_link(t_support.id('run'), 'I-001', 'Imported One', 'part_time', 'supabase_auth', t_support.uid(31)::text, t_support.uid(31), now()),
  'applied', 't01 import applies a verified row');
select t_support.eq(public.import_staff_link(t_support.id('run'), 'I-001', 'Imported One', 'part_time', 'supabase_auth', t_support.uid(31)::text, t_support.uid(31), now()),
  'unchanged', 't01 replay of the same row is unchanged');
select t_support.eq(public.import_staff_link(t_support.id('run'), 'I-002', 'Other', 'part_time', 'supabase_auth', t_support.uid(32)::text, gen_random_uuid(), now()),
  'held:account_missing', 't01_hold_never_authorizes an unknown account is held');
select t_support.eq(public.import_staff_link(t_support.id('run'), 'I-003', 'Other', 'part_time', 'supabase_auth', t_support.uid(33)::text, t_support.uid(33), now()),
  'held:account_unconfirmed', 't01_hold_never_authorizes an unconfirmed account is held');
select t_support.eq(public.import_staff_link(t_support.id('run'), 'I-004', 'Other', 'part_time', 'supabase_auth', t_support.uid(30)::text, t_support.uid(30), now()),
  'held:account_disabled', 't01_hold_never_authorizes a disabled account is held');
select t_support.eq(public.import_staff_link(t_support.id('run'), 'I-005', 'Other', 'part_time', 'supabase_auth', 'someone-else', t_support.uid(32), now()),
  'held:subject_conflict', 't01_hold_never_authorizes a subject that is not the account id is held');
select t_support.eq(public.import_staff_link(t_support.id('run'), 'I-006', 'Other', 'part_time', 'supabase_auth', t_support.uid(31)::text, t_support.uid(31), now()),
  'held:duplicate_input', 't01 the same account for another staff ref in the same run is a duplicate input');
select t_support.eq(public.import_staff_link(t_support.id('run'), 'S-002', 'Staff 2', 'full_time', 'supabase_auth', t_support.uid(32)::text, t_support.uid(32), now()),
  'held:staff_conflict', 't01_hold_never_authorizes a staff record already linked to another account is held (staff_conflict)');
select t_support.eq(public.import_staff_link(t_support.id('run'), 'I-007', 'Other', 'part_time', 'supabase_auth', t_support.uid(4)::text, t_support.uid(4), now()),
  'held:subject_conflict', 't01_hold_never_authorizes an account already linked elsewhere is held (subject_conflict)');
select t_support.denies($$select public.import_staff_link(t_support.id('run'), '', 'x', 'part_time', 'supabase_auth', 'x', null, now())$$, '22023', 't01 a malformed row is an error, not a hold');
select t_support.as_owner();
select t_support.eq((select count(*) from public.staff_identity_link_holds where resolved_at is null), 7::bigint, 't01 seven open holds recorded');
select t_support.check(app_private.staff_for_account(t_support.uid(33)) is null and app_private.staff_for_account(t_support.uid(32)) is null,
  't01_hold_never_authorizes a held account resolves no staff record');
select t_support.eq((select count(*) from public.staff where staff_ref in ('I-002','I-003','I-004','I-005','I-006','I-007')), 0::bigint, 't01_hold_never_authorizes a hold creates no staff record');
select t_support.eq((select count(*) from public.account_roles where account_id = t_support.uid(32)), 1::bigint, 't01_hold_never_authorizes a held account has only its instructor role');
select t_support.eq((select source from public.staff where staff_ref = 'I-001'), 'import', 't01 imported staff have source import');
select t_support.eq((select verified_via || '/' || (import_run_id = t_support.id('run'))::text from public.staff_identity_links where account_id = t_support.uid(31)),
  'import/true', 't01 imported links record verified_via import and the run');
-- Replay in a new run: nothing new, counts stable.
select t_support.as_service();
select public.abandon_identity_import(t_support.id('run'));
select public.begin_identity_import(repeat('b', 64)) as r2 \gset
select t_support.eq(public.import_staff_link(:'r2'::uuid, 'I-001', 'Imported One', 'part_time', 'supabase_auth', t_support.uid(31)::text, t_support.uid(31), now()), 'unchanged', 't01 replay in a new run is unchanged');
select t_support.eq(public.import_staff_link(:'r2'::uuid, 'I-002', 'Other', 'part_time', 'supabase_auth', t_support.uid(32)::text, gen_random_uuid(), now()), 'held:account_missing', 't01 replayed hold is reported again');
select public.import_account_baselines(:'r2'::uuid);
select public.finish_identity_import(:'r2'::uuid, 'complete', '{"applied": 1, "held": 7}');
select t_support.denies($$select public.finish_identity_import(t_support.id('run'), 'complete', '{"name": "Pat Lee"}')$$, '22023', 't01 import counts must be numbers');
select t_support.denies($$select public.finish_identity_import(t_support.id('run'), 'complete', '{"n": "Pat Lee"}')$$, '22023', 't01 import counts refuse text values');
select t_support.denies($$select public.finish_identity_import(t_support.id('run'), 'bogus', '{}')$$, '22023', 't01 import status validated');
select t_support.denies($$select public.finish_identity_import(t_support.id('run'), 'interrupted', '{"applied": 1}')$$, 'P0002', 't01 an abandoned run cannot be finished');
select t_support.denies($$select public.import_staff_link(t_support.id('run'), 'I-099', 'x', 'part_time', 'supabase_auth', t_support.uid(32)::text, t_support.uid(32), now())$$, '55000', 't01 a finished run accepts no rows');
select t_support.as_owner();
select t_support.eq((select count(*) from public.staff_identity_link_holds where resolved_at is null), 7::bigint, 't01 replay changed no hold counts');
select t_support.eq((select count(*) from public.staff_identity_links where import_run_id is not null), 1::bigint, 't01 replay created no link');
select t_support.eq((select count(*) from public.audit_events where action = 'staff_link_held'), 7::bigint, 't01 each hold audited once, replay adds none');
-- Importer is service_role only.
select t_support.as_user(t_support.uid(1));
select t_support.denies($$select public.begin_identity_import(repeat('b', 64))$$, '42501', 't01 even the central admin cannot run the importer', 'permission denied');
select t_support.denies($$select public.import_staff_link(t_support.id('run'), 'x', 'x', 'part_time', 'supabase_auth', 'x', null, now())$$, '42501', 't01 authenticated cannot call import_staff_link', 'permission denied');
select t_support.as_anon();
select t_support.denies($$select public.begin_identity_import(repeat('b', 64))$$, '42501', 't01 anon cannot run the importer', 'permission denied');
select t_support.as_service();
select t_support.denies($$select * from public.identity_import_runs$$, '42501', 't01 service_role has no direct table access to import runs');
select t_support.denies($$select * from public.staff_identity_link_holds$$, '42501', 't01 service_role has no direct access to holds');
select t_support.denies($$insert into public.staff (staff_ref, display_name, employment_status, source) values ('Q', 'Q', 'full_time', 'import')$$, '42501', 't01 service_role cannot write staff directly');
select t_support.as_owner();

-- Holds are readable and resolvable by the central admin only.
select t_support.as_user(t_support.uid(1));
select t_support.eq((select count(*) from public.staff_identity_link_holds), 7::bigint, 't01 the central admin reads holds');
select t_support.denies($$update public.staff_identity_link_holds set resolved_at = now(), resolved_by_account_id = t_support.uid(1)$$, '42501', 't01_hold_resolution there is no direct update on holds', 'permission denied');
select public.resolve_identity_hold((select id from public.staff_identity_link_holds where reason = 'account_missing'));
select t_support.eq((select count(*) from public.staff_identity_link_holds where resolved_at is not null and resolved_by_account_id = t_support.uid(1)), 1::bigint, 't01_hold_resolution the central admin resolves a hold through the RPC');
select t_support.eq((select count(*) from public.audit_events where action = 'staff_link_hold_resolved'), 1::bigint, 't01_hold_resolution the resolution is audited');
select t_support.denies($$update public.staff_identity_link_holds set reason = 'duplicate_input'$$, '42501', 't01 hold reasons are not writable');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.staff_identity_link_holds), 0::bigint, 't01 a programmer reads no holds');
select t_support.denies($$select public.resolve_identity_hold((select id from public.staff_identity_link_holds limit 1))$$, '42501', 't01_hold_resolution a programmer resolves no hold', 'central admin only');
select t_support.as_owner();

-- ---- directory and regular lists (t01_regular_list_grants_no_shift_access) ---------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.staff), 0::bigint, 't01_new_instructor_cannot_search_directory a new instructor reads no staff rows');
select t_support.denies($$select * from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'Staff', 25)$$, '42501',
  't01_new_instructor_cannot_search_directory a new instructor cannot search the directory');
select t_support.eq((select count(*) from public.staff_identity_links), 0::bigint, 't01_new_instructor_cannot_search_directory and sees no link');
select t_support.as_user(t_support.uid(8));
select t_support.denies($$select * from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'Staff', 25)$$, '42501',
  't01_new_instructor_cannot_search_directory staff without an appointment cannot search');
select t_support.eq((select count(*) from public.staff), 1::bigint, 't01 a staff member reads own staff row through the link');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select * from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'St', 25)$$, '22023', 't01 a term shorter than 3 characters is refused');
select t_support.denies($$select * from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', '   ', 25)$$, '22023', 't01 a blank term is refused');
select t_support.denies($$select * from public.search_part_time_staff('00000000-0000-0000-0000-000000005002', 'Staff', 25)$$, '42501', 't01 the search is bound to the programmer''s own program');
select t_support.eq((select count(*) from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', '%%%', 25)), 0::bigint, 't01 wildcards match nothing');
select t_support.eq((select count(*) from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'staff', 25)), 4::bigint, 't01 a programmer finds part-time staff (case-insensitive, 4 of 4)');
select t_support.eq((select count(*) from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'staff', 2)), 2::bigint, 't01 the limit is honoured');
select t_support.eq((select count(*) from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'staff', 1000)), 4::bigint, 't01 the limit is capped at 25');
select t_support.eq((select count(*) from public.search_part_time_staff('00000000-0000-0000-0000-000000005001', 'Imported', 25)), 1::bigint, 't01 imported part-time staff are searchable');
select t_support.eq((select count(*) from public.staff), 1::bigint, 't01 a programmer with no regular list entry reads only own staff row directly');
select t_support.as_owner();

-- regular lists (written only through the RPCs; t01_regular_list_rpc covers the attack cases)
select t_support.as_user(t_support.uid(2));                          -- programmer scoped to Cedar
insert into t_support.ids values ('rl4', public.add_regular_list_member(t_support.id('staff4'), t_support.id('cedar'), null));
select t_support.as_user(t_support.uid(3));                          -- programmer scoped to Maple (full-time staff8 is not eligible)
select t_support.denies($$select public.add_regular_list_member(t_support.id('staff3'), t_support.id('maple'), null)$$, '42501',
  't01_regular_list_grants_no_shift_access full-time staff cannot be listed', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.staff_regular_lists), 1::bigint, 't01_regular_list_grants_no_shift_access a programmer sees only lists inside their scope');
select t_support.eq((select count(*) from public.staff), 2::bigint, 't01_regular_list_grants_no_shift_access the programmer reads own row and the Cedar regular staff row');
select t_support.eq(public.add_regular_list_member(t_support.id('staff_new'), t_support.id('cedar'), null, now() + interval '1 day') is not null, true,
  't01_regular_list_grants_no_shift_access a programmer adds a list entry in own scope');
select t_support.denies($$select public.add_regular_list_member(t_support.id('staff_new'), t_support.id('maple'), null)$$, '42501',
  't01_regular_list_grants_no_shift_access a programmer cannot add an entry outside the scope', 'not allowed');
select t_support.denies($$update public.staff_regular_lists set effective_to = now() + interval '1 day'$$, '42501',
  't01_regular_list_grants_no_shift_access there is no direct update');
select t_support.denies($$delete from public.staff_regular_lists$$, '42501', 't01_regular_list_grants_no_shift_access there is no direct delete');
select t_support.as_user(t_support.uid(4));                          -- the listed staff member
select t_support.eq((select count(*) from public.staff_regular_lists), 1::bigint, 't01_regular_list_grants_no_shift_access the staff member reads own list');
select t_support.denies($$select public.add_regular_list_member(t_support.id('staff4'), t_support.id('maple'), null)$$, '42501', 't01_regular_list_grants_no_shift_access the staff member cannot edit their list', 'not allowed');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.staff_regular_lists), 0::bigint, 't01_regular_list_grants_no_shift_access a new instructor reads no lists');
select t_support.as_owner();
select t_support.check(app_private.has_staff_role(t_support.uid(4), 'supervisor', t_support.id('swimming')) is null
  and not app_private.manages(t_support.uid(4), t_support.id('swimming'), t_support.id('cedar')),
  't01_regular_list_grants_no_shift_access a regular list gives no role and no management');
select t_support.denies($$insert into public.staff_regular_lists (staff_id, centre_id, family_id) values (t_support.id('staff4'), t_support.id('cedar'), gen_random_uuid())$$, 'any',
  't01 a list names a centre or a family, not both');
select t_support.denies($$insert into public.staff_regular_lists (staff_id) values (t_support.id('staff4'))$$, '23514', 't01 a list names a centre or a family, not neither');

rollback;
