-- t04_60 review round for the content block (M5-4): service-only keyed enrolment registration (per-class
-- keys), the 200/300 bound, race-safe bounds, unpublished templates hidden from supervisors, uniform
-- denials, level and label text limits, report deletion (author within 24 hours while holding the tools,
-- the session's manager at any time), group deletion in an archived session, audit of report edits.
-- Fixture: fixtures/content_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_content.world();
select t_content.cedar_template();
select t_sched.at('2040-01-06 12:00');

-- ---- register_enrolments is service-role only and takes the acting account --------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies(format($$select * from public.register_enrolments(%L, t_support.id('cA'), array[t_content.key(1)])$$, t_support.uid(7)), '42501', 't04_actor an authenticated account cannot execute register_enrolments (service role only)', 'permission denied');
select t_support.as_anon();
select t_support.denies(format($$select * from public.register_enrolments(%L, t_support.id('cA'), array[t_content.key(1)])$$, t_support.uid(7)), '42501', 't04_actor nor anon', 'permission denied');
select t_support.as_service();
select t_support.check((select count(*) from public.register_enrolments(t_support.uid(7), t_support.id('cA'), array[t_content.key(1), t_content.key(2)]) where enrolment_id is not null) = 2, 't04_actor service role registers for an actor who holds the supervisor tools of the class');
select t_support.denies(format($$select * from public.register_enrolments(%L, t_support.id('cA'), array[t_content.key(3)])$$, t_support.uid(5)), '42501', 't04_actor an instructor actor is refused (live authority checked inside)', 'not allowed');
select t_support.denies(format($$select * from public.register_enrolments(%L, t_support.id('cA'), array[t_content.key(3)])$$, t_support.uid(4)), '42501', 't04_actor a designated supervisor without this class is refused', 'not allowed');
select t_support.denies($$select * from public.register_enrolments(null, t_support.id('cA'), array[t_content.key(3)])$$, '42501', 't04_actor a null actor is refused', 'not allowed');
select t_support.denies($$select * from public.register_enrolments(gen_random_uuid(), t_support.id('cA'), array[t_content.key(3)])$$, '42501', 't04_actor an unknown actor is refused', 'not allowed');
select t_support.denies(format($$select * from public.register_enrolments(%L, gen_random_uuid(), array[t_content.key(3)])$$, t_support.uid(7)), '42501', 't04_actor an unknown class reads the same', 'not allowed');
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'enrolments_registered' and actor_account_id = t_support.uid(7) and subject_id = t_support.uid(7)), 1::bigint, 't04_actor the registration is audited with the actor as subject');
select t_support.eq((select count(*) from public.audit_events where action = 'enrolments_registered' and (scope::text like '%' || t_content.key(1) || '%' or scope::text ~ 'match_key|class_id|enrolment')), 0::bigint, 't04_actor and the audit row holds ids of the scope only, never a key');
select t_support.eq((select count(*) from public.audit_events where action = 'enrolments_registered' and actor_account_id = t_support.uid(5)), 0::bigint, 't04_actor a refused call writes no allowed audit row');

-- ---- keys are per class ------------------------------------------------------------------------------------------------------------
select t_support.as_service();
create temp table t_k as select 'a'::text as w, * from public.register_enrolments(t_support.uid(7), t_support.id('cA'), array[t_content.key(50)])
  union all select 'b', * from public.register_enrolments(t_support.uid(7), t_support.id('cB'), array[t_content.key(50)]);
