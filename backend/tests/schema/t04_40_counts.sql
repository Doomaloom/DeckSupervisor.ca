-- t04_40 report card totals (M5-4, migrations 0202, 0220): one non-negative count per session and
-- schedule entry, replaced atomically per session; seven + five = twelve across two Saturday
-- sessions with the same instructor, also after the author changes; an empty confirmed set clears only
-- its own session; who reads; the covered-class-only substitute; archived sessions.
-- Fixture: fixtures/content_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_content.world();
select t_sched.at('2040-01-06 12:00');

-- ---- seven + five = twelve --------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.eq(public.replace_report_card_counts(t_support.id('SAM'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_am'), 'count', 7))), 1, 't04_twelve the morning session saves seven (revision 1)');
select t_support.eq(public.replace_report_card_counts(t_support.id('SPM'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_pm'), 'count', 5))), 1, 't04_twelve the afternoon session saves five with the same author and instructor');
select t_support.as_owner();
select t_support.eq((select sum(card_count) from public.report_card_counts where session_id in (t_support.id('SAM'), t_support.id('SPM'))), 12::bigint, 't04_twelve the two sessions total twelve');
select t_support.eq((select count(*) from public.report_card_counts where session_id in (t_support.id('SAM'), t_support.id('SPM'))), 2::bigint, 't04_twelve as two rows, neither replaced the other');
select t_support.as_user(t_support.uid(7));
select t_support.eq((public.read_report_card_counts(t_support.id('SAM'))->>'revision')::integer, 1, 'count read returns revision');
select t_support.eq((public.read_report_card_counts(t_support.id('SAM'))->'counts'->0->>'count')::integer, 7, 'count read returns saved count');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.read_report_card_counts(t_support.id('SAM'))$$, '42501', 'unassigned account cannot read counts', 'not allowed');
select t_support.as_owner();
-- the author changes: an overseeing programmer replaces the afternoon
select t_support.as_user(t_support.uid(12));
select t_support.eq(public.replace_report_card_counts(t_support.id('SPM'), 1, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_pm'), 'count', 5))), 2, 't04_twelve another author (the overseeing programmer) replaces the afternoon');
select t_support.as_owner();
select t_support.eq((select sum(card_count) from public.report_card_counts where session_id in (t_support.id('SAM'), t_support.id('SPM'))), 12::bigint, 't04_twelve after the author changes the total is still twelve');
select t_support.eq((select card_count from public.report_card_counts where session_id = t_support.id('SAM')), 7, 't04_twelve the morning is untouched by the afternoon');
select t_support.eq((select author_account_id from public.report_card_counts where session_id = t_support.id('SPM')), t_support.uid(12), 't04_twelve the afternoon row records its new author');
select t_support.eq((select author_account_id from public.report_card_counts where session_id = t_support.id('SAM')), t_support.uid(7), 't04_twelve and the morning its own');
-- the supervisor of the afternoon changes too
select t_support.as_user(t_support.uid(12));
select public.assign_session_supervisor(t_support.id('SPM'), t_support.id('des4'), t_sched.rev(t_support.id('SPM')));
select t_support.as_user(t_support.uid(4));
select t_support.eq(public.replace_report_card_counts(t_support.id('SPM'), 2, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_pm'), 'count', 5))), 3, 't04_twelve a new supervisor of the afternoon replaces it');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.replace_report_card_counts(t_support.id('SPM'), 3, '[]')$$, '42501', 't04_twelve the former supervisor of the afternoon can no longer replace it', 'not allowed');
select t_support.as_owner();
select t_support.eq((select sum(card_count) from public.report_card_counts where session_id in (t_support.id('SAM'), t_support.id('SPM'))), 12::bigint, 't04_twelve still twelve after the supervisor changed');

-- ---- an empty confirmed set clears only its own session ------------------------------------------------------------------------
select t_support.as_user(t_support.uid(4));
select t_support.eq(public.replace_report_card_counts(t_support.id('SPM'), 3, '[]'), 4, 't04_empty an empty confirmed set is accepted and bumps the revision');
select t_support.as_owner();
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('SPM')), 0::bigint, 't04_empty the afternoon rows are cleared');
select t_support.eq((select card_count from public.report_card_counts where session_id = t_support.id('SAM')), 7, 't04_empty the morning keeps its seven');
select t_support.eq((select count(*) from public.report_card_count_sets), 2::bigint, 't04_empty the set rows of both sessions stand');
select t_support.eq((select count(*) from public.audit_events where action = 'report_counts_replaced' and subject_id = t_support.id('SPM')) >= 1 and (select count(*) from public.report_card_counts where session_id = t_support.id('SPM')) = 0, true, 't04_empty the clearing is audited');
select t_support.as_user(t_support.uid(7));
select t_support.eq(public.replace_report_card_counts(t_support.id('S3'), 0, '[]'), 1, 't04_empty an empty set on a session with no totals creates the set at revision 1');
select t_support.as_owner();

-- A waitlist-only instructor still has an explicit zero until a confirmed empty replacement.
savepoint waitlist_counts;
select t_support.as_user(t_support.uid(7));
select t_support.eq(public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(
    jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 3),
    jsonb_build_object('session_instructor_id', t_support.id('si_dana'), 'count', 0)
)), 1, 't04_waitlist save every active instructor');
select t_support.eq((select card_count from public.report_card_counts where session_instructor_id = t_support.id('si_dana')), 0, 't04_waitlist explicit zero survives');
select t_support.eq(public.replace_report_card_counts(t_support.id('S1'), 1, '[]'), 2, 't04_waitlist confirm empty replacement');
select t_support.eq(public.read_report_card_counts(t_support.id('S1'))->'counts', '[]'::jsonb, 't04_waitlist both rows cleared');
rollback to waitlist_counts;

-- ---- completeness, shape, stale revisions ---------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 3)))$$, '22023', 't04_complete an active entry without a count blocks the replacement', 'needs a count');
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('S1')), 0::bigint, 't04_complete and nothing was written');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 3), jsonb_build_object('session_instructor_id', t_support.id('si_am'), 'count', 3)))$$, '22023', 't04_complete an entry of another session is refused', 'unknown schedule entry');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 3), jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 4)))$$, '22023', 't04_complete a duplicate entry is refused', 'duplicate');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', -1), jsonb_build_object('session_instructor_id', t_support.id('si_dana'), 'count', 1)))$$, '22023', 't04_shape a negative count is refused', 'invalid count');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 1001), jsonb_build_object('session_instructor_id', t_support.id('si_dana'), 'count', 1)))$$, '22023', 't04_shape a count above 1000 is refused', 'invalid count');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', '3'), jsonb_build_object('session_instructor_id', t_support.id('si_dana'), 'count', 1)))$$, '22023', 't04_shape a count that is a string is refused', 'invalid count');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 1, 'name', 'x'), jsonb_build_object('session_instructor_id', t_support.id('si_dana'), 'count', 1)))$$, '22023', 't04_shape an extra key is refused (allow-list)', 'invalid count');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, '{"a":1}')$$, '22023', 't04_shape the counts must be a list', 'list');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, null)$$, '22023', 't04_shape null counts are refused', 'list');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 1, '[]')$$, '40001', 't04_stale a first save that claims revision 1 is stale', 'reload');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), null, '[]')$$, '40001', 't04_stale a missing revision is stale', 'reload');
select t_support.eq(public.replace_report_card_counts(t_support.id('S1'), 0, jsonb_build_array(jsonb_build_object('session_instructor_id', t_support.id('si_jo'), 'count', 3), jsonb_build_object('session_instructor_id', t_support.id('si_dana'), 'count', 4))), 1, 't04_complete a complete set is accepted');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 0, '[]')$$, '40001', 't04_stale after the first save revision 0 is stale', 'stale');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 5, '[]')$$, '40001', 't04_stale a future revision is stale', 'stale');
select t_support.as_owner();
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('S1')), 2::bigint, 't04_stale refused replacements leave the rows alone');
select t_support.denies($$update public.report_card_counts set card_count = 1001$$, '23514', 't04_shape the table check refuses a count above 1000 even for the owner');
select t_support.denies($$update public.report_card_counts set session_instructor_id = t_support.id('si_am')$$, 'any', 't04_shape a count never moves to another entry');

