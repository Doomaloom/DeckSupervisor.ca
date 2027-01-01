-- Private lesson additions have a separate, opaque enrolment. Remember which
-- booked swimmer they accompany, even when another device imports the CSV.
create table app_private.private_lesson_members (
  class_id uuid not null,
  booking_id uuid not null,
  member_id uuid primary key,
  check (booking_id <> member_id),
  foreign key (class_id, booking_id) references public.enrolments(class_id, id),
  foreign key (class_id, member_id) references public.enrolments(class_id, id)
);
create index private_lesson_members_class on app_private.private_lesson_members(class_id);
alter table app_private.private_lesson_members enable row level security;
alter table app_private.private_lesson_members force row level security;
revoke all on app_private.private_lesson_members from public, anon, authenticated, service_role;

-- Mutate only the named member, never replace the roster from a device copy.
-- The level and membership commit together. Retrying a lost response or a
-- failed device write returns the current level without overwriting an edit.
create function public.change_private_lesson_member(p_class uuid, p_expected_revision integer,
  p_booking uuid, p_member uuid, p_add boolean, p_level text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  session_id uuid;
  roster app_private.result_rosters;
  class_level text;
  member_level text;
  linked boolean;
begin
  select c.session_id into session_id from public.classes c where c.id = p_class;
  if auth.uid() is null or session_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(session_id::text, 0));
  perform app_private.result_lock_chain(session_id, array[p_class], array[auth.uid()]);
  select coalesce(ce.level,c.level) into class_level
    from public.classes c join public.sessions s on s.id = c.session_id
    left join public.roster_class_level_edits ce on ce.class_id = c.id
    where c.id = p_class and c.active and s.archived_at is null
      and c.level ~* '\m(splash)?private\M' and c.level !~* '\m(semi|group)\M';
  if not found or not app_private.can_supervise_class(auth.uid(), p_class, app_private.clock()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_add is null or p_booking is null or p_member is null or p_booking = p_member
     or (p_add and (p_level is null or not app_private.level_text_ok(p_level)))
     or (not p_add and p_level is not null) then
    raise exception 'invalid membership change' using errcode = '22023';
  end if;
  select * into roster from app_private.result_rosters where class_id = p_class for update;
  if not found or roster.revision is distinct from p_expected_revision
     or not (p_booking = any(roster.enrolment_ids))
     or exists (select from app_private.private_lesson_members where member_id = p_booking) then
    raise exception 'stale roster' using errcode = '40001';
  end if;
  linked := exists (select from app_private.private_lesson_members
    where class_id = p_class and booking_id = p_booking and member_id = p_member);
  if linked is distinct from (p_member = any(roster.enrolment_ids)) then
    -- A booked CSV enrolment or another family's member cannot be removed or relabelled.
    raise exception 'stale roster' using errcode = '40001';
  end if;
  if p_add and not linked then
    roster.revision := public.replace_result_roster(p_class, roster.revision, array_append(roster.enrolment_ids, p_member));
    insert into app_private.private_lesson_members values (p_class, p_booking, p_member);
    perform public.set_enrolment_level(p_class, p_member, nullif(p_level, class_level));
  elsif not p_add and linked then
    delete from app_private.private_lesson_members where member_id = p_member;
    roster.revision := public.replace_result_roster(p_class, roster.revision, array_remove(roster.enrolment_ids, p_member));
  end if;
  if p_add then
    select level into member_level from public.roster_enrolment_level_edits
      where class_id = p_class and enrolment_id = p_member;
    member_level := coalesce(member_level, class_level);
  end if;
  return jsonb_build_object('revision', roster.revision, 'level', member_level);
end
$$;
revoke all on function public.change_private_lesson_member(uuid,integer,uuid,uuid,boolean,text)
  from public, anon, authenticated, service_role;
grant execute on function public.change_private_lesson_member(uuid,integer,uuid,uuid,boolean,text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege) values
  ('public.change_private_lesson_member(uuid,integer,uuid,uuid,boolean,text)','authenticated','EXECUTE');

-- Preserve family additions across replacement, including the CSV batch path.
-- Omitted bookings drop their additions. Never delete enrolment or result history.
create or replace function public.replace_result_roster(p_class uuid, p_expected_revision integer, p_enrolment_ids uuid[]) returns integer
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
 delete from app_private.private_lesson_members m where m.class_id=p_class and (
   not (m.booking_id=any(p_enrolment_ids))
   or not exists (select from public.enrolments e join public.classes c on c.id=e.class_id
     where e.id=m.member_id and e.active and c.level ~* '\m(splash)?private\M' and c.level !~* '\m(semi|group)\M'));
 p_enrolment_ids := p_enrolment_ids || array(
   select m.member_id from app_private.private_lesson_members m
   where m.class_id=p_class and not (m.member_id=any(p_enrolment_ids)) order by m.member_id);
 if cardinality(p_enrolment_ids)>500 then raise exception 'invalid roster' using errcode='22023'; end if;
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
