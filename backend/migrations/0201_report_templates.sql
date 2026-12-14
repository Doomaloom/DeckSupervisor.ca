-- 0201 session report templates, drafts, immutable versions and submissions (M5-4, D32).
-- A template belongs to one program and exactly one centre or family; the author is recorded for
-- audit only and never confers rights (authority is re-derived from the CURRENT management scope on
-- every draft change, publication and read: 0210). Written only by the RPCs of 0220; the guards
-- below are a second lock. Grants and policies: 0250.

-- ---- field definitions and answers: allow-list validation --------------------------------------------
-- A field: {id, type, label, help?, required?, max_length?, min?, max?, choices?, columns?, max_rows?}.
-- Types: text, long_text, number, choice, multi_choice, yes_no, date, table. Free text of labels and
-- answers is bounded and refuses email-like and phone-like text (app_private.text_has_contact is
-- created in 0103).
create function app_private.report_choices_ok(p jsonb) returns boolean
  language sql immutable set search_path = ''
as $$
  select pg_catalog.jsonb_typeof(p) = 'array' and pg_catalog.jsonb_array_length(p) between 2 and 30
    and not exists (
      select 1 from pg_catalog.jsonb_array_elements(p) e
      where pg_catalog.jsonb_typeof(e.value) <> 'object'
         or exists (select 1 from pg_catalog.jsonb_object_keys(e.value) k where k <> all (array['id','label']))
         or pg_catalog.jsonb_typeof(e.value -> 'id') is distinct from 'string'
         or (e.value ->> 'id') !~ '^[a-z][a-z0-9_]{0,39}$'
         or pg_catalog.jsonb_typeof(e.value -> 'label') is distinct from 'string'
         or pg_catalog.char_length(e.value ->> 'label') not between 1 and 200
         or app_private.text_has_contact(e.value ->> 'label'))
    and (select pg_catalog.count(distinct e.value ->> 'id') from pg_catalog.jsonb_array_elements(p) e)
        = pg_catalog.jsonb_array_length(p)
$$;
revoke all on function app_private.report_choices_ok(jsonb) from public, anon;

create function app_private.report_field_ok(f jsonb, p_in_table boolean) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare
  v_type text;
  v_keys text[];
begin
  if pg_catalog.jsonb_typeof(f) <> 'object' then return false; end if;
  v_type := f ->> 'type';
  if pg_catalog.jsonb_typeof(f -> 'type') is distinct from 'string'
     or v_type <> all (case when p_in_table then array['text','number','choice']
                            else array['text','long_text','number','choice','multi_choice','yes_no','date','table'] end) then
    return false;
  end if;
  v_keys := array['id','type','label','help','required'];
  if v_type in ('text','long_text') then v_keys := v_keys || array['max_length'];
  elsif v_type = 'number' then v_keys := v_keys || array['min','max'];
  elsif v_type in ('choice','multi_choice') then v_keys := v_keys || array['choices'];
  elsif v_type = 'table' then v_keys := v_keys || array['columns','max_rows'];
  end if;
  if exists (select 1 from pg_catalog.jsonb_object_keys(f) k where k <> all (v_keys)) then return false; end if;
  if pg_catalog.jsonb_typeof(f -> 'id') is distinct from 'string' or (f ->> 'id') !~ '^[a-z][a-z0-9_]{0,39}$'
     or pg_catalog.jsonb_typeof(f -> 'label') is distinct from 'string'
     or pg_catalog.char_length(f ->> 'label') not between 1 and 200 or app_private.text_has_contact(f ->> 'label') then
    return false;
  end if;
  if f ? 'help' and (pg_catalog.jsonb_typeof(f -> 'help') is distinct from 'string'
     or pg_catalog.char_length(f ->> 'help') > 500 or app_private.text_has_contact(f ->> 'help')) then
    return false;
  end if;
  if f ? 'required' and pg_catalog.jsonb_typeof(f -> 'required') is distinct from 'boolean' then return false; end if;
  if v_type in ('text','long_text') and f ? 'max_length' and (
       pg_catalog.jsonb_typeof(f -> 'max_length') is distinct from 'number' or (f ->> 'max_length') !~ '^[0-9]{1,4}$'
       or (f ->> 'max_length')::integer not between 1 and (case when v_type = 'text' then 500 else 2000 end)) then
    return false;
  end if;
  if v_type = 'number' then
    if f ? 'min' and (pg_catalog.jsonb_typeof(f -> 'min') is distinct from 'number' or pg_catalog.char_length(f ->> 'min') > 20 or abs((f ->> 'min')::numeric) > 1000000000) then return false; end if;
    if f ? 'max' and (pg_catalog.jsonb_typeof(f -> 'max') is distinct from 'number' or pg_catalog.char_length(f ->> 'max') > 20 or abs((f ->> 'max')::numeric) > 1000000000) then return false; end if;
    if f ? 'min' and f ? 'max' and (f ->> 'min')::numeric > (f ->> 'max')::numeric then return false; end if;
  end if;
  if v_type in ('choice','multi_choice') and not (f ? 'choices' and app_private.report_choices_ok(f -> 'choices')) then
    return false;
  end if;
  if v_type = 'table' then
    if pg_catalog.jsonb_typeof(f -> 'columns') is distinct from 'array' or pg_catalog.jsonb_array_length(f -> 'columns') not between 1 and 10
       or pg_catalog.jsonb_typeof(f -> 'max_rows') is distinct from 'number' or (f ->> 'max_rows') !~ '^[0-9]{1,2}$'
       or (f ->> 'max_rows')::integer not between 1 and 50 then
      return false;
    end if;
    if exists (select 1 from pg_catalog.jsonb_array_elements(f -> 'columns') c where not app_private.report_field_ok(c.value, true)) then
      return false;
    end if;
    if (select pg_catalog.count(distinct c.value ->> 'id') from pg_catalog.jsonb_array_elements(f -> 'columns') c)
       <> pg_catalog.jsonb_array_length(f -> 'columns') then
      return false;
    end if;
  end if;
  return true;
