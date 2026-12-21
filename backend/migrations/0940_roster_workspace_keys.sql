-- Request only keys needed for this device. A class import supplies the session
-- and issues the set atomically. Restore may span sessions, but only releases
-- existing keys. Reuse the individual functions for authority, expiry and locks.
create function public.roster_workspace_keys(p_account uuid, p_work_ids uuid[], p_session uuid)
  returns table (work_id uuid, denied boolean, key_ref uuid, material bytea, expires_at timestamptz)
  language plpgsql security invoker set search_path = ''
as $$
declare
  item uuid;
begin
  -- An account switch is a failure of the entire request. It is never evidence
  -- that individual records in the previous account should be purged.
  if auth.uid() is null or auth.uid() is distinct from p_account then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_work_ids is null or cardinality(p_work_ids) not between 1 and 100
     or cardinality(p_work_ids) <> (select count(distinct id) from unnest(p_work_ids) id)
     or p_session = any(p_work_ids) then
    raise exception 'invalid work selection' using errcode = '22023';
  end if;
  if p_session is not null then
    -- Avoid racing two class imports against the account's live key limit.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('roster-keys:' || p_account::text, 0));
  end if;
  for item in select id from unnest(p_work_ids) id order by id loop
    if p_session is not null then
      return query select item, false, k.key_ref, k.material, k.expires_at
        from public.issue_workspace_key('roster', p_session, item) k;
    else
      begin
        return query select item, false, k.key_ref, k.material, k.expires_at
          from public.release_workspace_key('roster', item::text) k;
      exception when insufficient_privilege then
        -- Only an explicit live access denial may retire this record. Database
        -- and transport failures leave all encrypted data available for retry.
        if sqlerrm <> 'not allowed' then raise; end if;
        return query select item, true, null::uuid, null::bytea, null::timestamptz;
      end;
    end if;
  end loop;
end
$$;
revoke all on function public.roster_workspace_keys(uuid,uuid[],uuid) from public, anon, authenticated, service_role;
grant execute on function public.roster_workspace_keys(uuid,uuid[],uuid) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.roster_workspace_keys(uuid,uuid[],uuid)','authenticated','EXECUTE');
