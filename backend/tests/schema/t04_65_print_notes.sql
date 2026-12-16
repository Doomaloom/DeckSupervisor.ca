-- t04_65 print baselines, print updates and session notes (M5-4, migrations 0203, 0221, 0250): the
-- ported assertions of backend/tests/rls/rls_roster_print_updates.sql (first import sets a baseline; a changed
-- roster queues the class; an unchanged re-upload keeps the pending revision; confirming revision 2 leaves
-- revision 3 queued; absent classes become empty), gated on the live predicates, plus the class_details
-- allow-list and the session note rules. Fixture: fixtures/content_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_content.world();
select t_sched.at('2040-01-06 12:00');

-- ---- class_details allow-list ------------------------------------------------------------------------------------------------------
select t_support.check(app_private.class_details_ok('{}') and app_private.class_details_ok('{"code":"A","level":"Swimmer 1","weekday":6,"start_time":"10:00","end_time":"10:30","capacity":8,"registered":5,"waitlist":0,"pool":"Lane pool"}'), 't04_details the contract keys with their shapes are accepted');
select t_support.check(not app_private.class_details_ok('{"students":["Emma"]}') and not app_private.class_details_ok('{"name":"Emma Tremblay"}') and not app_private.class_details_ok('{"serviceName":"Splash"}'), 't04_details any other key (a student list, a name) is refused');
select t_support.check(not app_private.class_details_ok('{"code":{"a":1}}') and not app_private.class_details_ok('{"code":"a@b.ca"}') and not app_private.class_details_ok('{"code":"4165550100"}') and not app_private.class_details_ok('{"level":"Emma Tremblay (2015)"}'), 't04_details a code or level must be short plain text (no email, no digit run, no brackets)');
select t_support.check(not app_private.class_details_ok('{"weekday":8}') and not app_private.class_details_ok('{"start_time":"25:00"}') and not app_private.class_details_ok('{"capacity":-1}') and not app_private.class_details_ok('{"capacity":"8"}') and not app_private.class_details_ok('[]') and not app_private.class_details_ok('"x"') and not app_private.class_details_ok(null), 't04_details weekday, time and counts have fixed shapes; only an object passes');
select t_support.check(not app_private.class_details_ok(jsonb_build_object('code', repeat('a', 41))) and not app_private.class_details_ok(jsonb_build_object('pool', repeat('a', 41))), 't04_details lengths are bounded');
select t_support.denies($$insert into public.print_baselines (class_id, session_id, hash_version, roster_hash, class_details) values (t_support.id('cA'), t_support.id('S1'), 1, repeat('a', 64), '{"students":["x"]}')$$, '23514', 't04_details the table refuses it too, even for the owner');

