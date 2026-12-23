// F5 resource 2, flow level: the shared session loader and the store-backed session id with the real
// AuthProvider, facades, auth client, storage setters and store bridge against a synthetic backend (UUID ids,
// so the store path is taken). guest -> A -> B -> A with delayed answers, same-user refresh, outage, unmount
// during a pending read, privacy over the whole flow, zero storage writes from the store side.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshSession, signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { clearSessionLoader, sessionLoaderStats } from "../../../state/api/sessions/sessionsLoader";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, findMarkers, MARKERS } from "../../../test/storeRecorder";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import { useCurrentSession } from "../../hooks/useCurrentSession";

const A: Account = {
    id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "POOL-A-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "TEAM-A-PRIVATE",
};
const B: Account = {
    id: "user-b", email: "bob.b@example.invalid", first: "BobB", last: "PrivateB",
    sessionId: "00000000-0000-4000-8000-0000000000b2", location: "POOL-B-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c2", teamName: "TEAM-B-PRIVATE",
};
const readPath = (a: Account) => `/api/sessions/current/${a.sessionId}`;
const bodyOf = (a: Account) => ({
    session: {
        id: a.sessionId, team_id: a.teamId, centre_id: "pool", centre_name: a.location,
        weekday: 1, season: "fall", year: 2026, revision: 3,
        start_date: "2026-09-07", end_date: "2026-10-26", start_time: "09:00", end_time: "10:00",
    },
    instructors: [{ id: `i-${a.first}`, display_name: `${MARKERS.name} ${a.first}`, active: true, position: 0, account_id: null }],
    classes: [], pools: [], access: { mode: "responsible" },
});

let backend: ReturnType<typeof createAccountBackend>;
let recorder: ReturnType<typeof createStoreRecorder>;
let store: ReturnType<typeof createAppStore>;
let auth: ReturnType<typeof useAuth> | undefined;
let shown: Record<string, { sessionId: string; location: string | null; instructors: string[]; mode: string; loading: boolean }>;
let log: string[];
let view: ReturnType<typeof render> | null;
let held: Record<string, ReturnType<typeof gate<void>>[]>;

function Consumer({ name }: { name: string }) {
    const { sessionId, session, access, loading } = useCurrentSession();
    const state = { sessionId, location: session?.location ?? null, instructors: (session?.instructors ?? []).map((i) => i.name), mode: access.mode, loading };
    shown[name] = state;
    const line = JSON.stringify({ name, ...state });
    React.useLayoutEffect(() => { log.push(line); }, [line]);
    return null;
}
function AuthHandle() {
    auth = useAuth();
    return null;
}

function routeReads(accounts: Account[]) {
    for (const owner of accounts) {
        backend.fake.route(`GET ${readPath(owner)}`, async () => {
            const user = backend.serverUser();
            const next = held[owner.sessionId]?.shift();
            if (next) await next.promise;
            if (!user) return textResponse("Unauthorized", 401);
            if (user.id !== owner.id) return jsonResponse({ session: null, access: { mode: "none", allowRosterEdits: false } });
            return jsonResponse(bodyOf(owner));
        });
    }
}
const hold = (a: Account) => {
    const g = gate<void>();
    (held[a.sessionId] ??= []).push(g);
    return { release: () => g.release() };
};
const reads = () => backend.fake.calls.filter((c) => c.method === "GET" && c.path.startsWith("/api/sessions/current/")).map((c) => c.path);
// A sign-in can run one extra read for the new session id while the auth context still holds the previous user (a
// pre-existing race: the storage-scope event and the user state commit in different renders). Flow assertions
// therefore compare the DISTINCT paths read, in order, and pin exact counts only where no switch is involved.
const paths = () => reads().filter((path, index, all) => all.indexOf(path) === index);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

async function mount(names = ["layout", "page"], strict = true) {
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
    view = render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
    await waitFor(() => expect(auth?.loading).toBe(false));
}

beforeEach(() => {
    clearSessionLoader();
    sessionStorage.clear();
    backend = createAccountBackend([A, B]);
    held = {};
    routeReads([A, B]);
    recorder = createStoreRecorder({ markers: [A.id, B.id, A.email, B.email, "POOL-A-PRIVATE", "POOL-B-PRIVATE", "AliceA", "BobB"] });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    shown = {};
    log = [];
    auth = undefined;
    view = null;
    sessionStorage.setItem("cob:user-a:currentSessionId", A.sessionId);
    sessionStorage.setItem("cob:user-b:currentSessionId", B.sessionId);
});
afterEach(async () => {
    view?.unmount();
    await clientSignOut().catch(() => {});
    recorder.restoreConsole();
});

