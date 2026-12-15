-- Typed device handoffs cannot be consumed by the ordinary names claim path.
alter table public.handoffs drop constraint handoffs_kind_check;
alter table public.handoffs add constraint handoffs_kind_check check (kind in ('names','device_package'));
create function public.prepare_device_handoff(p_session uuid, p_class_ids uuid[], p_recipient uuid)
  returns table (handoff_id uuid, ref text, expires_at timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_now timestamptz := app_private.clock();
  v_classes uuid[]; v_snd record; v_rcp record; v_shift uuid; v_id uuid := pg_catalog.gen_random_uuid();
  v_ref text; v_deadline timestamptz; v_exp timestamptz;
begin
  if v_me is null or p_session is null or p_recipient is null or p_recipient = v_me
     or p_class_ids is null or pg_catalog.cardinality(p_class_ids) = 0 then
    perform app_private.deny();
  end if;
  select pg_catalog.array_agg(distinct x order by x) into v_classes from pg_catalog.unnest(p_class_ids) x where x is not null;
  if v_classes is null or pg_catalog.cardinality(v_classes) > 50 then perform app_private.deny(); end if;
  select * into v_snd from app_private.handoff_standing(v_me, p_session, v_classes, v_now);
  if not found then perform app_private.deny(); end if;
  select * into v_rcp from app_private.handoff_standing(p_recipient, p_session, v_classes, v_now);
  if not found then perform app_private.deny(); end if;
  -- bounds on outstanding handoffs (unclaimed, unrevoked, unexpired)
  -- The recipient's bound answers like an ineligible recipient (the sender must not learn how many
  -- handoffs a colleague holds); the sender's own bound is the sender's own business.
  if (select pg_catalog.count(*) from public.handoffs h
      where h.recipient_account_id = p_recipient and h.claimed_at is null and h.revoked_at is null and h.expires_at > v_now) >= 10 then
    perform app_private.deny();
  end if;
  if (select pg_catalog.count(*) from public.handoffs h
      where h.sender_account_id = v_me and h.claimed_at is null and h.revoked_at is null and h.expires_at > v_now) >= 5 then
    raise exception 'limit reached' using errcode = '54000';
  end if;
  v_deadline := least(v_snd.o_ends, v_rcp.o_ends);
  v_exp := least(v_now + interval '15 minutes', coalesce(v_deadline, 'infinity'::timestamptz));
  if v_exp <= v_now then perform app_private.deny(); end if;
  select sh.id into v_shift
  from public.shifts sh join public.meetings m on m.shift_id = sh.id
  where m.class_id = any (v_classes) and sh.cancelled_at is null
    and v_now <@ app_private.coverage_window(sh.starts_at, sh.ends_at, '-infinity'::timestamptz)
  order by sh.starts_at limit 1;
  v_ref := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.gen_random_uuid()::text
             || pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  insert into public.handoffs (id, ref_hash, kind, sender_account_id, recipient_account_id, session_id, shift_id,
      sender_basis_kind, sender_basis_id, recipient_basis_kind, recipient_basis_id, permission_deadline, created_at, expires_at)
  values (v_id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_ref, 'UTF8')), 'hex'), 'device_package', v_me, p_recipient, p_session, v_shift,
      v_snd.o_kind, v_snd.o_basis, v_rcp.o_kind, v_rcp.o_basis, v_deadline, v_now, v_exp);
  insert into public.handoff_classes (handoff_id, class_id) select v_id, x from pg_catalog.unnest(v_classes) x;
  perform app_private.write_handoff_event(v_id, v_me, 'prepared', 'allowed', p_session);
  perform app_private.write_audit(v_me, 'handoff_prepared', 'handoff', v_id,
    pg_catalog.jsonb_build_object('handoff_id', v_id::text, 'session_id', p_session::text), 'allowed');
  return query select v_id, v_ref, v_exp;
