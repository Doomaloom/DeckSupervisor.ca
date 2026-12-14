-- 0490 grants and policies of the short-lived data block (M5-6). Every table has RLS enabled and
-- forced and no privilege for anyone (0410, 0420). authenticated reads metadata of its own handoffs
-- and its own events; nothing else is readable or writable through a table. workspace_keys,
-- handoff_keys and handoff_content have NO privilege for anon, authenticated or service_role; they are
-- reached only through the RPCs. No role holds a privilege on both handoff_keys and handoff_content.

grant select (id, kind, sender_account_id, recipient_account_id, session_id, field_scope, created_at, expires_at,
              key_issued_at, content_stored_at, claimed_at, content_delivered_at, revoked_at, revoke_reason)
  on public.handoffs to authenticated;
create policy handoffs_select on public.handoffs for select to authenticated
  using ((sender_account_id = (select auth.uid()) or recipient_account_id = (select auth.uid()))
         and app_private.me_usable());

grant select on public.handoff_classes to authenticated;
create policy handoff_classes_select on public.handoff_classes for select to authenticated
  using (exists (select 1 from public.handoffs h where h.id = handoff_id));

grant select on public.handoff_events to authenticated;
create policy handoff_events_select on public.handoff_events for select to authenticated
  using (exists (select 1 from public.handoffs h where h.id = handoff_id));

-- Functions. Helpers of the custodians and internals: nobody. Public RPCs: authenticated.
revoke all on function
  app_private.deny(), app_private.write_handoff_event(uuid, uuid, text, text, uuid),
  app_private.handoff_standing(uuid, uuid, uuid[], timestamptz), app_private.work_classes(uuid, uuid),
  app_private.clock_now(), app_private.revalidate_handoffs(uuid[], uuid[], uuid[], boolean),
  app_private.revalidate_roster_keys(uuid[], uuid[], boolean), app_private.invalidate_handoffs(),
  app_private.invalidate_handoffs_auth(),
  public.issue_workspace_key(text, uuid, uuid, timestamptz), public.release_workspace_key(text, text),
  public.revoke_workspace_keys(text, text, text), public.prepare_handoff(uuid, uuid[], uuid),
  public.issue_handoff_key(uuid), public.store_handoff_content(uuid, bytea), public.claim_handoff(text),
  public.read_handoff_content(uuid), public.cancel_handoff(uuid), public.revoke_invalid_handoffs(),
  public.purge_short_lived()
  from public, anon, authenticated, service_role;
grant execute on function
  public.issue_workspace_key(text, uuid, uuid, timestamptz), public.release_workspace_key(text, text),
  public.revoke_workspace_keys(text, text, text), public.prepare_handoff(uuid, uuid[], uuid),
  public.issue_handoff_key(uuid), public.store_handoff_content(uuid, bytea), public.claim_handoff(text),
  public.read_handoff_content(uuid), public.cancel_handoff(uuid)
  to authenticated;
grant execute on function public.revoke_invalid_handoffs(), public.purge_short_lived() to service_role;
-- the predicate is parameterised: service_role and the owner only, like the schedule predicates
grant execute on function app_private.handoff_standing(uuid, uuid, uuid[], timestamptz) to service_role;

-- The owner role calls the helpers of the custodians (a superuser needs no grant; a hosted owner does).
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as sig from pg_proc p
           where p.proowner in ('app_key_custodian'::regrole, 'app_blob_custodian'::regrole) loop
    execute format('grant execute on function %s to %I', r.sig, current_user);
  end loop;
end
$$;

-- CREATE was needed only to hand objects over.
revoke create on schema public, app_private from app_key_custodian, app_blob_custodian;
