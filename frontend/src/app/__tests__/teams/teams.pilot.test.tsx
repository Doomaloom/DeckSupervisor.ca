import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshSession, signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, MARKERS } from "../../../test/storeRecorder";
import { createAppStore } from "../../store";
import { type Account } from "../../../test/accountHarness";
import { MANAGEMENT, lookupRequest, teamPage, createTeamsBackend, mountTeamsApp, navigateTo, PASSWORD, settle } from "./teams.testHarness";

const A: Account = {
    id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "POOL-A-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "TEAM-A-PRIVATE",
};
const B: Account = {
    id: "user-b", email: "bob.b@example.invalid", first: "BobB", last: "PrivateB",
    sessionId: "00000000-0000-4000-8000-0000000000b2", location: "POOL-B-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c2", teamName: "TEAM-B-PRIVATE",
};
const MARK = [A.id, B.id, A.email, B.email, "PrivateA", "PrivateB", "AliceA", "BobB", "TEAM-A-PRIVATE", "TEAM-B-PRIVATE", "POOL-A", "POOL-B"];

let backend: ReturnType<typeof createTeamsBackend>;
let recorder: ReturnType<typeof createStoreRecorder>;
let store: ReturnType<typeof createAppStore>;
const count = (key: string) => backend.fake.callsTo(key).length;

function setup(role: "member" | "owner" = "owner") {
    backend = createTeamsBackend([A, B], role);
    recorder = createStoreRecorder({ markers: MARK });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
}

beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage?.clear();
    setStorageScope("guest");
});
afterEach(async () => {
    await clientSignOut().catch(() => {});
    recorder?.restoreConsole();
    vi.restoreAllMocks();
});

describe("the requests themselves", () => {
    it("uses credentialed GETs with the exact team and account projections", async () => {
        setup();
        backend.setServerUser(A);
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await navigateTo(app.handles, "/team");
        await settle();
        for (const path of ["/api/account", "/api/teams/current", MANAGEMENT.slice(4)]) {
            const call = backend.fake.fetchMock.mock.calls.find((c) => String(c[0]) === path);
            expect(call, path).toBeDefined();
            const init = call![1] as RequestInit;
            expect(init.credentials).toBe("include");
            expect(init.headers).toEqual({ "Content-Type": "application/json" });
            expect(init.body).toBeUndefined();
            expect(init.method).toBeUndefined();
            expect(Object.keys(init).sort()).toEqual(["body", "credentials", "headers"]);
        }
        app.view.unmount();
    });

    it("the invitation write and the account read after it: accept is one POST, then one fresh account read, then one current-teams reload", async () => {
        setup("member");
        backend.setServerUser(A);
        backend.fake.route(`POST /api/team-invites/inv-${A.id}/accept`, () => new Response(null, { status: 204 }));
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await navigateTo(app.handles, "/account");
        const accounts = count("GET /api/account");
        const teams = count("GET /api/teams/current");
        fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
        await settle(60);
        expect(backend.fake.callsTo(`POST /api/team-invites/inv-${A.id}/accept`)).toHaveLength(1);
        expect(count("GET /api/account")).toBe(accounts + 1);
        expect(count("GET /api/teams/current")).toBe(teams + 1);
        // the order: write, then the reads
        const order = backend.fake.calls.map((c) => `${c.method} ${c.path}`);
        const post = order.indexOf(`POST /api/team-invites/inv-${A.id}/accept`);
        expect(order.slice(post + 1)).toContain("GET /api/account");
        app.view.unmount();
    });
});

