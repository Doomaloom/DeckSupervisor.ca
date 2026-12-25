-- Keep the account cues inside the same manager-only, opt-in name lookup.
-- Changing the return columns requires recreating the function and its grant.
drop function public.search_instructor_accounts(uuid,text);
create function public.search_instructor_accounts(p_session uuid, p_query text)
  returns table (id uuid, display_name text, detail text)
  language plpgsql security definer set search_path = ''
as $$
declare
  needle text := lower(btrim(p_query));
  viewer uuid := auth.uid();
  as_of timestamptz := app_private.clock();
begin
  if viewer is null or not app_private.me_usable()
     or app_private.can_manage_session(viewer, p_session, as_of) is not true
     or not exists (select from public.profiles p where p.id = viewer and p.instructor_search) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if needle is null or length(needle) not between 2 and 120 then
    raise exception 'invalid name query' using errcode = '22023';
  end if;

  return query
    -- One extra result tells us whether the page cuts through a group of namesakes.
    with candidates as (
      select p.id, concat_ws(' ', p.first_name, p.last_name) as full_name,
        split_part(p.email, '@', 1) as mailbox, split_part(p.email, '@', 2) as domain
      from public.profiles p
      where strpos(lower(concat_ws(' ', p.first_name, p.last_name)), needle) > 0
        and app_private.account_confirmed(p.id)
      order by lower(concat_ws(' ', p.first_name, p.last_name)), p.id
      limit 11
    ), page as (
      select c.*, row_number() over (order by lower(c.full_name), c.id) as pos
      from candidates c
    ), results as (
      select p.id, p.full_name,
        case when lower(p.full_name) = (select lower(last_row.full_name) from page last_row where last_row.pos = 11)
          then null
          else coalesce(history.description,
            case when length(p.mailbox) >= 5 then left(p.mailbox, 2) || '•••' || right(p.mailbox, 1)
                 when length(p.mailbox) >= 3 then left(p.mailbox, 1) || '•••'
                 else '•••' end || '@' || p.domain)
        end as cue
      from page p
      left join lateral (
        select concat_ws(' · ', centre.name, nullif(cl.level, '')) as description
        from public.session_instructors si
        join public.sessions s on s.id = si.session_id
        join public.centres centre on centre.id = s.centre_id
        join public.classes cl on cl.session_instructor_id = si.id and cl.active
        where si.account_id = p.id and si.active
          and app_private.can_manage_session(viewer, s.id, as_of)
        order by s.start_date desc, s.id, cl.start_time, cl.id
        limit 1
      ) history on true
      where p.pos <= 10
    )
    -- An incomplete group or an identical visible cue still requires exact email.
    select case when count(*) = 1 and min(r.cue) is not null then min(r.id::text)::uuid end,
      min(r.full_name), case when count(*) = 1 then min(r.cue) end
    from results r
    group by lower(r.full_name), lower(r.cue)
    order by lower(r.full_name), lower(r.cue);
end
$$;

revoke all on function public.search_instructor_accounts(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.search_instructor_accounts(uuid,text) to authenticated;
