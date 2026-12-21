-- The instructor screen is narrower than the supervisor/manager view. Only an
-- active link or live instructor coverage contributes a class. Only one's own
-- link supplies a display name. Include just the requested session's classes
-- alongside the list, or skip the list altogether on a selection change.
create function public.my_instructor_schedule(p_session uuid, p_include_sessions boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  with caller as materialized (
    select auth.uid() as id, app_private.clock() as at
    where app_private.account_confirmed(auth.uid())
  ), linked as materialized (
    select c.id, i.display_name
    from caller
    join public.session_instructors i on i.account_id=caller.id and i.active
    join public.classes c on c.session_id=i.session_id and c.session_instructor_id=i.id and c.active
    where p_include_sessions or c.session_id=p_session
  ), covered as materialized (
    select m.class_id, m.lesson_date, min(r.access_end) as deadline
    from caller
    join public.coverage_requests r on r.substitute_account_id=caller.id
      and r.status='accepted' and r.ended_at is null
      and r.access_start<=caller.at and caller.at<r.access_end
    join public.duties d on d.id=r.duty_id and d.role_code='instructor' and d.cancelled_at is null
    join public.coverage_meetings cm on cm.request_id=r.id and cm.holds
    join public.meetings m on m.id=cm.meeting_id
    where app_private.coverage_in_force(caller.id,m.id,'instructor',caller.at)
      and not exists (select from linked l where l.id=m.class_id)
    group by m.class_id,m.lesson_date
  ), assigned as materialized (
    select c.id,c.session_id,c.session_instructor_id as assignment_id,coalesce(a.display_name,'') as instructor,
           c.code,c.level,c.start_time,c.end_time,a.deadline
    from (
      select l.id,l.display_name,null::timestamptz as deadline from linked l
      union all
      select class_id,null,min(deadline) from covered group by class_id
    ) a
    join public.classes c on c.id=a.id and c.active
    join public.sessions s on s.id=c.session_id and s.archived_at is null
    where p_include_sessions or c.session_id=p_session
  ), dates as (
    select a.session_id,m.lesson_date from assigned a
    join public.meetings m on m.class_id=a.id
    where a.deadline is null
    union
    select a.session_id,c.lesson_date from assigned a join covered c on c.class_id=a.id
  ), selected as (
    select session_id,min(deadline) as deadline from assigned where p_include_sessions group by session_id
  )
  select jsonb_build_object(
    'sessions',coalesce((select jsonb_agg(jsonb_build_object(
      'id',s.id,'session_day',(array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])[s.weekday],
      'session_season',s.season,'session_year',s.year,'location',ct.name,'start_date',s.start_date,'end_date',s.end_date,
      'session_start_time24',s.start_time,'session_end_time24',s.end_time,'finalLessonEnd',s.final_lesson_end,
      'windowEnd',a.deadline,
      'weeks',coalesce((select jsonb_agg(d.lesson_date order by d.lesson_date) from dates d where d.session_id=s.id),'[]'::jsonb)
    ) order by s.start_date desc,s.id)
    from selected a join public.session_public_fields s on s.id=a.session_id
    join public.centres ct on ct.id=s.centre_id),'[]'::jsonb),
    'classes',coalesce((select jsonb_agg(to_jsonb(a)-'deadline' order by a.start_time,a.id)
       from assigned a where a.session_id=p_session),'[]'::jsonb))
$$;

