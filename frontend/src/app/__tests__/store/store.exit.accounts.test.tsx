// F3 exit tests, account side: guest -> A -> B -> A with delayed reads and writes, same-user refresh,
// rejected login, provider outage, same-session reselection, team and term change.
// The real AuthProvider, DayProvider, facades, auth client, storage setters and the store bridge run
// against a synthetic backend. The facades keep their behaviour; these tests add assertions on the store.
// Existing characterization tests of the same behaviour are left untouched.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { refreshSession, signOut as clientSignOut, onAuthSessionChanged } from "../../../lib/auth/authClient";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { getStorageScope, setStorageScope } from "../../../lib/storage/storageScope";
import { setCurrentTeamId } from "../../../lib/storage/teamStorage";
import { setCurrentTermKey } from "../../../lib/storage/termStorage";
import { type Account, createAccountBackend, type DisplayLog, FacadeProbe, PASSWORD, type ProbeHandles } from "../../../test/accountHarness";
import { createStoreRecorder } from "../../../test/storeRecorder";
import { AuthProvider } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";

const A: Account = {
    id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "POOL-A-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "TEAM-A-PRIVATE",
};
const B: Account = {
    id: "user-b", email: "bob.b@example.invalid", first: "BobB", last: "PrivateB",
    sessionId: "00000000-0000-4000-8000-0000000000b2", location: "POOL-B-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c2", teamName: "TEAM-B-PRIVATE",
};

type Writes = { scopeAtWrite: string; key: string }[];

/** Map-backed sessionStorage that records every write with the storage scope active at that moment. */
function recordStorageWrites(): { writes: Writes; restore: () => void } {
    const values = new Map<string, string>();
    const writes: Writes = [];
    const original = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => {
                writes.push({ scopeAtWrite: getStorageScope(), key });
                values.set(key, value);
            },
            removeItem: (key: string) => void values.delete(key),
            clear: () => values.clear(),
        },
    });
    return { writes, restore: () => original && Object.defineProperty(window, "sessionStorage", original) };
}

function windowEventCounter(type: string) {
    let count = 0;
    const listener = () => void count++;
    window.addEventListener(type, listener);
    return { count: () => count, stop: () => window.removeEventListener(type, listener) };
}

let backend: ReturnType<typeof createAccountBackend>;
let recorder: ReturnType<typeof createStoreRecorder>;
let store: ReturnType<typeof createAppStore>;
let storage: ReturnType<typeof recordStorageWrites>;
let log: DisplayLog;
let handles: ProbeHandles;
let authNotifications: number;
let stopCounting: () => void;
let view: ReturnType<typeof render>;

const types = () => recorder.actions.map((a) => a.type);
const ofType = (t: string) => types().filter((x) => x === t).length;

async function mount(strict = true) {
    const tree = (
        <StoreProvider store={store}>
            <AuthProvider>
                <DayProvider>
                    <FacadeProbe log={log} handles={handles} />
                </DayProvider>
            </AuthProvider>
        </StoreProvider>
    );
    view = render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
    await waitFor(() => expect(handles.auth?.loading).toBe(false));
}

beforeEach(async () => {
    storage = recordStorageWrites();
    setStorageScope("guest");
    storage.writes.length = 0;
    backend = createAccountBackend([A, B]);
    recorder = createStoreRecorder({ markers: [A.id, B.id, A.email, B.email] });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    log = [];
    handles = {};
    authNotifications = 0;
    stopCounting = onAuthSessionChanged(() => void authNotifications++);
    window.sessionStorage.setItem("cob:user-a:currentSessionId", A.sessionId);
    window.sessionStorage.setItem("cob:user-b:currentSessionId", B.sessionId);
    storage.writes.length = 0;
});
afterEach(async () => {
    view?.unmount();
    stopCounting();
    await clientSignOut().catch(() => {});
    storage.restore();
    recorder.restoreConsole();
});

