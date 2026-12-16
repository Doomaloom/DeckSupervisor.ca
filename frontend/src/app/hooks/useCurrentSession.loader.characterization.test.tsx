// F5 resource 2, characterization of `useCurrentSession` (taken on the code before the shared loader):
// how many `GET /api/sessions/current/:id` a cold load and the main navigations make, what each
// consumer shows, late answers, errors, guests, and what happens when the local date rolls over
// while a shared session is open. Network level, real AuthProvider, facades, auth client, bridge.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshSession, signOut as clientSignOut } from "../../lib/auth/authClient";
import { saveSessions, setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { type Account, createAccountBackend } from "../../test/accountHarness";
import { gate, jsonResponse, textResponse } from "../../test/fakeBackend";
import { AuthProvider, useAuth } from "../providers/AuthContext";
import { DayProvider } from "../providers/DayContext";
import { StoreProvider } from "../providers/StoreProvider";
import { createAppStore } from "../store";
import { type SessionAccess, useCurrentSession } from "./useCurrentSession";

const A: Account = {
    id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "POOL-A", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "TEAM-A",
};
const B: Account = {
    id: "user-b", email: "bob.b@example.invalid", first: "BobB", last: "PrivateB",
    sessionId: "00000000-0000-4000-8000-0000000000b2", location: "POOL-B", teamId: "00000000-0000-4000-8000-0000000000c2", teamName: "TEAM-B",
};

type Shown = { sessionId: string; location: string | null; mode: string; loading: boolean; shareDate: string | null };
let backend: ReturnType<typeof createAccountBackend>;
let shown: Record<string, Shown>;
let auth: ReturnType<typeof useAuth> | undefined;
let view: ReturnType<typeof render> | null;

function Consumer({ name }: { name: string }) {
    const { sessionId, session, access, loading } = useCurrentSession();
    shown[name] = { sessionId, location: session?.location ?? null, mode: access.mode, loading, shareDate: (access as SessionAccess).shareDate ?? null };
    return null;
}
function AuthHandle() {
    auth = useAuth();
    return null;
}

const reads = () => backend.fake.calls.filter((c) => c.method === "GET" && c.path.startsWith("/api/sessions/current/")).map((c) => c.path);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

async function mount(names: string[], options: { strict?: boolean } = {}) {
    const store = createAppStore();
    const tree = (
        <StoreProvider store={store}>
            <AuthProvider>
                <DayProvider>
                    <AuthHandle />
                    {names.map((name) => <Consumer key={name} name={name} />)}
                </DayProvider>
            </AuthProvider>
        </StoreProvider>
    );
    view = render(options.strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
    await waitFor(() => expect(auth?.loading).toBe(false));
    return store;
}

beforeEach(() => {
    sessionStorage.clear();
    backend = createAccountBackend([A, B]);
    shown = {};
    auth = undefined;
    view = null;
    sessionStorage.setItem("cob:user-a:currentSessionId", A.sessionId);
    sessionStorage.setItem("cob:user-b:currentSessionId", B.sessionId);
});
afterEach(async () => {
    vi.useRealTimers();
    view?.unmount();
    await clientSignOut().catch(() => {});
});

describe("duplicate reads on a cold load (signed in at start)", () => {
    for (const names of [["layout"], ["layout", "page"], ["layout", "page", "instructors", "print"]]) {
        it(`${names.length} consumer(s) of the same session`, async () => {
            backend.setServerUser(A);
            await mount(names);
            await waitFor(() => expect(shown[names[0]]?.location).toBe("POOL-A"));
            await settle();
            for (const name of names) expect(shown[name]).toMatchObject({ location: "POOL-A", mode: "owner", loading: false });
            // CHARACTERIZATION: one read per consumer (and per effect run); nothing is shared
            // F5: one shared read for all consumers (before the loader: names.length reads)
            expect(reads().length).toBe(1);
            expect(new Set(reads())).toEqual(new Set([`/api/sessions/current/${A.sessionId}`]));
        });
    }

    it("StrictMode: one read for both consumers (before the loader: 2)", async () => {
        backend.setServerUser(A);
        await mount(["layout", "page"], { strict: true });
        await waitFor(() => expect(shown.layout?.location).toBe("POOL-A"));
        await settle();
        expect(reads().length).toBe(1) // F5: was 2;
    });
});

describe("navigation and reselection", () => {
    it("a page that mounts after the layout settled reads again (fresh access every time)", async () => {
        backend.setServerUser(A);
        const handle: { show?: (value: boolean) => void } = {};
        function Pages() {
            const [page, setPage] = React.useState(false);
            handle.show = setPage;
            return <><Consumer name="layout" />{page ? <Consumer name="page" /> : null}</>;
        }
        const store = createAppStore();
        view = render(<StoreProvider store={store}><AuthProvider><DayProvider><AuthHandle /><Pages /></DayProvider></AuthProvider></StoreProvider>);
        await waitFor(() => expect(auth?.loading).toBe(false));
        await waitFor(() => expect(shown.layout?.location).toBe("POOL-A"));
        await settle();
        expect(reads().length).toBe(1);
        await act(async () => { handle.show!(true); });
        await settle();
        expect(reads().length).toBe(2);
        expect(shown.page).toMatchObject({ location: "POOL-A", mode: "owner", loading: false });
    });

    it("signing in from guest with two consumers", async () => {
        await mount(["layout", "page"]);
        await act(async () => { await backend.fake.fetchMock; backend.setServerUser(A); });
        await act(async () => { await auth!.signIn(A.email, "correct-horse"); });
        await waitFor(() => expect(shown.page?.location).toBe("POOL-A"));
        await settle();
        expect(reads().length).toBe(1) // F5: was 2;
    });

    it("same-id reselection reads once for all mounted consumers", async () => {
        backend.setServerUser(A);
        await mount(["layout", "page"]);
        await waitFor(() => expect(shown.page?.location).toBe("POOL-A"));
        await settle();
        const before = reads().length;
        await act(async () => { setCurrentSessionId(A.sessionId); });
        await settle();
        expect(reads().length - before).toBe(1) // F5: was 2 (one per consumer);
    });
});

describe("same-user token refresh", () => {
    it("a refresh that returns the same user is read again, once for all consumers (the effect depends on the user object)", async () => {
        backend.setServerUser(A);
        await mount(["layout", "page"]);
        await waitFor(() => expect(shown.page?.location).toBe("POOL-A"));
        await settle();
        const before = reads().length;
        await act(async () => { await refreshSession(); });
        await settle();
        expect(reads().length - before).toBe(1) // F5: was 2 (one per consumer);
    });
});

describe("what a consumer shows", () => {
    it("guest: local session, no request", async () => {
        await mount(["layout", "page"]);
        act(() => {
            saveSessions([{ id: "g1", sessionDay: "Monday", sessionSeason: "fall", startDate: "", endDate: "", instructors: [], location: "GUEST-POOL" }]);
            setCurrentSessionId("g1");
        });
        expect(sessionStorage.getItem("cob:guest:sessions")).toBeNull();
        await settle();
        expect(shown.layout).toMatchObject({ sessionId: "g1", location: "GUEST-POOL", mode: "guest", loading: false });
        expect(reads()).toEqual([]);
    });

    it.each([[401, "Unauthorized"], [403, "Forbidden"], [500, "boom"]])("a %i answer shows mode none and no session", async (status, text) => {
        backend.setServerUser(A);
        backend.fake.route(`GET /api/sessions/current/${A.sessionId}`, () => textResponse(text, status));
        await mount(["layout"]);
        await waitFor(() => expect(shown.layout?.loading).toBe(false));
        await settle();
        expect(shown.layout).toMatchObject({ location: null, mode: "none", loading: false });
    });

    it("an answer with a null session shows mode none", async () => {
        backend.setServerUser(A);
        backend.fake.route(`GET /api/sessions/current/${A.sessionId}`, () => jsonResponse({ session: null, access: { mode: "none", allowRosterEdits: false } }));
        await mount(["layout"]);
        await waitFor(() => expect(shown.layout?.loading).toBe(false));
        expect(shown.layout).toMatchObject({ location: null, mode: "none" });
    });

    it("a late answer for the previous session is not shown after the session changed", async () => {
        backend.setServerUser(A);
        const slow = gate<void>();
        let n = 0;
        backend.fake.route(`GET /api/sessions/current/${A.sessionId}`, async () => {
            n += 1;
            if (n <= 2) await slow.promise;
            return jsonResponse({ session: { id: A.sessionId, team_id: null, created_by: A.id, session_day: "Monday", session_season: null, session_year: null, start_date: null, end_date: null, location: "OLD-POOL", source_locations: [], session_start_time24: null, session_end_time24: null, instructors: [] }, access: { mode: "owner", allowRosterEdits: true } });
        });
        backend.fake.route(`GET /api/sessions/current/other`, () => jsonResponse({ session: null, access: { mode: "none", allowRosterEdits: false } }));
        await mount(["layout"]);
        await act(async () => { setCurrentSessionId("other"); });
        await settle();
        expect(shown.layout).toMatchObject({ sessionId: "other", location: null, mode: "none", loading: false });
        await act(async () => { slow.release(); await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(shown.layout).toMatchObject({ sessionId: "other", location: null, mode: "none", loading: false });
    });
});

describe("the local date rolls over while a shared session is open", () => {
    const sharedAnswer = (shareDate: string) => ({
        session: { id: A.sessionId, team_id: null, created_by: "someone-else", session_day: "Monday", session_season: null, session_year: null, start_date: null, end_date: null, location: "SHARED-POOL", source_locations: [], session_start_time24: null, session_end_time24: null, instructors: [] },
        access: { mode: "shared", allowRosterEdits: false, shareDate },
    });

    it("nothing rechecks by itself: the screen keeps its access until a reselection, a scope event or a remount reads again", async () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], shouldAdvanceTime: true });
        vi.setSystemTime(new Date("2026-12-15T04:59:30Z")); // 23:59:30 in Toronto on 2026-12-14
        backend.setServerUser(A);
        let today = "2026-12-14";
        backend.fake.route(`GET /api/sessions/current/${A.sessionId}`, () =>
            jsonResponse(today === "2026-12-14" ? sharedAnswer("2026-12-14") : { session: null, access: { mode: "none", allowRosterEdits: false } }));
        await mount(["layout", "page"]);
        await waitFor(() => expect(shown.page).toMatchObject({ mode: "shared", shareDate: "2026-12-14" }));
        const before = reads().length;

        // midnight passes in Toronto, the server now refuses the share
        today = "2026-12-15";
        await act(async () => { vi.setSystemTime(new Date("2026-12-15T05:00:30Z")); await vi.advanceTimersByTimeAsync(10 * 60 * 1000); });
        expect(reads().length).toBe(before); // no timer, no recheck
        expect(shown.page).toMatchObject({ mode: "shared", location: "SHARED-POOL", shareDate: "2026-12-14" });

        // the next read (a reselection of the same id) sees the refusal
        await act(async () => { setCurrentSessionId(A.sessionId); await vi.advanceTimersByTimeAsync(50); });
        await waitFor(() => expect(shown.page).toMatchObject({ mode: "none", location: null }));
        expect(shown.layout).toMatchObject({ mode: "none" });
    });
});