-- Read only requested class/date pairs. An instructor must still hold every
-- requested class, even if the same caller is also its supervisor. A tablet
-- export names its instructor and must match that instructor's current registry.
-- Confirmed opaque enrolments are only needed for saved marking sheets.
create function public.read_lesson_plans(p_session uuid, p_classes jsonb, p_include_rosters boolean, p_instructor uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  at_time timestamptz := app_private.clock();
  responsible boolean := p_instructor is not null and app_private.session_responsible(actor,p_session,at_time);
  item record;
  seen uuid[] := '{}';
  direct uuid[] := '{}';
  slots integer := 0;
  plans jsonb;
  rosters jsonb := '[]'::jsonb;
begin
  if actor is null or p_session is null then
    raise exception 'not allowed' using errcode='42501';
  end if;
  if jsonb_typeof(p_classes) is distinct from 'array' or jsonb_array_length(p_classes) not between 1 and 64
     or p_include_rosters is null or (p_include_rosters and p_instructor is not null) then
    raise exception 'invalid selection' using errcode='22023';
  end if;
  for item in select * from jsonb_to_recordset(p_classes) x(class_id uuid,weeks date[]) loop
    slots := slots + cardinality(item.weeks);
    if item.class_id is null or item.class_id=any(seen) or item.weeks is null or cardinality(item.weeks)=0
       or slots>256 or cardinality(item.weeks)<>(select count(distinct d) from unnest(item.weeks) d) then
      raise exception 'invalid selection' using errcode='22023';
    end if;
    seen := array_append(seen,item.class_id);
    if not exists (
      select from public.classes c join public.sessions s on s.id=c.session_id and s.archived_at is null
      join public.session_instructors i on i.id=c.session_instructor_id and i.session_id=s.id and i.active
      where c.id=item.class_id and c.active and s.id=p_session
        and (p_instructor is null or (i.id=p_instructor and exists (
          select from public.result_courses rc where rc.session_id=s.id and rc.class_id=c.id
            and rc.instructor_id=i.id and rc.lesson_dates @> to_jsonb(item.weeks)
        )))
    ) or not (responsible or app_private.can_open_class(actor,item.class_id,at_time))
      or (p_include_rosters and not app_private.result_class_access(p_session,item.class_id,actor,at_time)) then
      raise exception 'not allowed' using errcode='42501';
    end if;
    if responsible or app_private.class_assigned(actor,item.class_id,at_time) then
      direct := array_append(direct,item.class_id);
    end if;
  end loop;

  -- A mixed schedule can include dates of other classes. A substitute only
  -- receives plans for the specific instructor meetings still held.
  with requested as (
    select x.class_id,unnest(x.weeks) as week from jsonb_to_recordset(p_classes) x(class_id uuid,weeks date[])
  ), saved as materialized (
    select p.session_id,p.class_id,p.week,p.rows,p.curriculum_level,p.updated_at,p.revision
    from requested x join public.lesson_plans p on p.class_id=x.class_id and p.week=x.week and p.session_id=p_session
    where p.class_id=any(direct) or exists (
      select from public.meetings m where m.class_id=p.class_id and m.lesson_date=p.week
        and app_private.coverage_in_force(actor,m.id,'instructor',at_time))
  )
  select case when (select sum(octet_length(rows::text)) from saved)>8388608 and slots>1 then null
         else coalesce((select jsonb_agg(to_jsonb(p) order by p.class_id,p.week) from saved p),'[]'::jsonb) end
    into plans;
  -- Split unusually large reads before building the response. Never silently
  -- drop a plan, or turn an upstream failure into an empty lesson.
  if plans is null then return jsonb_build_object('split',true); end if;
  if p_include_rosters then
    select coalesce(jsonb_agg(jsonb_build_object('class_id',c.class_id,'revision',coalesce(r.revision,0),
      'enrolmentIds',coalesce(r.enrolment_ids,'{}'::uuid[])) order by c.class_id),'[]'::jsonb) into rosters
    from (select distinct class_id from jsonb_to_recordset(plans) p(class_id uuid)) c
    left join app_private.result_rosters r on r.class_id=c.class_id;
  end if;
  return jsonb_build_object('plans',plans,'rosters',rosters);
end
$$;

revoke all on function public.my_instructor_schedule(uuid,boolean), public.read_lesson_plans(uuid,jsonb,boolean,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.my_instructor_schedule(uuid,boolean), public.read_lesson_plans(uuid,jsonb,boolean,uuid)
  to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.my_instructor_schedule(uuid,boolean)','authenticated','EXECUTE'),
  ('public.read_lesson_plans(uuid,jsonb,boolean,uuid)','authenticated','EXECUTE');
