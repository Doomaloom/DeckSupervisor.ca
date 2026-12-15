-- t04_15 curriculum, report card forms and maps (M5-4, migration 0200): versioned per program, a
-- form tied to its exact curriculum version of the same program, maps validated by an allow-list,
-- published rows immutable, read-only for signed-in accounts. Fixture: t_support.world().
\set ON_ERROR_STOP on
\o /dev/null
begin;
select t_support.world();
insert into public.programs (id, code, name) values ('00000000-0000-0000-0000-000000005002', 'camps', 'Camps');
insert into t_support.ids values ('camps', '00000000-0000-0000-0000-000000005002');

insert into t_support.ids values ('cv1', gen_random_uuid()), ('cv2', gen_random_uuid()), ('cvc', gen_random_uuid()), ('f1', gen_random_uuid());
insert into public.curriculum_versions (id, program_id, version) values
  (t_support.id('cv1'), t_support.id('swimming'), 'reportcards-v1-test'),
  (t_support.id('cv2'), t_support.id('swimming'), 'reportcards-v2'),
  (t_support.id('cvc'), t_support.id('camps'), 'reportcards-v1-test');
select t_support.check(true, 't04_curriculum two programs may use the same version label; each program has its own history');
select t_support.denies($$insert into public.curriculum_versions (program_id, version) values (t_support.id('swimming'), 'reportcards-v2')$$, '23505', 't04_curriculum a version label is unique within a program');
insert into public.curriculum_skills values (t_support.id('cv1'), 'LittleSplash1:1', 'LittleSplash1', '["LittleSplash1:1:1", "LittleSplash1:1:2"]');
select t_support.denies($$insert into public.curriculum_skills values (t_support.id('cv1'), 'x', 'L', '[{"text":"a name"}]')$$, '23514', 't04_curriculum criteria are machine tokens only (no free text)');
select t_support.denies($$insert into public.curriculum_skills values (t_support.id('cv1'), 'x', 'L', '"a"')$$, '23514', 't04_curriculum criteria must be a list');
select t_support.denies($$insert into public.curriculum_skills values (t_support.id('cv1'), repeat('s', 201), 'L', '[]')$$, '23514', 't04_curriculum skill ids are bounded');

insert into public.report_card_forms (id, program_id, form_version, pdf_ref, curriculum_version_id)
  values (t_support.id('f1'), t_support.id('swimming'), 99, 'sha256:0123abcd', t_support.id('cv1'));
select t_support.denies($$insert into public.report_card_forms (program_id, form_version, pdf_ref, curriculum_version_id) values (t_support.id('swimming'), 2, 'sha256:0123abcd', t_support.id('cvc'))$$, '23503', 't04_form a form cannot cite another program''s curriculum version');
select t_support.denies($$insert into public.report_card_forms (program_id, form_version, pdf_ref, curriculum_version_id) values (t_support.id('swimming'), 99, 'sha256:aa', t_support.id('cv2'))$$, '23505', 't04_form a form version number is unique within a program');
select t_support.denies($$insert into public.report_card_forms (program_id, form_version, pdf_ref, curriculum_version_id) values (t_support.id('swimming'), 3, '/var/data/card.pdf', t_support.id('cv2'))$$, '23514', 't04_form pdf_ref is an opaque reference, not a path');
select t_support.denies($$insert into public.report_card_forms (program_id, form_version, pdf_ref, curriculum_version_id) values (t_support.id('swimming'), 0, 'x', t_support.id('cv2'))$$, '23514', 't04_form form versions start at 1');
insert into public.report_card_form_maps values (t_support.id('f1'), 'ParentandTot1', '{"level":"ParentandTot1","fields":{"participant":{"page":"outside","x":1,"y":2}},"criteria":{},"nextLevel":[]}');
insert into public.report_card_form_maps values (t_support.id('f1'), 'ParentandTot2', '{"level":"ParentandTot2","fields":{},"criteria":{}}');
select t_support.check(true, 't04_form Parent and Tot levels share one form with a map each');
select t_support.denies($$insert into public.report_card_form_maps values (t_support.id('f1'), 'X', '{"level":"X","participantName":"a"}')$$, '23514', 't04_map an unknown key is refused (allow-list)');
select t_support.denies($$insert into public.report_card_form_maps values (t_support.id('f1'), 'X', '{"level":"X","fields":[]}')$$, '23514', 't04_map a key of the wrong JSON type is refused');
select t_support.denies($$insert into public.report_card_form_maps values (t_support.id('f1'), 'X', '[]')$$, '23514', 't04_map a map must be an object');
select t_support.denies($$insert into public.report_card_form_maps values (t_support.id('f1'), 'ParentandTot1', '{}')$$, '23505', 't04_map one map per form and level');

-- history is immutable
select t_support.denies($$update public.report_card_forms set pdf_ref = 'other' where id = t_support.id('f1')$$, '42501', 't04_immutable a published form never changes', 'never changed');
select t_support.denies($$delete from public.report_card_form_maps$$, '42501', 't04_immutable nor does a map', 'never changed');
select t_support.denies($$update public.curriculum_skills set level = 'X'$$, '42501', 't04_immutable nor a skill', 'never changed');
select t_support.denies($$update public.curriculum_versions set version = 'zzz' where id = t_support.id('cv1')$$, '42501', 't04_immutable a curriculum version''s label never changes', 'never changed');
select t_support.denies($$delete from public.curriculum_versions where id = t_support.id('cv1')$$, '42501', 't04_immutable nor is it deleted', 'never changed');
select t_support.denies($$truncate public.curriculum_skills$$, '42501', 't04_immutable nor truncated', 'truncated');
update public.curriculum_versions set retired_at = now() where id = t_support.id('cv2');
select t_support.check(true, 't04_immutable a version may be retired once');
select t_support.denies($$update public.curriculum_versions set retired_at = null where id = t_support.id('cv2')$$, '42501', 't04_immutable and a retired version stays retired', 'never changed');

-- access: signed-in confirmed accounts read, nobody writes, anon reads nothing
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.curriculum_versions where id in (t_support.id('cv1'), t_support.id('cv2'), t_support.id('cvc'))), 3::bigint, 't04_access a signed-in account reads the curriculum versions');
select t_support.eq((select count(*) from public.report_card_form_maps where form_id=t_support.id('f1')), 2::bigint, 't04_access and the form maps');
select t_support.denies($$insert into public.curriculum_versions (program_id, version) values (t_support.id('swimming'), 'mine')$$, '42501', 't04_access but writes none');
select t_support.denies($$update public.report_card_forms set pdf_ref = 'x'$$, '42501', 't04_access nor updates');
select t_support.denies($$delete from public.report_card_form_maps$$, '42501', 't04_access nor deletes');
select t_support.as_user(t_support.uid(6));
select t_support.eq((select count(*) from public.curriculum_versions), 0::bigint, 't04_access an unconfirmed account reads none');
select t_support.as_anon();
select t_support.denies($$select * from public.curriculum_versions$$, '42501', 't04_access anon reads none');
select t_support.as_service();
select t_support.denies($$select * from public.report_card_forms$$, '42501', 't04_access service_role holds no grant');
select t_support.as_owner();

rollback;
