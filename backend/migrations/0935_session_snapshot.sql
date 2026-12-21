-- One caller-scoped snapshot for Home, an individual session or the CSV
-- chooser. Invoker rights keep the policies on every table and public view.
-- Only Home needs the last lesson. Only the detail screen needs staff, full
-- class metadata and pools. CSV matching needs codes, never attendee data.
create function public.my_session_snapshot(p_session uuid, p_blocks jsonb)
  returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  swimming constant uuid := '00000000-0000-0000-0000-000000005001';
  caps jsonb := public.my_capabilities();
  designated boolean := caps->'designations' @> jsonb_build_array(jsonb_build_object('programId',swimming));
  result jsonb;
begin
  if p_blocks is not null and (p_session is not null or jsonb_typeof(p_blocks) <> 'array'
      or jsonb_array_length(p_blocks) not between 1 and 200) then
    raise exception 'invalid selection' using errcode = '22023';
  end if;
  with windows as (
    select * from jsonb_to_recordset(public.my_session_coverage_windows())
      w(session_id uuid, "supervisorWindowEnd" text, "instructorWindowEnd" text)
  ), visible as materialized (
    select s.id, s.program_id, s.centre_id, ct.name as centre_name, s.team_id, s.season, s.year,
           s.weekday, s.start_date, s.end_date, s.start_time, s.end_time, s.revision, s.archived_at,
           case when p_session is null and p_blocks is null then s.final_lesson_end end as "finalLessonEnd",
           priv.supervisor_designation_id,
           app_private.me_session_responsible(s.id) as responsible,
           app_private.me_manages(s.program_id,s.centre_id) as oversees,
           s.archived_at is null and exists (
             select 1 from public.session_instructors i join public.classes c
               on c.session_id=i.session_id and c.session_instructor_id=i.id
             where i.session_id=s.id and i.active and i.account_id=auth.uid() and c.active
           ) as linked,
           w."supervisorWindowEnd", w."instructorWindowEnd"
    from public.session_public_fields s
    left join public.sessions priv on priv.id=s.id
    left join public.centres ct on ct.id=s.centre_id
    left join windows w on w.session_id=s.id
    where (p_session is null or s.id=p_session)
      and (p_blocks is null or (s.program_id=swimming and s.archived_at is null))
  ), eligible as materialized (
    select * from visible where responsible or oversees or linked
      or "supervisorWindowEnd" is not null or "instructorWindowEnd" is not null
  ), selected as (
    select v.* from eligible v where p_blocks is null or exists (
      -- A same-centre class code conflict matters even outside the CSV hours.
      select 1 from jsonb_to_recordset(p_blocks) b(weekday int,start_date date,end_date date)
      where (b.weekday is null or b.weekday=v.weekday)
        and (b.start_date is null or b.start_date<=v.end_date)
        and (b.end_date is null or b.end_date>=v.start_date))
  )
  select jsonb_build_object(
    'account_id',auth.uid(),
    'sessions',coalesce((select jsonb_agg(to_jsonb(s) ||
      case when p_blocks is null then '{}'::jsonb else jsonb_build_object('classes',coalesce((
        select jsonb_agg(jsonb_build_object('id',c.id,'code',c.code) order by c.code,c.id)
        from public.classes c where c.session_id=s.id and c.active
      ),'[]'::jsonb)) end order by s.start_date desc,s.id) from selected s),'[]'::jsonb),
    'centres',coalesce((select jsonb_agg(jsonb_build_object('id',ct.id,'name',ct.name) order by ct.name,ct.id)
      from public.centres ct where p_session is null and ct.active
        and (designated or app_private.me_manages(swimming,ct.id))),'[]'::jsonb),
    -- Preserve exact centre/alias disambiguation even when the only other
    -- session at a facility is on a different weekday or in another term.
    'known_centres',coalesce((select jsonb_agg(distinct jsonb_build_object('id',e.centre_id,'name',e.centre_name))
      from eligible e where p_blocks is not null and e.centre_name is not null),'[]'::jsonb),
    'instructors',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'display_name',i.display_name,'position',i.position,'active',i.active,'account_id',i.account_id)
      order by i.position,i.id) from public.session_instructors i where i.session_id=p_session and i.active),'[]'::jsonb),
    'classes',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'session_id',c.session_id,'code',c.code,'level',c.level,'pool_id',c.pool_id,
      'session_instructor_id',c.session_instructor_id,'start_time',c.start_time,'end_time',c.end_time,'active',c.active,
      'assigned',case when exists (select 1 from eligible e where e.id=p_session and (e.linked or e."instructorWindowEnd" is not null))
        then app_private.me_can_open_class(c.id) else false end,
      'supervisor_covered',case when exists (select 1 from eligible e where e.id=p_session and e."supervisorWindowEnd" is not null)
        then app_private.me_covers_supervisor_class(c.id) else false end)
      order by c.code,c.id) from public.classes c where c.session_id=p_session and c.active),'[]'::jsonb),
    'pools',coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'centre_id',p.centre_id,'name',p.name,'active',p.active) order by p.name,p.id)
      from public.centre_pools p join eligible e on e.centre_id=p.centre_id where e.id=p_session and p.active),'[]'::jsonb)
  ) into result;
  return result;
end
$$;
revoke all on function public.my_session_snapshot(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.my_session_snapshot(uuid,jsonb) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.my_session_snapshot(uuid,jsonb)','authenticated','EXECUTE');
