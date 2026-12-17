-- Both setting and resetting a class replace all existing individual overrides.
create or replace function public.set_class_level(p_class uuid, p_level text) returns void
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
  -- Serialize bulk writes with individual edits, including the first edit of a class.
  perform 1 from public.classes where id = p_class for update;
  if p_level is null then
    delete from public.roster_class_level_edits where class_id = p_class;
  else
    insert into public.roster_class_level_edits (class_id, session_id, level, updated_by_account_id, updated_at)
      values (p_class, v_c.session_id, p_level, v_uid, app_private.clock())
      on conflict (class_id) do update
        set level = excluded.level, updated_by_account_id = excluded.updated_by_account_id, updated_at = excluded.updated_at;
  end if;
  delete from public.roster_enrolment_level_edits where class_id = p_class;
  perform app_private.write_audit(v_uid, 'class_level_set', 'class', p_class,
    pg_catalog.jsonb_build_object('program_id', v_c.program_id, 'centre_id', v_c.centre_id, 'session_id', v_c.session_id), 'allowed');
end
$$;

create or replace function public.set_enrolment_level(p_class uuid, p_enrolment uuid, p_level text) returns void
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
  -- Concurrent individual edits may share the lock but must wait for a bulk change.
  perform 1 from public.classes where id = p_class for share;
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