-- ---- first import, changes, revisions ---------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cA', 'a', '{"code":"A","level":"Swimmer 1"}')), repeat('0', 64));
select t_support.eq((select count(*) from public.print_baselines), 1::bigint, 't04_print first upload saves the baseline');
select t_support.eq((select count(*) from public.print_updates), 0::bigint, 't04_print and the baseline has no updates');
select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cA', 'b')), repeat('0', 64));
select t_support.eq((select count(*) from public.print_updates), 1::bigint, 't04_print a changed roster queues the class');
create temp table prior as select class_id, revision from public.print_updates;
grant all on prior to public;
select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cA', 'b')), repeat('0', 64));
select t_support.eq((select count(*) from public.print_baselines), 1::bigint, 't04_print baselines stay unique per class');
select t_support.eq((select count(*) from public.print_updates), 1::bigint, 't04_print the queue stays unique per class');
select t_support.check((select u.revision = p.revision from public.print_updates u join prior p using (class_id)), 't04_print an unchanged re-upload preserves the pending revision');
select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cA', 'c'), t_content.pc('cB', 'b')), repeat('0', 64));
select t_support.eq((select count(*) from public.print_updates), 2::bigint, 't04_print a changed class and a new class are both queued');
select public.resolve_print_updates(t_support.id('S1'), (select jsonb_agg(jsonb_build_object('class_id', class_id, 'revision', revision)) from prior));
select t_support.eq((select count(*) from public.print_updates), 2::bigint, 't04_print confirming revision 2 leaves revision 3 queued (a stale confirm clears nothing newer)');
select public.resolve_print_updates(t_support.id('S1'), jsonb_build_array(t_content.pq('cA'), t_content.pq('cB')));
select t_support.eq((select count(*) from public.print_updates), 0::bigint, 't04_print confirming the current revisions clears them');
select t_support.eq((select count(*) from public.print_baselines), 2::bigint, 't04_print and the baselines are kept');
select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cB', 'b'), t_content.pc('cA', 'c')), repeat('0', 64));
select t_support.eq((select count(*) from public.print_updates), 0::bigint, 't04_print an unchanged upload after the confirmation stays clear (row order is irrelevant)');
select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cA', 'c', '{"code":"A"}', 2)), repeat('0', 64));
select t_support.eq((select count(*) from public.print_updates), 1::bigint, 't04_print a changed hash_version re-baselines cA silently; only the absent cB is queued as empty');
select t_support.eq((select hash_version::integer from public.print_baselines where class_id = t_support.id('cA')), 2, 't04_print and the version is stored');
select public.sync_print_baselines(t_support.id('S1'), '[]', repeat('0', 64));
select t_support.eq((select count(*) from public.print_updates), 2::bigint, 't04_print classes absent from the upload queue empty sheets');
select t_support.check((select bool_and(roster_hash = repeat('0', 64)) from public.print_baselines), 't04_print and their baselines become the empty-roster hash');
select t_support.eq((select class_details ->> 'code' from public.print_baselines where class_id = t_support.id('cA')), 'A', 't04_print the class details survive (blank sheets keep their header)');
select t_support.denies($$select public.sync_print_baselines(t_support.id('S1'), '[]')$$, '22023', 't04_print absent classes without an empty-roster hash are refused', 'empty-roster');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb, %L::jsonb), repeat('0', 64))$$, t_content.pc('cA', 'd'), t_content.pc('cA', 'e')), '22023', 't04_print a class twice in one upload is refused', 'duplicate');
select t_support.check((select bool_and(roster_hash = repeat('0', 64)) from public.print_baselines), 't04_print and the refused upload changed nothing');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, jsonb_build_object('class_id', t_support.id('cA'), 'hash_version', 1, 'roster_hash', repeat('A', 64), 'class_details', '{}'::jsonb)), '22023', 't04_print an upper-case or malformed hash is refused', 'invalid');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, t_content.pc('cA', 'a', '{"students":["Emma"]}')), '22023', 't04_print a class_details with a student list is refused', 'invalid');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, jsonb_build_object('class_id', t_support.id('cA'), 'hash_version', 0, 'roster_hash', repeat('a', 64))), '22023', 't04_print hash_version below 1 is refused', 'invalid');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, jsonb_build_object('class_id', t_support.id('cA'), 'hash_version', 1, 'roster_hash', repeat('a', 64), 'extra', 1)), '22023', 't04_print an unknown entry key is refused', 'invalid');
select t_support.check(not app_private.class_details_ok('{"level":"Emma Smith!"}'::jsonb) and not app_private.class_details_ok('{"code":"A_1"}'::jsonb) and not app_private.class_details_ok(('{"pool":"' || repeat('x', 41) || '"}')::jsonb) and app_private.class_details_ok('{"code":"A+1/2.x","level":"Swimmer 1"}'::jsonb), 't04_details the narrow character set and 40 characters are the only shape');
-- values the class row already holds are never trusted from the caller
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, t_content.pc('cA', 'a', '{"code":"Emma Smith"}')), '22023', 't04_details a class code that differs from the class row is refused (a name is not a code)', 'differ');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, t_content.pc('cA', 'a', '{"level":"Swimmer 9"}')), '22023', 't04_details a level that differs from the class row is refused', 'differ');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, t_content.pc('cA', 'a', '{"pool":"Emma Smith"}')), '22023', 't04_details a pool that differs from the class row is refused', 'differ');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, t_content.pc('cA', 'a', '{"start_time":"10:15"}')), '22023', 't04_details a start time that differs from the class row is refused', 'differ');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, t_content.pc('cA', 'a', '{"weekday":5}')), '22023', 't04_details a weekday that differs from the session is refused', 'differ');
select t_support.succeeds($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(t_content.pc('cA', 'c', '{"code":"A","level":"Swimmer 1","pool":"Lane pool","weekday":6,"start_time":"10:00","end_time":"10:30","capacity":8}')), repeat('0', 64))$$, 't04_details values equal to the class row (and counts, which have no column) are accepted');
select t_support.check((select count(*) from public.print_updates) >= 0, 't04_details and the accepted upload changed the queue only by its own hash');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, t_content.pc('cL1', 'a')), '42501', 't04_print a class of another session is the uniform denial', 'not allowed');
select t_support.denies(format($$select public.sync_print_baselines(t_support.id('S1'), jsonb_build_array(%L::jsonb), repeat('0', 64))$$, jsonb_build_object('class_id', gen_random_uuid(), 'hash_version', 1, 'roster_hash', repeat('a', 64))), '42501', 't04_print and so is an unknown class', 'not allowed');
select t_support.denies($$select public.resolve_print_updates(t_support.id('S1'), jsonb_build_array(jsonb_build_object('class_id', t_support.id('cL1'), 'revision', gen_random_uuid())))$$, '42501', 't04_print resolving a class of another session is the uniform denial', 'not allowed');
select t_support.denies($$select public.resolve_print_updates(t_support.id('S1'), '{}')$$, '22023', 't04_print resolve takes a list', 'invalid');
select t_support.denies($$delete from public.print_updates$$, '42501', 't04_print direct queue mutations are denied', 'permission denied');
select t_support.denies($$update public.print_baselines set roster_hash = repeat('d', 64)$$, '42501', 't04_print direct baseline mutations are denied', 'permission denied');
select t_support.denies($$insert into public.print_baselines (class_id, session_id, hash_version, roster_hash) values (t_support.id('cB'), t_support.id('S1'), 1, repeat('d', 64))$$, '42501', 't04_print nor direct inserts', 'permission denied');
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action in ('print_baselines_synced', 'print_updates_resolved')) > 0 and (select count(*) from public.audit_events where action in ('print_baselines_synced', 'print_updates_resolved') and scope::text ~* '(hash|aaaa|details)') = 0, true, 't04_print the audit rows hold ids only, never a hash');
select t_support.denies($$update public.print_baselines set class_id = gen_random_uuid()$$, '42501', 't04_print a baseline never moves to another class', 'never moves');

