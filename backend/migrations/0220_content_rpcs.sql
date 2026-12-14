-- 0220 content RPCs (M5-4). Every function is definer, pins search_path, takes its caller from
-- auth.uid() and answers every refusal of authority with the same "42501 not allowed" (an unknown id
-- looks exactly like an id the caller may not touch). A stale revision is 40001, a state that no
-- longer allows the change (archived session, empty template, a limit) is 55000, an invalid argument
-- of an authorised caller is 22023. Lock before authorise, as in 0120: the row an RPC acts on is
-- locked first (sessions, then the tables of this block; templates then drafts), and only then is
-- authority read, so a concurrent change cannot slip between the check and the write.
-- Audit rows hold ids only (the template id is the subject; audit scopes have no template key).

-- ---- report templates ----------------------------------------------------------------------------------
create function public.create_report_template(p_program uuid, p_centre uuid, p_family uuid, p_title text)
  returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if (p_centre is null) = (p_family is null) then
    raise exception 'a template belongs to exactly one centre or family' using errcode = '22023';
  end if;
  -- the centre (or family) row is locked first: two creations in one scope serialise on it, so the
  -- 100-per-scope bound cannot be passed by a race (a no-key-update lock; nothing else is blocked)
  if p_centre is not null then
    perform 1 from public.centres c where c.id = p_centre for no key update;
  else
    perform 1 from public.families f where f.id = p_family for no key update;
  end if;
  if v_uid is null or not (case when p_centre is not null
        then app_private.manages(v_uid, p_program, p_centre, app_private.clock())
        else app_private.manages_family(v_uid, p_program, p_family, app_private.clock()) end) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_title is null or pg_catalog.btrim(p_title) = '' or pg_catalog.char_length(p_title) > 200
     or app_private.text_has_contact(p_title) then
    raise exception 'invalid title' using errcode = '22023';
  end if;
  if (select pg_catalog.count(*) from public.report_templates t
      where t.program_id = p_program and t.centre_id is not distinct from p_centre
        and t.family_id is not distinct from p_family) >= 100 then
    raise exception 'too many templates in this scope' using errcode = '55000';
  end if;
  insert into public.report_templates (program_id, centre_id, family_id, title, author_account_id, created_at)
    values (p_program, p_centre, p_family, p_title, v_uid, app_private.clock()) returning id into v_id;
  insert into public.report_template_drafts (template_id, revision, fields, updated_by_account_id, updated_at)
    values (v_id, 1, '[]', v_uid, app_private.clock());
  perform app_private.write_audit(v_uid, 'template_created', 'report_template', v_id,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('program_id', p_program, 'centre_id', p_centre, 'family_id', p_family)),
    'allowed');
  return v_id;
end
$$;

