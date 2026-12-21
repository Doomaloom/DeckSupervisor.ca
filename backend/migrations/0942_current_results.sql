-- Results cards need every current record (including tombstones for later
-- corrections) and open conflicts. History is read only for class details.
-- A cursor never grants access. Check the complete selection on every page.
create function public.read_current_results(p_session uuid, p_dataset text, p_classes uuid[], p_after text default null)
returns json language plpgsql stable security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  at_time timestamptz := app_private.clock();
  page json;
begin
  if actor is null or p_session is null then perform app_private.result_denied(); end if;
  if p_classes is null or cardinality(p_classes) not between 1 and 32
     or array_ndims(p_classes) <> 1
     or cardinality(p_classes) <> (select count(distinct id) from unnest(p_classes) id)
     or p_after is not null and (length(p_after) not between 2 and 81 or left(p_after,1) not in ('0','1')) then
    raise exception 'invalid request' using errcode='22023';
  end if;
  if not exists (select from public.result_datasets d where d.session_id=p_session and d.dataset_id=p_dataset)
     or (select count(*) from public.result_courses c where c.session_id=p_session and c.class_id=any(p_classes)
         and app_private.result_class_access(p_session,c.class_id,actor,at_time)) <> cardinality(p_classes) then
    perform app_private.result_denied();
  end if;

  -- The cursor orders current records before open conflicts. Limit the number
  -- of rows before measuring the serialized bytes, then leave room for the
  -- envelope under 8 MiB. Avoid touching result_history on this path.
  with candidates as (
    (select '0' as kind, r.record_id collate "C" as id, r.record::json as item
     from public.result_records r
     where r.session_id=p_session and r.class_id=any(p_classes)
       and (p_after is null or (left(p_after,1)='0' and r.record_id collate "C" > substr(p_after,2)))
     order by id limit 4097)
    union all
    (select '1', c.id::text collate "C" as id,
            json_build_object('id',c.id,'operation',c.operation,'current',r.record,'resolved',false)
     from public.result_conflicts c
     left join public.result_records r on r.session_id=c.session_id and r.class_id=c.class_id
       and r.record_id=c.operation->>'recordId' and r.enrollment_id=(c.operation->>'enrollmentId')::uuid
     where c.session_id=p_session and c.class_id=any(p_classes) and not c.resolved
       and (p_after is null or left(p_after,1)='0' or c.id::text collate "C" > substr(p_after,2))
     order by id limit 4097)
    order by kind,id limit 4097
  ), measured as (
    select *, row_number() over seq as n, sum(octet_length(item::text)+2) over seq as bytes
    from candidates window seq as (order by kind,id)
  )
  select json_build_object('schemaVersion',1,
    'records',coalesce(json_agg(item order by n) filter (where kind='0'),'[]'::json),
    'conflicts',coalesce(json_agg(item order by n) filter (where kind='1'),'[]'::json),
    'history','[]'::json,
    'next',case when count(*) < (select count(*) from measured) then max((kind||id) collate "C") end)
  into page from measured where n<=4096 and bytes<=8387584;
  return page;
end
$$;

revoke all on function public.read_current_results(uuid,text,uuid[],text)
  from public,anon,authenticated,service_role;
grant execute on function public.read_current_results(uuid,text,uuid[],text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.read_current_results(uuid,text,uuid[],text)','authenticated','EXECUTE');
