-- One read for the three managed-session views. A booked list excludes waitlisted
-- and removed enrolments. A missing list means unavailable, not zero swimmers.
-- Never return the roster identifiers, private names or contact details here.
create function public.my_swimming_reviews() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with managed as materialized (
    select s.id,s.centre_id,ct.name as centre_name,s.season,s.year,s.weekday,
           s.start_date,s.end_date,s.start_time,s.end_time,
           coalesce(st.display_name, nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),'')) as supervisor,
           -- Distinguish namesakes without returning the private CSV owner's account ID.
           md5('swimming-review:' || coalesce(st.id,s.csv_owner_account_id,s.id)::text) as supervisor_key,
           app_private.me_session_responsible(s.id) as responsible
    from public.sessions s
    join public.centres ct on ct.id=s.centre_id
    left join public.staff_roles sr on sr.id=s.supervisor_designation_id
    left join public.staff st on st.id=sr.staff_id
    left join public.profiles p on p.id=s.csv_owner_account_id
    where s.program_id='00000000-0000-0000-0000-000000005001' and s.archived_at is null
      and app_private.me_manages(s.program_id,s.centre_id)
  ), courses as (
    select c.session_id,jsonb_agg(jsonb_build_object(
      'id',c.id,'code',c.code,'level',c.level,'start_time',c.start_time,'end_time',c.end_time,
      'session_instructor_id',c.session_instructor_id,
      'levels',case when r.revision is not null then coalesce((
        select jsonb_object_agg(t.level,t.quantity) from (
          select coalesce(ee.level,ce.level,c.level) as level,count(*) as quantity
          from unnest(r.enrolment_ids) as k(id)
          left join public.roster_enrolment_level_edits ee on ee.class_id=c.id and ee.enrolment_id=k.id
          group by 1
        ) t
      ),'{}'::jsonb) end
    ) order by c.start_time,c.code,c.id) as classes
    from managed m join public.classes c on c.session_id=m.id and c.active
    left join app_private.result_rosters r on r.class_id=c.id
    left join public.roster_class_level_edits ce on ce.class_id=c.id
    group by c.session_id
  ), teachers as (
    select i.session_id,jsonb_agg(jsonb_build_object(
      'id',i.id,'display_name',i.display_name,'account_id',i.account_id,
      'position',i.position
    ) order by i.position,i.id) as instructors
    from managed m join public.session_instructors i on i.session_id=m.id and i.active
    group by i.session_id
  )
  select jsonb_build_object('account_id',auth.uid(),'sessions',coalesce(jsonb_agg(
    to_jsonb(m) || jsonb_build_object('classes',coalesce(c.classes,'[]'::jsonb),
      'instructors',coalesce(i.instructors,'[]'::jsonb),'assignments',b.data->'assignments')
    order by m.start_date desc,m.id),'[]'::jsonb))
  from managed m left join courses c on c.session_id=m.id
    left join teachers i on i.session_id=m.id left join public.schematics b on b.session_id=m.id
$$;
revoke all on function public.my_swimming_reviews() from public, anon, authenticated, service_role;
grant execute on function public.my_swimming_reviews() to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.my_swimming_reviews()','authenticated','EXECUTE');
