-- 0440 handoff invalidation triggers (M5-6): revoking either party's access invalidates outstanding
-- handoffs. Statement-level AFTER triggers re-test every outstanding handoff against the live
-- predicates (app_private.revalidate_handoffs, which locks the handoff rows first). Reinstating access
-- does not revive a revoked handoff (handoffs_no_revival). These triggers are an additional layer:
-- the claim and the key release test authority live, because the expiry of a designation fires nothing.
-- Covered: coverage ended or cancelled (coverage_requests), unlink or roster removal
-- (session_instructors), designation revoked or supervisor replaced (staff_roles, sessions), shift or
-- duty cancelled (shifts, duties), class or session ended (classes, sessions), retired link or inactive
-- staff record (staff_identity_links, staff), ban or unconfirmed email (auth.users; the hosted
-- permission to create a trigger on auth.users is unverified, as for the two triggers of 0003).

create trigger handoffs_invalidate after update of status, ended_at on public.coverage_requests
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of account_id, active on public.session_instructors
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of revoked_at on public.staff_roles
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of cancelled_at on public.shifts
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of cancelled_at on public.duties
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of supervisor_designation_id, archived_at on public.sessions
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of active on public.classes
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of retired_at on public.staff_identity_links
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of active on public.staff
  for each statement execute function app_private.invalidate_handoffs();
create trigger handoffs_invalidate after update of banned_until, email_confirmed_at on auth.users
  for each statement execute function app_private.invalidate_handoffs();