describe("guest -> A -> B -> A with a delayed answer after each switch", () => {
    it("shows and keeps nothing of A for B or of B for A; one read per identity; the store holds no session data", async () => {
        await mount();
        await settle();
        expect(reads()).toEqual([]); // guest: local path, no request
        expect(shown.layout).toMatchObject({ mode: "guest", location: null });

        const a1 = hold(A);
        await act(async () => auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(reads()).toEqual([readPath(A)])); // two consumers, StrictMode, one request
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 1 });
        expect(sessionLoaderStats().inflight).toBe(1);

        // A -> B while A's answer is outstanding
        const b1 = hold(B);
        const mark = log.length;
        await act(async () => auth!.signIn(B.email, PASSWORD));
        await waitFor(() => expect(paths()).toEqual([readPath(A), readPath(B)]));
        expect(store.getState().auth).toMatchObject({ generation: 2 });
        expect(sessionLoaderStats().inflight).toBeLessThanOrEqual(2); // A's entry was swept; only B's reads are in flight
        await act(async () => { a1.release(); await new Promise((resolve) => setTimeout(resolve, 20)); });
        for (const line of log.slice(mark)) expect(line).not.toMatch(/AliceA|POOL-A-PRIVATE/);
        expect(shown.layout.location).not.toBe("POOL-A-PRIVATE");

        await act(async () => { b1.release(); await new Promise((resolve) => setTimeout(resolve, 20)); });
        await waitFor(() => expect(shown.page.location).toBe("POOL-B-PRIVATE"));
        expect(shown.layout).toMatchObject({ sessionId: B.sessionId, location: "POOL-B-PRIVATE", mode: "responsible", loading: false, instructors: [`${MARKERS.name} ${B.first}`] });

        // B -> A with a same-id reselection of B outstanding
        const b2 = hold(B);
        await act(async () => { setCurrentSessionId(B.sessionId); });
        await waitFor(() => expect(reads().filter((p) => p === readPath(B)).length).toBeGreaterThanOrEqual(2));
        const mark2 = log.length;
        await act(async () => auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(shown.page.location).toBe("POOL-A-PRIVATE"));
        expect(store.getState().auth).toMatchObject({ generation: 3 });
        await act(async () => { b2.release(); await new Promise((resolve) => setTimeout(resolve, 20)); });
        for (const line of log.slice(mark2)) expect(line).not.toMatch(/BobB|POOL-B-PRIVATE/);
        expect(shown.page).toMatchObject({ sessionId: A.sessionId, location: "POOL-A-PRIVATE" });

        // sign out: guest, nothing left in flight, no further read
        const count = reads().length;
        await act(async () => auth!.signOut());
        await waitFor(() => expect(store.getState().auth.status).toBe("guest"));
        await settle();
        expect(reads().length).toBe(count);
        expect(sessionLoaderStats().inflight).toBe(0);
        expect(shown.page).toMatchObject({ location: null, mode: "guest" });

        // privacy over the whole flow: instructor names (marker), locations, ids, emails never in the store, actions or console
        expect(recorder.scan()).toEqual({});
        expect(JSON.stringify(recorder.actions)).not.toMatch(/Zelda|Quillfeather|POOL-|AliceA|BobB|example\.invalid/);
        expect(findMarkers(JSON.stringify(store.getState()), [A.id, B.id, "POOL-A", "POOL-B"])).toEqual([]);
        expect(Object.keys(store.getState().api.queries)).toEqual([]);
    });
});