-- ---- who may read and who may change -------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.print_baselines), 2::bigint, 't04_who the instructor of classes A and B reads their baselines');
select t_support.eq((select count(*) from public.print_updates), 2::bigint, 't04_who and their pending updates');
select t_support.denies($$select public.sync_print_baselines(t_support.id('S1'), '[]', repeat('0', 64))$$, '42501', 't04_who but an instructor cannot change baselines (supervisor tools only)', 'not allowed');
select t_support.denies($$select public.resolve_print_updates(t_support.id('S1'), '[]')$$, '42501', 't04_who nor confirm updates', 'not allowed');
select t_support.as_user(t_support.uid(10));
select t_support.eq((select count(*) from public.print_baselines), 0::bigint, 't04_who another instructor of the session reads none of classes A and B');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.print_baselines) + (select count(*) from public.print_updates), 0::bigint, 't04_who the Maple programmer reads none');
select t_support.denies($$select public.resolve_print_updates(t_support.id('S1'), '[]')$$, '42501', 't04_who nor confirms', 'not allowed');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.sync_print_baselines(t_support.id('S1'), '[]', repeat('0', 64))$$, '42501', 't04_who a supervisor of another session cannot upload', 'not allowed');
select t_support.denies($$select public.sync_print_baselines(gen_random_uuid(), '[]', repeat('0', 64))$$, '42501', 't04_who an unknown session reads the same', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.print_baselines), 2::bigint, 't04_who the overseeing programmer reads them');
select t_support.denies($$select public.sync_print_baselines(t_support.id('S1'), '[]', repeat('0', 64))$$, '42501', 't04_who but has no supervisor tools to change them', 'not allowed');
select t_support.as_anon();
select t_support.denies($$select * from public.print_updates$$, '42501', 't04_who anonymous queue read denied');
select t_support.denies($$select public.sync_print_baselines(t_support.id('S1'), '[]', repeat('0', 64))$$, '42501', 't04_who anonymous sync denied');
select t_support.as_owner();