-- ---- who reads ---------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('S1')), 1::bigint, 't04_read a linked instructor reads her own row only');
select t_support.eq((select card_count from public.report_card_counts where session_id = t_support.id('S1')), 3, 't04_read and it is Jo''s own count');
select t_support.eq((select count(*) from public.report_card_count_sets), 0::bigint, 't04_read the instructor does not see the set row');
select t_support.as_user(t_support.uid(10));
select t_support.eq((select card_count from public.report_card_counts where session_id = t_support.id('S1')), 4, 't04_read Dana reads only her own');
select t_support.as_user(t_support.uid(15));
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('S1')), 0::bigint, 't04_read an instructor of another session reads none');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('S1')), 2::bigint, 't04_read the responsible supervisor reads all rows of the session');
select t_support.as_user(t_support.uid(12));
select t_support.eq((select sum(card_count) from public.report_card_counts where session_id in (t_support.id('SAM'), t_support.id('SPM'))), 7::bigint, 't04_read the overseeing programmer reads the totals (afternoon cleared, so seven)');
select t_support.as_user(t_support.uid(2));
select t_support.eq((select count(*) from public.report_card_counts), (select count(*) from public.report_card_counts where session_id in (select id from public.sessions)), 't04_read the Cedar programmer reads totals of the Cedar sessions');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.report_card_counts) + (select count(*) from public.report_card_count_sets), 0::bigint, 't04_read the Maple programmer reads none');
select t_support.as_user(t_support.uid(13));
select t_support.eq((select count(*) from public.report_card_counts), 0::bigint, 't04_read a Camps programmer reads none (the family report excludes Camps)');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('S1')), 0::bigint, 't04_read a supervisor of other sessions reads none');
select t_support.as_anon();
select t_support.denies($$select count(*) from public.report_card_counts$$, '42501', 't04_read anon reads none');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 1, '[]')$$, '42501', 't04_write anon cannot execute');