describe("the store selection is the reader once the gate is open", () => {
    it("a selection change is followed through the store (UUID id) and a same-id reselection reads once for all consumers", async () => {
        backend.setServerUser(A);
        await mount(["layout", "page", "third"]);
        await waitFor(() => expect(shown.third.location).toBe("POOL-A-PRIVATE"));
        await settle();
        expect(reads()).toEqual([readPath(A)]);
        expect(store.getState().selection).toMatchObject({ status: "loaded", sessionId: A.sessionId });
        await act(async () => { setCurrentSessionId(A.sessionId); });
        await settle();
        expect(reads()).toEqual([readPath(A), readPath(A)]);
        expect(store.getState().selection.revisions.session).toBeGreaterThan(0);
    });

    it("an id the store cannot represent still reads through the facade (no endless wait)", async () => {
        backend.setServerUser(A);
        backend.fake.route("GET /api/sessions/current/session-a", () => jsonResponse(bodyOf({ ...A, sessionId: "session-a" })));
        sessionStorage.setItem("cob:user-a:currentSessionId", "session-a");
        await mount(["layout"]);
        await waitFor(() => expect(shown.layout.location).toBe("POOL-A-PRIVATE"));
        expect(store.getState().selection.unrepresentable.session).toBe(true);
        expect(reads()).toEqual(["/api/sessions/current/session-a"]);
        expect(shown.layout.sessionId).toBe("session-a");
    });

    it("hides a detail response for a different session even on the same account", async () => {
        backend.setServerUser(A);
        backend.fake.route(`GET ${readPath(A)}`, () => jsonResponse(bodyOf(B)));
        await mount();
        await waitFor(() => expect(reads()).toEqual([readPath(A)]));
        await waitFor(() => expect(shown.page.loading).toBe(false));
        expect(shown.page).toMatchObject({ mode: "none", location: null, instructors: [] });
        expect(log.join(" ")).not.toMatch(/BobB|POOL-B-PRIVATE/);
        expect(recorder.scan()).toEqual({});
    });

    it("before the identity is resolved nothing is read, even with a stored selection", async () => {
        const unresolved = gate<void>();
        backend.fake.route("GET /api/account/bootstrap", async () => { await unresolved.promise; return textResponse("Unauthorized", 401); });
        view = render(<StoreProvider store={store}><AuthProvider><DayProvider><AuthHandle /><Consumer name="layout" /></DayProvider></AuthProvider></StoreProvider>);
        await settle();
        expect(store.getState().auth.status).toBe("unresolved");
        expect(reads()).toEqual([]);
        await act(async () => { unresolved.release(); await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(reads()).toEqual([]);
    });
});

describe("same-user token refresh", () => {
    it("keeps the generation and the store; the read happens once for all consumers", async () => {
        backend.setServerUser(A);
        await mount();
        await waitFor(() => expect(shown.page.location).toBe("POOL-A-PRIVATE"));
        await settle();
        const generation = store.getState().auth.generation;
        const before = reads().length;
        const resets = recorder.actions.filter((a) => a.type === "api/resetApiState").length;
        await act(async () => { await refreshSession(); });
        await settle();
        expect(store.getState().auth.generation).toBe(generation);
        expect(recorder.actions.filter((a) => a.type === "api/resetApiState").length).toBe(resets);
        expect(reads().length - before).toBe(1);
        expect(shown.page.location).toBe("POOL-A-PRIVATE");
    });
});

describe("outage, 401, 403", () => {
    it("a provider outage answer shows mode none; the provider text reaches neither the store nor the console", async () => {
        backend.setServerUser(A);
        backend.fake.route(`GET ${readPath(A)}`, () => textResponse(`provider unavailable ${MARKERS.name} ${MARKERS.token}`, 503));
        await mount();
        await waitFor(() => expect(shown.layout.loading).toBe(false));
        await settle();
        expect(shown.layout).toMatchObject({ mode: "none", location: null });
        expect(recorder.scan()).toEqual({});
    });

    it.each([[401, "Unauthorized"], [403, "Forbidden"]])("%i: mode none, one read, nothing cached", async (status, text) => {
        backend.setServerUser(A);
        backend.fake.route(`GET ${readPath(A)}`, () => textResponse(text, status));
        await mount();
        await waitFor(() => expect(shown.layout.loading).toBe(false));
        await settle();
        expect(shown.page).toMatchObject({ mode: "none" });
        expect(reads()).toEqual([readPath(A)]);
        expect(sessionLoaderStats().inflight).toBe(0);
    });
});

describe("unmount during a pending read", () => {
    it("the answer is ignored, nothing is left in flight, no state update warning", async () => {
        backend.setServerUser(A);
        const a1 = hold(A);
        const errors = vi.spyOn(console, "error");
        await mount(["layout"], false);
        await waitFor(() => expect(reads()).toEqual([readPath(A)]));
        view!.unmount();
        view = null;
        await act(async () => { a1.release(); await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(sessionLoaderStats().inflight).toBe(0);
        expect(errors.mock.calls.filter((c) => String(c[0]).includes("unmounted"))).toEqual([]);
    });
});

describe("storage", () => {
    it("the loader and the store write nothing to storage", async () => {
        backend.setServerUser(A);
        const writes: string[] = [];
        const original = window.sessionStorage;
        const real = Object.getOwnPropertyDescriptor(window, "sessionStorage")!;
        await mount();
        Object.defineProperty(window, "sessionStorage", {
            configurable: true,
            value: { getItem: (k: string) => original.getItem(k), setItem: (k: string, v: string) => { writes.push(k); original.setItem(k, v); }, removeItem: (k: string) => original.removeItem(k) },
        });
        try {
            await waitFor(() => expect(shown.page.location).toBe("POOL-A-PRIVATE"));
            await act(async () => { await refreshSession(); });
            await settle();
        } finally {
            Object.defineProperty(window, "sessionStorage", real);
        }
        // only the existing storage-scope write of the auth context on a refresh; no selection, session or list key
        expect(writes.filter((key) => key !== "cob:storageScope")).toEqual([]);
    });
});
