-- A confirmed result roster is an explicit, revisioned list of booked opaque IDs.
-- It is kept separately from enrolment registration and never contains names.
create table app_private.result_rosters (
 class_id uuid primary key references public.classes(id) on delete restrict,
 revision integer not null check (revision > 0),
 enrolment_ids uuid[] not null default '{}'
);
alter table app_private.result_rosters enable row level security;
alter table app_private.result_rosters force row level security;
revoke all on app_private.result_rosters from public, anon, authenticated, service_role;

create function public.read_result_roster(p_class uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_session uuid; v_roster app_private.result_rosters;
begin
 select session_id into v_session from public.classes where id=p_class and active;
 if auth.uid() is null or v_session is null or not app_private.result_class_access(v_session,p_class,auth.uid(),app_private.clock()) then
   raise exception 'not allowed' using errcode='42501';
 end if;
 select * into v_roster from app_private.result_rosters where class_id=p_class;
 return jsonb_build_object('revision',coalesce(v_roster.revision,0),'confirmed',v_roster.revision is not null,
   'enrolmentIds',coalesce(to_jsonb(v_roster.enrolment_ids),'[]'::jsonb));
end $$;

create function public.replace_result_roster(p_class uuid, p_expected_revision integer, p_enrolment_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_session uuid; v_revision integer;
begin
 select session_id into v_session from public.classes where id=p_class;
 if v_uid is null or v_session is null then raise exception 'not allowed' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_session::text,0));
 perform app_private.result_lock_chain(v_session,array[p_class],array[v_uid]);
 if not exists(select 1 from public.classes c join public.sessions s on s.id=c.session_id
   where c.id=p_class and c.active and s.archived_at is null)
   or not (app_private.can_manage_session(v_uid,v_session,app_private.clock()) or app_private.result_supervisor(v_uid,v_session,app_private.clock())) then
   raise exception 'not allowed' using errcode='42501';
 end if;
 if p_expected_revision is null or p_expected_revision < 0 or p_enrolment_ids is null or cardinality(p_enrolment_ids)>500
   or array_position(p_enrolment_ids,null) is not null
   or cardinality(p_enrolment_ids)<>(select count(distinct x) from unnest(p_enrolment_ids) x)
   or exists(select 1 from unnest(p_enrolment_ids) x where not exists(select 1 from public.enrolments e
      where e.id=x and e.class_id=p_class and e.session_id=v_session and e.active)) then
   raise exception 'invalid roster' using errcode='22023';
 end if;
 select revision into v_revision from app_private.result_rosters where class_id=p_class for update;
 if coalesce(v_revision,0)<>p_expected_revision then raise exception 'stale roster' using errcode='40001'; end if;
 v_revision:=coalesce(v_revision,0)+1;
 insert into app_private.result_rosters(class_id,revision,enrolment_ids) values(p_class,v_revision,p_enrolment_ids)
 on conflict(class_id) do update set revision=excluded.revision,enrolment_ids=excluded.enrolment_ids;
 -- Immediately close dropped/waitlisted enrolments to new attempts, retaining their history.
 update public.result_enrollments e set active=false from public.result_courses c
 where c.session_id=v_session and c.class_id=p_class and e.session_id=c.session_id and e.course_id=c.source_id
   and not (e.enrollment_id=any(p_enrolment_ids));
 perform app_private.write_audit(v_uid,'result_roster_replaced','class',p_class,
    jsonb_build_object('session_id',v_session),'allowed');
 return v_revision;
end $$;

