import React from "react";
import { expect } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import { useCurrentTeam } from "../../hooks/useCurrentTeam";
import AccountPage from "../../../shared/pages/Account/Account.component";
import TeamPage from "../../../features/decksupervisor/Team/Team.component";
import { gate, jsonResponse } from "../../../test/fakeBackend";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import type { SwimmingTeamPage } from "../../../lib/serverApi";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";

export const OWNER: Account = {
    id: "owner-1", email: "owner.one@example.invalid", first: "OwnerFirst", last: "OwnerLast",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "Pool", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "Team One",
};
export const OTHER: Account = {
    id: "other-2", email: "other.two@example.invalid", first: "OtherFirst", last: "OtherLast",
    sessionId: "00000000-0000-4000-8000-0000000000b2", location: "Pool", teamId: "00000000-0000-4000-8000-0000000000c2", teamName: "Team Two",
};
export { PASSWORD };

export const MANAGEMENT = "GET /api/teams/current?include=management&manage=1";
export const MEMBER_PAGE = "GET /api/teams/current?include=management";
export const lookupRequest = (teamId: string, email: string) =>
    `GET /api/accounts/lookup?purpose=team_invite&context=${teamId}&email=${encodeURIComponent(email)}`;

export function teamPage(a: Account, owner = true): { management: SwimmingTeamPage } {
    return {
        management: {
            can_manage: owner,
            teams: [{ id: a.teamId, name: a.teamName, owner }],
            centres: owner ? [{ id: "pool-1", name: "Pool 1" }] : [],
            panel: {
                team_id: a.teamId,
                members: [{ account_id: a.id, first_name: a.first, last_name: a.last }],
                invites: owner ? [{ id: `inv-${a.id}`, invitee_account_id: "x" }] : [],
            },
        },
    };
}

export function createTeamsBackend(accounts: Account[], role: "owner" | "member" = "owner") {
    const backend = createAccountBackend(accounts);
    const byId = (id: string | null) => accounts.find((a) => a.id === id);
    const me = () => byId(backend.serverUser()?.id ?? null);
    const holds = new Map<string, ReturnType<typeof gate<void>>[]>();
    /** Holds the next request for "METHOD /path" until release(); the body is computed when the request ARRIVES. */
    const hold = (key: string) => {
        const g = gate<void>();
        holds.set(key, [...(holds.get(key) ?? []), g]);
        return { release: () => g.release() };
    };
    const route = (key: string, build: (a: Account) => unknown) =>
        backend.fake.route(key, async () => {
            const a = me();
            const response = a ? jsonResponse(build(a)) : new Response("Unauthorized", { status: 401 });
            const next = holds.get(key)?.shift();
            if (next) await next.promise;
            return response;
        });
    const owner = role === "owner";
    route("GET /api/account", a => ({
        profile: { id: a.id, email: a.email, first_name: a.first, last_name: a.last, location: a.location },
        capabilities: {
            accountId: a.id, emailConfirmed: true, staffLinked: true,
            roles: [
                { role: "instructor", programId: null, scopes: [] },
                ...(owner ? [{ role: "programmer", programId: SWIMMING, scopes: [{ centreId: "pool-1" }] }] : []),
            ],
            designations: [{ programId: SWIMMING }],
        },
        invites: [{ id: `inv-${a.id}`, team_id: a.teamId, status: "pending", teams: { name: a.teamName } }],
        memberships: [{ team_id: a.teamId, role: "member", teams: { name: a.teamName } }],
    }));
    route("GET /api/teams/current", a => ({ teams: [{ id: a.teamId, name: a.teamName, available_locations: [] }] }));
    route(owner ? MANAGEMENT : MEMBER_PAGE, a => teamPage(a, owner));
    if (owner) {
        for (const account of accounts) {
            route(`${MANAGEMENT}&selected=${account.teamId}`, a => teamPage(a));
        }
    }
    backend.hold = hold;
    return backend;
}

export type Handles = { auth?: ReturnType<typeof useAuth>; go?: (to: string) => void; team?: ReturnType<typeof useCurrentTeam> };

// Keep two independent consumers mounted on the initial route to exercise shared reads.
function Shell({ handles }: { handles: Handles }) {
    const auth = useAuth();
    handles.auth = auth;
    handles.team = useCurrentTeam();
    const navigate = useNavigate();
    handles.go = (to) => navigate(to);
    return <span data-testid="shell">{handles.team.currentTeam?.name ?? "-"}</span>;
}
function Dash() {
    useCurrentTeam();
    return <p>dash</p>;
}

export function mountTeamsApp(store = createAppStore(), options: { strict?: boolean; at?: string } = {}) {
    const handles: Handles = {};
    const tree = (
        <StoreProvider store={store}>
            <AuthProvider>
                <DayProvider>
                    <MemoryRouter initialEntries={[options.at ?? "/"]}>
                        <Shell handles={handles} />
                        <Routes>
                            <Route path="/" element={<Dash />} />
                            <Route path="/account" element={<AccountPage />} />
                            <Route path="/team" element={<TeamPage />} />
                        </Routes>
                    </MemoryRouter>
                </DayProvider>
            </AuthProvider>
        </StoreProvider>
    );
    const view = render(options.strict === false ? tree : <React.StrictMode>{tree}</React.StrictMode>);
    return { handles, view, store, ready: () => waitFor(() => expect(handles.auth?.loading).toBe(false)) };
}

export async function navigateTo(handles: Handles, to: string) {
    await act(async () => {
        handles.go!(to);
        await new Promise((r) => setTimeout(r, 30));
    });
}
export const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
