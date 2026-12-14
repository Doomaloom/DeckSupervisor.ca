-- 0330 grant invalidation (M5-5): the moment the work behind a grant changes hands, the grant is
-- revoked for good (a revoked grant is final, 0300). The live checks of 0310 are the authority; these
-- triggers make sure that reinstating the old state (relinking the same account, putting the class
-- back, a second coverage request) never revives a grant. Triggers on the schedule block's tables
-- (allowed: contract section 1, rule 1); they only write result_grants.

create function app_private.result_revoke_grants(p_where text, p_id uuid, p_reason text)
  returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if p_where = 'entry' then
    update public.result_grants set revoked = true, revoked_at = app_private.clock(), revoke_reason = p_reason
      where instructor_id = p_id and not revoked;
  elsif p_where = 'class' then
    update public.result_grants set revoked = true, revoked_at = app_private.clock(), revoke_reason = p_reason
      where p_id = any (class_ids) and not revoked;
  elsif p_where = 'request' then
    update public.result_grants set revoked = true, revoked_at = app_private.clock(), revoke_reason = p_reason
      where coverage_request_id = p_id and not revoked;
  elsif p_where = 'session' then
    update public.result_grants set revoked = true, revoked_at = app_private.clock(), revoke_reason = p_reason
      where session_id = p_id and not revoked;
  elsif p_where = 'supervised' then
    update public.result_grants set revoked = true, revoked_at = app_private.clock(), revoke_reason = p_reason
      where session_id = p_id and creator_id <> holder_account_id and not revoked;
  end if;
end
$$;

create function app_private.result_entry_changed() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.account_id is distinct from old.account_id or (old.active and not new.active) then
    perform app_private.result_revoke_grants('entry', new.id, 'instructor_changed');
  end if;
  return new;
end
$$;
create function app_private.result_class_changed() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.session_instructor_id is distinct from old.session_instructor_id or (old.active and not new.active) then
    perform app_private.result_revoke_grants('class', new.id, 'class_changed');
  end if;
  return new;
end
$$;
create function app_private.result_coverage_changed() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if (old.ended_at is null and new.ended_at is not null) or (old.status = 'accepted' and new.status <> 'accepted') then
    perform app_private.result_revoke_grants('request', new.id, 'coverage_ended');
  end if;
  return new;
end
$$;
create function app_private.result_session_changed() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if old.archived_at is null and new.archived_at is not null then
    perform app_private.result_revoke_grants('session', new.id, 'session_archived');
  elsif new.supervisor_designation_id is distinct from old.supervisor_designation_id then
    perform app_private.result_revoke_grants('supervised', new.id, 'supervisor_changed');
  end if;
  return new;
end
$$;
revoke all on function app_private.result_revoke_grants(text, uuid, text), app_private.result_entry_changed(),
  app_private.result_class_changed(), app_private.result_coverage_changed(), app_private.result_session_changed()
  from public, anon, authenticated, service_role;

create trigger result_entry_changed after update on public.session_instructors
  for each row execute function app_private.result_entry_changed();
create trigger result_class_changed after update on public.classes
  for each row execute function app_private.result_class_changed();
create trigger result_coverage_changed after update on public.coverage_requests
  for each row execute function app_private.result_coverage_changed();
create trigger result_session_changed after update on public.sessions
  for each row execute function app_private.result_session_changed();