end
$$;
create or replace function public.claim_handoff(p_ref text)
  returns table (handoff_id uuid, content_key bytea, expires_at timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid(); v_now timestamptz;
  h public.handoffs; v_classes uuid[]; v_key bytea;
begin
  if v_me is null or p_ref is null or p_ref !~ '^[0-9a-f]{64}$' then perform app_private.deny(); end if;
  select * into h from public.handoffs x
    where x.ref_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_ref, 'UTF8')), 'hex') for update;
  v_now := app_private.clock_now();                   -- after the row lock: a claim that waited is judged when it got the lock
  if not found or h.kind <> 'names' or h.claimed_at is not null or h.revoked_at is not null or v_now >= h.expires_at
     or h.recipient_account_id <> v_me or h.content_stored_at is null or h.key_issued_at is null then
    perform app_private.deny();
  end if;
  if h.shift_id is not null and exists (select 1 from public.shifts sh where sh.id = h.shift_id and sh.cancelled_at is not null) then
    perform app_private.deny();
  end if;
  select pg_catalog.array_agg(c.class_id) into v_classes from public.handoff_classes c where c.handoff_id = h.id;
  if not exists (select 1 from app_private.handoff_standing(h.sender_account_id, h.session_id, v_classes, v_now))
     or not exists (select 1 from app_private.handoff_standing(h.recipient_account_id, h.session_id, v_classes, v_now)) then
    perform app_private.deny();
  end if;
  update public.handoffs set claimed_at = v_now, claimed_by_account_id = v_me where id = h.id;
  v_key := app_private.key_hk_take(h.id);
  if v_key is null then perform app_private.deny(); end if;
  perform app_private.write_handoff_event(h.id, v_me, 'claimed', 'allowed', h.session_id);
  perform app_private.write_audit(v_me, 'handoff_claimed', 'handoff', h.id,
    pg_catalog.jsonb_build_object('handoff_id', h.id::text, 'session_id', h.session_id::text), 'allowed');
  return query select h.id, v_key, h.expires_at;
end
$$;
create function app_private.claim_device_handoff(p_ref text)
  returns table (handoff_id uuid, content_key bytea, expires_at timestamptz)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid(); v_now timestamptz;
  h public.handoffs; v_classes uuid[]; v_key bytea;
begin
  if v_me is null or p_ref is null or p_ref !~ '^[0-9a-f]{64}$' then perform app_private.deny(); end if;
  select * into h from public.handoffs x
    where x.ref_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_ref, 'UTF8')), 'hex') for update;
  v_now := app_private.clock_now();                   -- after the row lock: a claim that waited is judged when it got the lock
  if not found or h.kind <> 'device_package' or h.claimed_at is not null or h.revoked_at is not null or v_now >= h.expires_at
     or h.recipient_account_id <> v_me or h.content_stored_at is null or h.key_issued_at is null then
    perform app_private.deny();
  end if;
  if h.shift_id is not null and exists (select 1 from public.shifts sh where sh.id = h.shift_id and sh.cancelled_at is not null) then
    perform app_private.deny();
  end if;
  select pg_catalog.array_agg(c.class_id) into v_classes from public.handoff_classes c where c.handoff_id = h.id;
  if not exists (select 1 from app_private.handoff_standing(h.sender_account_id, h.session_id, v_classes, v_now))
     or not exists (select 1 from app_private.handoff_standing(h.recipient_account_id, h.session_id, v_classes, v_now)) then
    perform app_private.deny();
  end if;
  update public.handoffs set claimed_at = v_now, claimed_by_account_id = v_me where id = h.id;
  v_key := app_private.key_hk_take(h.id);
  if v_key is null then perform app_private.deny(); end if;
  perform app_private.write_handoff_event(h.id, v_me, 'claimed', 'allowed', h.session_id);
  perform app_private.write_audit(v_me, 'handoff_claimed', 'handoff', h.id,
    pg_catalog.jsonb_build_object('handoff_id', h.id::text, 'session_id', h.session_id::text), 'allowed');
  return query select h.id, v_key, h.expires_at;
