// F5 resource 1, review round: every refresh after a write is pinned so that removing it fails a test,
// plus the guards around the account read (decline, accept while the account switches, sign-out and
// sign-in of the same account with the old read released later, `fresh` after a profile save) and the
// exact console output of failed reads. Real AuthProvider, store bridge, pages and hooks against the
// synthetic backend.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshSession, signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { type Account } from "../../../test/accountHarness";
import { createStoreRecorder } from "../../../test/storeRecorder";
import { createAppStore } from "../../store";
import { createTeamsBackend, mountTeamsApp, navigateTo, PASSWORD, settle } from "./teams.testHarness";

const A: Account = {
    id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "POOL-A-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "TEAM-A-PRIVATE",
};
const B: Account = {
    id: "user-b", email: "bob.b@example.invalid", first: "BobB", last: "PrivateB",
    sessionId: "00000000-0000-4000-8000-0000000000b2", location: "POOL-B-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c2", teamName: "TEAM-B-PRIVATE",
};

let backend: ReturnType<typeof createTeamsBackend>;
let recorder: ReturnType<typeof createStoreRecorder>;
let store: ReturnType<typeof createAppStore>;
const count = (key: string) => backend.fake.callsTo(key).length;
const CURRENT = "GET /api/teams/current";
const ACCOUNT = "GET /api/account";

function setup(accountType: "part_time" | "full_time" = "full_time") {
    backend = createTeamsBackend([A, B], accountType);
    recorder = createStoreRecorder({ markers: [A.id, B.id, A.email, B.email, "PrivateA", "PrivateB", "TEAM-A-PRIVATE", "TEAM-B-PRIVATE"] });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
}

beforeEach(() => {
    window.sessionStorage.clear();
    setStorageScope("guest");
});
afterEach(async () => {
    await clientSignOut().catch(() => {});
    recorder?.restoreConsole();
    vi.restoreAllMocks();
});

/** The Team page of a full-time owner, signed in, settled. `current` instances: the shell's `useCurrentTeam` only. */
async function openTeamPage() {
    backend.setServerUser(A);
    const app = mountTeamsApp(store, { strict: false, at: "/team" });
    await app.ready();
    await screen.findByText("Pending invites");
    await settle(60);
    return app;
}

describe("each refresh after a team write reloads the current teams exactly once", () => {
    it("create team (the created team has the id already current, so only the invalidation can reload)", async () => {
        setup();
        backend.fake.route("POST /api/teams", async () => jsonResponse({ team: { id: A.teamId, name: "NEW-TEAM", available_locations: [] } }));
        const app = await openTeamPage();
        const before = count(CURRENT);
        fireEvent.change(screen.getByPlaceholderText("Team name"), { target: { value: "NEW-TEAM" } });
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await screen.findByText("Team created.");
        await settle(80);
        expect(count(CURRENT) - before).toBe(1);
        app.view.unmount();
    });

    it("update locations", async () => {
        setup();
        backend.fake.route(`PATCH /api/teams/${A.teamId}`, async () => jsonResponse({ team: [] }));
        const app = await openTeamPage();
        const before = count(CURRENT);
        fireEvent.click(screen.getByRole("button", { name: "Update Locations" }));
        await screen.findByText("Locations updated.");
        await settle(80);
        expect(backend.fake.callsTo(`PATCH /api/teams/${A.teamId}`)).toHaveLength(1);
        expect(count(CURRENT) - before).toBe(1);
        app.view.unmount();
    });

    it("remove member", async () => {
        setup();
        backend.fake.route(`GET /api/teams/${A.teamId}/details`, async () =>
            jsonResponse({
                invites: [],
                members: [
                    { user_id: A.id, role: "owner", profiles: { first_name: "A", last_name: "A", email: "a@example.invalid" } },
                    { user_id: "u-mem", role: "member", profiles: { first_name: "Mem", last_name: "Ber", email: "m@example.invalid" } },
                ],
            }));
        backend.fake.route(`DELETE /api/teams/${A.teamId}/members/u-mem`, async () => new Response(null, { status: 204 }));
        const app = await openTeamPage();
        const before = count(CURRENT);
        fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
        await waitFor(() => expect(screen.queryByText("Mem Ber")).toBeNull());
        await settle(80);
        expect(backend.fake.callsTo(`DELETE /api/teams/${A.teamId}/members/u-mem`)).toHaveLength(1);
        expect(count(CURRENT) - before).toBe(1);
        app.view.unmount();
    });
});