describe("Concurrent reads", () => {
    it.each([true, false])("cold load, StrictMode %s: one account read, one current-teams read per overlap", async (strict) => {
        setup();
        backend.setServerUser(A);
        const app = mountTeamsApp(store, { strict });
        await app.ready();
        await settle();
        expect(count("GET /api/account")).toBe(1);
        expect(count("GET /api/teams/current")).toBe(1);
        app.view.unmount();
    });

    it("sequential reads are not cached: leaving and re-entering the account page asks again", async () => {
        setup("member");
        backend.setServerUser(A);
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await navigateTo(app.handles, "/account");
        const first = count("GET /api/account");
        await navigateTo(app.handles, "/");
        await navigateTo(app.handles, "/account");
        expect(count("GET /api/account")).toBe(first + 1);
        app.view.unmount();
    });

    it("a read started while the same account's read is held joins it (one request, one answer for both)", async () => {
        setup("member");
        backend.setServerUser(A);
        const holdIt = backend.hold("GET /api/account");
        const app = mountTeamsApp(store, { strict: false, at: "/account" });
        await waitFor(() => expect(count("GET /api/account")).toBe(1));
        await settle();
        // the page's own read joined the provider's read
        expect(count("GET /api/account")).toBe(1);
        holdIt.release();
        await app.ready();
        await screen.findAllByText("TEAM-A-PRIVATE");
        expect(count("GET /api/account")).toBe(1);
        app.view.unmount();
    });
});

describe("guest -> A -> B -> A with delayed answers", () => {
    it("nothing of A is shown, cached or dispatched for B; every private marker stays out of the store", async () => {
        setup();
        const app = mountTeamsApp(store, { strict: true, at: "/team" });
        await app.ready();
        expect(count("GET /api/account")).toBe(0);
        expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false });
        const aTeams = backend.hold("GET /api/teams/current");
        const aManagement = backend.hold(MANAGEMENT);
        await act(async () => app.handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(app.handles.auth?.profile?.id).toBe(A.id));
        expect(store.getState().auth.generation).toBe(1);
        await waitFor(() => expect(store.getState().auth.capabilities).toEqual({ instructor: true, supervisor: true }));

        const mark = recorder.snapshots.length;
        const display: string[] = [];
        const observer = new MutationObserver(() => display.push(document.body.textContent ?? ""));
        await act(async () => app.handles.auth!.signIn(B.email, PASSWORD));
        await waitFor(() => expect(app.handles.auth?.profile?.id).toBe(B.id));
        expect(store.getState().auth.generation).toBe(2);
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        await act(async () => {
            aTeams.release();
            aManagement.release();
            await new Promise((r) => setTimeout(r, 60));
        });
        observer.disconnect();
        expect(display.filter((text) => /TEAM-A-PRIVATE|AliceA|PrivateA/.test(text))).toEqual([]);
        expect(screen.queryAllByText("TEAM-A-PRIVATE")).toHaveLength(0);
        expect(app.handles.team?.teams.map((t) => t.id)).toEqual([B.teamId]);
        for (const snapshot of recorder.snapshots.slice(mark)) {
            expect(snapshot).not.toMatch(/user-a|alice\.a|PrivateA|TEAM-A/);
        }

        await act(async () => app.handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(app.handles.auth?.profile?.id).toBe(A.id));
        expect(store.getState().auth.generation).toBe(3);
        await act(async () => app.handles.auth!.signOut());
        await waitFor(() => expect(store.getState().auth.status).toBe("guest"));
        expect(store.getState().auth).toMatchObject({ generation: 4, capabilities: { instructor: false, supervisor: false } });
        expect(recorder.scan()).toEqual({});
        // zero storage writes of team or account data
        const stored = JSON.stringify([...Object.entries(window.sessionStorage), ...Object.entries(window.localStorage ?? {})]);
        expect(stored).not.toMatch(/PRIVATE|example\.invalid/);
        app.view.unmount();
    });

    it("a dashboard-only user (no team page) never has a second account's read joined: B's read is its own request", async () => {
        setup("member");
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        const aRead = backend.hold("GET /api/account");
        await act(async () => app.handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(count("GET /api/account")).toBe(1));
        await act(async () => app.handles.auth!.signIn(B.email, PASSWORD));
        await waitFor(() => expect(app.handles.auth?.profile?.id).toBe(B.id));
        expect(count("GET /api/account")).toBe(2);
        await act(async () => {
            aRead.release();
            await new Promise((r) => setTimeout(r, 40));
        });
        expect(app.handles.auth?.profile?.id).toBe(B.id);
        app.view.unmount();
    });
});

