-- Only a unique confirmed name is selectable. A null ID directs the supervisor
-- to exact-email lookup, even if one namesake would fall beyond the page.
create or replace function public.search_instructor_accounts(p_session uuid, p_query text)
  returns table (id uuid, display_name text)
  language plpgsql security definer set search_path = ''
as $$
declare
  needle text := lower(btrim(p_query));
begin
  if auth.uid() is null or not app_private.me_usable()
     or app_private.can_manage_session(auth.uid(), p_session, app_private.clock()) is not true
     or not exists (select from public.profiles p where p.id = auth.uid() and p.instructor_search) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if needle is null or length(needle) not between 2 and 120 then
    raise exception 'invalid name query' using errcode = '22023';
  end if;
  return query
    with eligible as (
      select p.id, concat_ws(' ', p.first_name, p.last_name) as full_name
      from public.profiles p
      where strpos(lower(concat_ws(' ', p.first_name, p.last_name)), needle) > 0
        and app_private.account_confirmed(p.id)
    )
    select case when count(*) = 1 then min(e.id::text)::uuid end, min(e.full_name)
    from eligible e
    group by lower(e.full_name)
    order by lower(e.full_name)
    limit 10;
end
$$;
