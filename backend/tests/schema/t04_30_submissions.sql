-- t04_30 report submissions (M5-4): bound to a session and an exact template version, program and
-- place mismatch refused, bounded and validated answers, who may read (the supervisor tools of the
-- session and an overseeing programmer; an author who lost the tools reads nothing), substitute window,
-- archived session, per-session bound. Fixture: fixtures/content_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_content.world();
select t_content.cedar_template();
select t_sched.at('2040-01-06 12:00');

-- more templates: Lake (programmer 14), Camps family (13), North family (12), one never published
select t_support.as_user(t_support.uid(14));
insert into t_support.ids values ('TL', public.create_report_template(t_support.id('swimming'), t_support.id('lake'), null, 'Lake report'));
select public.save_report_template_draft(t_support.id('TL'), 1, '[{"id":"a","type":"text","label":"A"}]');
select public.publish_report_template(t_support.id('TL'), 2);
select t_support.as_user(t_support.uid(13));
insert into t_support.ids values ('TC', public.create_report_template(t_support.id('camps'), null, t_support.id('north'), 'Camps report'));
select public.save_report_template_draft(t_support.id('TC'), 1, '[{"id":"a","type":"text","label":"A"}]');
select public.publish_report_template(t_support.id('TC'), 2);
select t_support.as_user(t_support.uid(12));
insert into t_support.ids values ('TN', public.create_report_template(t_support.id('swimming'), null, t_support.id('north'), 'North report'));
select public.save_report_template_draft(t_support.id('TN'), 1, '[{"id":"a","type":"text","label":"A"}]');
select public.publish_report_template(t_support.id('TN'), 2);
insert into t_support.ids values ('TU', public.create_report_template(t_support.id('swimming'), null, t_support.id('north'), 'Unpublished'));
select t_support.as_owner();

-- ---- who may submit --------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('R1', public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1()));
select t_support.check(true, 't04_submit the responsible supervisor submits a report for the session');
select t_support.eq((select version_no from public.report_submissions where id = t_support.id('R1')), 1, 't04_submit it binds the latest published version');
select t_support.eq((select author_account_id from public.report_submissions where id = t_support.id('R1')), t_support.uid(7), 't04_submit and the author');
select t_support.denies($$select public.submit_report(t_support.id('S2'), t_support.id('T'), t_content.answers_v1())$$, '42501', 't04_submit Casey cannot submit for Priya''s session', 'not allowed');
select t_support.denies($$select public.submit_report(gen_random_uuid(), t_support.id('T'), t_content.answers_v1())$$, '42501', 't04_submit an unknown session reads like a forbidden one', 'not allowed');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1())$$, '42501', 't04_submit another designated supervisor (no duty here) is refused', 'not allowed');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1())$$, '42501', 't04_submit a linked instructor is refused', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1())$$, '42501', 't04_submit an overseeing programmer reads but does not author', 'not allowed');
select t_support.as_anon();
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1())$$, '42501', 't04_submit anon cannot execute');
select t_support.as_owner();

-- ---- mismatch of program and place ---------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TL'), '{"a":"x"}')$$, '42501', 't04_mismatch a Lake template cannot be used for a Cedar session', 'not allowed');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TC'), '{"a":"x"}')$$, '42501', 't04_mismatch a Camps template cannot be used for a Swimming session', 'not allowed');
select t_support.denies($$select public.submit_report(t_support.id('S1'), gen_random_uuid(), '{"a":"x"}')$$, '42501', 't04_mismatch an unknown template reads the same', 'not allowed');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TU'), '{"a":"x"}')$$, '42501', 't04_mismatch a template with no published version answers the uniform denial (a supervisor cannot see it)', 'not allowed');
select t_support.check(public.submit_report(t_support.id('S1'), t_support.id('TN'), '{"a":"x"}') is not null, 't04_mismatch a family template covers a session at a centre of the family');
select t_support.as_user(t_support.uid(11));
select t_support.denies($$select public.submit_report(t_support.id('S2'), t_support.id('TN'), '{"a":"x"}')$$, '42501', 't04_mismatch but not a session at a centre outside the family (Lake)', 'not allowed');
select t_support.as_owner();
select t_support.denies($$insert into public.report_submissions (session_id, template_id, version_no, author_account_id, answers) values (t_support.id('S2'), t_support.id('T'), 1, t_support.uid(11), '{}')$$, '23514', 't04_mismatch the table guard refuses it even for the owner', 'does not belong');
select t_support.denies($$insert into public.report_submissions (session_id, template_id, version_no, author_account_id, answers) values (t_support.id('S1'), t_support.id('T'), 7, t_support.uid(7), '{}')$$, '23503', 't04_mismatch a version that does not exist is refused by the key');
select t_support.denies($$update public.report_submissions set session_id = t_support.id('S3') where id = t_support.id('R1')$$, '42501', 't04_mismatch a report never moves to another session', 'never changes');