end
$$;
revoke all on function public.prepare_device_handoff(uuid,uuid[],uuid),app_private.claim_device_handoff(text) from public,anon,authenticated,service_role;
grant execute on function public.prepare_device_handoff(uuid,uuid[],uuid) to authenticated;
do $$
declare definition text:=pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
 marker constant text:='expected_fn_grants(object, grantee, privilege) as ('||chr(10)||'    values';
begin
 if strpos(definition,marker)=0 then raise exception 'cannot locate grant allow-list'; end if;
 execute replace(definition,marker,marker||$grants$
 ('public.prepare_device_handoff','authenticated','EXECUTE'),$grants$);
end $$;

-- Non-consuming preview remains service-only and separately owned by the two
-- custodians. It permits validation before any claim or grant is committed.
grant create on schema app_private to app_key_custodian, app_blob_custodian;
create function app_private.tablet_key_preview(p_handoff uuid) returns bytea
 language sql security definer set search_path='' as $$ select key_material from public.handoff_keys where handoff_id=p_handoff $$;
create function app_private.tablet_blob_preview(p_handoff uuid) returns bytea
 language sql security definer set search_path='' as $$ select ciphertext from public.handoff_content where handoff_id=p_handoff $$;
alter function app_private.tablet_key_preview(uuid) owner to app_key_custodian;
alter function app_private.tablet_blob_preview(uuid) owner to app_blob_custodian;
revoke all on function app_private.tablet_key_preview(uuid),app_private.tablet_blob_preview(uuid) from public,anon,authenticated,service_role;
do $$ begin
 execute format('grant execute on function app_private.tablet_key_preview(uuid) to %I', current_user);
 execute format('grant execute on function app_private.tablet_blob_preview(uuid) to %I', current_user);
end $$;
revoke create on schema app_private from app_key_custodian, app_blob_custodian;

create function public.preview_tablet_handoff(p_ref text,p_recipient uuid,p_handoff uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare h public.handoffs; cls uuid[]; at_time timestamptz; k bytea; ct bytea;
begin
 if not app_private.result_is_service() or p_recipient is null or p_handoff is null or p_ref is null or p_ref !~ '^[0-9a-f]{64}$' then perform app_private.deny(); end if;
 select * into h from public.handoffs where id=p_handoff and ref_hash=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_ref,'UTF8')),'hex') for share;
 at_time:=app_private.clock_now();
 if not found or h.kind<>'device_package' or h.recipient_account_id is distinct from p_recipient
    or h.claimed_at is not null or h.revoked_at is not null or at_time>=h.expires_at
    or h.key_issued_at is null or h.content_stored_at is null
    or (h.shift_id is not null and exists(select 1 from public.shifts where id=h.shift_id and cancelled_at is not null)) then perform app_private.deny(); end if;
 select array_agg(class_id order by class_id) into cls from public.handoff_classes where handoff_id=h.id;
 if cls is null or not exists(select 1 from app_private.handoff_standing(h.sender_account_id,h.session_id,cls,at_time))
    or not exists(select 1 from app_private.handoff_standing(h.recipient_account_id,h.session_id,cls,at_time)) then perform app_private.deny(); end if;
 k:=app_private.tablet_key_preview(h.id);ct:=app_private.tablet_blob_preview(h.id);
 if k is null or ct is null then perform app_private.deny(); end if;
 return jsonb_build_object('handoff_id',h.id,'content_key',pg_catalog.encode(k,'base64'),'ciphertext',pg_catalog.encode(ct,'base64'));
end $$;
revoke all on function public.preview_tablet_handoff(text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.preview_tablet_handoff(text,uuid,uuid) to service_role;
do $$
declare definition text:=pg_catalog.pg_get_functiondef('app_private.grants_audit()'::regprocedure);
 marker constant text:='expected_fn_grants(object, grantee, privilege) as ('||chr(10)||'    values';
begin
 if strpos(definition,marker)=0 then raise exception 'cannot locate grant allow-list'; end if;
 execute replace(definition,marker,marker||$grants$
 ('public.preview_tablet_handoff','service_role','EXECUTE'),$grants$);
end $$;
