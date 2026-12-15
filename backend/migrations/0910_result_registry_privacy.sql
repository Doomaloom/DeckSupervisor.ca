-- 0907 copied server-keyed enrolment matching values into a registry visible to
-- class readers. Remove those copies and stop reproducing them. The durable
-- enrolment IDs and result records are untouched. D1 needs no matching values.
alter table public.result_aliases disable trigger result_aliases_no_delete;
delete from public.result_aliases r
using public.enrolment_aliases a
where r.session_id = a.session_id and r.enrollment_id = a.enrolment_id and r.match_key = a.match_key;
alter table public.result_aliases enable trigger result_aliases_no_delete;

-- Modify only the identified source fragments; fail closed if the previous
-- migration is not the one expected, rather than silently leaving an exposure.
do $$
declare
 definition text := pg_catalog.pg_get_functiondef('public.prepare_result_registry(uuid)'::regprocedure);
 old_fragment constant text := $old$    insert into public.result_aliases(session_id,enrollment_id,match_key)
      select p_session,a.enrolment_id,a.match_key from public.enrolment_aliases a
      where a.session_id = p_session and a.class_id = c.id and exists
        (select 1 from public.result_enrollments re where re.session_id=p_session and re.enrollment_id=a.enrolment_id)
      on conflict do nothing;$old$;
begin
 if strpos(definition,old_fragment)=0 then raise exception 'unexpected registry preparation definition'; end if;
 execute replace(definition,old_fragment,'    -- Matching aliases stay exclusively in enrolment_aliases.');
end $$;

do $$
declare
 definition text := pg_catalog.pg_get_functiondef('public.result_registry(uuid,jsonb,boolean)'::regprocedure);
 old_fragment constant text := $old$'active', re.active,
          'matchKey', (select min(match_key) from public.result_aliases where session_id = p_session and enrollment_id = re.enrollment_id),
          'matchKeys', (select jsonb_agg(match_key) from public.result_aliases where session_id = p_session and enrollment_id = re.enrollment_id)$old$;
begin
 if strpos(definition,old_fragment)=0 then raise exception 'unexpected registry response definition'; end if;
 execute replace(definition,old_fragment,$new$'active', re.active$new$);
end $$;
