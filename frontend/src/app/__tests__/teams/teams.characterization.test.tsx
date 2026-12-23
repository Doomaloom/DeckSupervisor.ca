import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { gate, jsonResponse } from "../../../test/fakeBackend";
import { createAppStore } from "../../store";
import { MANAGEMENT, MEMBER_PAGE, lookupRequest, createTeamsBackend, mountTeamsApp, navigateTo, OTHER, OWNER, PASSWORD, settle } from "./teams.testHarness";

let backend: ReturnType<typeof createTeamsBackend>;
const count = (key: string) => backend.fake.callsTo(key).length;
const countsOf = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, count(k)]));
const READS = ["GET /api/account", "GET /api/teams/current", MANAGEMENT, MEMBER_PAGE, "GET /api/teams/owned", `GET /api/teams/${OWNER.teamId}/details`, "GET /api/teams/member"];

beforeEach(() => {
    window.sessionStorage.clear();
    setStorageScope("guest");
});
afterEach(async () => {
    await clientSignOut().catch(() => {});
    vi.restoreAllMocks();
});

describe("Team request counts", () => {
    it("guest: no account, team or invite request on any page", async () => {
        backend = createTeamsBackend([OWNER, OTHER]);
        const app = mountTeamsApp();
        await app.ready();
        await navigateTo(app.handles, "/account");
        await navigateTo(app.handles, "/team");
        await navigateTo(app.handles, "/");
        expect(countsOf(...READS)).toEqual(Object.fromEntries(READS.map((k) => [k, 0])));
        app.view.unmount();
    });

    it("shares the initial team list between consumers under StrictMode", async () => {
        backend = createTeamsBackend([OWNER, OTHER]);
        backend.setServerUser(OWNER);
        const app = mountTeamsApp();
        await app.ready();
        await settle();
        expect(countsOf("GET /api/account", "GET /api/teams/current")).toEqual({
            "GET /api/account": 1,
            "GET /api/teams/current": 1,
        });
        app.view.unmount();
    });

    it("cold load without StrictMode", async () => {
        backend = createTeamsBackend([OWNER, OTHER]);
        backend.setServerUser(OWNER);
        const app = mountTeamsApp(createAppStore(), { strict: false });
        await app.ready();
        await settle();
        expect(countsOf("GET /api/account", "GET /api/teams/current")).toEqual({
            "GET /api/account": 1,
            "GET /api/teams/current": 1,
        });
        app.view.unmount();
    });

    it("navigations dashboard -> account -> team -> dashboard (counts per step)", async () => {
        backend = createTeamsBackend([OWNER, OTHER]);
        backend.setServerUser(OWNER);
        const app = mountTeamsApp(createAppStore(), { strict: false });
        await app.ready();
        await settle();
        const steps: Record<string, Record<string, number>> = {};
        let last = countsOf(...READS);
        for (const to of ["/account", "/team", "/"]) {
            await navigateTo(app.handles, to);
            await settle();
            const now = countsOf(...READS);
            steps[to] = Object.fromEntries(READS.map((k) => [k, now[k] - last[k]]));
            last = now;
        }
        expect(steps["/account"]).toMatchObject({ "GET /api/account": 1, "GET /api/teams/current": 0 });
        expect(steps["/team"][MANAGEMENT]).toBe(1);
        expect(Object.values(steps["/team"]).reduce((total, count) => total + count, 0)).toBe(1);
        expect(steps["/"]["GET /api/account"]).toBe(0);
        app.view.unmount();
    });

    it("loads the member panel without asking for management access or owner data", async () => {
        backend = createTeamsBackend([OWNER], "member");
        backend.setServerUser(OWNER);
        const app = mountTeamsApp(createAppStore(), { strict: false, at: "/team" });
        await screen.findByRole("button", { name: "Leave team" });
        expect(screen.queryByLabelText("Team name")).not.toBeInTheDocument();
        expect(count(MEMBER_PAGE)).toBe(1);
        expect(count(MANAGEMENT)).toBe(0);
        expect(count("GET /api/teams/owned")).toBe(0);
        app.view.unmount();
    });

    it("chooses the latest local team without another list read", async () => {
        backend = createTeamsBackend([OWNER]);
        backend.setServerUser(OWNER);
        const held = gate<Response>();
        backend.fake.route("GET /api/teams/current", () => held.promise);
        const app = mountTeamsApp(createAppStore(), { strict: false });
        await waitFor(() => expect(count("GET /api/teams/current")).toBe(1));
        act(() => app.handles.team!.setCurrentTeamId(OTHER.teamId));
        await act(async () => held.release(jsonResponse({
            teams: [OWNER, OTHER].map(user => ({ id: user.teamId, name: user.teamName, available_locations: [] })),
        })));
        await waitFor(() => expect(app.handles.team?.currentTeam?.id).toBe(OTHER.teamId));
        act(() => app.handles.team!.setCurrentTeamId(OWNER.teamId));
        expect(app.handles.team?.currentTeam?.id).toBe(OWNER.teamId);
        expect(count("GET /api/teams/current")).toBe(1);
        app.view.unmount();
    });

    it("a failed teams read ends loading with no teams and omits server details from logs", async () => {
        backend = createTeamsBackend([OWNER]);
        backend.setServerUser(OWNER);
        backend.fake.route("GET /api/teams/current", async () => new Response("Queue unavailable", { status: 503 }));
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        const app = mountTeamsApp(createAppStore(), { strict: false });
        await app.ready();
        await waitFor(() => expect(app.handles.team?.loading).toBe(false));
        expect(app.handles.team?.teams).toEqual([]);
        expect(spy).toHaveBeenCalledWith("Failed to load teams");
        expect(JSON.stringify(spy.mock.calls)).not.toContain("Queue unavailable");
        app.view.unmount();
    });
});

