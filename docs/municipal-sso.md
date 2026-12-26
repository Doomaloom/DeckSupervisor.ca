# Optional municipal single sign-on

**Discussion only.** [D10 and D12](architecture/decisions.md#q7-identity-and-sign-in-policy) retain independent DeckSupervisor accounts. This note changes no policy or software. No municipality’s identity provider or requirements have been confirmed.

## What staff would see

A municipality could opt in to **Sign in with City account** for full-time staff. Casual instructors without municipal credentials could keep their independent login. Ask whether city sign-in should be mandatory for certain assignments and how to prevent alternate logins from bypassing that requirement.

If the city uses Microsoft Entra ID, [Supabase Auth’s Microsoft provider](https://supabase.com/docs/guides/auth/social-sign-in/auth-azure) could redirect staff to Microsoft. The city would handle credentials and any required multifactor checks. Go would complete the callback and keep session tokens in [HttpOnly cookies](architecture/authentication.md).

Ask municipal IT to confirm the tenant ID, approve app registration, redirect URLs and consent, and assign responsibility for rotating credentials. Verify how to isolate municipalities in a shared Supabase project. If IT requires SAML, evaluate a separate SAML connection and its cost.

## Who gets access

Verify the [tenant and directory object IDs](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference) (`tid`, `oid`) together. Confirm Go can obtain both from trusted claims. Require an explicit, verified link to the correct staff record. Preserve existing app assignments and permissions. Neither employment nor an email match grants staff access.

For Microsoft OAuth, [Supabase can automatically link identities](https://supabase.com/docs/guides/auth/auth-identity-linking) that share an email address. Before rollout, resolve how to handle existing accounts, recycled addresses and conflicting links without exposing another person’s assignments.

## What to test first

Use fictional staff in an isolated test tenant. Test a wrong-tenant login, email collisions and two people sharing a computer. After sign-out, check that no roster remains and Microsoft cannot silently sign the next person in as the previous user.

[Disabling a city account](https://learn.microsoft.com/en-us/entra/identity/users/users-revoke-access) may leave an app session active. Before a pilot, name who removes staff access, revokes sessions and verifies the cutoff time. Test this with an open tab. Automated provisioning, group synchronization and offboarding are separate future projects.
