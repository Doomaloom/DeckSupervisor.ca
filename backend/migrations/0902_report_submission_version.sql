-- Bind a new submission to the version rendered by the client when it supplies one.
create or replace function public.submit_report(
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
    -- A publisher locks this same row, so checking and binding the version is atomic.
    select * into v_t from public.report_templates t where t.id = p_template for share;
    if not found or not app_private.template_matches_session(p_template, p_session, app_private.clock()) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    -- an unpublished template is not visible to a supervisor: the answer is the uniform denial
    if v_t.latest_version_no < 1 then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    -- For a new report, callers may pass the version rendered in the form in the
    -- existing revision argument. Omission preserves the original RPC contract.
    if p_expected_revision is not null and v_t.latest_version_no <> p_expected_revision then
      raise exception 'the template changed; reload it (version % is stale)', p_expected_revision using errcode = '40001';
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