select t_support.as_owner();
select t_support.check((select count(distinct enrolment_id) from t_k) = 2 and (select count(*) from t_k where enrolment_id is null) = 0, 't04_perclass the same key in two classes of one session gives two independent enrolments');
select t_support.eq((select count(*) from public.enrolment_aliases where match_key = t_content.key(50)), 2::bigint, 't04_perclass and two aliases, one per class');
select t_support.denies($$insert into public.enrolment_aliases (session_id, class_id, enrolment_id, match_key) values (t_support.id('S1'), t_support.id('cA'), (select id from public.enrolments where class_id = t_support.id('cA') limit 1), repeat('c', 64))$$, '23505', 't04_perclass an enrolment has only one alias');
select t_support.denies($$with e as (insert into public.enrolments (session_id, class_id, created_by_account_id) values (t_support.id('S1'), t_support.id('cA'), t_support.uid(7)) returning id) insert into public.enrolment_aliases (session_id, class_id, enrolment_id, match_key) select t_support.id('S1'), t_support.id('cA'), e.id, t_content.key(50) from e$$, '23505', 't04_perclass a key is unique within a class');
select t_support.as_service();
select t_support.eq((select enrolment_id from public.register_enrolments(t_support.uid(7), t_support.id('cA'), array[t_content.key(50)])), (select enrolment_id from t_k where w = 'a'), 't04_perclass a key already registered in the same class returns its existing id (idempotent)');
select t_support.eq((select count(*) from public.register_enrolments(t_support.uid(7), t_support.id('cA'), array[t_content.key(51), t_content.key(51)]) where enrolment_id is null), 2::bigint, 't04_perclass a key repeated inside one call is returned null for review');
select t_support.as_owner();
select t_support.eq((select count(*) from public.enrolment_aliases where match_key = t_content.key(51)), 0::bigint, 't04_perclass and nothing was created for it');

-- ---- 200 keys into an empty class, 300 in all, the 301st refused ---------------------------------------------------------------
select t_support.as_service();
select t_support.succeeds($$select count(*) from public.register_enrolments(t_support.uid(12), t_support.id('cX'), (select array_agg(t_content.key(g)) from generate_series(1000, 1199) g))$$, 't04_bound 200 keys in one call into an empty class are all registered');
select t_support.as_owner();
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cX')), 200::bigint, 't04_bound and the class holds 200');
select t_support.as_service();
select t_support.eq((select count(*) from public.register_enrolments(t_support.uid(12), t_support.id('cX'), (select array_agg(t_content.key(g)) from generate_series(1200, 1299) g)) where enrolment_id is not null), 100::bigint, 't04_bound 100 more reach exactly 300');
select t_support.denies(format($$select * from public.register_enrolments(%L, t_support.id('cX'), array[t_content.key(1300)])$$, t_support.uid(12)), '55000', 't04_bound the 301st enrolment of the class is refused', 'too many');
select t_support.eq((select count(*) from public.register_enrolments(t_support.uid(12), t_support.id('cX'), array[t_content.key(1000), t_content.key(1001)]) where enrolment_id is not null), 2::bigint, 't04_bound but keys already in the class are still returned at the bound');
select t_support.as_owner();
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cX')), 300::bigint, 't04_bound the class holds exactly 300');

-- ---- levels and labels are short plain text ------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'Emma Tremblay - 2015-03-02')$$, '22023', 't04_text a level with a name and a birth date is refused', 'invalid level');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), '2015-03-02')$$, '22023', 't04_text a date-like level is refused', 'invalid level');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), '03/02/15')$$, '22023', 't04_text a short date-like level is refused', 'invalid level');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), '12345678')$$, '22023', 't04_text a long digit run is refused', 'invalid level');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'Swimmer (2)')$$, '22023', 't04_text characters beyond letters digits space and + - / . are refused', 'invalid level');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), repeat('a', 41))$$, '22023', 't04_text more than 40 characters are refused', 'invalid level');
select public.set_class_level(t_support.id('cA'), 'Swimmer 2+/3.5');
select t_support.check(true, 't04_text a plain level is accepted');
select t_support.as_owner();
select t_support.denies($$update public.roster_class_level_edits set level = 'Emma Tremblay 2015-03-02' where class_id = t_support.id('cA')$$, '23514', 't04_text the table refuses it too, even for the owner');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), repeat('a', 61), 1::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '22023', 't04_text a group label beyond 60 characters is refused', 'invalid group');
select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), repeat('a', 60), 1::smallint, array[t_support.id('cA')], array[]::uuid[], 0);
select t_support.check(true, 't04_text a 60 character label is accepted');
select t_support.as_owner();

