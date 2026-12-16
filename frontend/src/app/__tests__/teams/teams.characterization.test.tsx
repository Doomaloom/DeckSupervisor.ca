// F5 resource 1 characterization: how many team and account requests the application makes today,
// and what the screens do with late answers. Written BEFORE the migration; values that the migration
// changes on purpose (plan F5: "measure duplicate team loads", deduplicate concurrent identical reads)
// are flipped in the migration commit and listed in docs/swimming-rebuild/frontend/f5-teams.md.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { gate, jsonResponse } from "../../../test/fakeBackend";
import { createAppStore } from "../../store";
import { createTeamsBackend, mountTeamsApp, navigateTo, OTHER, OWNER, PASSWORD, settle } from "./teams.testHarness";

let backend: ReturnType<typeof createTeamsBackend>;
const count = (key: string) => backend.fake.callsTo(key).length;
const countsOf = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, count(k)]));
const READS = ["GET /api/account", "GET /api/teams/current", "GET /api/teams/owned", `GET /api/teams/${OWNER.teamId}/details`, "GET /api/teams/member"];

beforeEach(() => {
    window.sessionStorage.clear();
    setStorageScope("guest");
});
afterEach(async () => {
    await clientSignOut().catch(() => {});
    vi.restoreAllMocks();
});

describe("request counts (original values in comments where the migration changed them)", () => {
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

    it("cold load of a signed-in full-time account on the dashboard, StrictMode", async () => {
        backend = createTeamsBackend([OWNER, OTHER]);
        backend.setServerUser(OWNER);
        const app = mountTeamsApp();
        await app.ready();
        await settle();
        expect(countsOf("GET /api/account", "GET /api/teams/current")).toEqual({
            // before the migration: account 2 and current teams 4 (the overlapping profile reads and the
            // reads of two hook instances are now one request each)
            "GET /api/account": 1,
            "GET /api/teams/current": 2,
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
            // before the migration: account 2 and current teams 4 (the overlapping profile reads and the
            // reads of two hook instances are now one request each)
            "GET /api/account": 1,
            "GET /api/teams/current": 2,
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
        expect(steps["/team"]["GET /api/teams/owned"]).toBe(2);
        expect(steps["/team"][`GET /api/teams/${OWNER.teamId}/details`]).toBe(1);
        expect(steps["/"]["GET /api/account"]).toBe(0);
        app.view.unmount();
    });

    it("a failed teams read logs the error object and ends loading with no teams", async () => {
        backend = createTeamsBackend([OWNER]);
        backend.setServerUser(OWNER);
        backend.fake.route("GET /api/teams/current", async () => new Response("Queue unavailable", { status: 503 }));
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        const app = mountTeamsApp(createAppStore(), { strict: false });
        await app.ready();
        await waitFor(() => expect(app.handles.team?.loading).toBe(false));
        expect(app.handles.team?.teams).toEqual([]);
        expect(spy.mock.calls.some((c) => c[0] === "Failed to load teams" && c[1] instanceof Error)).toBe(true);
        app.view.unmount();
    });
});

describe("late answers (original behaviour)", () => {
    it("the account page does not show the invitations of the previous account when its answer arrives after the switch", async () => {
        backend = createTeamsBackend([OWNER, OTHER], "part_time");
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
        // original behaviour: the late answer of the previous account overwrote the list (Team One shown). Now dropped.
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
        const hold = backend.hold("GET /api/teams/owned");
        await navigateTo(app.handles, "/team");
        await waitFor(() => expect(count("GET /api/teams/owned")).toBe(1));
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
        // original behaviour: no guard, the previous account's list was displayed (briefly: the reload that followed replaced it). Now never.
        expect(shownPreviousAccount).toBe(false);
        app.view.unmount();
    });
});

describe("invitable-profile search (original behaviour)", () => {
    const searchPath = (q: string) => `GET /api/teams/${OWNER.teamId}/invitable-profiles?q=${q}`;
    const result = { results: [{ id: "p-1", first_name: "Sam", last_name: "Searcher", email: "sam.searcher@example.invalid" }] };

    it("one request per search; results clear when the text is edited; leaving the page during a search drops the answer", async () => {
        backend = createTeamsBackend([OWNER]);
        backend.setServerUser(OWNER);
        backend.fake.route(searchPath("sam"), async () => jsonResponse(result));
        const app = mountTeamsApp(createAppStore(), { strict: false, at: "/team" });
        await app.ready();
        const input = await screen.findByLabelText("Search staff to invite");
        fireEvent.change(input, { target: { value: "sam" } });
        fireEvent.click(screen.getByRole("button", { name: "Search" }));
        expect(await screen.findByText("Sam Searcher")).toBeInTheDocument();
        expect(backend.fake.callsTo(searchPath("sam"))).toHaveLength(1);
        fireEvent.change(input, { target: { value: "sa" } });
        expect(screen.queryByText("Sam Searcher")).toBeNull();

        const slow = gate<Response>();
        backend.fake.route(searchPath("slow"), () => slow.promise);
        fireEvent.change(input, { target: { value: "slow" } });
        fireEvent.click(screen.getByRole("button", { name: "Search" }));
        await waitFor(() => expect(backend.fake.callsTo(searchPath("slow"))).toHaveLength(1));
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
