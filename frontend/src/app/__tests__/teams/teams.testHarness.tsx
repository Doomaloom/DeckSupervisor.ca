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

/** What the pages need from a full-time owner. Routed on top of the account backend, per signed-in user. */
export function createTeamsBackend(accounts: Account[], accountType: "part_time" | "full_time" = "full_time") {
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
    const profile = (a: Account) => ({ id: a.id, email: a.email, first_name: a.first, last_name: a.last, location: a.location, account_type: accountType });
    route("GET /api/account", (a) => ({
        profile: profile(a),
        workflow_capabilities: { instructor: true, supervisor: true },
        invites: [{ id: `inv-${a.id}`, team_id: a.teamId, status: "pending", teams: { name: a.teamName } }],
        memberships: [{ team_id: a.teamId, role: "member", teams: { name: a.teamName } }],
    }));
    route("GET /api/teams/current", (a) => ({ teams: [{ id: a.teamId, name: a.teamName, available_locations: [] }] }));
    route("GET /api/teams/owned", (a) => ({ teams: [{ id: a.teamId, name: a.teamName, available_locations: ["Pool 1"] }] }));
    route("GET /api/teams/member", (a) => ({ teams: [{ team_id: a.teamId, teams: { id: a.teamId, name: a.teamName, available_locations: [] } }] }));
    for (const a of accounts) {
        backend.fake.route(`GET /api/teams/${a.teamId}/details`, async () =>
            jsonResponse({
                invites: [{ id: `inv-${a.id}`, invitee_id: "x", status: "pending", profiles: { first_name: `Inv${a.first}`, last_name: "P", email: `inv.${a.id}@example.invalid` } }],
                members: [{ user_id: a.id, role: "owner", profiles: { first_name: a.first, last_name: a.last, email: a.email } }],
            }));
    }
    backend.hold = hold;
    backend.fake.route("GET /api/sessions/mine", async () => jsonResponse({ sessions: [] }));
    return backend;
}

export type Handles = { auth?: ReturnType<typeof useAuth>; go?: (to: string) => void; team?: ReturnType<typeof useCurrentTeam> };

/** The part of the layout that reads the current team on every page, plus the two pages that load team data. */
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