-- ---- number field bounds ---------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select t_support.denies(format($$select public.save_report_template_draft(t_support.id('T'), 2, %L::jsonb)$$, jsonb_build_array(jsonb_build_object('id','n','type','number','label','N','min', ('0.' || repeat('1', 5000))::numeric))::text), '22023', 't04_digits a number minimum with thousands of decimal digits is refused', 'valid list');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"n","type":"number","label":"N","max":12345678901234567890.5}]')$$, '22023', 't04_digits a maximum beyond 20 characters is refused', 'valid list');
select t_support.check(public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"n","type":"number","label":"N","min":-1.5,"max":999999.25}]') = 3, 't04_digits sane bounds are accepted');
select t_support.as_owner();

-- ---- unpublished templates are invisible to supervisors; managers read them --------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
insert into t_support.ids values ('TX', public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Not yet published'));
select t_support.eq((select count(*) from public.report_templates where id = t_support.id('TX')), 1::bigint, 't04_unpub the managing programmer reads the unpublished template');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.report_templates where id = t_support.id('TX')), 0::bigint, 't04_unpub a supervisor of a session at Cedar does not see its title');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('TX'), '{}')$$, '42501', 't04_unpub submitting on it is the uniform denial, same as an unknown template', 'not allowed');
select t_support.as_user(t_support.uid(2));
select public.save_report_template_draft(t_support.id('TX'), 1, '[{"id":"a","type":"text","label":"A"}]');
select public.publish_report_template(t_support.id('TX'), 2);
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.report_templates where id = t_support.id('TX')), 1::bigint, 't04_unpub once published the supervisor sees it');
select t_support.as_owner();

-- ---- bounds: 100 templates per scope, 200 versions per template, 50 groups ------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select count(public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Bulk ' || g))
  from generate_series(1, 100 - (select count(*) from public.report_templates where centre_id = t_support.id('cedar'))::integer) g;
select t_support.eq((select count(*) from public.report_templates where centre_id = t_support.id('cedar')), 100::bigint, 't04_limit a centre scope holds 100 templates');
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'One too many')$$, '55000', 't04_limit the 101st template of the scope is refused', 'too many');
select t_support.as_owner();
select t_support.as_user(t_support.uid(2));
select count(public.publish_report_template(t_support.id('TX'), 2)) from generate_series(1, 199);
select t_support.eq((select latest_version_no from public.report_templates where id = t_support.id('TX')), 200, 't04_limit a template holds 200 versions');
select t_support.denies($$select public.publish_report_template(t_support.id('TX'), 2)$$, '55000', 't04_limit the 201st version is refused', 'too many versions');
select t_support.as_user(t_support.uid(7));
select count(public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'Group ' || g, 1::smallint, array[t_support.id('cA')], array[]::uuid[], 0)) from generate_series(1, 49) g;
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'Group 51', 1::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '55000', 't04_limit the 51st group of an owner in a session is refused', 'too many groups');
select t_support.as_owner();

-- ---- totals: entry of another session, first-save revision ------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select t_support.denies(format($$select public.set_report_card_count(t_support.id('S1'), %L, 0, 3)$$, t_support.id('si_am')), '42501', 't04_entry a manager naming an entry of another session gets the uniform denial, not a foreign key error', 'not allowed');
select t_support.denies($$select public.set_report_card_count(t_support.id('S1'), gen_random_uuid(), 0, 3)$$, '42501', 't04_entry nor an unknown entry', 'not allowed');
select t_support.denies(format($$select public.set_report_card_count(t_support.id('SAM'), %L, 1, 3)$$, t_support.id('si_am')), '40001', 't04_first the first save of a session must name revision 0 (1 is stale)', 'reload');
select t_support.denies(format($$select public.set_report_card_count(t_support.id('SAM'), %L, null, 3)$$, t_support.id('si_am')), '40001', 't04_first nor null', 'reload');
select t_support.eq(public.set_report_card_count(t_support.id('SAM'), t_support.id('si_am'), 0, 3), 1, 't04_first revision 0 saves the first total');
select t_support.as_owner();