create function public.save_report_template_draft(p_template uuid, p_expected_revision integer, p_fields jsonb)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_draft public.report_template_drafts;
begin
  perform 1 from public.report_templates t where t.id = p_template for update;
  if v_uid is null or not found or not app_private.can_manage_template(v_uid, p_template, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_fields is null or not app_private.report_fields_ok(p_fields) or pg_catalog.pg_column_size(p_fields) > 262144 then
    raise exception 'the fields are not a valid list of at most 100 fields' using errcode = '22023';
  end if;
  select * into v_draft from public.report_template_drafts d where d.template_id = p_template for update;
  if v_draft.revision is distinct from p_expected_revision then
    raise exception 'the draft changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
  end if;
  update public.report_template_drafts
    set fields = p_fields, revision = v_draft.revision + 1, updated_by_account_id = v_uid, updated_at = app_private.clock()
    where template_id = p_template;
  return v_draft.revision + 1;
end
$$;

-- Atomic publish: the template row is locked, the scope is read from the current appointment, the
-- version number is latest_version_no + 1 under that lock, the draft is copied. Publishing does not
-- consume the draft: two programmers who publish at the same moment each get their own number, none
-- is skipped; an edit in between makes the older draft revision stale (40001).
create function public.publish_report_template(p_template uuid, p_expected_revision integer)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_t public.report_templates;
  v_draft public.report_template_drafts;
  v_no integer;
begin
  select * into v_t from public.report_templates t where t.id = p_template for update;
  if v_uid is null or not found or not app_private.can_manage_template(v_uid, p_template, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_draft from public.report_template_drafts d where d.template_id = p_template for share;
  if v_draft.revision is distinct from p_expected_revision then
    raise exception 'the draft changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
  end if;
  if pg_catalog.jsonb_array_length(v_draft.fields) = 0 then
    raise exception 'a template needs at least one field' using errcode = '55000';
  end if;
  if v_t.latest_version_no >= 200 then
    raise exception 'too many versions' using errcode = '55000';
  end if;
  v_no := v_t.latest_version_no + 1;
  insert into public.report_template_versions (template_id, version_no, title, fields, published_by_account_id, published_at)
    values (p_template, v_no, v_t.title, v_draft.fields, v_uid, app_private.clock());
  update public.report_templates set latest_version_no = v_no where id = p_template;
  perform app_private.write_audit(v_uid, 'template_published', 'report_template', p_template,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('program_id', v_t.program_id, 'centre_id', v_t.centre_id, 'family_id', v_t.family_id)),
    'allowed');
  return v_no;
end
$$;

-- ---- submissions -----------------------------------------------------------------------------------------------
create function public.submit_report(
  p_session uuid, p_template uuid, p_answers jsonb, p_submission uuid default null, p_expected_revision integer default null
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_t public.report_templates;
  v_sub public.report_submissions;
  v_fields jsonb;
  v_id uuid;
begin
  -- for update: the 20-reports bound is counted under this lock, so two submits cannot both pass it
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_open_supervisor(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_answers is null or pg_catalog.jsonb_typeof(p_answers) <> 'object' or pg_catalog.pg_column_size(p_answers) > 65536 then
    raise exception 'the answers must be an object' using errcode = '22023';
  end if;
  if p_submission is null then
    select * into v_t from public.report_templates t where t.id = p_template;
    if not found or not app_private.template_matches_session(p_template, p_session, app_private.clock()) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    -- an unpublished template is not visible to a supervisor: the answer is the uniform denial
    if v_t.latest_version_no < 1 then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if (select pg_catalog.count(*) from public.report_submissions r where r.session_id = p_session) >= 20 then
      raise exception 'too many reports for this session' using errcode = '55000';
    end if;
    select v.fields into v_fields from public.report_template_versions v
      where v.template_id = p_template and v.version_no = v_t.latest_version_no;
    if not app_private.report_answers_ok(v_fields, p_answers) then
      raise exception 'the answers do not fit the template version' using errcode = '22023';
    end if;
    insert into public.report_submissions (session_id, template_id, version_no, author_account_id, answers, created_at, updated_at)
      values (p_session, p_template, v_t.latest_version_no, v_uid, p_answers, app_private.clock(), app_private.clock())
      returning id into v_id;
    perform app_private.write_audit(v_uid, 'report_submitted', 'report_submission', v_id,
      pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', p_session), 'allowed');
    return v_id;
  end if;
  select * into v_sub from public.report_submissions r where r.id = p_submission for update;
  if not found or v_sub.session_id <> p_session or v_sub.template_id is distinct from p_template
     or v_sub.author_account_id <> v_uid then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_sub.revision is distinct from p_expected_revision then
    raise exception 'the report changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
  end if;
  select v.fields into v_fields from public.report_template_versions v
    where v.template_id = v_sub.template_id and v.version_no = v_sub.version_no;
  if not app_private.report_answers_ok(v_fields, p_answers) then
    raise exception 'the answers do not fit the template version' using errcode = '22023';
  end if;
  update public.report_submissions set answers = p_answers, revision = v_sub.revision + 1, updated_at = app_private.clock()
    where id = p_submission;
  perform app_private.write_audit(v_uid, 'report_edited', 'report_submission', p_submission,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', p_session), 'allowed');
  return p_submission;
end
$$;

-- ---- totals ---------------------------------------------------------------------------------------------------
-- One transaction: the session row is locked (two replacements of one session serialise there), the
-- set revision is checked (0 for the first save), every ACTIVE schedule entry needs an entry in a
-- non-empty set, rows of this session only are replaced. An empty set is the confirmed "no cards" and
-- clears this session's rows only. Returns the new revision.
create function public.replace_report_card_counts(p_session uuid, p_expected_revision integer, p_counts jsonb)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_set public.report_card_count_sets;
  v_rev integer;
  v_el jsonb;
  v_entries uuid[] := '{}';
  v_entry uuid;
  v_n integer;
begin
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_manage_session(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_counts is null or pg_catalog.jsonb_typeof(p_counts) <> 'array' or pg_catalog.jsonb_array_length(p_counts) > 200 then
    raise exception 'counts must be a list of at most 200 entries' using errcode = '22023';
  end if;
  for v_el in select e.value from pg_catalog.jsonb_array_elements(p_counts) e loop
    if pg_catalog.jsonb_typeof(v_el) <> 'object'
       or exists (select 1 from pg_catalog.jsonb_object_keys(v_el) k where k <> all (array['session_instructor_id','count']))
       or pg_catalog.jsonb_typeof(v_el -> 'session_instructor_id') is distinct from 'string'
       or (v_el ->> 'session_instructor_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or pg_catalog.jsonb_typeof(v_el -> 'count') is distinct from 'number'
       or (v_el ->> 'count') !~ '^[0-9]{1,4}$' or (v_el ->> 'count')::integer > 1000 then
      raise exception 'invalid count entry' using errcode = '22023';
    end if;
    v_entry := (v_el ->> 'session_instructor_id')::uuid;
    if v_entry = any (v_entries) then
      raise exception 'duplicate schedule entry' using errcode = '22023';
    end if;
    if not exists (select 1 from public.session_instructors si where si.id = v_entry and si.session_id = p_session) then
      raise exception 'unknown schedule entry' using errcode = '22023';
    end if;
    v_entries := v_entries || v_entry;
  end loop;
  if pg_catalog.jsonb_array_length(p_counts) > 0 and exists (
       select 1 from public.session_instructors si
       where si.session_id = p_session and si.active and si.id <> all (v_entries)) then
    raise exception 'every active schedule entry needs a count' using errcode = '22023';
  end if;
  select * into v_set from public.report_card_count_sets cs where cs.session_id = p_session for update;
  if not found then
    if coalesce(p_expected_revision, -1) <> 0 then
      raise exception 'the totals changed; reload them' using errcode = '40001';
    end if;
    v_rev := 1;
    insert into public.report_card_count_sets (session_id, revision, updated_by_account_id, updated_at)
      values (p_session, 1, v_uid, app_private.clock());
  else
    if v_set.revision is distinct from p_expected_revision then
      raise exception 'the totals changed; reload them (revision % is stale)', p_expected_revision using errcode = '40001';
    end if;
    v_rev := v_set.revision + 1;
    update public.report_card_count_sets set revision = v_rev, updated_by_account_id = v_uid, updated_at = app_private.clock()
      where session_id = p_session;
  end if;
  delete from public.report_card_counts c where c.session_id = p_session and c.session_instructor_id <> all (v_entries);
  for v_el in select e.value from pg_catalog.jsonb_array_elements(p_counts) e loop
    insert into public.report_card_counts (session_id, session_instructor_id, card_count, author_account_id, revision, updated_at)
      values (p_session, (v_el ->> 'session_instructor_id')::uuid, (v_el ->> 'count')::integer, v_uid, v_rev, app_private.clock())
      on conflict (session_id, session_instructor_id) do update
        set card_count = excluded.card_count, author_account_id = excluded.author_account_id,
            revision = excluded.revision, updated_at = excluded.updated_at;
  end loop;
  v_n := pg_catalog.jsonb_array_length(p_counts);
  perform app_private.write_audit(v_uid, 'report_counts_replaced',
    'session', p_session,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', p_session), 'allowed');
  return v_rev;
end
$$;

-- One total, for a supervisor substitute who covers every class of the entry inside the window (the
-- session's manager may use it too). Same revision rule as the replacement; other rows are untouched.
create function public.set_report_card_count(p_session uuid, p_session_instructor uuid, p_expected_revision integer, p_count integer)
  returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_set public.report_card_count_sets;
  v_rev integer;
begin
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or not app_private.can_set_count(v_uid, p_session, p_session_instructor, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- an entry of another session (or an inactive one) is the uniform denial, before any foreign key
  if not exists (select 1 from public.session_instructors si
                 where si.id = p_session_instructor and si.session_id = p_session and si.active) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_count is null or p_count not between 0 and 1000 then
    raise exception 'invalid count' using errcode = '22023';
  end if;
  select * into v_set from public.report_card_count_sets cs where cs.session_id = p_session for update;
  if not found then
    if coalesce(p_expected_revision, -1) <> 0 then
      raise exception 'the totals changed; reload them' using errcode = '40001';
    end if;
    v_rev := 1;
    insert into public.report_card_count_sets (session_id, revision, updated_by_account_id, updated_at)
      values (p_session, 1, v_uid, app_private.clock());
  else
    if v_set.revision is distinct from p_expected_revision then
      raise exception 'the totals changed; reload them (revision % is stale)', p_expected_revision using errcode = '40001';
    end if;
    v_rev := v_set.revision + 1;
    update public.report_card_count_sets set revision = v_rev, updated_by_account_id = v_uid, updated_at = app_private.clock()
      where session_id = p_session;
  end if;
  insert into public.report_card_counts (session_id, session_instructor_id, card_count, author_account_id, revision, updated_at)
    values (p_session, p_session_instructor, p_count, v_uid, v_rev, app_private.clock())
    on conflict (session_id, session_instructor_id) do update
      set card_count = excluded.card_count, author_account_id = excluded.author_account_id,
          revision = excluded.revision, updated_at = excluded.updated_at;
  perform app_private.write_audit(v_uid, 'report_count_set', 'session', p_session,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', p_session), 'allowed');
  return v_rev;
end
$$;

-- ---- report deletion -----------------------------------------------------------------------------------------
-- Hard delete of one report. Allowed to (a) the author within 24 hours of creation while the author
-- still holds the supervisor tools of the session, and (b) at any time whoever passes can_manage_session
-- for the report's session (responsible supervisor, overseeing programmer in scope), even when the
-- session is archived (privacy removal). An author may not delete in an archived session. Nobody but the
-- author edits. A report whose author has lost the tools can be read and deleted, never edited, by the
-- session's manager. The session row is locked before the report row; the audit row holds ids only.
create function public.delete_report_submission(p_report uuid, p_revision integer) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session uuid;
  v_s public.sessions;
  v_sub public.report_submissions;
  v_manager boolean;
  v_author boolean;
begin
  select r.session_id into v_session from public.report_submissions r where r.id = p_report;
  if found then
    select * into v_s from public.sessions s where s.id = v_session for update;
    select * into v_sub from public.report_submissions r where r.id = p_report for update;
  end if;
  if v_uid is null or not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_manager := app_private.can_manage_session(v_uid, v_sub.session_id, app_private.clock());
  v_author := v_sub.author_account_id = v_uid
    and app_private.clock() < v_sub.created_at + interval '24 hours'
    and app_private.can_open_supervisor(v_uid, v_sub.session_id, app_private.clock());
  if not (v_manager or v_author) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- (no archived refusal: a manager may remove a report from an archived session, and an author who is not
  -- a manager has no supervisor tools once the session is archived, so the check above already refused)
  if v_sub.revision is distinct from p_revision then
    raise exception 'the report changed; reload it (revision % is stale)', p_revision using errcode = '40001';
  end if;
  perform pg_catalog.set_config('app_private.deleting_report', v_sub.id::text, true);
  delete from public.report_submissions where id = p_report;
  perform pg_catalog.set_config('app_private.deleting_report', '', true);
  perform app_private.write_audit(v_uid, 'report_deleted', 'report_submission', p_report,
    pg_catalog.jsonb_build_object('program_id', v_s.program_id, 'centre_id', v_s.centre_id, 'session_id', v_sub.session_id), 'allowed');
end
$$;

-- ---- enrolments -----------------------------------------------------------------------------------------------
-- SERVICE ROLE ONLY (the Go API), with the acting account passed in and its LIVE authority checked here
-- through the parameterised predicate. The Go API MUST send, as each key, HMAC-SHA256 (secret held
-- outside the database and its backups) over (session id, class id, client key), hex encoded; it must
-- never pass a raw client key, a name or an unkeyed hash of one. The database stores keyed values only and
-- cannot reverse or correlate them. One key is one enrolment per CLASS: the same key in another class
-- (even of the same session) is a different, independent enrolment. A key repeated inside ONE call is
-- returned with a null id for review (nothing is created for it). A key already registered in this class
-- returns its existing id, so repeating a call is idempotent. At most 200 keys per call and 300
-- enrolments per class.
create function public.register_enrolments(p_actor uuid, p_class uuid, p_match_keys text[])
  returns table (match_key text, enrolment_id uuid)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_session uuid;
  v_c public.classes;
  v_s public.sessions;
  v_key text;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_out_keys text[] := '{}';
  v_base integer;
  v_new integer := 0;
begin
  -- the class names its session; the session is locked, then the class is read AGAIN under the lock
  -- (a concurrent replace_classes may have deactivated it)
  select c.session_id into v_session from public.classes c where c.id = p_class;
  if found then
    select * into v_s from public.sessions s where s.id = v_session for update;
    select * into v_c from public.classes c where c.id = p_class;
  end if;
  if p_actor is null or not found or not app_private.can_supervise_class(p_actor, p_class, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if not v_c.active then
    raise exception 'the class is not active' using errcode = '55000';
  end if;
  if p_match_keys is null or pg_catalog.cardinality(p_match_keys) > 200 then
    raise exception 'at most 200 keys per call' using errcode = '22023';
  end if;
  foreach v_key in array p_match_keys loop
    if v_key is null or v_key !~ '^[0-9a-f]{64}$' then
      raise exception 'invalid key' using errcode = '22023';
    end if;
  end loop;
  v_base := (select pg_catalog.count(*) from public.enrolments e where e.class_id = p_class);
  foreach v_key in array p_match_keys loop
    v_id := null;
    if (select pg_catalog.count(*) from pg_catalog.unnest(p_match_keys) k where k = v_key) = 1 then
      select a.enrolment_id into v_id from public.enrolment_aliases a where a.class_id = p_class and a.match_key = v_key;
      if not found then
        if v_base + v_new >= 300 then
          raise exception 'too many enrolments in this class' using errcode = '55000';
        end if;
        insert into public.enrolments (session_id, class_id, created_by_account_id, created_at)
          values (v_c.session_id, p_class, p_actor, app_private.clock()) returning id into v_id;
        insert into public.enrolment_aliases (session_id, class_id, enrolment_id, match_key)
          values (v_c.session_id, p_class, v_id, v_key);
        v_new := v_new + 1;
      end if;
    end if;
    v_ids := v_ids || v_id;
    v_out_keys := v_out_keys || v_key;
  end loop;
  perform app_private.write_audit(p_actor, 'enrolments_registered', 'account', p_actor,
    pg_catalog.jsonb_build_object('program_id', v_c.program_id, 'centre_id', v_c.centre_id, 'session_id', v_c.session_id), 'allowed');
  return query select t.k, t.i from rows from (pg_catalog.unnest(v_out_keys), pg_catalog.unnest(v_ids)) with ordinality as t(k, i, o) order by t.o;
end
$$;

-- ---- custom roster groups --------------------------------------------------------------------------------------
-- Order of refusals: session authority (uniform), archived (55000), argument shape (22023: the same
-- answer whether or not the group id exists, so a bad payload reveals nothing about an id), then the
-- group's owner and the ids it lists (uniform 42501 for an id of another session, class or owner).
create function public.save_custom_roster_group(
  p_group uuid, p_session uuid, p_label text, p_weekday smallint, p_class_ids uuid[], p_enrolment_ids uuid[],
  p_expected_revision integer, p_session_instructor uuid default null
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions;
  v_g public.custom_roster_groups;
  v_cls uuid;
  v_enr uuid;
  v_existing boolean;
begin
  select * into v_s from public.sessions s where s.id = p_session for update;
  if v_uid is null or not found or p_group is null
     or not app_private.can_open_supervisor(v_uid, p_session, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null then
    raise exception 'the session is archived' using errcode = '55000';
  end if;
  if p_label is null or pg_catalog.btrim(p_label) = '' or pg_catalog.char_length(p_label) > 60
     or app_private.text_has_contact(p_label) or (p_weekday is not null and p_weekday not between 1 and 7) then
    raise exception 'invalid group' using errcode = '22023';
  end if;
  if p_class_ids is null or p_enrolment_ids is null or pg_catalog.cardinality(p_class_ids) not between 1 and 20
     or pg_catalog.cardinality(p_enrolment_ids) > 300
     or (select pg_catalog.count(distinct x) from pg_catalog.unnest(p_class_ids) x) <> pg_catalog.cardinality(p_class_ids)
     or (select pg_catalog.count(distinct x) from pg_catalog.unnest(p_enrolment_ids) x) <> pg_catalog.cardinality(p_enrolment_ids)
     or exists (select 1 from pg_catalog.unnest(p_class_ids) x where x is null)
     or exists (select 1 from pg_catalog.unnest(p_enrolment_ids) x where x is null) then
    raise exception 'invalid group' using errcode = '22023';
  end if;
  select * into v_g from public.custom_roster_groups g where g.id = p_group for update;
  v_existing := found;
  if v_existing and (v_g.session_id <> p_session or v_g.owner_account_id <> v_uid) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- ids of another session or another class are indistinguishable from unknown ones; EVERY listed class
  -- needs supervisor authority (a substitute who covers one class cannot group in a neighbour)
  foreach v_cls in array p_class_ids loop
    if not exists (select 1 from public.classes c where c.id = v_cls and c.session_id = p_session and c.active)
       or not app_private.can_supervise_class(v_uid, v_cls, app_private.clock()) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
  end loop;
  foreach v_enr in array p_enrolment_ids loop
    if not exists (select 1 from public.enrolments e
                   where e.id = v_enr and e.session_id = p_session and e.class_id = any (p_class_ids)) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
  end loop;
  if p_session_instructor is not null and not exists (
       select 1 from public.session_instructors si where si.id = p_session_instructor and si.session_id = p_session) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not v_existing then
    if coalesce(p_expected_revision, 0) <> 0 then
      raise exception 'the group changed; reload it' using errcode = '40001';
    end if;
    if (select pg_catalog.count(*) from public.custom_roster_groups g
        where g.session_id = p_session and g.owner_account_id = v_uid) >= 50 then
      raise exception 'too many groups' using errcode = '55000';
    end if;
    insert into public.custom_roster_groups (id, session_id, owner_account_id, label, weekday, session_instructor_id, created_at, updated_at)
      values (p_group, p_session, v_uid, p_label, p_weekday, p_session_instructor, app_private.clock(), app_private.clock());
  else
    if v_g.revision is distinct from p_expected_revision then
      raise exception 'the group changed; reload it (revision % is stale)', p_expected_revision using errcode = '40001';
    end if;
    delete from public.custom_roster_members where group_id = p_group;
    delete from public.custom_roster_group_classes where group_id = p_group;
    update public.custom_roster_groups
      set label = p_label, weekday = p_weekday, session_instructor_id = p_session_instructor,
          revision = v_g.revision + 1, updated_at = app_private.clock()
      where id = p_group;
  end if;
  insert into public.custom_roster_group_classes (group_id, session_id, class_id)
    select p_group, p_session, x from pg_catalog.unnest(p_class_ids) x;
  insert into public.custom_roster_members (group_id, session_id, enrolment_id)
    select p_group, p_session, x from pg_catalog.unnest(p_enrolment_ids) x;
  return p_group;
end
$$;

-- Deleting a group is allowed in an ARCHIVED session (decision: removing roster-derived data is cleanup
-- and a privacy improvement, never a new write), for the owner while they still hold the supervisor
-- tools; an unknown id and another owner's id are the same denial.
create function public.delete_custom_roster_group(p_group uuid, p_expected_revision integer) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_g public.custom_roster_groups;
begin
  select * into v_g from public.custom_roster_groups g where g.id = p_group for update;
  if v_uid is null or not found or v_g.owner_account_id <> v_uid
     or not app_private.can_open_supervisor(v_uid, v_g.session_id, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_g.revision is distinct from p_expected_revision then
    raise exception 'the group changed; reload it' using errcode = '40001';
  end if;
  delete from public.custom_roster_groups where id = p_group;
end
$$;

-- ---- level edits ---------------------------------------------------------------------------------------------
-- Class level: the session's manager, or supervisor-capacity coverage in force on a meeting of this
-- class (and only this class). A null level clears the edit. Instructors, including an
-- instructor-capacity substitute, are refused. The session is locked, then the class is read again under
-- the lock (a concurrent replace_classes may have deactivated it). The level is short plain text
-- (app_private.level_text_ok); validation against curriculum levels arrives with the curriculum seed.
create function public.set_class_level(p_class uuid, p_level text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session uuid;
  v_c public.classes;
  v_s public.sessions;
begin
  select c.session_id into v_session from public.classes c where c.id = p_class;
  if found then
    select * into v_s from public.sessions s where s.id = v_session for share;
    select * into v_c from public.classes c where c.id = p_class;
  end if;
  if v_uid is null or not found or not app_private.can_supervise_class(v_uid, p_class, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null or not v_c.active then
    raise exception 'the session is archived or the class is not active' using errcode = '55000';
  end if;
  if p_level is not null and not app_private.level_text_ok(p_level) then
    raise exception 'invalid level' using errcode = '22023';
  end if;
  if p_level is null then
    delete from public.roster_class_level_edits where class_id = p_class;
  else
    insert into public.roster_class_level_edits (class_id, session_id, level, updated_by_account_id, updated_at)
      values (p_class, v_c.session_id, p_level, v_uid, app_private.clock())
      on conflict (class_id) do update
        set level = excluded.level, updated_by_account_id = excluded.updated_by_account_id, updated_at = excluded.updated_at;
  end if;
  perform app_private.write_audit(v_uid, 'class_level_set', 'class', p_class,
    pg_catalog.jsonb_build_object('program_id', v_c.program_id, 'centre_id', v_c.centre_id, 'session_id', v_c.session_id), 'allowed');
end
$$;

create function public.set_enrolment_level(p_class uuid, p_enrolment uuid, p_level text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session uuid;
  v_c public.classes;
  v_s public.sessions;
begin
  select c.session_id into v_session from public.classes c where c.id = p_class;
  if found then
    select * into v_s from public.sessions s where s.id = v_session for share;
    select * into v_c from public.classes c where c.id = p_class;
  end if;
  if v_uid is null or not found or not app_private.can_supervise_class(v_uid, p_class, app_private.clock())
     or not exists (select 1 from public.enrolments e where e.id = p_enrolment and e.class_id = p_class) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_s.archived_at is not null or not v_c.active then
    raise exception 'the session is archived or the class is not active' using errcode = '55000';
  end if;
  if p_level is not null and not app_private.level_text_ok(p_level) then
    raise exception 'invalid level' using errcode = '22023';
  end if;
  if p_level is null then
    delete from public.roster_enrolment_level_edits where class_id = p_class and enrolment_id = p_enrolment;
  else
    insert into public.roster_enrolment_level_edits (class_id, enrolment_id, session_id, level, updated_by_account_id, updated_at)
      values (p_class, p_enrolment, v_c.session_id, p_level, v_uid, app_private.clock())
      on conflict (class_id, enrolment_id) do update
        set level = excluded.level, updated_by_account_id = excluded.updated_by_account_id, updated_at = excluded.updated_at;
  end if;
  perform app_private.write_audit(v_uid, 'enrolment_level_set', 'class', p_class,
    pg_catalog.jsonb_build_object('program_id', v_c.program_id, 'centre_id', v_c.centre_id, 'session_id', v_c.session_id), 'allowed');
end
$$;

revoke all on function
  public.create_report_template(uuid, uuid, uuid, text),
  public.save_report_template_draft(uuid, integer, jsonb),
  public.publish_report_template(uuid, integer),
  public.submit_report(uuid, uuid, jsonb, uuid, integer),
  public.delete_report_submission(uuid, integer),
  public.replace_report_card_counts(uuid, integer, jsonb),
  public.set_report_card_count(uuid, uuid, integer, integer),
  public.register_enrolments(uuid, uuid, text[]),
  public.save_custom_roster_group(uuid, uuid, text, smallint, uuid[], uuid[], integer, uuid),
  public.delete_custom_roster_group(uuid, integer),
  public.set_class_level(uuid, text),
  public.set_enrolment_level(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.create_report_template(uuid, uuid, uuid, text),
  public.save_report_template_draft(uuid, integer, jsonb),
  public.publish_report_template(uuid, integer),
  public.submit_report(uuid, uuid, jsonb, uuid, integer),
  public.delete_report_submission(uuid, integer),
  public.replace_report_card_counts(uuid, integer, jsonb),
  public.set_report_card_count(uuid, uuid, integer, integer),
  public.save_custom_roster_group(uuid, uuid, text, smallint, uuid[], uuid[], integer, uuid),
  public.delete_custom_roster_group(uuid, integer),
  public.set_class_level(uuid, text),
  public.set_enrolment_level(uuid, uuid, text)
  to authenticated;
-- register_enrolments is for the Go API only: it takes the acting account explicitly
grant execute on function public.register_enrolments(uuid, uuid, text[]) to service_role;
