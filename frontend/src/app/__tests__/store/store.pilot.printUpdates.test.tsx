// F4 pilot, flow level: the print-update metadata read with the real AuthProvider, facades, auth client,
// storage setters and store bridge against a synthetic backend. guest -> A -> B -> A with delayed pilot
// responses released after each switch, same-user refresh, provider outage, 401/403, privacy over the whole
// flow, zero storage writes from the store side.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePrintUpdatesModalLogic } from "../../../features/decksupervisor/Print/PrintUpdatesModal/PrintUpdatesModal.logic";
import { refreshSession, signOut as clientSignOut } from "../../../lib/auth/authClient";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, findMarkers, MARKERS } from "../../../test/storeRecorder";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import { useCurrentSession } from "../../hooks/useCurrentSession";

vi.mock("../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({ openAttendancePrintWindow: vi.fn() }));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: vi.fn() }));

const A: Account = {
    id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "POOL-A-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "TEAM-A-PRIVATE",
};
const B: Account = {
    id: "user-b", email: "bob.b@example.invalid", first: "BobB", last: "PrivateB",
    sessionId: "00000000-0000-4000-8000-0000000000b2", location: "POOL-B-PRIVATE", teamId: "00000000-0000-4000-8000-0000000000c2", teamName: "TEAM-B-PRIVATE",
};
const rowOf = (a: Account) => ({
    code: `${a.first}-CLASS`, roster_hash: `hash-${a.first}`, revision: `rev-${a.first}`, changed_at: "2026-10-08T12:00:00Z",
    // fields the projection must drop
    student_name: MARKERS.name, parent_email: MARKERS.email, note: MARKERS.freeText, owner: a.id,
});
const readPath = (a: Account) => `/api/sessions/${a.sessionId}/print-updates`;
const A_MARKERS = ["AliceA-CLASS", "hash-AliceA", "rev-AliceA"];
const B_MARKERS = ["BobB-CLASS", "hash-BobB", "rev-BobB"];

type Handles = { auth?: ReturnType<typeof useAuth>; logic?: ReturnType<typeof usePrintUpdatesModalLogic> };
let backend: ReturnType<typeof createAccountBackend>;
let recorder: ReturnType<typeof createStoreRecorder>;
let store: ReturnType<typeof createAppStore>;
let handles: Handles;
let log: string[];
let view: ReturnType<typeof render> | null;
let held: Record<string, ReturnType<typeof gate<void>>[]>;

/** The Print page's wiring: the facades' session id and guest flag drive the modal's hook. */
function PrintProbe() {
    const auth = useAuth();
    const { session } = useCurrentSession();
    const logic = usePrintUpdatesModalLogic({ sessionId: session?.id ?? null, sessionTitle: "Fall", isGuest: auth.isGuest, onClose: () => {} });
    handles.auth = auth;
    handles.logic = logic;
    const line = JSON.stringify({ user: auth.user?.id ?? null, session: session?.id ?? null, loading: logic.loading, rows: logic.updates.map((r) => `${r.code}|${r.roster_hash}|${r.revision}`), error: logic.error });
    React.useLayoutEffect(() => {
        log.push(line);
    }, [line]);
    return null;
}

/** Print-update reads answer for whoever the server considers signed in when the request ARRIVES; `hold` delays the answer. */
function routePrintUpdates(accounts: Account[]) {
    for (const owner of accounts) {
        backend.fake.route(`GET ${readPath(owner)}`, async () => {
            const user = backend.serverUser();
            const queue = held[owner.sessionId];
            const next = queue?.shift();
            if (next) await next.promise;
            if (!user) return textResponse("Unauthorized", 401);
            if (user.id !== owner.id) return textResponse("Forbidden", 403);
            return jsonResponse({ updates: [rowOf(owner)] });
        });
    }
}
const hold = (a: Account) => {
    const g = gate<void>();
    (held[a.sessionId] ??= []).push(g);
    return { release: () => g.release() };
};
const reads = () => backend.fake.calls.filter((c) => c.method === "GET" && c.path.endsWith("/print-updates")).map((c) => c.path);
const queryKeys = () => Object.keys(store.getState().api.queries);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)); });

async function mount(strict = true) {
    const tree = (
        <StoreProvider store={store}>
            <AuthProvider>
                <DayProvider>
                    <PrintProbe />
                </DayProvider>
            </AuthProvider>
        </StoreProvider>
    );
    view = render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
    await waitFor(() => expect(handles.auth?.loading).toBe(false));
}