-- ---- group deletion in an archived session is allowed (cleanup) -------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('GA', gen_random_uuid());
select public.save_custom_roster_group(t_support.id('GA'), t_support.id('SAM'), 'Morning group', 6::smallint, array[t_support.id('cAM')], array[]::uuid[], 0);
select public.archive_session(t_support.id('SAM'));
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('SAM'), 'x', 1::smallint, array[t_support.id('cAM')], array[]::uuid[], 0)$$, '55000', 't04_archive an archived session refuses a new group', 'archived');
select t_support.succeeds($$select public.delete_custom_roster_group(t_support.id('GA'), 1)$$, 't04_archive but the owner may delete a group of an archived session (removing roster-derived data is cleanup)');
select t_support.as_owner();
select t_support.eq((select count(*) from public.custom_roster_groups where id = t_support.id('GA')), 0::bigint, 't04_archive and it is gone');

-- ---- a class dropped by replace_classes accepts no write ------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
create temp table t_pm as select * from t_content.reg(t_support.id('cPM'), array[t_content.key(60)]);
grant all on t_pm to public;
select public.set_class_level(t_support.id('cPM'), 'Swimmer 1');
select count(*) from public.replace_classes(t_support.id('SPM'), '[]', t_sched.rev(t_support.id('SPM')));
select t_support.denies($$select * from t_content.reg(t_support.id('cPM'), array[t_content.key(61)])$$, '55000', 't04_inactive register_enrolments refuses a dropped class', 'not active');
select t_support.denies($$select public.set_class_level(t_support.id('cPM'), 'Swimmer 2')$$, '55000', 't04_inactive set_class_level refuses a dropped class', 'not active');
select t_support.denies($$select public.set_enrolment_level(t_support.id('cPM'), (select enrolment_id from t_pm), 'Swimmer 2')$$, '55000', 't04_inactive set_enrolment_level refuses a dropped class', 'not active');
select t_support.as_owner();

-- ---- audit of report edits ------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('RE', public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1()));
select public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1(), t_support.id('RE'), 1);
select t_support.as_owner();
select t_support.eq((select count(*) from public.audit_events where action = 'report_edited' and subject_id = t_support.id('RE')), 1::bigint, 't04_audit an edit of a report writes an audit row');
select t_support.eq((select count(*) from public.audit_events where action = 'report_submitted' and subject_id = t_support.id('RE')), 1::bigint, 't04_audit as does the submission');
select t_support.eq((select count(*) from public.audit_events where action in ('template_created', 'template_published') and subject_id = t_support.id('T')), 2::bigint, 't04_audit template actions use the contract vocabulary (created, published)');
select t_support.eq((select count(*) from public.audit_events where action ~ '^report_template_'), 0::bigint, 't04_audit and no action keeps the old report_template_ names');
select t_support.eq((select count(*) from public.audit_events where scope::text ~* '(answers|body|label|level|hash|key)'), 0::bigint, 't04_audit no audit row of the block carries a payload field');

-- ---- delete_report_submission ------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('RD', public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1()));
select t_support.denies($$select public.delete_report_submission(t_support.id('RD'), 5)$$, '40001', 't04_delete a stale revision is refused', 'stale');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.delete_report_submission(t_support.id('RD'), 1)$$, '42501', 't04_delete an instructor cannot delete a report', 'not allowed');
select t_support.denies($$select public.delete_report_submission(gen_random_uuid(), 1)$$, '42501', 't04_delete an unknown id reads the same', 'not allowed');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.delete_report_submission(t_support.id('RD'), 1)$$, '42501', 't04_delete a programmer outside the scope cannot', 'not allowed');
select t_support.as_anon();
select t_support.denies($$select public.delete_report_submission(t_support.id('RD'), 1)$$, '42501', 't04_delete anon cannot');
select t_support.as_user(t_support.uid(7));
select public.delete_report_submission(t_support.id('RD'), 1);
select t_support.as_owner();
select t_support.eq((select count(*) from public.report_submissions where id = t_support.id('RD')), 0::bigint, 't04_delete the responsible supervisor deletes (hard delete)');
select t_support.eq((select count(*) from public.audit_events where action = 'report_deleted' and subject_id = t_support.id('RD') and scope ? 'session_id' and not scope ? 'answers'), 1::bigint, 't04_delete and an audit row with ids only is written');

