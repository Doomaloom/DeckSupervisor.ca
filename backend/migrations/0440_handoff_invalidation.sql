-- 0440 handoff invalidation triggers (M5-6): revoking either party's access invalidates the
-- outstanding handoffs it can affect, and ends the roster keys of an account that no longer holds the
-- work. DEFERRED constraint triggers (per row, at commit), keyed to the changed row and fired only
-- when the watched column really changed (so an ORM update of every column does nothing):
-- app_private.invalidate_handoffs derives the affected sessions, shifts and accounts and
-- re-tests only the handoffs and roster keys in that scope. Why deferred: the handoff rows are locked
-- last, after every schedule lock of the transaction, so a schedule function that locks more rows
-- after the statement that fired a trigger cannot deadlock with another one (the D1 deadlock of
-- assign_session_supervisor against cancel_duty), and a schedule write in one centre never waits on a
-- handoff of another. Within a transaction that wants the effect at once, SET CONSTRAINTS ALL IMMEDIATE.
-- Reinstating access does not revive a revoked handoff (handoffs_no_revival). These triggers are an
-- additional layer: the claim and the key release test authority live, because the expiry of a
-- designation fires nothing (the scheduled revoke_invalid_handoffs / purge_short_lived catch that).
-- Covered: coverage ended or cancelled (coverage_requests), unlink, reassignment or roster removal
-- (session_instructors, classes), designation revoked or supervisor replaced (staff_roles, sessions),
-- shift or duty cancelled (shifts, duties), class or session ended (classes, sessions), retired link or
-- inactive staff record (staff_identity_links, staff), ban or unconfirmed email (auth.users, only the
-- two columns, and any failure is swallowed; the hosted permission to create a trigger on auth.users is
-- unverified, as for the two triggers of 0003).

create constraint trigger handoffs_invalidate after update of status, ended_at on public.coverage_requests
  deferrable initially deferred for each row
  when (old.status is distinct from new.status or old.ended_at is distinct from new.ended_at)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of account_id, active, session_id on public.session_instructors
  deferrable initially deferred for each row
  when (old.account_id is distinct from new.account_id or old.active is distinct from new.active
        or old.session_id is distinct from new.session_id)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of revoked_at on public.staff_roles
  deferrable initially deferred for each row when (old.revoked_at is distinct from new.revoked_at)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of cancelled_at on public.shifts
  deferrable initially deferred for each row when (old.cancelled_at is distinct from new.cancelled_at)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of cancelled_at on public.duties
  deferrable initially deferred for each row when (old.cancelled_at is distinct from new.cancelled_at)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of supervisor_designation_id, archived_at on public.sessions
  deferrable initially deferred for each row
  when (old.supervisor_designation_id is distinct from new.supervisor_designation_id
        or old.archived_at is distinct from new.archived_at)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of active, session_instructor_id on public.classes
  deferrable initially deferred for each row
  when (old.active is distinct from new.active or old.session_instructor_id is distinct from new.session_instructor_id)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of retired_at on public.staff_identity_links
  deferrable initially deferred for each row when (old.retired_at is distinct from new.retired_at)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of active on public.staff
  deferrable initially deferred for each row when (old.active is distinct from new.active)
  execute function app_private.invalidate_handoffs();
create constraint trigger handoffs_invalidate after update of banned_until, email_confirmed_at on auth.users
  deferrable initially deferred for each row
  when (old.banned_until is distinct from new.banned_until or old.email_confirmed_at is distinct from new.email_confirmed_at)
  execute function app_private.invalidate_handoffs_auth();
