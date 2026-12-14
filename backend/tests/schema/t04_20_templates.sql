-- t04_20 report templates (M5-4, migrations 0201, 0210, 0220): scope on every draft change and
-- publication, immutable versions, atomic publish, survival of the author's departure, Camps and
-- single-centre limits, stale drafts. Fixture: fixtures/content_world.sql on schedule_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_content.world();

-- ---- creation and scope -------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
insert into t_support.ids values ('T', public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Session report'));
select t_support.eq((select revision from public.report_template_drafts where template_id = t_support.id('T')), 1, 't04_template the new template has an empty draft at revision 1');
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('maple'), null, 'Other')$$, '42501', 't04_scope the Cedar programmer cannot create a template for Maple', 'not allowed');
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), null, t_support.id('north'), 'Family')$$, '42501', 't04_scope a single-centre programmer cannot create a family template', 'not allowed');
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), t_support.id('north'), 'Both')$$, '22023', 't04_scope exactly one of centre and family', 'exactly one');
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), null, null, 'None')$$, '22023', 't04_scope neither centre nor family is refused', 'exactly one');
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Mail me at a@example.test')$$, '22023', 't04_text an email-like title is refused', 'invalid title');
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, '  ')$$, '22023', 't04_text a blank title is refused', 'invalid title');
select t_support.as_user(t_support.uid(13));
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Camps programmer')$$, '42501', 't04_scope a Camps-only programmer cannot create a Swimming template at Cedar', 'not allowed');
select t_support.as_user(t_support.uid(12));
insert into t_support.ids values ('TF', public.create_report_template(t_support.id('swimming'), null, t_support.id('north'), 'North report'));
select t_support.check(true, 't04_scope the North family programmer creates a family template');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Instructor')$$, '42501', 't04_scope an instructor cannot create a template', 'not allowed');
select t_support.as_anon();
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Anon')$$, '42501', 't04_scope anon cannot execute the RPC');
select t_support.denies($$select count(*) from public.report_templates$$, '42501', 't04_scope anon cannot read templates');
select t_support.as_owner();

-- ---- drafts: stale revision, validation, scope on every change ------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select t_support.eq(public.save_report_template_draft(t_support.id('T'), 1, t_content.fields_v1()), 2, 't04_draft saving at the current revision returns the next one');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 1, t_content.fields_v1())$$, '40001', 't04_draft a stale revision is refused (a second tab)', 'stale');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), null, t_content.fields_v1())$$, '40001', 't04_draft a null revision is stale');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"a","type":"text","label":"A","extra":1}]')$$, '22023', 't04_draft an unknown key is refused (allow-list)', 'valid list');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"a","type":"text","label":"Phone 416-555-0100"}]')$$, '22023', 't04_draft a phone-like label is refused', 'valid list');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"a","type":"blob","label":"A"}]')$$, '22023', 't04_draft an unknown field type is refused', 'valid list');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"a","type":"text","label":"A"},{"id":"a","type":"text","label":"B"}]')$$, '22023', 't04_draft duplicate field ids are refused', 'valid list');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"a","type":"choice","label":"A","choices":[{"id":"x","label":"X"}]}]')$$, '22023', 't04_draft a choice needs at least two choices', 'valid list');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '{"id":"a"}')$$, '22023', 't04_draft fields must be a list', 'valid list');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, (select jsonb_agg(jsonb_build_object('id', 'f' || g, 'type', 'text', 'label', 'F')) from generate_series(1, 101) g))$$, '22023', 't04_draft more than 100 fields are refused', 'valid list');
select t_support.eq((select revision from public.report_template_drafts where template_id = t_support.id('T')), 2, 't04_draft refused saves leave the revision alone');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[]')$$, '42501', 't04_scope the Maple programmer cannot edit the Cedar draft', 'not allowed');
select t_support.denies($$select public.save_report_template_draft(gen_random_uuid(), 2, '[]')$$, '42501', 't04_scope an unknown template reads exactly like a forbidden one', 'not allowed');
select t_support.as_user(t_support.uid(13));
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[]')$$, '42501', 't04_scope a Camps programmer cannot edit a Swimming draft', 'not allowed');
select t_support.eq((select count(*) from public.report_template_drafts), 0::bigint, 't04_scope a Camps programmer sees no Swimming draft');
select t_support.eq((select count(*) from public.report_templates), 0::bigint, 't04_scope nor the Swimming templates');
select t_support.as_user(t_support.uid(14));
select t_support.eq((select count(*) from public.report_template_drafts), 0::bigint, 't04_scope the Lake programmer sees no Cedar draft');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.report_template_drafts) + (select count(*) from public.report_templates), 0::bigint, 't04_scope an instructor sees neither');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.report_template_drafts), 0::bigint, 't04_scope a supervisor never sees a draft');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[]')$$, '42501', 't04_scope a supervisor cannot edit a draft', 'not allowed');
select t_support.denies($$select public.publish_report_template(t_support.id('T'), 2)$$, '42501', 't04_scope nor publish', 'not allowed');
select t_support.as_user(t_support.uid(12));
select t_support.eq((select count(*) from public.report_template_drafts where template_id = t_support.id('T')), 1::bigint, 't04_scope the North family programmer reads the draft of a member centre');
select t_support.as_owner();