exception when others then
  return false;
end
$$;
revoke all on function app_private.report_field_ok(jsonb, boolean) from public, anon;

-- A list of at most 100 fields with distinct ids (empty is fine for a draft).
create function app_private.report_fields_ok(p jsonb) returns boolean
  language sql immutable set search_path = ''
as $$
  select pg_catalog.jsonb_typeof(p) = 'array' and pg_catalog.jsonb_array_length(p) <= 100
    and not exists (select 1 from pg_catalog.jsonb_array_elements(p) e where not app_private.report_field_ok(e.value, false))
    and (select pg_catalog.count(distinct e.value ->> 'id') from pg_catalog.jsonb_array_elements(p) e)
        = pg_catalog.jsonb_array_length(p)
$$;
revoke all on function app_private.report_fields_ok(jsonb) from public, anon;

-- One answer value against its field (a table column is a field of type text, number or choice).
create function app_private.report_value_ok(f jsonb, v jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare
  v_type text := f ->> 'type';
  v_ids text[];
  r jsonb;
begin
  select pg_catalog.array_agg(c.value ->> 'id') into v_ids
    from pg_catalog.jsonb_array_elements(coalesce(f -> 'choices', '[]'::jsonb)) c;
  if v_type in ('text','long_text') then
    return pg_catalog.jsonb_typeof(v) = 'string'
      and pg_catalog.char_length(v #>> '{}') <= coalesce((f ->> 'max_length')::integer, case when v_type = 'text' then 200 else 2000 end)
      and not app_private.text_has_contact(v #>> '{}');
  elsif v_type = 'number' then
    return pg_catalog.jsonb_typeof(v) = 'number'
      and (not f ? 'min' or (v #>> '{}')::numeric >= (f ->> 'min')::numeric)
      and (not f ? 'max' or (v #>> '{}')::numeric <= (f ->> 'max')::numeric);
  elsif v_type = 'choice' then
    return pg_catalog.jsonb_typeof(v) = 'string' and (v #>> '{}') = any (v_ids);
  elsif v_type = 'multi_choice' then
    return pg_catalog.jsonb_typeof(v) = 'array' and pg_catalog.jsonb_array_length(v) <= 30
      and not exists (select 1 from pg_catalog.jsonb_array_elements(v) e
                      where pg_catalog.jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') <> all (v_ids))
      and (select pg_catalog.count(distinct e.value) from pg_catalog.jsonb_array_elements(v) e) = pg_catalog.jsonb_array_length(v);
  elsif v_type = 'yes_no' then
    return pg_catalog.jsonb_typeof(v) = 'boolean';
  elsif v_type = 'date' then
    return pg_catalog.jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and pg_catalog.to_char((v #>> '{}')::date, 'YYYY-MM-DD') = (v #>> '{}');
  elsif v_type = 'table' then
    if pg_catalog.jsonb_typeof(v) <> 'array' or pg_catalog.jsonb_array_length(v) > (f ->> 'max_rows')::integer then return false; end if;
    for r in select e.value from pg_catalog.jsonb_array_elements(v) e loop
      if pg_catalog.jsonb_typeof(r) <> 'object' then return false; end if;
      if exists (
        select 1 from pg_catalog.jsonb_each(r) cell
        where not exists (select 1 from pg_catalog.jsonb_array_elements(f -> 'columns') col
                          where col.value ->> 'id' = cell.key and app_private.report_value_ok(col.value, cell.value))) then
        return false;
      end if;
    end loop;
    return true;
  end if;
  return false;
exception when others then
  return false;
end
$$;
revoke all on function app_private.report_value_ok(jsonb, jsonb) from public, anon;

-- Answers (an object keyed by field id) against a published version's fields: no unknown keys,
-- every value valid, every required field present and non-empty.
create function app_private.report_answers_ok(p_fields jsonb, p_answers jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare
  f jsonb;
  v jsonb;
begin
  if pg_catalog.jsonb_typeof(p_answers) <> 'object' then return false; end if;
  if exists (select 1 from pg_catalog.jsonb_object_keys(p_answers) k
             where not exists (select 1 from pg_catalog.jsonb_array_elements(p_fields) e where e.value ->> 'id' = k)) then
    return false;
  end if;
  for f in select e.value from pg_catalog.jsonb_array_elements(p_fields) e loop
    v := p_answers -> (f ->> 'id');
    if v is null or v = 'null'::jsonb then
      if coalesce((f ->> 'required')::boolean, false) then return false; end if;
      if v = 'null'::jsonb then return false; end if;
      continue;
    end if;
    if not app_private.report_value_ok(f, v) then return false; end if;
    if coalesce((f ->> 'required')::boolean, false)
       and ((f ->> 'type') in ('text','long_text') and pg_catalog.btrim(v #>> '{}') = ''
         or (f ->> 'type') in ('multi_choice','table') and pg_catalog.jsonb_array_length(v) = 0) then
      return false;
    end if;
  end loop;
  return true;
exception when others then
  return false;
end
$$;
revoke all on function app_private.report_answers_ok(jsonb, jsonb) from public, anon;

-- ---- tables ----------------------------------------------------------------------------------------------
create table public.report_templates (
  id uuid not null default gen_random_uuid() primary key,
  program_id uuid not null references public.programs(id) on delete restrict,
  centre_id uuid references public.centres(id) on delete restrict,
  family_id uuid references public.families(id) on delete restrict,
  title public.label_text not null check (pg_catalog.btrim(title) <> ''),
  author_account_id uuid references public.profiles(id) on delete set null,
  latest_version_no integer not null default 0 check (latest_version_no >= 0),
  created_at timestamptz not null default now(),
  check ((centre_id is null) <> (family_id is null)),
  unique (id, program_id)
);
create index report_templates_scope on public.report_templates (program_id, centre_id, family_id);

-- Identity never changes; the author may only be cleared (the foreign key action); a version number
-- only ever grows by exactly one (publish). A template is never deleted.
create function app_private.report_templates_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'templates are never deleted' using errcode = '42501';
  end if;
  if new.id is distinct from old.id or new.program_id is distinct from old.program_id
     or new.centre_id is distinct from old.centre_id or new.family_id is distinct from old.family_id
     or new.title is distinct from old.title or new.created_at is distinct from old.created_at
     or (new.author_account_id is distinct from old.author_account_id and new.author_account_id is not null)
     or new.latest_version_no not in (old.latest_version_no, old.latest_version_no + 1) then
    raise exception 'the scope and identity of a template never change' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.report_templates_guard() from public, anon;
create trigger report_templates_guard before update or delete on public.report_templates
  for each row execute function app_private.report_templates_guard();

create table public.report_template_drafts (
  template_id uuid primary key references public.report_templates(id) on delete restrict,
  revision integer not null default 1 check (revision >= 1),
  fields jsonb not null default '[]'::jsonb
    check (pg_column_size(fields) <= 262144 and app_private.report_fields_ok(fields)),
  updated_by_account_id uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create function app_private.report_drafts_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'drafts are never deleted' using errcode = '42501';
  end if;
  if new.template_id is distinct from old.template_id or new.revision not in (old.revision, old.revision + 1) then
    raise exception 'a draft changes one revision at a time' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.report_drafts_guard() from public, anon;
create trigger report_template_drafts_guard before update or delete on public.report_template_drafts
  for each row execute function app_private.report_drafts_guard();

create table public.report_template_versions (
  template_id uuid not null references public.report_templates(id) on delete restrict,
  version_no integer not null check (version_no >= 1),
  title public.label_text not null,
  fields jsonb not null check (pg_column_size(fields) <= 262144 and app_private.report_fields_ok(fields)
                               and pg_catalog.jsonb_array_length(fields) >= 1),
  published_by_account_id uuid references public.profiles(id) on delete set null,
  published_at timestamptz not null default now(),
  primary key (template_id, version_no)
);

-- Immutable: nothing changes, nothing is deleted. (published_by may be cleared by the foreign key
-- action only; that is the one allowed change.)
create function app_private.report_template_versions_immutable() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.template_id = old.template_id and new.version_no = old.version_no
     and new.title = old.title and new.fields = old.fields and new.published_at = old.published_at
     and new.published_by_account_id is null then
    return new;
  end if;
  raise exception 'a published version is immutable' using errcode = '42501';
end
$$;
revoke all on function app_private.report_template_versions_immutable() from public, anon;
create trigger report_template_versions_immutable before update or delete on public.report_template_versions
  for each row execute function app_private.report_template_versions_immutable();

create table public.report_submissions (
  id uuid not null default gen_random_uuid() primary key,
  session_id uuid not null references public.sessions(id) on delete restrict,
  template_id uuid not null,
  version_no integer not null,
  author_account_id uuid not null references public.profiles(id) on delete restrict,
  answers jsonb not null check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 65536),
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (template_id, version_no) references public.report_template_versions(template_id, version_no) on delete restrict
);
create index report_submissions_session_idx on public.report_submissions (session_id, updated_at desc);

-- report_submissions_scope: the template's program is the session's program and its place is the
-- session's centre (centre template) or a centre of its family now (family template); the answers
-- are valid for the bound version; the binding never changes. Mismatches are refused even for the owner.
create function app_private.report_submissions_scope() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_fields jsonb;
begin
  if tg_op = 'UPDATE' and (new.id is distinct from old.id or new.session_id is distinct from old.session_id
     or new.template_id is distinct from old.template_id or new.version_no is distinct from old.version_no
     or new.author_account_id is distinct from old.author_account_id or new.created_at is distinct from old.created_at) then
    raise exception 'the binding of a report never changes' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and not app_private.template_matches_session(new.template_id, new.session_id, app_private.clock()) then
    raise exception 'the template does not belong to the program and place of this session' using errcode = '23514';
  end if;
  select v.fields into v_fields from public.report_template_versions v
    where v.template_id = new.template_id and v.version_no = new.version_no;
  if not app_private.report_answers_ok(v_fields, new.answers) then
    raise exception 'the answers do not fit the template version' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function app_private.report_submissions_scope() from public, anon;

-- A report is deleted only by delete_report_submission (0220), which names the row it is deleting in a
-- transaction-local setting just before the delete; any other delete (owner, truncate-like cleanups,
-- a stray statement) is refused. authenticated has no DELETE privilege in any case.
create function app_private.report_submissions_no_delete() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if pg_catalog.current_setting('app_private.deleting_report', true) is distinct from old.id::text then
    raise exception 'reports are deleted only through delete_report_submission' using errcode = '42501';
  end if;
  return old;
end
$$;
revoke all on function app_private.report_submissions_no_delete() from public, anon;
create trigger report_submissions_no_delete before delete on public.report_submissions
  for each row execute function app_private.report_submissions_no_delete();

create trigger report_templates_no_truncate before truncate on public.report_templates
  for each statement execute function app_private.content_no_truncate();
create trigger report_template_drafts_no_truncate before truncate on public.report_template_drafts
  for each statement execute function app_private.content_no_truncate();
create trigger report_template_versions_no_truncate before truncate on public.report_template_versions
  for each statement execute function app_private.content_no_truncate();
create trigger report_submissions_no_truncate before truncate on public.report_submissions
  for each statement execute function app_private.content_no_truncate();

alter table public.report_templates enable row level security;
alter table public.report_templates force row level security;
alter table public.report_template_drafts enable row level security;
alter table public.report_template_drafts force row level security;
alter table public.report_template_versions enable row level security;
alter table public.report_template_versions force row level security;
alter table public.report_submissions enable row level security;
alter table public.report_submissions force row level security;
revoke all on public.report_templates, public.report_template_drafts, public.report_template_versions,
  public.report_submissions from public, anon, authenticated, service_role;
