-- 0500 swimming curriculum seed (M5-7): seeds public.curriculum_versions and
-- public.curriculum_skills for program 'swimming' directly from the frozen catalog rows in
-- public.result_curriculum (0301_result_curriculum.sql), preserving exact versions, levels,
-- skill_ids and criteria so 0500 and 0301 agree row-for-row.
--
-- Design decision: public.result_enrollments and public.result_aliases stay separate from
-- public.enrolments and public.enrolment_aliases because enrolment_aliases holds Go-computed
-- keyed HMACs while result_aliases preserves the read-only tablet contract's unsalted SHA-256
-- match keys.

insert into public.curriculum_versions (id, program_id, version, activity_set_ref)
values
  ('00000000-0000-4000-8000-000000005101', '00000000-0000-0000-0000-000000005001', 'templates-b50c7f987e101b7e', null),
  ('00000000-0000-4000-8000-000000005102', '00000000-0000-0000-0000-000000005001', 'reportcards-1235f5a7e24f', null);

insert into public.curriculum_skills (curriculum_version_id, skill_id, level, criteria)
select cv.id, rc.skill_id, rc.level, rc.criteria
from public.result_curriculum rc
join public.curriculum_versions cv
  on cv.program_id = '00000000-0000-0000-0000-000000005001'
 and cv.version = rc.version
order by rc.version, rc.skill_id;

do $$
begin
  if (select count(*) from public.curriculum_skills
      where curriculum_version_id in ('00000000-0000-4000-8000-000000005101',
                                      '00000000-0000-4000-8000-000000005102')) <> (select count(*) from public.result_curriculum) then
    raise exception 'curriculum seed count mismatch with result_curriculum';
  end if;
end
$$;