-- ---- bounded and validated answers ------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"ok","incident":false,"extra":"x"}')$$, '22023', 't04_answers an unknown key is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"ok"}')$$, '22023', 't04_answers a missing required answer is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"call 416-555-0100","incident":false}')$$, '22023', 't04_answers phone-like text is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"write to a@example.test","incident":false}')$$, '22023', 't04_answers email-like text is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), jsonb_build_object('summary', repeat('x', 501), 'incident', false))$$, '22023', 't04_answers text beyond the field bound is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"ok","incident":false,"lane_use":"nope"}')$$, '22023', 't04_answers a choice that is not offered is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"ok","incident":"no"}')$$, '22023', 't04_answers a wrong type is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"ok","incident":false,"staffing":[{"role":"g","count":99}]}')$$, '22023', 't04_answers a table cell beyond its maximum is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"ok","incident":false,"staffing":[{"role":"g","count":1},{"role":"g","count":1},{"role":"g","count":1},{"role":"g","count":1},{"role":"g","count":1},{"role":"g","count":1}]}')$$, '22023', 't04_answers more table rows than allowed are refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"summary":"ok","incident":false,"staffing":[{"who":"x"}]}')$$, '22023', 't04_answers a table cell of an unknown column is refused', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '[]')$$, '22023', 't04_answers answers must be an object', 'object');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), null)$$, '22023', 't04_answers null answers are refused', 'object');
select t_support.as_owner();
select t_support.denies($$update public.report_submissions set answers = '{"summary":"x","incident":false,"zzz":1}' where id = t_support.id('R1')$$, '23514', 't04_answers the table guard validates answers for the owner too', 'do not fit');

-- ---- reading ------------------------------------------------------------------------------------------------------------------------
create temp table t_readers (n integer, expect bigint);
grant all on t_readers to public;
insert into t_readers values (7, 2), (2, 2), (12, 2), (3, 0), (13, 0), (14, 0), (4, 0), (5, 0), (10, 0), (9, 0), (11, 0), (15, 0), (8, 0);
do $$
declare r record;
begin
  for r in select * from t_readers order by n loop
    perform t_support.as_user(t_support.uid(r.n));
    perform t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S1')), r.expect,
      't04_read account ' || r.n || ' sees ' || r.expect || ' of the reports of S1');
  end loop;
  perform t_support.as_owner();
end $$;
select t_support.as_anon();
select t_support.denies($$select count(*) from public.report_submissions$$, '42501', 't04_read anon cannot read reports');
select t_support.as_owner();

-- ---- update: author only, revision, version stays bound ----------------------------------------------------------------------------
select t_support.as_user(t_support.uid(12));
select t_support.eq(public.save_report_template_draft(t_support.id('TN'), 2, '[{"id":"a","type":"text","label":"A"}]'), 3, 't04_version a programmer edits a draft');
select t_support.eq(public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"other","type":"text","label":"Other","required":true}]'), 3, 't04_version the programmer drafts a new version of T');
select t_support.eq(public.publish_report_template(t_support.id('T'), 3), 2, 't04_version and publishes V2');
select t_support.as_user(t_support.uid(7));
select t_support.eq(public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1(), t_support.id('R1'), 1) , t_support.id('R1'), 't04_version the author saves again: the report keeps version 1');
select t_support.as_owner();
select t_support.eq((select version_no || ':' || revision from public.report_submissions where id = t_support.id('R1')), '1:2', 't04_version still bound to V1 at revision 2');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1(), t_support.id('R1'), 1)$$, '40001', 't04_version a stale revision is refused', 'stale');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1(), t_support.id('R1'), null)$$, '40001', 't04_version a missing revision is stale');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"x"}', t_support.id('R1'), 2)$$, '22023', 't04_version V2 answers do not fit a report bound to V1', 'do not fit');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TN'), t_content.answers_v1(), t_support.id('R1'), 2)$$, '42501', 't04_version the template of an existing report cannot be swapped', 'not allowed');
select t_support.denies($$select public.submit_report(t_support.id('S3'), t_support.id('T'), t_content.answers_v1(), t_support.id('R1'), 2)$$, '42501', 't04_version nor the session', 'not allowed');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"fresh"}', null, 1)$$, '40001', 't04_version a new report for a stale template version is refused even if its answers fit the latest version', 'version 1 is stale');
insert into t_support.ids values ('R2', public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"fresh"}', null, 2));
select t_support.as_owner();
select t_support.eq((select version_no from public.report_submissions where id = t_support.id('R2')), 2, 't04_version a new report binds the latest version (V2)');
select t_support.eq((select fields -> 0 ->> 'id' from public.report_template_versions where template_id = t_support.id('T') and version_no = (select version_no from public.report_submissions where id = t_support.id('R1'))), 'summary', 't04_version the old report still renders its V1 questions');

