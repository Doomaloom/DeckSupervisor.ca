-- 0200 curriculum, report card forms and form maps (M5-4): content versioned per program (DB:90).
-- Written only by the owner (seed migration generated from scripts/generate-result-curriculum.py);
-- no RPC writes them and authenticated holds SELECT only (0250). Published content is history:
-- rows are never updated or deleted (a curriculum version may be retired once) and never truncated.
-- Every foreign key into earlier blocks is ON DELETE RESTRICT.

create function app_private.content_no_truncate() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'content tables cannot be truncated' using errcode = '42501';
end
$$;
revoke all on function app_private.content_no_truncate() from public, anon;

create function app_private.content_rows_immutable() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'published content rows are never changed or deleted' using errcode = '42501';
end
$$;
revoke all on function app_private.content_rows_immutable() from public, anon;

-- A criteria list: at most 100 short machine tokens, no free text.
create function app_private.criteria_ok(p jsonb) returns boolean
  language sql immutable set search_path = ''
as $$
  select pg_catalog.jsonb_typeof(p) = 'array' and pg_catalog.jsonb_array_length(p) <= 100
    and not exists (select 1 from pg_catalog.jsonb_array_elements(p) e
                    where pg_catalog.jsonb_typeof(e.value) <> 'string'
                       or (e.value #>> '{}') !~ '^[A-Za-z0-9_:.-]{1,200}$')
$$;
revoke all on function app_private.criteria_ok(jsonb) from public, anon;

-- A form map: an object with only the keys of the report card maps, each of the right JSON type,
-- bounded in size. Layout positions only; nothing about a participant.
create function app_private.form_map_ok(p jsonb) returns boolean
  language sql immutable set search_path = ''
as $$
  select pg_catalog.jsonb_typeof(p) = 'object' and pg_catalog.pg_column_size(p) <= 262144
    and not exists (
      select 1 from pg_catalog.jsonb_each(p) e
      where e.key <> all (array['level','images','source','fields','nextLevel','criteria','unmapped','extraBoxes','skills'])
         or (e.key = 'level' and pg_catalog.jsonb_typeof(e.value) <> 'string')
         or (e.key in ('images','source','fields','criteria','skills') and pg_catalog.jsonb_typeof(e.value) <> 'object')
         or (e.key in ('nextLevel','unmapped','extraBoxes') and pg_catalog.jsonb_typeof(e.value) <> 'array'))
$$;
revoke all on function app_private.form_map_ok(jsonb) from public, anon;

create table public.curriculum_versions (
  id uuid not null default gen_random_uuid() primary key,
  program_id uuid not null references public.programs(id) on delete restrict,
  version public.label_text not null,
  activity_set_ref public.label_text,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  unique (program_id, version),
  unique (id, program_id)
);

create function app_private.curriculum_versions_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'published content rows are never changed or deleted' using errcode = '42501';
  end if;
  if new.id is distinct from old.id or new.program_id is distinct from old.program_id
     or new.version is distinct from old.version or new.activity_set_ref is distinct from old.activity_set_ref
     or new.created_at is distinct from old.created_at or old.retired_at is not null then
    raise exception 'published content rows are never changed or deleted' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.curriculum_versions_guard() from public, anon;
create trigger curriculum_versions_guard before update or delete on public.curriculum_versions
  for each row execute function app_private.curriculum_versions_guard();

create table public.curriculum_skills (
  curriculum_version_id uuid not null references public.curriculum_versions(id) on delete restrict,
  skill_id public.label_text not null,
  level public.label_text not null,
  criteria jsonb not null check (app_private.criteria_ok(criteria)),
  primary key (curriculum_version_id, skill_id)
);

create table public.report_card_forms (
  id uuid not null default gen_random_uuid() primary key,
  program_id uuid not null references public.programs(id) on delete restrict,
  form_version integer not null check (form_version >= 1),
  pdf_ref public.label_text not null check (pdf_ref ~ '^[A-Za-z0-9_.:-]+$'),
  curriculum_version_id uuid not null,
  published_at timestamptz not null default now(),
  foreign key (curriculum_version_id, program_id)
    references public.curriculum_versions(id, program_id) on delete restrict,
  unique (program_id, form_version),
  unique (id, program_id)
);

create table public.report_card_form_maps (
  form_id uuid not null references public.report_card_forms(id) on delete restrict,
  level public.label_text not null,
  map jsonb not null check (app_private.form_map_ok(map)),
  primary key (form_id, level)
);

create trigger curriculum_skills_immutable before update or delete on public.curriculum_skills
  for each row execute function app_private.content_rows_immutable();
create trigger report_card_forms_immutable before update or delete on public.report_card_forms
  for each row execute function app_private.content_rows_immutable();
create trigger report_card_form_maps_immutable before update or delete on public.report_card_form_maps
  for each row execute function app_private.content_rows_immutable();
create trigger curriculum_versions_no_truncate before truncate on public.curriculum_versions
  for each statement execute function app_private.content_no_truncate();
create trigger curriculum_skills_no_truncate before truncate on public.curriculum_skills
  for each statement execute function app_private.content_no_truncate();
create trigger report_card_forms_no_truncate before truncate on public.report_card_forms
  for each statement execute function app_private.content_no_truncate();
create trigger report_card_form_maps_no_truncate before truncate on public.report_card_form_maps
  for each statement execute function app_private.content_no_truncate();

alter table public.curriculum_versions enable row level security;
alter table public.curriculum_versions force row level security;
alter table public.curriculum_skills enable row level security;
alter table public.curriculum_skills force row level security;
alter table public.report_card_forms enable row level security;
alter table public.report_card_forms force row level security;
alter table public.report_card_form_maps enable row level security;
alter table public.report_card_form_maps force row level security;
revoke all on public.curriculum_versions, public.curriculum_skills, public.report_card_forms,
  public.report_card_form_maps from public, anon, authenticated, service_role;