-- ---- who writes -------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 1, '[]')$$, '42501', 't04_write a linked instructor cannot replace the totals', 'not allowed');
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), t_support.id('si_jo'), 1, 99)$$, '42501', 't04_write nor set even her own count', 'not allowed');
select t_support.denies($$insert into public.report_card_counts (session_id, session_instructor_id, card_count, author_account_id, revision) values (t_support.id('S1'), t_support.id('si_jo'), 1, t_support.uid(5), 9)$$, '42501', 't04_write nor insert directly');
select t_support.denies($$delete from public.report_card_counts$$, '42501', 't04_write nor delete');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 1, '[]')$$, '42501', 't04_write the Maple programmer cannot replace', 'not allowed');
select t_support.denies($$select public.replace_report_card_counts(gen_random_uuid(), 1, '[]')$$, '42501', 't04_write an unknown session reads like a forbidden one', 'not allowed');
select t_support.as_user(t_support.uid(13));
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 1, '[]')$$, '42501', 't04_write a Camps programmer cannot replace Swimming totals', 'not allowed');
select t_support.as_owner();

-- ---- a substitute covering only some classes ---------------------------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rsA', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4), array[t_support.id('mA')]);
insert into t_support.ids select 'rsP', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(11), array[t_support.id('mB'), t_support.id('mC'), t_support.id('mX')]);
select t_support.as_user(t_support.uid(9));
select t_support.as_owner();
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rsS', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_sched.at('2040-01-07 08:00');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), t_support.id('si_dana'), 1, 9)$$, '42501', 't04_substitute before the window opens nothing is allowed', 'not allowed');
select t_sched.at('2040-01-07 09:30');
select public.accept_coverage(t_support.id('rsP'), 1);
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(t_support.id('rsA'), 1);
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rsS'), 1);
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(11));
select t_support.eq(public.set_report_card_count(t_support.id('S1'), t_support.id('si_dana'), 1, 9), 2, 't04_substitute Priya covers Dana''s only class (C): she sets Dana''s count inside the window');
select t_support.eq((select card_count from public.report_card_counts where session_id = t_support.id('S1') and session_instructor_id = t_support.id('si_dana')), 9, 't04_substitute and it is written');
select t_support.eq((select card_count from public.report_card_counts where session_id = t_support.id('S1') and session_instructor_id = t_support.id('si_jo')), 3, 't04_substitute the neighbouring entry is untouched');
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), t_support.id('si_jo'), 2, 9)$$, '42501', 't04_substitute Jo''s entry has class A that Priya does not cover: refused', 'not allowed');
select t_support.denies($$select public.replace_report_card_counts(t_support.id('S1'), 2, '[]')$$, '42501', 't04_substitute a substitute cannot replace the whole set', 'not allowed');
select t_support.eq(public.set_report_card_count(t_support.id('S2'), t_support.id('si_pat'), 0, 2), 1, 't04_substitute her own session (Lake) is hers as its responsible supervisor, whatever she covers');
select t_support.denies($$select public.set_report_card_count(t_support.id('SAM'), t_support.id('si_am'), 1, 9)$$, '42501', 't04_substitute nor a session the coverage does not name', 'not allowed');
select t_support.eq(public.set_report_card_count(t_support.id('S3'), t_support.id('si_kim'), 1, 2), 2, 't04_substitute but Kim''s entry (class X, covered) is allowed');
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), t_support.id('si_dana'), 2, 1001)$$, '22023', 't04_substitute a count above 1000 is refused', 'invalid count');
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), t_support.id('si_dana'), 1, 5)$$, '40001', 't04_substitute a stale revision is refused', 'stale');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), t_support.id('si_jo'), 3, 9)$$, '42501', 't04_substitute Alex covers class A only: Jo''s entry also has class B, refused', 'not allowed');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), t_support.id('si_jo'), 3, 9)$$, '42501', 't04_substitute an instructor-capacity substitute never writes totals', 'not allowed');
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('S1')), 0::bigint, 't04_substitute and reads none of them');
select t_sched.at('2040-01-07 12:30:01');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), t_support.id('si_dana'), 3, 1)$$, '42501', 't04_substitute after the window closes the substitute loses it', 'not allowed');
select t_support.eq((select count(*) from public.report_card_counts where session_id = t_support.id('S1')), 0::bigint, 't04_substitute and no longer reads the totals');
select t_support.as_owner();
select t_sched.at('2040-01-06 12:00');