describe("Late responses", () => {
    it("the account page does not show the invitations of the previous account when its answer arrives after the switch", async () => {
        backend = createTeamsBackend([OWNER, OTHER], "member");
        backend.setServerUser(OWNER);
        const app = mountTeamsApp(createAppStore(), { strict: false });
        await app.ready();
        await settle();
        // the account page's own read is held (its body is OWNER's: computed when it arrived)
        const hold = backend.hold("GET /api/account");
        await navigateTo(app.handles, "/account");
        await waitFor(() => expect(count("GET /api/account")).toBe(2));
        await act(async () => app.handles.auth!.signIn(OTHER.email, PASSWORD));
        await settle();
        expect(app.handles.auth?.user?.id).toBe(OTHER.id);
        expect(screen.getAllByText("Team Two").length).toBeGreaterThan(0);
        await act(async () => {
            hold.release();
            await new Promise((r) => setTimeout(r, 30));
        });
        expect(screen.queryAllByText("Team One")).toHaveLength(0);
        expect(screen.getAllByText("Team Two").length).toBeGreaterThan(0);
        app.view.unmount();
    });

    it("the team page does not show the owned teams of the previous account when its answer arrives after the switch", async () => {
        backend = createTeamsBackend([OWNER, OTHER]);
        backend.setServerUser(OWNER);
        const app = mountTeamsApp(createAppStore(), { strict: false, at: "/" });
        await app.ready();
        await settle();
        const hold = backend.hold(MANAGEMENT);
        await navigateTo(app.handles, "/team");
        await waitFor(() => expect(count(MANAGEMENT)).toBe(1));
        await act(async () => app.handles.auth!.signIn(OTHER.email, PASSWORD));
        await settle(80);
        expect(screen.getAllByText("Team Two").length).toBeGreaterThan(0);
        let shownPreviousAccount = false;
        const observer = new MutationObserver(() => {
            if (document.body.textContent?.includes("Team One")) shownPreviousAccount = true;
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        await act(async () => {
            hold.release();
            await new Promise((r) => setTimeout(r, 40));
        });
        observer.disconnect();
        expect(shownPreviousAccount).toBe(false);
        app.view.unmount();
    });
});

describe("Exact account lookup", () => {
    const searchPath = (email: string) => lookupRequest(OWNER.teamId, email);
    const result = { account: { id: "p-1", display_name: "Sam Searcher" } };

    it("looks up an exact email once, clears an edited match and discards a late response", async () => {
        backend = createTeamsBackend([OWNER]);
        backend.setServerUser(OWNER);
        backend.fake.route(searchPath("sam@example.invalid"), async () => jsonResponse(result));
        const app = mountTeamsApp(createAppStore(), { strict: false, at: "/team" });
        await app.ready();
        const input = await screen.findByLabelText("Exact account email");
        fireEvent.change(input, { target: { value: "sam@example.invalid" } });
        fireEvent.click(screen.getByRole("button", { name: "Find account" }));
        expect(await screen.findByText("Sam Searcher")).toBeInTheDocument();
        expect(backend.fake.callsTo(searchPath("sam@example.invalid"))).toHaveLength(1);
        fireEvent.change(input, { target: { value: "sa" } });
        expect(screen.queryByText("Sam Searcher")).toBeNull();

        const slow = gate<Response>();
        backend.fake.route(searchPath("slow@example.invalid"), () => slow.promise);
        fireEvent.change(input, { target: { value: "slow@example.invalid" } });
        fireEvent.click(screen.getByRole("button", { name: "Find account" }));
        await waitFor(() => expect(backend.fake.callsTo(searchPath("slow@example.invalid"))).toHaveLength(1));
        expect(input).toBeDisabled();
        await navigateTo(app.handles, "/");
        await act(async () => {
            slow.release(jsonResponse(result));
            await new Promise((r) => setTimeout(r, 30));
        });
        expect(screen.queryByText("Sam Searcher")).toBeNull();
        app.view.unmount();
    });
});