describe("capability flags", () => {
    it("derive from the profile exactly as the provider does, never before the status is known, cleared on identity change", async () => {
        setup("member");
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false });
        const slow = backend.hold("GET /api/account");
        await act(async () => app.handles.auth!.signIn(A.email, PASSWORD));
        // signed in, profile not loaded: false (not yet known reads as false, and the provider's own `profile` is null too)
        expect(store.getState().auth.status).toBe("authenticated");
        expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false });
        expect(app.handles.auth?.workflowCapabilities).toEqual({ instructor: false, supervisor: false });
        await act(async () => {
            slow.release();
            await new Promise((r) => setTimeout(r, 30));
        });
        expect(store.getState().auth.capabilities).toEqual({ instructor: true, supervisor: true });
        expect(app.handles.auth?.workflowCapabilities).toEqual({ instructor: true, supervisor: true });
        // the identity changes: the reducer clears at once, B's profile has not arrived
        const bSlow = backend.hold("GET /api/account");
        const mark = recorder.snapshots.length;
        await act(async () => app.handles.auth!.signIn(B.email, PASSWORD));
        expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false });
        // not even for an instant: no state snapshot of the new identity carries A's flags before B's profile is in
        const caps = recorder.snapshots.slice(mark).map((snapshot) => JSON.parse(snapshot).auth.capabilities);
        expect(caps.length).toBeGreaterThan(0);
        expect(caps.every((c: { instructor: boolean; supervisor: boolean }) => !c.instructor && !c.supervisor)).toBe(true);
        await act(async () => {
            bSlow.release();
            await new Promise((r) => setTimeout(r, 30));
        });
        expect(store.getState().auth.capabilities).toEqual({ instructor: true, supervisor: true });
        await act(async () => app.handles.auth!.signOut());
        await waitFor(() => expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false }));
        app.view.unmount();
    });

    it("an account type outside part_time and full_time grants nothing", async () => {
        setup("member");
        backend.fake.route("GET /api/account", async () =>
            jsonResponse({ profile: { id: A.id, email: A.email, first_name: "a", last_name: "b", account_type: "visitor" }, invites: [], memberships: [] }));
        backend.setServerUser(A);
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await settle();
        expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false });
        app.view.unmount();
    });

    it("an account read that fails leaves the flags false and logs only through the existing console line", async () => {
        setup("member");
        backend.setServerUser(A);
        backend.fake.route("GET /api/account", async () => textResponse("Queue unavailable", 503));
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await settle();
        expect(app.handles.auth?.profile).toBeNull();
        expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false });
        expect(recorder.consoleLines.some((l) => l.startsWith("error: ") && l.includes("Failed to load profile"))).toBe(true);
        app.view.unmount();
    });
});

describe("same-user refresh, outage, unmount", () => {
    it("a same-user token refresh does not reset the store; the provider's profile read happens as it did", async () => {
        setup("member");
        backend.setServerUser(A);
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await settle();
        const resets = recorder.actions.filter((a) => a.type === "api/resetApiState").length;
        const reads = count("GET /api/account");
        await act(async () => {
            await refreshSession();
            await new Promise((r) => setTimeout(r, 30));
        });
        expect(store.getState().auth.generation).toBe(0);
        expect(recorder.actions.filter((a) => a.type === "api/resetApiState").length).toBe(resets);
        expect(recorder.actions.filter((a) => a.type === "auth/identityChanged").length).toBe(0);
        // behaviour kept: the provider reloads the profile on every session notification (sequential, so a new request)
        expect(count("GET /api/account")).toBe(reads + 1);
        expect(store.getState().auth.capabilities).toEqual({ instructor: true, supervisor: true });
        app.view.unmount();
    });

    it("an outage on the team list ends loading with no teams and no request storm", async () => {
        setup();
        backend.setServerUser(A);
        backend.fake.route("GET /api/teams/current", async () => textResponse("provider unavailable", 503));
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await waitFor(() => expect(app.handles.team?.loading).toBe(false));
        await settle(80);
        expect(app.handles.team?.teams).toEqual([]);
        expect(count("GET /api/teams/current")).toBe(1);
        app.view.unmount();
    });

    it("unmounting while a read is pending: the answer is dropped and nothing is stored or logged", async () => {
        setup();
        backend.setServerUser(A);
        const holdManagement = backend.hold(MANAGEMENT);
        const app = mountTeamsApp(store, { strict: false, at: "/team" });
        await app.ready();
        await waitFor(() => expect(count(MANAGEMENT)).toBe(1));
        await navigateTo(app.handles, "/");
        await act(async () => {
            holdManagement.release();
            await new Promise((r) => setTimeout(r, 40));
        });
        expect(screen.queryByRole("combobox")).toBeNull();
        expect(screen.queryByText(/Pending invitations/)).toBeNull();
        expect(recorder.scan()).toEqual({});
        app.view.unmount();
    });
});

