-- 0350 result RPC privileges (M5-5). The tables have no grant and no policy: the five definer RPCs
-- are the whole boundary. result_registry and result_admin: signed-in callers only. result_apply and
-- result_snapshot: signed-in callers (no token) and the privileged server client (with a device
-- token; any token from another role is refused inside). result_mint: the privileged server client.
-- Nothing is executable by PUBLIC or anon.
revoke all on function public.result_registry(uuid, jsonb, boolean), public.result_apply(uuid, jsonb, text),
  public.result_snapshot(uuid, uuid, text), public.result_admin(uuid, text, jsonb), public.result_mint(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.result_registry(uuid, jsonb, boolean), public.result_admin(uuid, text, jsonb) to authenticated;
grant execute on function public.result_apply(uuid, jsonb, text), public.result_snapshot(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.result_mint(uuid, uuid, jsonb) to service_role;