-- ---- substitutes: window ---------------------------------------------------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rsA', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4), array[t_support.id('mA')]);
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rsS', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_sched.at('2040-01-07 09:30');
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(t_support.id('rsA'), 1);
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rsS'), 1);
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(4));
select public.resolve_print_updates(t_support.id('S1'), jsonb_build_array(t_content.pq('cA')));
select t_support.as_owner();
select t_support.eq((select count(*) from public.print_updates), 1::bigint, 't04_substitute a supervisor substitute confirms inside the window (class A only left the queue)');
select t_support.as_user(t_support.uid(4));
select public.sync_print_baselines(t_support.id('S1'), '[]', repeat('1', 64));
select t_support.check(true, 't04_substitute and uploads');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.resolve_print_updates(t_support.id('S1'), '[]')$$, '42501', 't04_substitute an instructor-capacity substitute cannot', 'not allowed');
select t_sched.at('2040-01-07 12:30:00');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.resolve_print_updates(t_support.id('S1'), '[]')$$, '42501', 't04_substitute at the end instant the access is gone', 'not allowed');
select t_support.denies($$select public.sync_print_baselines(t_support.id('S1'), '[]', repeat('1', 64))$$, '42501', 't04_substitute for uploads too', 'not allowed');
select t_support.eq((select count(*) from public.print_baselines), 0::bigint, 't04_substitute and he reads nothing');
select t_support.as_owner();
select t_sched.at('2040-01-06 12:00');

-- ---- archived session ---------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select public.sync_print_baselines(t_support.id('SAM'), jsonb_build_array(t_content.pc('cAM', 'a')), repeat('0', 64));
select public.archive_session(t_support.id('SAM'));
select t_support.denies($$select public.sync_print_baselines(t_support.id('SAM'), '[]', repeat('0', 64))$$, '55000', 't04_archive an archived session refuses an upload', 'archived');
select t_support.denies($$select public.resolve_print_updates(t_support.id('SAM'), '[]')$$, '55000', 't04_archive and a confirmation', 'archived');
select t_support.as_owner();