beforeEach(() => {
    sessionStorage.clear();
    backend = createAccountBackend([A, B]);
    held = {};
    routePrintUpdates([A, B]);
    recorder = createStoreRecorder({ markers: [A.id, B.id, A.email, B.email] });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    handles = {};
    log = [];
    view = null;
    sessionStorage.setItem("cob:user-a:currentSessionId", A.sessionId);
    sessionStorage.setItem("cob:user-b:currentSessionId", B.sessionId);
});
afterEach(async () => {
    view?.unmount();
    await clientSignOut().catch(() => {});
    recorder.restoreConsole();
});

describe("guest -> A -> B -> A with a delayed pilot response after each switch", () => {
    it("shows and caches nothing of A for B or of B for A, makes the expected reads and keeps the store clean", async () => {
        await mount();
        // guest: no request, nothing shown, generation 0
        await settle();
        expect(reads()).toEqual([]);
        expect(store.getState().auth).toMatchObject({ status: "guest", generation: 0 });

        // guest -> A, A's answer held back
        const a1 = hold(A);
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(reads()).toEqual([readPath(A)]));
        expect(queryKeys()).toEqual([`printUpdateMetadata({"generation":1,"sessionId":"${A.sessionId}"})`]);
        const abortedSignal = backend.fake.fetchMock.mock.calls.find((c) => String(c[0]) === readPath(A))![1]!.signal!;
        expect(abortedSignal.aborted).toBe(false);

        // A -> B while A's answer is outstanding; B's answer is held as well
        const b1 = hold(B);
        const mark = log.length;
        await act(async () => handles.auth!.signIn(B.email, PASSWORD));
        await waitFor(() => expect(reads()).toEqual([readPath(A), readPath(B)]));
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 2 });
        expect(abortedSignal.aborted).toBe(true); // the identity change aborted A's read
        expect(queryKeys()).toEqual([`printUpdateMetadata({"generation":2,"sessionId":"${B.sessionId}"})`]);

        // A's late answer arrives after the switch: nothing of A is shown or cached
        await act(async () => { a1.release(); await new Promise((resolve) => setTimeout(resolve, 15)); });
        for (const line of log.slice(mark)) expect(A_MARKERS.some((m) => line.includes(m))).toBe(false);
        expect(handles.logic!.updates).toEqual([]);
        expect(JSON.stringify(store.getState().api)).not.toMatch(/hash-AliceA|AliceA-CLASS/);
        expect(queryKeys()).toEqual([`printUpdateMetadata({"generation":2,"sessionId":"${B.sessionId}"})`]);

        // B's answer arrives: B's rows (projected), nothing else
        await act(async () => { b1.release(); await new Promise((resolve) => setTimeout(resolve, 15)); });
        await waitFor(() => expect(handles.logic!.updates.map((r) => r.code)).toEqual(["BobB-CLASS"]));
        expect(Object.keys(handles.logic!.updates[0]).sort()).toEqual(["changed_at", "code", "revision", "roster_hash"]);
        expect(handles.logic!.selected).toEqual(["BobB-CLASS"]);

        // B -> A with a refresh of B outstanding: the explicit refresh is aborted by the switch
        const b2 = hold(B);
        let refreshed!: Promise<void>;
        await act(async () => {
            refreshed = handles.logic!.refresh();
            await Promise.resolve();
        });
        await waitFor(() => expect(reads()).toEqual([readPath(A), readPath(B), readPath(B)]));
        const mark2 = log.length;
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(handles.logic!.updates.map((r) => r.code)).toEqual(["AliceA-CLASS"]));
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 3 });
        await act(async () => { b2.release(); await refreshed; await new Promise((resolve) => setTimeout(resolve, 15)); });
        for (const line of log.slice(mark2)) expect(B_MARKERS.some((m) => line.includes(m))).toBe(false);
        expect(handles.logic!.updates.map((r) => r.code)).toEqual(["AliceA-CLASS"]);
        expect(handles.logic!.error).toBe("");
        expect(queryKeys()).toEqual([`printUpdateMetadata({"generation":3,"sessionId":"${A.sessionId}"})`]);
        expect(reads()).toEqual([readPath(A), readPath(B), readPath(B), readPath(A)]);

        // sign out: the gate closes, the cache is empty, no further read
        await act(async () => handles.auth!.signOut());
        await waitFor(() => expect(store.getState().auth.status).toBe("guest"));
        await settle();
        expect(queryKeys()).toEqual([]);
        expect(reads()).toHaveLength(4);
        expect(handles.logic!.updates).toEqual([]);

        // privacy over the whole flow (user ids, emails, fixed markers, row markers outside the allowed row data)
        expect(recorder.scan()).toEqual({});
        expect(JSON.stringify(recorder.actions)).not.toMatch(/Zelda|example\.invalid|kiwis|user-a|user-b/);
        expect(findMarkers(JSON.stringify(store.getState()), [A.id, B.id])).toEqual([]);
    });
});