-- ---- a substitute supervisor inside the window --------------------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids select 'rs', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(11));
select t_support.as_user(t_support.uid(11));
select t_sched.at('2040-01-07 08:00');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"x"}')$$, '42501', 't04_substitute before the window opens Priya is refused', 'not allowed');
select t_support.eq((select count(*) from public.report_submissions), 0::bigint, 't04_substitute and reads nothing');
select t_sched.at('2040-01-07 09:30');
select public.accept_coverage(t_support.id('rs'), 1);
select t_support.check(public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"by the substitute"}') is not null, 't04_substitute inside the window the supervisor substitute submits for the covered session');
select t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S1')), 4::bigint, 't04_substitute and reads the reports of the covered session');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"x"}', t_support.id('R2'), 1)$$, '42501', 't04_substitute but cannot edit another author''s report', 'not allowed');
select t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S2')), 0::bigint, 't04_substitute and not the reports of her own other session');
select t_sched.at('2040-01-07 12:29:59');
select t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S1')), 4::bigint, 't04_substitute one second before the end she still reads');
select t_sched.at('2040-01-07 12:30:01');
select t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S1')), 0::bigint, 't04_substitute after the window closes she reads nothing');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"x"}')$$, '42501', 't04_substitute and cannot submit', 'not allowed');
select t_support.as_owner();
select t_sched.at('2040-01-06 12:00');

-- ---- the responsible supervisor changes: the old one (the author) loses access at once ---------------------------------------------------------
select t_support.as_user(t_support.uid(12));
select public.assign_session_supervisor(t_support.id('S1'), t_support.id('des4'), t_sched.rev(t_support.id('S1')));
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S1')), 0::bigint, 't04_author the author who is no longer responsible reads none of his reports');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1(), t_support.id('R1'), 2)$$, '42501', 't04_author nor edits his own report', 'not allowed');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S1')), 4::bigint, 't04_author the new responsible supervisor reads them');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1(), t_support.id('R1'), 2)$$, '42501', 't04_author but cannot edit another author''s report', 'not allowed');

-- ---- archived session ---------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(4));
select t_support.check(public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"before archive"}') is not null, 't04_archive before archiving the supervisor can still submit');
select public.archive_session(t_support.id('S1'));
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{"other":"x"}')$$, '55000', 't04_archive an archived session refuses a new report', 'archived');
select t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S1')), 5::bigint, 't04_archive history stays readable');
select t_support.as_owner();

-- ---- per-session bound, no delete ---------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
do $$
declare i integer;
begin
  for i in 1..19 loop perform public.submit_report(t_support.id('S3'), t_support.id('T'), '{"other":"x"}'); end loop;
end $$;
select t_support.eq((select count(*) from public.report_submissions where session_id = t_support.id('S3')), 19::bigint, 't04_bound nineteen reports stand');
select public.submit_report(t_support.id('S3'), t_support.id('T'), '{"other":"x"}');
select t_support.denies($$select public.submit_report(t_support.id('S3'), t_support.id('T'), '{"other":"x"}')$$, '55000', 't04_bound the twenty-first report of a session is refused', 'too many');
select t_support.as_owner();
select t_support.denies($$delete from public.report_submissions where id = t_support.id('R1')$$, '42501', 't04_bound a report is never deleted by a plain statement, even by the owner', 'only through delete_report_submission');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$delete from public.report_submissions where session_id = t_support.id('S1')$$, '42501', 't04_bound authenticated has no DELETE grant');
select t_support.denies($$update public.report_submissions set answers = '{}'$$, '42501', 't04_bound nor UPDATE');
select t_support.denies($$insert into public.report_submissions (session_id, template_id, version_no, author_account_id, answers) values (t_support.id('S1'), t_support.id('T'), 1, t_support.uid(4), '{}')$$, '42501', 't04_bound nor INSERT: only the RPC writes');
select t_support.as_owner();

rollback;