describe("guest -> A -> B -> A with delayed reads and writes", () => {
    it("never shows or stores A's data for B, writes only into the active scope, and counts generations exactly", async () => {
        const scopeEvents = windowEventCounter("cob:storage-scope-changed");
        const sessionEvents = windowEventCounter("cob:current-session-changed");
        const teamEvents = windowEventCounter("cob:current-team-changed");
        await mount();
        // guest
        expect(store.getState().auth).toMatchObject({ status: "guest", generation: 0 });
        expect(store.getState().selection.status).toBe("loaded");

        // Session and team requests must wait for A's account permissions.
        const firstProfile = backend.hold("GET /api/account");
        const aSession = backend.hold("GET /api/sessions/current/:id");
        const aTeams = backend.hold("GET /api/teams/current");
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(store.getState().selection.sessionId).toBe("00000000-0000-4000-8000-0000000000b1"));
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 1 });
        const sessionRead = `GET /api/sessions/current/${A.sessionId}`;
        expect(backend.fake.callsTo(sessionRead)).toHaveLength(0);
        expect(backend.fake.callsTo("GET /api/teams/current")).toHaveLength(0);
        await act(async () => firstProfile.release());
        await waitFor(() => expect(backend.fake.callsTo(sessionRead)).toHaveLength(1));
        await waitFor(() => expect(backend.fake.callsTo("GET /api/teams/current")).toHaveLength(1));

        // Hold a same-account refresh so all three delayed responses belong to A.
        const aProfile = backend.hold("GET /api/account");
        await act(async () => { await refreshSession(); });
        await waitFor(() => expect(backend.fake.callsTo("GET /api/account")).toHaveLength(2));

        // a write for A is also in flight when B arrives
        const aWrite = backend.hold("PUT /api/profile");
        let writePromise!: Promise<boolean>;
        await act(async () => {
            writePromise = handles.auth!.completeProfile("Alice", "Writer");
            await Promise.resolve();
        });
        await waitFor(() => expect(backend.fake.callsTo("PUT /api/profile")).toHaveLength(1));

        // switch to B while A's three reads and the write are outstanding
        const mark = recorder.snapshots.length;
        await act(async () => handles.auth!.signIn(B.email, PASSWORD));
        await waitFor(() => expect(log.some((l) => l.includes('"user":"user-b"') && l.includes("POOL-B-PRIVATE"))).toBe(true));
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 2 });
        expect(store.getState().selection).toMatchObject({ sessionId: "00000000-0000-4000-8000-0000000000b2", status: "loaded" });

        // A's late answers arrive now
        await act(async () => {
            aProfile.release();
            aSession.release();
            aTeams.release();
            aWrite.release();
            await writePromise;
            await new Promise((r) => setTimeout(r, 20));
        });

        // zero stale displays: no committed display for B (or after B) carries A's data
        const afterB = log.slice(log.findIndex((l) => l.includes('"user":"user-b"')));
        expect(afterB.length).toBeGreaterThan(0);
        for (const line of afterB) {
            expect(line).not.toMatch(/PrivateA|AliceA|POOL-A|TEAM-A|00000000-0000-4000-8000-0000000000c1|00000000-0000-4000-8000-0000000000b1/);
        }
        // zero stale store state: nothing of A in any snapshot since B signed in
        for (const snapshot of recorder.snapshots.slice(mark)) {
            expect(snapshot).not.toMatch(/00000000-0000-4000-8000-0000000000b1|00000000-0000-4000-8000-0000000000c1/);
        }
        // zero cross-scope writes
        const sinceB = storage.writes.filter((w) => w.key.startsWith("cob:"));
        for (const w of sinceB) {
            if (w.key === "cob:storageScope") continue;
            expect(w.key.startsWith(`cob:${w.scopeAtWrite}:`)).toBe(true);
        }
        const bWrites = storage.writes.slice(storage.writes.findIndex((w) => w.key === "cob:storageScope" && w.scopeAtWrite === "user-b"));
        expect(bWrites.filter((w) => w.key.startsWith("cob:user-a:"))).toEqual([]);
        // the server saw the write as A's, once
        expect(backend.writes).toEqual([{ key: "PUT /api/profile", user: "user-a", body: expect.objectContaining({ id: "user-a" }) }]);

        // B -> A
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(log.at(-1)).toContain("POOL-A-PRIVATE"));
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 3 });
        expect(store.getState().selection.sessionId).toBe("00000000-0000-4000-8000-0000000000b1");

        // sign out -> guest is the fourth real change
        await act(async () => handles.auth!.signOut());
        await waitFor(() => expect(store.getState().auth.status).toBe("guest"));
        expect(store.getState().auth.generation).toBe(4);

        // exactly one resolution and one identityChanged per real change; the API slice reset each time
        expect(ofType("auth/resolved")).toBe(1);
        expect(ofType("auth/identityChanged")).toBe(4);
        expect(ofType("api/resetApiState")).toBe(4);
        // zero duplicate emissions: every scope/session/team event reached the store exactly once
        expect(store.getState().selection.revisions.scope).toBe(scopeEvents.count() + 1);
        expect(store.getState().selection.revisions.session).toBe(sessionEvents.count());
        expect(store.getState().selection.revisions.team).toBe(teamEvents.count());
        expect(ofType("selection/scopeSelectionsLoaded")).toBe(scopeEvents.count() + 1);
        // the private data lived only in the facades: nothing of it reached actions, state or console
        expect(recorder.scan()).toEqual({});
        [scopeEvents, sessionEvents, teamEvents].forEach((c) => c.stop());
    });
});

