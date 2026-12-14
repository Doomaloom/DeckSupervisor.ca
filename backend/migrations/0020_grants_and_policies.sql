-- 0020 grants and policies for the M5-1 tables (least privilege, default deny).
-- Every table already has row level security enabled and forced and no privilege for anyone
-- (0002-0008). Here each API role receives exactly what the contract's "Access" line allows.
-- anon gets nothing anywhere. service_role (BYPASSRLS) gets SELECT where the contract lists it.
-- Tables with no statement below (identity_import_runs, admin_setup, app_private.*) stay
-- closed to every API role. All policies are `to authenticated` and call app_private predicates
-- in the (select auth.uid()) form.

-- ---- reference data: read-only for signed-in accounts -----------------------------------------
grant select on public.app_meta, public.roles, public.programs, public.program_roles, public.centres,
  public.centre_pools, public.families, public.family_centres to authenticated, service_role;

create policy app_meta_select on public.app_meta for select to authenticated
  using (key = 'schema_epoch');
create policy roles_select on public.roles for select to authenticated using (true);
create policy programs_select on public.programs for select to authenticated using (true);
create policy program_roles_select on public.program_roles for select to authenticated using (true);
create policy centres_select on public.centres for select to authenticated using (true);
create policy centre_pools_select on public.centre_pools for select to authenticated using (true);
create policy families_select on public.families for select to authenticated using (true);
create policy family_centres_select on public.family_centres for select to authenticated using (true);

-- ---- accounts ---------------------------------------------------------------------------------
grant select on public.profiles to authenticated, service_role;
grant update (first_name, last_name, preferred_location) on public.profiles to authenticated;
-- Other accounts' profiles are reached only through lookup_account and the Team RPCs.
create policy profiles_select_own on public.profiles for select to authenticated
  using (id = (select auth.uid()) and app_private.account_usable(id));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid()) and app_private.account_usable(id))
  with check (id = (select auth.uid()));

grant select on public.account_roles to authenticated, service_role;
create policy account_roles_select_own on public.account_roles for select to authenticated
  using (account_id = (select auth.uid()) and app_private.account_usable(account_id));

-- ---- staff and links --------------------------------------------------------------------------
grant select on public.staff to authenticated, service_role;
create policy staff_select on public.staff for select to authenticated
  using (id = app_private.staff_for_account((select auth.uid()))
         or app_private.covers_staff((select auth.uid()), id));

grant select on public.staff_identity_links to authenticated;
create policy staff_identity_links_select_own on public.staff_identity_links for select to authenticated
  using (account_id = (select auth.uid()) and retired_at is null and app_private.account_usable(account_id));

grant select on public.staff_identity_link_holds to authenticated;
grant update (resolved_at, resolved_by_account_id) on public.staff_identity_link_holds to authenticated;
create policy staff_identity_link_holds_select on public.staff_identity_link_holds for select to authenticated
  using (app_private.is_central_admin((select auth.uid())));
create policy staff_identity_link_holds_resolve on public.staff_identity_link_holds for update to authenticated
  using (app_private.is_central_admin((select auth.uid())))
  with check (app_private.is_central_admin((select auth.uid()))
              and ((resolved_at is null and resolved_by_account_id is null)
                   or resolved_by_account_id = (select auth.uid())));

-- A regular list is soft affinity: it never feeds can_open or any shift access.
grant select, delete on public.staff_regular_lists to authenticated;
grant insert (staff_id, centre_id, family_id, effective_from, effective_to) on public.staff_regular_lists to authenticated;
grant update (effective_to) on public.staff_regular_lists to authenticated;
create policy staff_regular_lists_select on public.staff_regular_lists for select to authenticated
  using (staff_id = app_private.staff_for_account((select auth.uid()))
         or app_private.manages_place((select auth.uid()), centre_id, family_id));
create policy staff_regular_lists_insert on public.staff_regular_lists for insert to authenticated
  with check (app_private.manages_place((select auth.uid()), centre_id, family_id));
create policy staff_regular_lists_update on public.staff_regular_lists for update to authenticated
  using (app_private.manages_place((select auth.uid()), centre_id, family_id))
  with check (app_private.manages_place((select auth.uid()), centre_id, family_id));
create policy staff_regular_lists_delete on public.staff_regular_lists for delete to authenticated
  using (app_private.manages_place((select auth.uid()), centre_id, family_id));

-- ---- appointments (written only by the definer RPCs) -------------------------------------------
grant select on public.staff_roles, public.supervisor_designations to authenticated, service_role;
create policy staff_roles_select on public.staff_roles for select to authenticated
  using (app_private.can_see_staff_role((select auth.uid()), id));
create policy supervisor_designations_select on public.supervisor_designations for select to authenticated
  using (app_private.can_see_staff_role((select auth.uid()), staff_role_id));

grant select on public.management_scopes to authenticated;
create policy management_scopes_select on public.management_scopes for select to authenticated
  using (app_private.is_central_admin((select auth.uid())) or app_private.owns_scope((select auth.uid()), id));

-- ---- audit: read-only; the only writer is app_private.write_audit ------------------------------
grant select on public.audit_events to authenticated, service_role;
create policy audit_events_select on public.audit_events for select to authenticated
  using (app_private.can_read_audit(actor_account_id, scope));

-- ---- Teams (convenience; no authority) ----------------------------------------------------------
grant select on public.teams to authenticated;
grant insert (owner_account_id, program_id, name) on public.teams to authenticated;
grant update (name) on public.teams to authenticated;
create policy teams_select on public.teams for select to authenticated
  using (app_private.is_team_owner(id) or app_private.is_team_member(id));
create policy teams_insert on public.teams for insert to authenticated
  with check (owner_account_id = (select auth.uid())
              and app_private.has_staff_role((select auth.uid()), 'programmer', program_id) is not null);
create policy teams_update on public.teams for update to authenticated
  using (app_private.is_team_owner(id)) with check (app_private.is_team_owner(id));

grant select, insert, delete on public.team_centres to authenticated;
create policy team_centres_select on public.team_centres for select to authenticated
  using (app_private.is_team_owner(team_id) or app_private.is_team_member(team_id));
create policy team_centres_insert on public.team_centres for insert to authenticated
  with check (app_private.is_team_owner(team_id));
create policy team_centres_delete on public.team_centres for delete to authenticated
  using (app_private.is_team_owner(team_id));

grant select, delete on public.team_members to authenticated;
create policy team_members_select on public.team_members for select to authenticated
  using (app_private.is_team_owner(team_id) or app_private.is_team_member(team_id));
create policy team_members_delete on public.team_members for delete to authenticated
  using (account_id = (select auth.uid()) or app_private.is_team_owner(team_id));

grant select on public.team_invites to authenticated;
create policy team_invites_select on public.team_invites for select to authenticated
  using ((invitee_account_id = (select auth.uid()) and app_private.account_usable(invitee_account_id))
         or app_private.is_team_owner(team_id));

-- ---- recovery grants -----------------------------------------------------------------------------
grant select on public.password_recovery_grants to authenticated;
create policy recovery_own_read on public.password_recovery_grants for select to authenticated
  using (user_id = (select auth.uid()) and app_private.account_usable(user_id));
