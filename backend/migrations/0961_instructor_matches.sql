create function app_private.instructor_email_hint(address text)
  returns text language sql immutable strict security invoker set search_path = ''
as $$
  select case when length(mailbox) >= 5 then left(mailbox, 2) || '•••' || right(mailbox, 1)
              when length(mailbox) >= 3 then left(mailbox, 1) || '•••'
              else '•••' end || '@' || split_part(address, '@', 2)
  from (select split_part(address, '@', 1) as mailbox) parts
$$;
revoke all on function app_private.instructor_email_hint(text)
  from public, anon, authenticated, service_role;

-- Both entry points check authority before using this owner-only name picker.
create function app_private.instructor_name_matches(p_query text, p_names text[])
  returns table (id uuid, display_name text, detail text)
  language plpgsql security invoker set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
  as_of timestamptz := app_private.clock();
  needle text := lower(btrim(regexp_replace(p_query, '[[:space:]]+', ' ', 'g')));
  exact_names text[];
  page_size constant integer := 10;
begin
  if not exists (select from public.profiles p where p.id = viewer and p.instructor_search) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_names is null then
    if needle is null or length(needle) not between 2 and 120 then
      raise exception 'invalid name query' using errcode = '22023';
    end if;
  else
    if cardinality(p_names) not between 1 and 100 or array_ndims(p_names) <> 1 then
      raise exception 'invalid name batch' using errcode = '22023';
    end if;
    select array_agg(distinct lower(btrim(regexp_replace(n, '[[:space:]]+', ' ', 'g'))))
      into exact_names from unnest(p_names) n;
    if exists (select from unnest(exact_names) n where n is null or length(n) not between 1 and 120) then
      raise exception 'invalid instructor name' using errcode = '22023';
    end if;
  end if;

  return query
    -- Match and group by the spacing that the picker actually displays.
    with names as (
      select p.id, btrim(regexp_replace(concat_ws(' ', p.first_name, p.last_name), '[[:space:]]+', ' ', 'g')) as full_name,
        p.email
      from public.profiles p
    ), candidates as (
      select n.id, n.full_name, n.email
      from names n
      where (case when exact_names is null then strpos(lower(n.full_name), needle) > 0
             else lower(n.full_name) = any(exact_names) end) and app_private.account_confirmed(n.id)
      order by lower(n.full_name), n.id
      limit case when exact_names is null then page_size + 1 end
    ), page as (
      -- Partial search shares one page. Each exact name has its own page so
      -- namesakes cannot displace other names from the batch.
      select c.*, row_number() over (
        partition by case when exact_names is not null then lower(c.full_name) end
        order by lower(c.full_name), c.id
      ) as pos
      from candidates c
    ), descriptions as (
      select p.id, p.full_name,
        -- The first row past each page identifies a potentially incomplete group.
        case when lower(p.full_name) in (select lower(last_row.full_name) from page last_row where last_row.pos = page_size + 1)
          then null
          else coalesce(history.description, app_private.instructor_email_hint(p.email))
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
      where p.pos <= page_size
    ), results as (
      select d.id, d.full_name, btrim(regexp_replace(d.cue, '[[:space:]]+', ' ', 'g')) as cue
      from descriptions d
    )
    -- An incomplete group or an identical visible cue still requires exact email.
    select case when count(*) = 1 and min(r.cue) is not null then min(r.id::text)::uuid end,
      min(r.full_name), case when count(*) = 1 then min(r.cue) end
    from results r
    group by lower(r.full_name), lower(r.cue)
    order by lower(r.full_name), lower(r.cue);
end
$$;

revoke all on function app_private.instructor_name_matches(text,text[])
  from public, anon, authenticated, service_role;

create or replace function public.search_instructor_accounts(p_session uuid, p_query text)
  returns table (id uuid, display_name text, detail text)
  language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.me_usable()
     or app_private.can_manage_session(auth.uid(), p_session, app_private.clock()) is not true then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query select * from app_private.instructor_name_matches(p_query, null);
end
$$;

create function public.match_instructor_accounts(p_query text, p_names text[], p_email text)
  returns table (id uuid, display_name text, detail text)
  language plpgsql security definer set search_path = ''
as $$
declare
  swimming constant uuid := '00000000-0000-0000-0000-000000005001';
  viewer uuid := auth.uid();
  email_key text := lower(btrim(p_email));
begin
  if viewer is null or not app_private.account_confirmed(viewer)
     or (app_private.is_designated_supervisor(viewer, swimming) is null
         and not app_private.has_scope_in_program(viewer, swimming)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if num_nonnulls(p_query, p_names, p_email) <> 1 then
    raise exception 'choose one lookup' using errcode = '22023';
  end if;
  if p_email is not null then
    if length(email_key) not between 3 and 254 or position('@' in email_key) < 2 then
      raise exception 'an exact email address is required' using errcode = '22023';
    end if;
    return query
      select p.id, btrim(concat_ws(' ', p.first_name, p.last_name)), app_private.instructor_email_hint(p.email)
      from public.profiles p
      where lower(p.email) = email_key and app_private.account_confirmed(p.id)
      limit 1;
  else
    return query select * from app_private.instructor_name_matches(p_query, p_names);
  end if;
end
$$;

revoke all on function public.match_instructor_accounts(text,text[],text)
  from public, anon, authenticated, service_role;
grant execute on function public.match_instructor_accounts(text,text[],text) to authenticated;
insert into app_private.expected_fn_grants(object,grantee,privilege)
  values ('public.match_instructor_accounts(text,text[],text)','authenticated','EXECUTE');
