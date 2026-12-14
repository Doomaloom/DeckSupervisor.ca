-- 0003 accounts (M5-1): profiles, account_roles, admin_setup (the one-time first-admin switch,
-- here because account_roles_guard reads it), the signup trigger (Instructor exactly once,
-- metadata never read), the email mirror trigger and the profile guard.
-- Policies and grants: 0020. Predicates and RPCs: 0009 onward.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  first_name public.label_text,
  last_name public.label_text,
  preferred_location public.label_text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_email_key on public.profiles (lower(email));

create table public.account_roles (
  id uuid not null default gen_random_uuid() primary key,
  account_id uuid not null references public.profiles(id) on delete cascade,
  role_code text not null references public.roles(code) on delete restrict,
  source text not null check (source in ('signup','import','setup')),
  granted_by_account_id uuid references public.profiles(id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (account_id, role_code)
);

-- profiles_guard: a caller acting as an API role may change only first_name, last_name and
-- preferred_location. The owner (migrations, the email mirror trigger) is not restricted.
-- Inside a definer function current_user is the owner, so the caller is read from the role
-- setting (SET ROLE, as PostgREST does) and from the session user.
create function app_private.guard_profile_update() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_api_roles constant text[] := array['anon','authenticated','authenticator','service_role'];
begin
  if pg_catalog.current_setting('role') = any (v_api_roles) or session_user::text = any (v_api_roles) then
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.created_at is distinct from old.created_at then
      raise exception 'only first_name, last_name and preferred_location may be changed'
        using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;
revoke all on function app_private.guard_profile_update() from public;
create trigger profiles_guard before update on public.profiles
  for each row execute function app_private.guard_profile_update();
create trigger profiles_touch before update on public.profiles
  for each row execute function app_private.touch_updated_at();

-- Singleton that closes the one-time central admin setup path.
create table public.admin_setup (
  id smallint primary key check (id = 1),
  consumed_at timestamptz,
  consumed_by_account uuid references public.profiles(id) on delete restrict,
  reference_cutoff timestamptz,
  note public.label_text,
  check ((consumed_at is null) = (consumed_by_account is null))
);
insert into public.admin_setup (id) values (1);

-- admin_setup_closed: once consumed the row is frozen; the row is never deleted.
create function app_private.admin_setup_closed() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'admin_setup is permanent' using errcode = '42501';
  end if;
  if old.consumed_at is not null then
    raise exception 'admin_setup is closed' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.admin_setup_closed() from public;
create trigger admin_setup_closed before update or delete on public.admin_setup
  for each row execute function app_private.admin_setup_closed();
create trigger admin_setup_no_truncate before truncate on public.admin_setup
  for each statement execute function app_private.admin_setup_closed();

-- account_roles_guard: only roles whose grant_path is automatic or setup can be inserted here;
-- central_admin only for the account that consumed the one-time setup row.
create function app_private.account_roles_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_path text;
begin
  select r.grant_path into v_path from public.roles r where r.code = new.role_code;
  if v_path is null or v_path not in ('automatic', 'setup') then
    raise exception 'role % cannot be granted through account_roles', new.role_code
      using errcode = '42501';
  end if;
  if new.role_code = 'central_admin' and not exists (
      select 1 from public.admin_setup s
      where s.id = 1 and s.consumed_by_account = new.account_id) then
    raise exception 'central_admin is granted only by provision_central_admin'
      using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.account_id, new.role_code, new.source, new.granted_at)
       is distinct from (old.account_id, old.role_code, old.source, old.granted_at) then
    raise exception 'account_roles rows are immutable except revoked_at' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app_private.account_roles_guard() from public;
create trigger account_roles_guard before insert or update on public.account_roles
  for each row execute function app_private.account_roles_guard();

-- The only writer of the baseline: profile row from auth.users (email only) and the Instructor
-- role. Idempotent; the unique key makes a retry, a replayed import or a repeated trigger a
-- no-op. Never reads raw_user_meta_data or raw_app_meta_data.
create function app_private.ensure_account_baseline(p_account uuid, p_source text) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email)
    select u.id, coalesce(nullif(u.email, ''), u.id::text || '@no-email.invalid')
    from auth.users u where u.id = p_account
    on conflict (id) do nothing;
  if not exists (select 1 from public.profiles p where p.id = p_account) then
    raise exception 'account does not exist' using errcode = '23503';
  end if;
  insert into public.account_roles (account_id, role_code, source)
    values (p_account, 'instructor', p_source)
    on conflict (account_id, role_code) do nothing;
end
$$;
revoke all on function app_private.ensure_account_baseline(uuid, text) from public;

create function app_private.handle_new_auth_user() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.ensure_account_baseline(new.id, 'signup');
  return new;
end
$$;
revoke all on function app_private.handle_new_auth_user() from public;

create function app_private.sync_profile_email() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles
    set email = coalesce(nullif(new.email, ''), new.id::text || '@no-email.invalid')
    where id = new.id;
  return new;
end
$$;
revoke all on function app_private.sync_profile_email() from public;

-- The two triggers on auth.users (real GoTrue behaviour and the hosted permission to create
-- them are unverified; locally auth.users is a plain table).
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app_private.handle_new_auth_user();
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function app_private.sync_profile_email();

alter table public.profiles enable row level security;
alter table public.profiles force row level security;
alter table public.account_roles enable row level security;
alter table public.account_roles force row level security;
alter table public.admin_setup enable row level security;
alter table public.admin_setup force row level security;
revoke all on public.profiles, public.account_roles, public.admin_setup
  from public, anon, authenticated, service_role;