-- ---- an archived session refuses new writes ---------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select public.archive_session(t_support.id('SAM'));
select t_support.denies($$select public.replace_report_card_counts(t_support.id('SAM'), 1, '[]')$$, '55000', 't04_archive an archived session refuses new totals', 'archived');
select t_support.denies($$select public.set_report_card_count(t_support.id('SAM'), t_support.id('si_am'), 1, 1)$$, '55000', 't04_archive nor a single count', 'archived');
select t_support.eq((select card_count from public.report_card_counts where session_id = t_support.id('SAM')), 7, 't04_archive and the totals stay readable');
select t_support.as_owner();

-- ---- history: no truncate, no delete of a schedule entry that has a count -----------------------------------------------------------------------
select t_support.denies($$truncate public.report_card_counts$$, '42501', 't04_history totals are never truncated', 'truncated');
select t_support.denies($$delete from public.session_instructors where id = t_support.id('si_jo')$$, '42501', 't04_history a schedule entry with a count is never deleted');
select t_support.denies($$update public.report_card_count_sets set revision = revision + 5$$, '42501', 't04_history a count set moves one revision at a time', 'one revision');
select t_support.denies($$delete from public.report_card_count_sets$$, '42501', 't04_history a count set is never deleted', 'never deleted');

rollback;