describe("same-user token refresh", () => {
    it("neither refetches nor resets: same generation, same rows, same single read", async () => {
        await mount();
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(handles.logic!.updates.map((r) => r.code)).toEqual(["AliceA-CLASS"]));
        const generation = store.getState().auth.generation;
        const keys = queryKeys();
        const resets = recorder.actions.filter((a) => a.type === "api/resetApiState").length;
        await act(async () => { await refreshSession(); });
        await act(async () => { await refreshSession(); });
        await settle();
        expect(store.getState().auth.generation).toBe(generation);
        expect(queryKeys()).toEqual(keys);
        expect(recorder.actions.filter((a) => a.type === "api/resetApiState").length).toBe(resets);
        expect(reads()).toEqual([readPath(A)]);
        expect(handles.logic!.updates.map((r) => r.code)).toEqual(["AliceA-CLASS"]);
        expect(handles.logic!.loading).toBe(false);
    });
});

describe("provider outage, 401 and 403 on the read", () => {
    it("an outage answer: the user sees the provider's text as before; the store sees a code only", async () => {
        backend.fake.route(`GET ${readPath(A)}`, () => textResponse(`provider unavailable ${MARKERS.name} ${MARKERS.token} ${MARKERS.freeText}`, 503));
        await mount();
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(handles.logic!.error).toContain("provider unavailable"));
        expect(findMarkers(handles.logic!.error).length).toBeGreaterThan(0); // the text reached the view
        expect(handles.logic!.loading).toBe(false);
        expect(Object.values(store.getState().api.queries)[0]).toMatchObject({ status: "rejected", error: { code: "request_failed" } });
        expect(recorder.scan()).toEqual({});
        expect(recorder.consoleLines.filter((line) => findMarkers(line).length > 0)).toEqual([]);
    });

    it("401 (the server no longer knows the cookie) and 403 (not the owner) show their texts and cache the same fixed code", async () => {
        await mount();
        await act(async () => handles.auth!.signIn(A.email, PASSWORD));
        await waitFor(() => expect(handles.logic!.updates.map((r) => r.code)).toEqual(["AliceA-CLASS"]));
        // 403: the server now treats the requester as B for A's session
        backend.fake.route(`GET ${readPath(A)}`, () => textResponse("Forbidden", 403));
        const failures: string[] = [];
        await act(async () => { await handles.logic!.refresh().catch((cause: unknown) => void failures.push(String(cause))); });
        expect(Object.values(store.getState().api.queries)[0]).toMatchObject({ error: { code: "request_failed" } });
        backend.fake.route(`GET ${readPath(A)}`, () => textResponse("Unauthorized", 401));
        await act(async () => { await handles.logic!.refresh().catch((cause: unknown) => void failures.push(String(cause))); });
        expect(failures).toEqual(["Error: Forbidden", "Error: Unauthorized"]);
        expect(JSON.stringify(Object.values(store.getState().api.queries)[0]?.error)).toBe('{"code":"request_failed"}');
        expect(handles.logic!.updates.map((r) => r.code)).toEqual(["AliceA-CLASS"]); // a failed refresh keeps what was shown
        expect(recorder.scan()).toEqual({});
    });
});

describe("storage", () => {
    it("the print-update read and the store write nothing to storage", async () => {
        const writes: string[] = [];
        const original = window.sessionStorage;
        const real = Object.getOwnPropertyDescriptor(window, "sessionStorage")!;
        const counting = {
            getItem: (key: string) => original.getItem(key),
            setItem: (key: string, value: string) => { writes.push(key); original.setItem(key, value); },
            removeItem: (key: string) => original.removeItem(key),
        };
        await mount();
        Object.defineProperty(window, "sessionStorage", { configurable: true, value: counting });
        try {
            await act(async () => handles.auth!.signIn(A.email, PASSWORD));
            await waitFor(() => expect(handles.logic!.updates.map((r) => r.code)).toEqual(["AliceA-CLASS"]));
            await act(async () => { await handles.logic!.refresh(); });
        } finally {
            Object.defineProperty(window, "sessionStorage", real);
        }
        // only the existing code's own writes (the storage scope marker); never a print-update key
        expect(writes.filter((key) => key.includes("print-update") || key.includes("api"))).toEqual([]);
    });
});