create or replace function public.prepare_result_registry(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_at timestamptz; c record; v_source text; v_dates jsonb;
begin
  if v_uid is null or p_session is null then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session::text, 0));
  perform 1 from public.sessions where id = p_session and archived_at is null for share;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  perform app_private.result_lock_chain(p_session,
    array(select id from public.classes where session_id = p_session order by id), array[v_uid]);
  v_at := app_private.clock();
  if not app_private.result_supervisor(v_uid, p_session, v_at) and not exists (
    select 1 from public.classes cl where cl.session_id = p_session and cl.active
      and app_private.result_class_access(p_session, cl.id, v_uid, v_at)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.result_datasets(session_id,dataset_id) values (p_session,'decksupervisor:' || p_session::text)
    on conflict (session_id) do nothing;
  for c in select cl.* from public.classes cl where cl.session_id = p_session and cl.active
    and app_private.result_class_access(p_session, cl.id, v_uid, v_at) order by cl.id loop
    select jsonb_agg(m.lesson_date::text order by m.lesson_date) into v_dates
      from public.meetings m where m.class_id = c.id;
    if v_dates is null then continue; end if;
    select source_id into v_source from public.result_courses where session_id = p_session and class_id = c.id;
    if v_source is null then
      v_source := 'session:' || p_session::text || ':course:c' || translate(md5(c.id::text),'0123456789','ghijklmnop');
    end if;
    insert into public.result_courses(session_id,source_id,class_id,instructor_id,lesson_dates)
      values(p_session,v_source,c.id,c.session_instructor_id,v_dates)
      on conflict (session_id,source_id) do update set instructor_id = excluded.instructor_id, lesson_dates = excluded.lesson_dates;
    update public.result_enrollments re set active=false
      where re.session_id=p_session and re.course_id=v_source and not exists
       (select 1 from app_private.result_rosters rr where rr.class_id=c.id and re.enrollment_id=any(rr.enrolment_ids));
    insert into public.result_enrollments(session_id,course_id,source_id,enrollment_id,active)
      select p_session,v_source,e.id::text,e.id,e.active from public.enrolments e
      where e.session_id = p_session and e.class_id = c.id
        and exists (select 1 from app_private.result_rosters rr where rr.class_id=c.id and e.id=any(rr.enrolment_ids))
      on conflict (session_id,enrollment_id) do update set active = excluded.active;
    insert into public.result_aliases(session_id,enrollment_id,match_key)
      select p_session,a.enrolment_id,a.match_key from public.enrolment_aliases a
      where a.session_id = p_session and a.class_id = c.id and exists
        (select 1 from public.result_enrollments re where re.session_id=p_session and re.enrollment_id=a.enrolment_id)
      on conflict do nothing;
  end loop;
end $$;
create function public.report_card_totals(p_session uuid default null, p_program uuid default null,
 p_centre uuid default null, p_season text default null, p_year integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid:=auth.uid(); v_out jsonb;
begin
 if v_uid is null then raise exception 'not allowed' using errcode='42501'; end if;
 if not ((p_session is not null and p_program is null and p_centre is null and p_season is null and p_year is null)
   or (p_session is null and p_program is not null and p_centre is not null and nullif(trim(p_season),'') is not null and p_year between 2000 and 2100)) then
   raise exception 'invalid scope' using errcode='22023';
 end if;
 if p_session is not null and not (app_private.can_manage_session(v_uid,p_session,app_private.clock())
    or app_private.can_open_supervisor(v_uid,p_session,app_private.clock())
    or exists(select 1 from public.session_instructors si where si.session_id=p_session and app_private.me_entry_linked(p_session,si.id))) then
   raise exception 'not allowed' using errcode='42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('sessionId',s.id,'sessionInstructorId',si.id,'instructor',si.display_name,
   'number_of_report_cards',cc.card_count) order by s.id,si.id),'[]'::jsonb) into v_out
 from public.report_card_counts cc join public.sessions s on s.id=cc.session_id
 join public.session_instructors si on si.id=cc.session_instructor_id and si.session_id=s.id
 where (s.id=p_session or (p_session is null and s.program_id=p_program and s.centre_id=p_centre and s.season=p_season and s.year=p_year))
 and (app_private.can_manage_session(v_uid,s.id,app_private.clock()) or app_private.can_open_supervisor(v_uid,s.id,app_private.clock())
      or app_private.me_entry_linked(s.id,si.id));
 return jsonb_build_object('totals',v_out);
end $$;

create function public.read_report_card_forms(p_program uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_out jsonb;
begin
 if auth.uid() is null or not app_private.account_confirmed(auth.uid()) then raise exception 'not allowed' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('form_version',f.form_version,'pdf_ref',f.pdf_ref,'curriculum_version',cv.version,
   'maps',(select coalesce(jsonb_agg(jsonb_build_object('level',m.level,'map',m.map) order by m.level),'[]'::jsonb)
     from public.report_card_form_maps m where m.form_id=f.id)) order by f.form_version),'[]'::jsonb)
 into v_out from public.report_card_forms f join public.curriculum_versions cv on cv.id=f.curriculum_version_id
 where f.program_id=p_program;
 return jsonb_build_object('forms',v_out);
end $$;

revoke all on function public.read_result_roster(uuid), public.replace_result_roster(uuid,integer,uuid[]),
 public.report_card_totals(uuid,uuid,uuid,text,integer), public.read_report_card_forms(uuid) from public, anon, service_role;
grant execute on function public.read_result_roster(uuid), public.replace_result_roster(uuid,integer,uuid[]),
 public.report_card_totals(uuid,uuid,uuid,text,integer), public.read_report_card_forms(uuid) to authenticated;

do $$
declare definition text:=pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
 marker constant text:='expected_fn_grants(object, grantee, privilege) as ('||chr(10)||'    values';
begin
 if strpos(definition,marker)=0 then raise exception 'cannot locate grant allow-list'; end if;
 execute replace(definition,marker,marker||$grants$
 ('public.read_result_roster','authenticated','EXECUTE'),
 ('public.replace_result_roster','authenticated','EXECUTE'),
 ('public.report_card_totals','authenticated','EXECUTE'),
 ('public.read_report_card_forms','authenticated','EXECUTE'),$grants$);
end $$;