describe("same-user refresh", () => {
    it("does not change generation, reset the API slice or clear selections or capability gating", async () => {
        await mount(false);
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(log.at(-1)).toContain("POOL-A-PRIVATE"));
        act(() => setCurrentTermKey("fall-2026"));
        const before = store.getState();
        const resetsBefore = ofType("api/resetApiState");
        const notificationsBefore = authNotifications;
        await act(async () => {
            await refreshSession();
        });
        await act(async () => {
            await refreshSession();
        });
        expect(authNotifications).toBe(notificationsBefore + 2);
        expect(store.getState().auth.generation).toBe(1);
        expect(store.getState().auth.status).toBe("authenticated");
        expect(ofType("auth/identityChanged")).toBe(1);
        expect(ofType("api/resetApiState")).toBe(resetsBefore);
        expect(store.getState().selection).toMatchObject({
            status: "loaded", sessionId: "00000000-0000-4000-8000-0000000000b1", termKey: "fall-2026", teamId: "00000000-0000-4000-8000-0000000000c1",
        });
        expect(store.getState().selection.revisions.scope).toBeGreaterThanOrEqual(before.selection.revisions.scope);
        expect(store.getState().dirty).toEqual(before.dirty);
    });
});

describe("rejected login and provider outage", () => {
    it("a rejected sign-in changes nothing in the store", async () => {
        await mount(false);
        const actionsBefore = recorder.actions.length;
        const stateBefore = store.getState();
        await act(async () => {
            await expect(handles.auth!.signIn(A.email, "wrong")).rejects.toThrow("Invalid login credentials");
        });
        expect(recorder.actions.length).toBe(actionsBefore);
        expect(store.getState()).toBe(stateBefore);
        expect(store.getState().auth).toMatchObject({ status: "guest", generation: 0 });
    });

    it("a provider outage at start resolves to guest without a generation or private data", async () => {
        backend.setServerUser(A);
        backend.setOutage(true);
        await mount(false);
        expect(store.getState().auth).toMatchObject({ status: "guest", generation: 0, capabilities: { instructor: false, supervisor: false } });
        expect(store.getState().selection.status).toBe("loaded");
        expect(store.getState().api.queries).toEqual({});
        expect(recorder.scan()).toEqual({});
    });

    it("a failed explicit session check (refreshSession, the bootstrap path) is treated by the client as sign-out: the store follows it once", async () => {
        await mount(false);
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(store.getState().auth.generation).toBe(1));
        backend.setOutage(true);
        await act(async () => {
            await refreshSession().catch(() => {});
        });
        // bootstrap path: refreshFromCookie signs out on any failure. The background path is pinned in store.exit.refresh.test.ts.
        expect(store.getState().auth.status).toBe("guest");
        expect(store.getState().auth.generation).toBe(2);
        backend.setOutage(false);
        expect(ofType("auth/identityChanged")).toBe(2);
    });
});

describe("selection channels", () => {
    it("same-session reselection counts as a new revision and keeps everything else", async () => {
        await mount(false);
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(store.getState().selection.sessionId).toBe("00000000-0000-4000-8000-0000000000b1"));
        const sessionEvents = windowEventCounter("cob:current-session-changed");
        const revision = store.getState().selection.revisions.session;
        act(() => setCurrentSessionId("00000000-0000-4000-8000-0000000000b1"));
        act(() => setCurrentSessionId("00000000-0000-4000-8000-0000000000b1"));
        expect(sessionEvents.count()).toBe(2);
        expect(store.getState().selection.sessionId).toBe("00000000-0000-4000-8000-0000000000b1");
        expect(store.getState().selection.revisions.session).toBe(revision + 2);
        expect(store.getState().auth.generation).toBe(1);
        expect(ofType("api/resetApiState")).toBe(1);
        sessionEvents.stop();
    });

    it("team and term changes are mirrored once each, without touching identity or the API slice", async () => {
        await mount(false);
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(store.getState().selection.teamId).toBe("00000000-0000-4000-8000-0000000000c1"));
        const resets = ofType("api/resetApiState");
        const before = store.getState().selection.revisions;
        act(() => setCurrentTeamId("00000000-0000-4000-8000-0000000000c4"));
        act(() => setCurrentTermKey("winter-2027"));
        await waitFor(() => expect(log.at(-1)).toContain("winter-2027"));
        const after = store.getState();
        expect(after.selection.termKey).toBe("winter-2027");
        expect(after.selection.revisions.term).toBe(before.term + 1);
        expect(after.selection.revisions.team).toBeGreaterThanOrEqual(before.team + 1);
        expect(after.auth.generation).toBe(1);
        expect(ofType("api/resetApiState")).toBe(resets);
    });

    it("a scope switch re-reads each account's own selection and leaves the other's stored data in place", async () => {
        await mount(false);
        window.sessionStorage.setItem("cob:user-b:currentTermKey", "spring-2027");
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(store.getState().selection.sessionId).toBe("00000000-0000-4000-8000-0000000000b1"));
        act(() => setCurrentTermKey("fall-2026"));
        await act(async () => handles.auth!.signIn(B.email, PASSWORD));
        await waitFor(() => expect(store.getState().selection.sessionId).toBe("00000000-0000-4000-8000-0000000000b2"));
        expect(store.getState().selection.termKey).toBe("spring-2027");
        expect(window.sessionStorage.getItem("cob:user-a:currentTermKey")).toBe("fall-2026");
    });
});
