-- Include the same session-scoped level overrides as Rosters. The instructor
-- totals stay in the saved snapshot and the browser groups the private roster.
create or replace function public.my_report_card_page(p_session uuid)
  returns jsonb language plpgsql stable strict security invoker set search_path = ''
as $$
declare
  setup jsonb := public.my_setup_snapshot(p_session);
  result jsonb := jsonb_build_object('detail', setup->'detail');
begin
  if setup ? 'progress' and setup#>>'{detail,sessions,0,id}' = p_session::text then
    result := result || jsonb_build_object(
      'report_cards', jsonb_build_object(
        'snapshot', public.read_report_card_counts(p_session),
        'record', setup->'record'),
      'edits', jsonb_build_object(
        'classes', coalesce((select jsonb_agg(jsonb_build_object(
          'class_id', e.class_id, 'level', e.level) order by e.class_id)
          from public.roster_class_level_edits e where e.session_id = p_session), '[]'::jsonb),
        'enrolments', coalesce((select jsonb_agg(jsonb_build_object(
          'class_id', e.class_id, 'enrolment_id', e.enrolment_id, 'level', e.level)
          order by e.class_id, e.enrolment_id)
          from public.roster_enrolment_level_edits e where e.session_id = p_session), '[]'::jsonb)));
  end if;
  return result;
end
$$;