describe("account read and its writes", () => {
    it("decline invalidates the account read: a read in flight is not joined by the next one", async () => {
        setup("part_time");
        backend.setServerUser(A);
        backend.fake.route(`POST /api/team-invites/inv-${A.id}/decline`, async () => new Response(null, { status: 204 }));
        const app = mountTeamsApp(store, { strict: false, at: "/account" });
        await app.ready();
        const declineButton = await screen.findByRole("button", { name: "Decline" });
        // a provider read is in flight (held) when the invitation is declined
        const held = backend.hold(ACCOUNT);
        await act(async () => void (await refreshSession()));
        await waitFor(() => expect(count(ACCOUNT)).toBe(2));
        fireEvent.click(declineButton);
        await waitFor(() => expect(backend.fake.callsTo(`POST /api/team-invites/inv-${A.id}/decline`)).toHaveLength(1));
        await settle(40);
        // the page is left and opened again: its read must be a new request, not the held pre-decline read
        await navigateTo(app.handles, "/");
        await navigateTo(app.handles, "/account");
        await waitFor(() => expect(count(ACCOUNT)).toBe(3));
        held.release();
        await settle(40);
        app.view.unmount();
    });

    it("accept while the account switches: the refreshed lists of the first account are applied to nobody", async () => {
        setup("part_time");
        backend.setServerUser(A);
        const accept = gate<Response>();
        backend.fake.route(`POST /api/team-invites/inv-${A.id}/accept`, () => accept.promise);
        const app = mountTeamsApp(store, { strict: false, at: "/account" });
        await app.ready();
        fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
        await waitFor(() => expect(backend.fake.callsTo(`POST /api/team-invites/inv-${A.id}/accept`)).toHaveLength(1));
        await act(async () => app.handles.auth!.signIn(B.email, PASSWORD));
        await waitFor(() => expect(app.handles.auth?.profile?.id).toBe(B.id));
        await settle(40);
        expect(screen.getAllByText("TEAM-B-PRIVATE").length).toBeGreaterThan(0);
        // the post-accept read of A's page answers with A's data (a stale answer by construction)
        backend.fake.route(ACCOUNT, async () =>
            jsonResponse({
                profile: { id: B.id, email: B.email, first_name: B.first, last_name: B.last, account_type: "part_time" },
                invites: [{ id: "inv-late", team_id: "t-late", status: "pending", teams: { name: "TEAM-A-PRIVATE" } }],
                memberships: [],
            }));
        const display: string[] = [];
        const observer = new MutationObserver(() => display.push(document.body.textContent ?? ""));
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        await act(async () => {
            accept.release(new Response(null, { status: 204 }));
            await new Promise((r) => setTimeout(r, 60));
        });
        observer.disconnect();
        expect(display.filter((text) => text.includes("TEAM-A-PRIVATE"))).toEqual([]);
        expect(screen.queryAllByText("TEAM-A-PRIVATE")).toHaveLength(0);
        app.view.unmount();
    });

    it("the account signs out and in again while its first read is held: the old read is not joined by the new sign-in", async () => {
        setup("part_time");
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        const oldRead = backend.hold(ACCOUNT);
        await act(async () => app.handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(count(ACCOUNT)).toBe(1));
        await act(async () => app.handles.auth!.signOut());
        await waitFor(() => expect(store.getState().auth.status).toBe("guest"));
        await act(async () => app.handles.auth!.signIn(A.email, PASSWORD));
        // a new request, not the held one (the identity change emptied the loader)
        await waitFor(() => expect(count(ACCOUNT)).toBe(2));
        await waitFor(() => expect(app.handles.auth?.profile?.id).toBe(A.id));
        expect(store.getState().auth.generation).toBe(3);
        await act(async () => {
            oldRead.release();
            await new Promise((r) => setTimeout(r, 40));
        });
        expect(app.handles.auth?.profile?.id).toBe(A.id);
        expect(count(ACCOUNT)).toBe(2);
        expect(recorder.scan()).toEqual({});
        app.view.unmount();
    });

    it("saving the profile re-reads the account fresh even while another account read is in flight", async () => {
        setup("part_time");
        backend.setServerUser(A);
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await settle();
        const held = backend.hold(ACCOUNT);
        await act(async () => void (await refreshSession()));
        await waitFor(() => expect(count(ACCOUNT)).toBe(2));
        let saved: Promise<boolean> | undefined;
        await act(async () => {
            saved = app.handles.auth!.completeProfile("New", "Name");
            await new Promise((r) => setTimeout(r, 20));
        });
        // not joined with the held read: a third request exists and the save completes without the release
        await waitFor(() => expect(count(ACCOUNT)).toBe(3));
        await expect(saved).resolves.toBe(true);
        held.release();
        await settle(40);
        app.view.unmount();
    });
});

describe("console output of failed reads is exactly the existing lines", () => {
    // The router prints its two one-time future-flag warnings on first use; they are not ours.
    const messages = () =>
        recorder.consoleLines.filter((line) => !line.includes("React Router Future Flag")).map((line) => line.split(" {")[0]);

    it("a failed current-teams read: one existing line per hook instance, nothing from the loader", async () => {
        setup();
        backend.setServerUser(A);
        backend.fake.route(CURRENT, async () => textResponse("Queue unavailable", 503));
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await settle(80);
        const lines = messages();
        expect(lines.length).toBeGreaterThan(0);
        expect(lines.every((l) => l === 'error: "Failed to load teams"')).toBe(true);
        // one failure per hook instance of the page (the shell and the dashboard), the same error object
        expect(lines).toHaveLength(2);
        app.view.unmount();
    });

    it("a failed account read: exactly the existing provider line, once per profile load (bootstrap and session notification share one request)", async () => {
        setup("part_time");
        backend.setServerUser(A);
        backend.fake.route(ACCOUNT, async () => textResponse("Queue unavailable", 503));
        const app = mountTeamsApp(store, { strict: false });
        await app.ready();
        await settle(80);
        expect(messages()).toEqual(['error: "Failed to load profile"', 'error: "Failed to load profile"']);
        expect(count(ACCOUNT)).toBe(1);
        app.view.unmount();
    });
});
