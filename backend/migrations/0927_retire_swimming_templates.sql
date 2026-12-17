-- Both versions were seeded at the same timestamp. Keep the grouped skills
-- available by explicit version while making report cards the active catalog.
update public.curriculum_versions
set retired_at = now()
where program_id = '00000000-0000-0000-0000-000000005001'
  and version = 'templates-b50c7f987e101b7e'
  and retired_at is null;