describe("Team creation", () => {
    it("opens the created team and refreshes the current list once", async () => {
        setup();
        backend.setServerUser(A);
        const created = { ...A, teamId: "00000000-0000-4000-8000-0000000000d9", teamName: "NEW-TEAM" };
        backend.fake.route("POST /api/teams", () => jsonResponse({ team: { id: created.teamId, name: created.teamName } }));
        const selected = `${MANAGEMENT}&selected=${created.teamId}`;
        backend.fake.route(selected, () => jsonResponse(teamPage(created)));
        const app = mountTeamsApp(store, { strict: false, at: "/team" });
        await app.ready();
        await screen.findByText(/Pending invitations/);
        await settle();
        const before = count("GET /api/teams/current");
        fireEvent.change(screen.getByLabelText("Team name"), { target: { value: "NEW-TEAM" } });
        fireEvent.click(screen.getByRole("button", { name: "Create team" }));
        await screen.findByRole("option", { name: "NEW-TEAM" });
        expect(count(selected)).toBe(1);
        expect(count("GET /api/teams/current") - before).toBe(1);
        app.view.unmount();
    });
});

describe("Account lookup privacy", () => {
    const query = MARKERS.email;
    const path = lookupRequest(A.teamId, query);
    it("search text and results never reach the store, its actions or the console; an answer after leaving is dropped", async () => {
        setup();
        backend.setServerUser(A);
        const slow = gate<Response>();
        backend.fake.route(path, () => slow.promise);
        const app = mountTeamsApp(store, { strict: false, at: "/team" });
        await app.ready();
        const input = await screen.findByLabelText("Exact account email");
        fireEvent.change(input, { target: { value: query } });
        fireEvent.click(screen.getByRole("button", { name: "Find account" }));
        await waitFor(() => expect(backend.fake.callsTo(path)).toHaveLength(1));
        slow.release(jsonResponse({ account: { id: "p-9", display_name: MARKERS.name } }));
        expect(await screen.findByText(/Quillfeather/)).toBeInTheDocument();
        expect(recorder.scan()).toEqual({});
        expect(JSON.stringify(store.getState())).not.toContain(query);
        // a second search, answered after the page was left
        const slow2 = gate<Response>();
        backend.fake.route(lookupRequest(A.teamId, "second@example.invalid"), () => slow2.promise);
        fireEvent.change(input, { target: { value: "second@example.invalid" } });
        fireEvent.click(screen.getByRole("button", { name: "Find account" }));
        await waitFor(() => expect(backend.fake.callsTo(lookupRequest(A.teamId, "second@example.invalid"))).toHaveLength(1));
        await navigateTo(app.handles, "/");
        await act(async () => {
            slow2.release(jsonResponse({ account: { id: "p-8", display_name: "Late Result" } }));
            await new Promise((r) => setTimeout(r, 30));
        });
        expect(screen.queryByText(/Late Result/)).toBeNull();
        expect(recorder.scan()).toEqual({});
        app.view.unmount();
    });
});