-- ---- publish: empty, stale, V1 -------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.publish_report_template(t_support.id('TF'), 2)$$, '42501', 't04_scope the Cedar programmer cannot publish the family template', 'not allowed');
select t_support.as_user(t_support.uid(12));
select t_support.denies($$select public.publish_report_template(t_support.id('TF'), 1)$$, '55000', 't04_publish an empty draft is not published', 'at least one field');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.publish_report_template(t_support.id('T'), 1)$$, '40001', 't04_publish a stale draft revision is refused', 'stale');
select t_support.eq(public.publish_report_template(t_support.id('T'), 2), 1, 't04_publish the first publication is version 1');
select t_support.as_owner();
select t_support.eq((select latest_version_no from public.report_templates where id = t_support.id('T')), 1, 't04_publish the template counts its versions');
select t_support.eq((select count(*) from public.audit_events where action = 'template_published' and subject_id = t_support.id('T')), 1::bigint, 't04_publish an audit row with the template id exists');
select t_support.eq((select count(*) from public.audit_events where action like 'report_template%' and (scope::text ~* '(mail|phone|label|title|@)')), 0::bigint, 't04_publish audit rows carry ids only');

-- ---- versions are immutable ---------------------------------------------------------------------------------------------
select t_support.denies($$update public.report_template_versions set title = 'X' where template_id = t_support.id('T')$$, '42501', 't04_immutable a published version cannot be updated, even by the owner', 'immutable');
select t_support.denies($$delete from public.report_template_versions where template_id = t_support.id('T')$$, '42501', 't04_immutable nor deleted', 'immutable');
select t_support.denies($$truncate public.report_submissions$$, '42501', 't04_immutable reports are never truncated', 'truncated');
select t_support.denies($$delete from public.report_templates where id = t_support.id('T')$$, '42501', 't04_immutable a template is never deleted', 'never deleted');
select t_support.denies($$update public.report_templates set centre_id = t_support.id('maple') where id = t_support.id('T')$$, '42501', 't04_immutable the scope of a template never changes', 'never change');
select t_support.denies($$update public.report_templates set latest_version_no = 5 where id = t_support.id('T')$$, '42501', 't04_immutable the version counter only moves by one', 'never change');
select t_support.denies($$delete from public.report_template_drafts where template_id = t_support.id('T')$$, '42501', 't04_immutable a draft is never deleted', 'never deleted');
select t_support.denies($$update public.report_template_drafts set revision = 9 where template_id = t_support.id('T')$$, '42501', 't04_immutable a draft moves one revision at a time', 'one revision');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$update public.report_template_versions set title = 'X' where template_id = t_support.id('T')$$, '42501', 't04_immutable authenticated holds no UPDATE on versions');
select t_support.denies($$insert into public.report_template_versions (template_id, version_no, title, fields) values (t_support.id('T'), 9, 'x', '[{"id":"a","type":"text","label":"A"}]')$$, '42501', 't04_immutable nor INSERT: only publish writes a version');
select t_support.as_owner();