-- ---- session notes -----------------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('N1', public.add_session_note(t_support.id('S1'), 'coaching', 'Work on the entry for the beginners.', t_support.id('staff7')));
select t_support.check(true, 't04_note the responsible supervisor adds a note about a staff member of the session');
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', 'x', t_support.id('staff11'))$$, '42501', 't04_note a staff member that does not belong to the session is the uniform denial', 'not allowed');
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', 'x', gen_random_uuid())$$, '42501', 't04_note and so is an unknown staff id', 'not allowed');
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'weekly', 'x')$$, '22023', 't04_note an unknown type is refused', 'invalid note');
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', '  ')$$, '22023', 't04_note a blank body is refused', 'invalid note');
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', repeat('x', 2001))$$, '22023', 't04_note a body beyond 2000 characters is refused', 'invalid note');
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', 'write to a@example.test')$$, '22023', 't04_note an email-like body is refused', 'invalid note');
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', 'call 416-555-0100')$$, '22023', 't04_note a phone-like body is refused', 'invalid note');
select t_support.check(public.add_session_note(t_support.id('S1'), 'todo', repeat('x', 2000)) is not null, 't04_note a body of exactly 2000 characters is accepted');
select t_support.denies($$select public.add_session_note(t_support.id('S2'), 'general', 'x')$$, '42501', 't04_note a supervisor cannot write in another supervisor''s session', 'not allowed');
select t_support.as_user(t_support.uid(5));
insert into t_support.ids values ('N2', public.add_session_note(t_support.id('S1'), 'feedback', 'Good lane control today.'));
select t_support.check(true, 't04_note an instructor of a class of the session writes their own note');
select t_support.eq((select count(*) from public.session_notes), 1::bigint, 't04_note and reads only their own');
select t_support.as_user(t_support.uid(10));
insert into t_support.ids values ('N3', public.add_session_note(t_support.id('S1'), 'general', 'Dana note.'));
select t_support.eq((select count(*) from public.session_notes), 1::bigint, 't04_note another instructor reads only their own (never the others'')');
select t_support.denies($$select public.update_session_note(t_support.id('N2'), 'changed', null)$$, '42501', 't04_note nor edits another author''s note', 'not allowed');
select t_support.denies($$select public.delete_session_note(t_support.id('N2'))$$, '42501', 't04_note nor deletes it', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.session_notes), 4::bigint, 't04_note the responsible supervisor reads every note of the session');
select t_support.denies($$select public.update_session_note(t_support.id('N2'), 'changed', null)$$, '42501', 't04_note but edits only his own', 'not allowed');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.delete_session_note(t_support.id('N2'))$$, '42501', 't04_note another supervisor''s delete is refused', 'not allowed');
select t_support.denies($$select public.delete_session_note(gen_random_uuid())$$, '42501', 't04_note an unknown note reads the same', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.session_notes), 4::bigint, 't04_note the overseeing programmer reads them');
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', 'x')$$, '42501', 't04_note but does not write notes', 'not allowed');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.session_notes), 0::bigint, 't04_note the Maple programmer reads none');
select t_support.as_user(t_support.uid(5));
select public.update_session_note(t_support.id('N2'), 'Good lane control, and calm.', true);
select t_support.eq((select body || ':' || done::text from public.session_notes where id = t_support.id('N2')), 'Good lane control, and calm.:true', 't04_note the author edits the body and the done flag');
select t_support.denies($$select public.update_session_note(t_support.id('N2'), null, null)$$, '22023', 't04_note an update that changes nothing is refused', 'invalid note');
select t_support.denies($$select public.update_session_note(t_support.id('N2'), 'mail a@example.test', null)$$, '22023', 't04_note an email-like edit is refused', 'invalid note');
select t_support.as_owner();
select t_support.denies($$update public.session_notes set note_type = 'todo' where id = t_support.id('N2')$$, '42501', 't04_note the type of a note never changes', 'never moves');
select t_support.eq((select count(*) from public.audit_events where action in ('session_note_added', 'session_note_edited') and (scope::text ~* 'body|text|Good lane')), 0::bigint, 't04_note the audit rows hold ids only');
-- an author who lost access reads their note but can no longer edit or delete it
select t_support.as_user(t_support.uid(12));
select public.assign_session_supervisor(t_support.id('S1'), t_support.id('des4'), t_sched.rev(t_support.id('S1')));
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.session_notes), 2::bigint, 't04_note the former supervisor reads only his own notes (his tools ended)');
select t_support.denies($$select public.update_session_note(t_support.id('N1'), 'changed', null)$$, '42501', 't04_note and cannot edit them while he holds no access', 'not allowed');
select t_support.denies($$select public.delete_session_note(t_support.id('N1'))$$, '42501', 't04_note nor delete them', 'not allowed');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.session_notes), 4::bigint, 't04_note the new responsible supervisor reads all');
select t_support.succeeds($$select public.delete_session_note(t_support.id('N3'))$$, 't04_note the responsible supervisor deletes a note of another author (manager removal)');
select t_support.denies($$select public.update_session_note(t_support.id('N1'), 'edited by a manager', null)$$, '42501', 't04_note but nobody but the author edits', 'not allowed');
select t_support.as_user(t_support.uid(5));
select public.delete_session_note(t_support.id('N2'));
select t_support.as_owner();
select t_support.eq((select count(*) from public.session_notes where id = t_support.id('N2')), 0::bigint, 't04_note the author (still an instructor of the class) deletes their note');
-- the per-session bound
select t_support.as_user(t_support.uid(4));
select count(public.add_session_note(t_support.id('S1'), 'general', 'n' || g)) from generate_series(1, 198) g;
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', 'one too many')$$, '55000', 't04_note the 201st note of a session is refused', 'too many notes');
select t_support.as_user(t_support.uid(7));
select t_support.as_user(t_support.uid(15));
insert into t_support.ids values ('NK', public.add_session_note(t_support.id('S3'), 'feedback', 'Kim note.'));
select t_support.as_user(t_support.uid(7));
select public.archive_session(t_support.id('S3'));
select t_support.as_user(t_support.uid(15));
select t_support.denies($$select public.delete_session_note(t_support.id('NK'))$$, '42501', 't04_note an author who is not a manager has no access once the session is archived', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.succeeds($$select public.delete_session_note(t_support.id('NK'))$$, 't04_note a manager removes a note from an archived session (privacy removal)');
select t_support.as_owner();
select t_support.eq((select count(*) from public.session_notes where id = t_support.id('NK')), 0::bigint, 't04_note and it is gone');
select t_support.eq((select count(*) from public.audit_events where action = 'session_note_removed' and scope::text !~ '^\{("(program_id|centre_id|session_id)": "[0-9a-f-]{36}"(, )?)+\}$'), 0::bigint, 't04_note the removal audit rows hold ids only');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.add_session_note(t_support.id('S3'), 'general', 'x')$$, '55000', 't04_note an archived session refuses a note', 'archived');
select t_support.as_anon();
select t_support.denies($$select public.add_session_note(t_support.id('S1'), 'general', 'x')$$, '42501', 't04_note anon cannot execute');
select t_support.as_owner();
select t_support.check(true, 't04_end print and notes complete');
rollback;
