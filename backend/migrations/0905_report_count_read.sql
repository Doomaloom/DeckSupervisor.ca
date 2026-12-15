-- Session count reads require live supervisor or manager authority, including for empty sets.
create function public.read_report_card_counts(p_session uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_revision integer; v_counts jsonb;
begin
  if v_uid is null or not (app_private.can_manage_session(v_uid, p_session, app_private.clock())
      or app_private.can_open_supervisor(v_uid, p_session, app_private.clock())) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select revision into v_revision from public.report_card_count_sets where session_id = p_session;
  select coalesce(jsonb_agg(jsonb_build_object('sessionInstructorId', session_instructor_id, 'count', card_count)
    order by session_instructor_id), '[]'::jsonb) into v_counts
    from public.report_card_counts where session_id = p_session;
  return jsonb_build_object('revision', coalesce(v_revision, 0), 'counts', v_counts);
end $$;
revoke all on function public.read_report_card_counts(uuid) from public, anon;
grant execute on function public.read_report_card_counts(uuid) to authenticated;