-- ---- the author leaves; a successor publishes V2; the former programmer cannot --------------------------------------------
select t_support.as_user(t_support.uid(1));
select public.end_staff_role(t_support.id('prog2'), 'ended');
select t_support.as_owner();
select t_support.eq((select author_account_id from public.report_templates where id = t_support.id('T')), t_support.uid(2), 't04_departure the template still names its author for audit');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 2, '[]')$$, '42501', 't04_departure the former programmer cannot edit the draft (no old grant)', 'not allowed');
select t_support.denies($$select public.publish_report_template(t_support.id('T'), 2)$$, '42501', 't04_departure nor publish', 'not allowed');
select t_support.denies($$select public.create_report_template(t_support.id('swimming'), t_support.id('cedar'), null, 'Again')$$, '42501', 't04_departure nor create', 'not allowed');
select t_support.eq((select count(*) from public.report_templates) + (select count(*) from public.report_template_drafts) + (select count(*) from public.report_template_versions), 0::bigint, 't04_departure and reads neither template, draft nor version');
select t_support.as_user(t_support.uid(12));
select t_support.eq((select count(*) from public.report_template_versions where template_id = t_support.id('T')), 1::bigint, 't04_departure the successor reads V1');
select t_support.eq(public.save_report_template_draft(t_support.id('T'), 2, '[{"id":"summary","type":"long_text","label":"Summary","required":true},{"id":"notes","type":"text","label":"Notes"}]'), 3, 't04_departure the successor edits the draft made from V1');
select t_support.eq(public.publish_report_template(t_support.id('T'), 3), 2, 't04_departure and publishes version 2');
select t_support.as_owner();
select t_support.eq((select count(*) from public.report_template_versions where template_id = t_support.id('T')), 2::bigint, 't04_departure the template survived with both versions');
select t_support.eq((select jsonb_array_length(fields) from public.report_template_versions where template_id = t_support.id('T') and version_no = 1), 4, 't04_departure V1 still has its original four questions');
select t_support.eq((select jsonb_array_length(fields) from public.report_template_versions where template_id = t_support.id('T') and version_no = 2), 2, 't04_departure V2 has the new questions');

-- ---- supervisors read published versions of their scope only --------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.report_template_versions where template_id = t_support.id('T')), 2::bigint, 't04_read Casey (a session at Cedar) reads the published versions');
select t_support.eq((select count(*) from public.report_templates where id = t_support.id('T')), 1::bigint, 't04_read and the template row');
select t_support.eq((select count(*) from public.report_templates where id = t_support.id('TF')), 0::bigint, 't04_read but not the unpublished North family template (a supervisor sees a template once it has a published version)');
select t_support.as_user(t_support.uid(11));
select t_support.eq((select count(*) from public.report_templates), 0::bigint, 't04_read Priya (Lake only) reads no Cedar or North template');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.report_templates), 0::bigint, 't04_read Alex without a session in scope reads none (a citywide designation alone is not enough)');
select t_support.as_owner();

-- ---- scope re-checked after a family change ---------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(12));
select t_support.eq(public.save_report_template_draft(t_support.id('TF'), 1, '[{"id":"a","type":"text","label":"A"}]'), 2, 't04_family the family programmer edits the family draft');
select t_support.eq(public.publish_report_template(t_support.id('TF'), 2), 1, 't04_family and publishes it');
select t_support.as_user(t_support.uid(1));
select public.end_management_scope(t_support.id('scope12'), 'ended');
select t_support.as_user(t_support.uid(12));
select t_support.denies($$select public.publish_report_template(t_support.id('TF'), 2)$$, '42501', 't04_family once the scope ends the same programmer cannot publish again', 'not allowed');
select t_support.denies($$select public.save_report_template_draft(t_support.id('T'), 3, '[]')$$, '42501', 't04_family nor edit the Cedar draft any more', 'not allowed');
select t_support.as_owner();

rollback;