-- the overseeing programmer in scope may delete too
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('RP', public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1()));
select t_support.as_user(t_support.uid(2));
select t_support.succeeds($$select public.delete_report_submission(t_support.id('RP'), 1)$$, 't04_delete the overseeing programmer in scope deletes a report');
select t_support.as_owner();
select t_support.eq((select count(*) from public.report_submissions where id = t_support.id('RP')), 0::bigint, 't04_delete the overseeing programmer in scope deletes a report');

-- a covering substitute authors; the 24 hour rule; a manager outlives the author's tools
select t_support.as_user(t_support.uid(7));
select t_sched.at('2040-01-06 20:00');
insert into t_support.ids select 'rsA', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4), array[t_support.id('mA')]);
select t_sched.at('2040-01-07 09:30');
select t_support.as_user(t_support.uid(4));
select public.accept_coverage(t_support.id('rsA'), 1);
select t_sched.at('2040-01-07 10:00');
insert into t_support.ids values ('RA1', public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1()));
insert into t_support.ids values ('RA2', public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1()));
select t_support.as_owner();
-- an old report by the same author, 25 hours before the clock (made directly: time cannot give a
-- substitute tools for more than a shift)
insert into public.report_submissions (session_id, template_id, version_no, author_account_id, answers, created_at, updated_at)
  values (t_support.id('S1'), t_support.id('T'), 1, t_support.uid(4), t_content.answers_v1(), app_private.clock() - interval '25 hours', app_private.clock() - interval '25 hours');
insert into t_support.ids select 'RA3', id from public.report_submissions where created_at < app_private.clock() - interval '24 hours';
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.delete_report_submission(t_support.id('RA3'), 1)$$, '42501', 't04_delete an author may not delete after 24 hours (not a manager)', 'not allowed');
select public.delete_report_submission(t_support.id('RA1'), 1);
select t_support.eq((select count(*) from public.report_submissions where id = t_support.id('RA1')), 0::bigint, 't04_delete the author deletes within 24 hours while holding the tools');
select t_sched.at('2040-01-07 13:00');
select t_support.denies($$select public.delete_report_submission(t_support.id('RA2'), 1)$$, '42501', 't04_delete an author who lost the tools cannot delete', 'not allowed');
select t_support.eq((select count(*) from public.report_submissions), 0::bigint, 't04_delete and reads nothing');
select t_support.as_user(t_support.uid(7));
select t_support.check((select count(*) from public.report_submissions where id = t_support.id('RA2')) = 1, 't04_delete the manager still reads the report of an author who lost the tools');
select t_support.denies($$select public.submit_report(t_support.id('S1'), t_support.id('T'), '{}', t_support.id('RA2'), 1)$$, '42501', 't04_delete but cannot edit it (nobody but the author edits)', 'not allowed');
select public.delete_report_submission(t_support.id('RA2'), 1);
select t_support.as_owner();
select t_support.eq((select count(*) from public.report_submissions where id = t_support.id('RA2')), 0::bigint, 't04_delete and deletes it');

-- archived session: authors refused, managers may remove
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(4));
insert into t_support.ids values ('RA4', public.submit_report(t_support.id('S1'), t_support.id('T'), t_content.answers_v1()));
select t_support.as_user(t_support.uid(7));
select public.archive_session(t_support.id('S1'));
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.delete_report_submission(t_support.id('RA4'), 1)$$, '42501', 't04_delete an author may not delete in an archived session (the covering tools end with the archive)', 'not allowed');
select t_support.as_user(t_support.uid(7));
select t_support.succeeds($$select public.delete_report_submission(t_support.id('RA4'), 1)$$, 't04_delete but the manager may remove it (privacy removal)');
select t_support.as_owner();
select t_support.eq((select count(*) from public.report_submissions where id = t_support.id('RA4')), 0::bigint, 't04_delete and it is gone');
select t_support.denies($$delete from public.report_submissions where session_id = t_support.id('S1')$$, '42501', 't04_delete a plain delete is still refused, even for the owner', 'only through');
select t_support.check(true, 't04_end review fixes complete');
rollback;
