// F4 pilot, hook level: the print-update metadata read through RTK Query. Key (generation + session), gate
// (identity and selection ready, signed in, session `selected`), late answers, fixed error codes, projection,
// request counts, StrictMode, unmount, storage writes. Ids are UUIDs so the endpoint path is taken.
import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "../../../../app/store";
import { printUpdateFailureText, projectPrintUpdates, retainPrintUpdateFailureText } from "../../../../state/api/rosters/printUpdates";
import { fetchRosterPrintUpdates } from "../../../../lib/serverApi";
import { loadUploadedPrintRosters, trackUploadedRosters } from "../../../../lib/api/rosters/rosterPrintUpdates";
import { authResolved, identityChanged } from "../../../../state/actions";
import { scopeSelectionsLoaded, sessionSelected } from "../../../../state/slices/selectionSlice";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../../test/fakeBackend";
import { createStoreRecorder, MARKERS } from "../../../../test/storeRecorder";
import { usePrintUpdatesModalLogic } from "./PrintUpdatesModal.logic";

vi.mock("../../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({ openAttendancePrintWindow: vi.fn() }));
vi.mock("../../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: vi.fn() }));

const SA = "00000000-0000-4000-8000-0000000000a1";
const SB = "00000000-0000-4000-8000-0000000000a2";
const rowA = { code: "A-1", roster_hash: "hash-a", revision: "rev-a", changed_at: "2026-10-08T12:00:00Z" };
const rowB = { code: "B-1", roster_hash: "hash-b", revision: "rev-b", changed_at: "2026-10-09T12:00:00Z" };
const path = (id: string) => `/api/sessions/${id}/print-updates`;
// What the server must not be able to put into the store, even if it sends it.
const noisy = (row: typeof rowA) => ({ ...row, student_name: MARKERS.name, email: MARKERS.email, note: MARKERS.freeText });

let backend: ReturnType<typeof installFakeBackend>;
let store: ReturnType<typeof createAppStore>;
let recorder: ReturnType<typeof createStoreRecorder>;

const selections = (sessionId: string) => ({ sessionId, teamId: "", termKey: "", day: "" });
const signIn = (sessionId = SA) => {
    store.dispatch(authResolved("authenticated"));
    store.dispatch(scopeSelectionsLoaded(selections(sessionId)));
};
type Props = Parameters<typeof usePrintUpdatesModalLogic>[0];
const base: Props = { sessionId: SA, sessionTitle: "Fall", isGuest: false, onClose: () => {} };
const render = (initial: Partial<Props> = {}, strict = false) => {
    const wrapper = ({ children }: { children: React.ReactNode }) => {
        const inner = <Provider store={store}>{children}</Provider>;
        return strict ? <React.StrictMode>{inner}</React.StrictMode> : inner;
    };
    return renderHook((props: Props) => usePrintUpdatesModalLogic(props), { wrapper, initialProps: { ...base, ...initial } });
};
const reads = () => backend.calls.filter((call) => call.method === "GET").map((call) => call.path);
const queries = () => store.getState().api.queries as Record<string, { status: string; data?: unknown; error?: unknown } | undefined>;
const keyOf = (generation: number, sessionId: string) => `printUpdateMetadata({"generation":${generation},"sessionId":"${sessionId}"})`;

beforeEach(() => {
    sessionStorage.clear();
    setStorageScope("print-updates");
    backend = installFakeBackend();
    recorder = createStoreRecorder();
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    signIn(SA);
    backend.route(`GET ${path(SA)}`, () => jsonResponse({ updates: [noisy(rowA)] }));
    backend.route(`GET ${path(SB)}`, () => jsonResponse({ updates: [noisy(rowB)] }));
});
afterEach(() => {
    recorder.restoreConsole();
    vi.restoreAllMocks();
});

describe("projection", () => {
    it("copies exactly the four reviewed fields and refuses anything that does not have the shape", () => {
        expect(projectPrintUpdates({ updates: [noisy(rowA)] })).toEqual([rowA]);
        expect(Object.keys(projectPrintUpdates({ updates: [noisy(rowA)] })![0]).sort()).toEqual(["changed_at", "code", "revision", "roster_hash"]);
        expect(projectPrintUpdates({ updates: [] })).toEqual([]);
        for (const bad of [null, undefined, "x", {}, { updates: "x" }, { updates: [null] }, { updates: [{ ...rowA, code: 7 }] }, { updates: [{ code: "A" }] }, { updates: [{ ...rowA, revision: "x".repeat(257) }] }]) {
            expect(projectPrintUpdates(bad)).toBeNull();
        }
    });

    it("the cache holds the projection only: no name, email or note of the response, no response object", async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        expect(queries()[keyOf(0, SA)]).toMatchObject({ status: "fulfilled", data: [rowA] });
        expect(JSON.stringify(queries())).not.toMatch(/Zelda|example\.invalid|kiwis/);
        expect(recorder.scan()).toEqual({});
    });

    it("a response without the shape is a fixed 'invalid_response' code and shows the default text", async () => {
        backend.route(`GET ${path(SA)}`, () => jsonResponse({ updates: "Zelda Quillfeather" }));
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(queries()[keyOf(0, SA)]).toMatchObject({ status: "rejected", error: { code: "invalid_response" } });
        expect(result.current.error).toBe("Unable to load print updates.");
        expect(recorder.scan()).toEqual({});
    });
});

describe("the key is generation + session, and only that", () => {
    it("the cache key and tag hold the generation and the session id", async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(Object.keys(queries())).toEqual([keyOf(0, SA)]);
        expect(Object.keys(store.getState().api.provided.tags ?? {})).toEqual(["PrintUpdateMetadata"]);
        expect(store.getState().api.provided.tags!.PrintUpdateMetadata).toHaveProperty(`0:${SA}`);
    });

    it("same-session reselection changes neither key nor requests, and the screen keeps its rows", async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        act(() => { store.dispatch(sessionSelected(SA)); });
        act(() => { store.dispatch(sessionSelected(SA)); });
        expect(Object.keys(queries())).toEqual([keyOf(0, SA)]);
        expect(reads()).toEqual([path(SA)]);
        expect(result.current.updates).toEqual([rowA]);
        expect(result.current.loading).toBe(false);
    });

    it("a different session makes a different key and one more read; the old key keeps only its own data", async () => {
        const { result, rerender } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        act(() => { store.dispatch(sessionSelected(SB)); });
        rerender({ ...base, sessionId: SB });
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        expect(reads()).toEqual([path(SA), path(SB)]);
        expect(queries()[keyOf(0, SA)]).toMatchObject({ data: [rowA] });
        expect(queries()[keyOf(0, SB)]).toMatchObject({ data: [rowB] });
    });

    it("an identity change makes a new generation key, empties the cache and clears the rows before the new answer", async () => {
        const { result, rerender } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [noisy(rowB)] });
        });
        act(() => { store.dispatch(identityChanged("guest")); });
        rerender({ ...base, isGuest: true });
        act(() => {
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded(selections(SA)));
        });
        rerender({ ...base });
        expect(result.current.updates).toEqual([]); // nothing of the first identity while the second one loads
        expect(result.current.loading).toBe(true);
        expect(Object.keys(queries())).toEqual([keyOf(2, SA)]);
        hold.release();
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        expect(Object.keys(queries())).toEqual([keyOf(2, SA)]);
    });
});

describe("the gate", () => {
    it.each([
        ["identity unresolved", () => { /* nothing dispatched */ }],
        ["signed in but the scope's selections not read", () => { store.dispatch(authResolved("authenticated")); }],
        ["selections loaded but identity unresolved (a reload: stored scope is not proof of login)", () => { store.dispatch(scopeSelectionsLoaded(selections(SA))); }],
        ["a guest", () => { store.dispatch(authResolved("guest")); store.dispatch(scopeSelectionsLoaded(selections(SA))); }],
    ])("%s: no request, still 'loading'", async (_name, arrange) => {
        store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        arrange();
        const { result } = render();
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(reads()).toEqual([]);
        expect(result.current.loading).toBe(true);
        expect(result.current.updates).toEqual([]);
        // and it starts the moment the gate opens
        act(() => {
            store.dispatch(authResolved("authenticated"));
        });
        act(() => {
            store.dispatch(scopeSelectionsLoaded(selections(SA)));
        });
        if (_name !== "a guest" && _name !== "identity unresolved") await waitFor(() => expect(result.current.updates).toEqual([rowA]));
    });

    it("the prop and the store must name the same session", async () => {
        const { result } = render({ sessionId: SB });
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(reads()).toEqual([]);
        expect(result.current.loading).toBe(true);
    });

    it("a guest prop never reads, even with a signed-in store", async () => {
        const { result } = render({ isGuest: true });
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(reads()).toEqual([]);
        expect(result.current.loading).toBe(false);
    });
});

describe("late answers", () => {
    it("after a SESSION change: the first session's answer is cached as a fixed 'stale' code under its own key and never shown", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [noisy(rowA)] });
        });
        const { result, rerender } = render();
        act(() => { store.dispatch(sessionSelected(SB)); });
        rerender({ ...base, sessionId: SB });
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        await act(async () => { hold.release(); await new Promise((resolve) => setTimeout(resolve, 10)); });
        expect(result.current.updates).toEqual([rowB]);
        expect(queries()[keyOf(0, SA)]).toMatchObject({ status: "rejected", error: { code: "stale" } });
        expect(queries()[keyOf(0, SA)]?.data).toBeUndefined();
        expect(queries()[keyOf(0, SB)]).toMatchObject({ data: [rowB] });
        expect(recorder.scan()).toEqual({});
    });

    it("after an IDENTITY change: the read is aborted, and its late answer is neither shown nor cached anywhere", async () => {
        const hold = gate<void>();
        const signals: AbortSignal[] = [];
        backend.fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
            if (String(input) === path(SA)) {
                signals.push(init!.signal!);
                await hold.promise;
                return jsonResponse({ updates: [noisy(rowA)] });
            }
            return textResponse("not found", 404);
        });
        const { result, rerender } = render();
        await waitFor(() => expect(signals).toHaveLength(1));
        act(() => { store.dispatch(identityChanged("authenticated")); store.dispatch(scopeSelectionsLoaded(selections(SB))); });
        rerender({ ...base, sessionId: SB });
        expect(signals[0].aborted).toBe(true);
        await act(async () => { hold.release(); await new Promise((resolve) => setTimeout(resolve, 10)); });
        expect(result.current.updates).toEqual([]);
        expect(JSON.stringify(queries())).not.toContain("hash-a");
        expect(Object.keys(queries()).filter((key) => key.includes(SA))).toEqual([]);
        expect(recorder.scan()).toEqual({});
    });

    it("a late FAILURE of an earlier key never shows an error", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return textResponse(`failed for ${MARKERS.name}`, 500);
        });
        const { result, rerender } = render();
        act(() => { store.dispatch(sessionSelected(SB)); });
        rerender({ ...base, sessionId: SB });
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        await act(async () => { hold.release(); await new Promise((resolve) => setTimeout(resolve, 10)); });
        expect(result.current.error).toBe("");
        expect(recorder.scan()).toEqual({});
    });
});

describe("errors", () => {
    it.each([[401, "Unauthorized"], [403, "Forbidden"], [503, `provider unavailable ${MARKERS.name} ${MARKERS.token}`]])(
        "HTTP %i: the user sees the response text as before, the store gets the code 'request_failed' only",
        async (status, text) => {
            backend.route(`GET ${path(SA)}`, () => textResponse(text, status));
            const { result } = render();
            await waitFor(() => expect(result.current.loading).toBe(false));
            expect(result.current.error).toBe(text);
            expect(queries()[keyOf(0, SA)]).toMatchObject({ status: "rejected", error: { code: "request_failed" } });
            expect(JSON.stringify(queries()[keyOf(0, SA)]?.error)).toBe('{"code":"request_failed"}');
            expect(recorder.scan()).toEqual({});
            expect(recorder.consoleLines).toEqual([]);
        },
    );

    it("a network failure and a non-Error failure keep their texts; the code is the same", async () => {
        backend.fetchMock.mockImplementation(async () => { throw new TypeError(`Failed to fetch ${MARKERS.email}`); });
        const offline = render();
        await waitFor(() => expect(offline.result.current.loading).toBe(false));
        expect(offline.result.current.error).toBe(`Failed to fetch ${MARKERS.email}`);
        backend.fetchMock.mockImplementation(async () => { throw "offline"; });
        store.dispatch(identityChanged("authenticated"));
        store.dispatch(scopeSelectionsLoaded(selections(SA)));
        const other = render();
        await waitFor(() => expect(other.result.current.loading).toBe(false));
        expect(other.result.current.error).toBe("Unable to load print updates.");
        expect(recorder.scan()).toEqual({}); // the marker text exists only in the view, never in actions, state or cache keys
    });

    it("the failure text lives outside the store and is forgotten when the view unmounts", async () => {
        backend.route(`GET ${path(SA)}`, () => textResponse("Queue unavailable", 503));
        const { result, unmount } = render();
        await waitFor(() => expect(result.current.error).toBe("Queue unavailable"));
        const { printUpdateFailureText } = await import("../../../../state/api/rosters/printUpdates");
        expect(printUpdateFailureText({ generation: 0, sessionId: SA })).toBe("Queue unavailable");
        unmount();
        expect(printUpdateFailureText({ generation: 0, sessionId: SA })).toBeUndefined();
    });

    it("a failing explicit refresh rejects with the text, leaves rows and selection, and the store keeps the code only", async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        backend.route(`GET ${path(SA)}`, () => textResponse(`Queue unavailable ${MARKERS.name}`, 503));
        let failure: unknown;
        await act(async () => { await result.current.refresh().catch((cause: unknown) => { failure = cause; }); });
        expect(String(failure)).toBe(`Error: Queue unavailable ${MARKERS.name}`);
        expect(result.current.updates).toEqual([rowA]);
        expect(result.current.selected).toEqual(["A-1"]);
        expect(recorder.scan()).toEqual({});
    });
});

describe("request counts (compared with the original hook, see PrintUpdates.query.characterization.test.tsx)", () => {
    it("StrictMode double mount: one read (original: two)", async () => {
        const { result } = render({}, true);
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        expect(reads()).toEqual([path(SA)]);
    });

    it("two views of the same key at once share one read", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [rowA] });
        });
        const first = render();
        const second = render();
        hold.release();
        await waitFor(() => expect(second.result.current.updates).toEqual([rowA]));
        await waitFor(() => expect(first.result.current.updates).toEqual([rowA]));
        expect(reads()).toEqual([path(SA)]);
    });

    it("opening again asks again and never shows the earlier open's cached rows first", async () => {
        const first = render();
        await waitFor(() => expect(first.result.current.updates).toEqual([rowA]));
        first.unmount();
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [{ ...rowA, revision: "rev-a2" }] });
        });
        const second = render();
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
        expect(second.result.current.loading).toBe(true);
        expect(second.result.current.updates).toEqual([]);
        hold.release();
        await waitFor(() => expect(second.result.current.updates[0]?.revision).toBe("rev-a2"));
        expect(reads()).toEqual([path(SA), path(SA)]);
    });

    it("re-renders with the same key make no further read", async () => {
        const { result, rerender } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        for (let i = 0; i < 3; i++) rerender({ ...base, sessionTitle: `Title ${i}`, onClose: () => {} });
        expect(reads()).toEqual([path(SA)]);
    });

    it("unmount while the read is pending: one read, no warning, nothing shown, only the projection cached", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [noisy(rowA)] });
        });
        const { result, unmount } = render();
        expect(result.current.loading).toBe(true);
        unmount();
        await act(async () => { hold.release(); await new Promise((resolve) => setTimeout(resolve, 10)); });
        expect(reads()).toEqual([path(SA)]);
        expect(error).not.toHaveBeenCalled();
        expect(JSON.stringify(queries())).not.toMatch(/Zelda|example\.invalid|kiwis/);
        expect(recorder.scan()).toEqual({});
    });
});

describe("the write side stays on the existing service; the queue is refreshed once", () => {
    it("dismiss: GET, POST {code, revision}, one refresh GET; the rows leave, the message is unchanged", async () => {
        backend.route(`POST ${path(SA)}/resolve`, () => jsonResponse({ removed: ["A-1"] }));
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        backend.route(`GET ${path(SA)}`, () => jsonResponse({ updates: [] }));
        await act(async () => { await result.current.dismiss([rowA]); });
        expect(backend.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
            `GET ${path(SA)}`, `POST ${path(SA)}/resolve`, `GET ${path(SA)}`,
        ]);
        expect(backend.calls[1].body).toEqual({ updates: [{ code: "A-1", revision: "rev-a" }] });
        expect(result.current.message).toBe("1 class dismissed.");
        expect(result.current.updates).toEqual([]);
    });

    it("a newer revision that arrived meanwhile is kept, and a refresh failure after the resolve says so", async () => {
        backend.route(`POST ${path(SA)}/resolve`, () => jsonResponse({ removed: [] }));
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        backend.route(`GET ${path(SA)}`, () => jsonResponse({ updates: [{ ...rowA, revision: "rev-a2" }] }));
        await act(async () => { await result.current.dismiss([rowA]); });
        expect(result.current.message).toBe("Some classes changed again during this action and remain queued.");
        expect(result.current.updates[0].revision).toBe("rev-a2");
        backend.route(`POST ${path(SA)}/resolve`, () => jsonResponse({ removed: ["A-1"] }));
        backend.route(`GET ${path(SA)}`, () => textResponse("down", 500));
        await act(async () => { await result.current.dismiss([result.current.updates[0]]); });
        expect(result.current.error).toBe("The selected updates were resolved, but the queue could not be refreshed. Use Refresh to check for newer changes.");
        expect(result.current.updates).toEqual([]);
    });

    it("resolve answered after the scope changed mid-request does not bring the old rows back", async () => {
        const hold = gate<void>();
        backend.route(`POST ${path(SA)}/resolve`, async () => {
            await hold.promise;
            return jsonResponse({ removed: ["A-1"] });
        });
        const { result, rerender } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        let pending!: Promise<void>;
        act(() => { pending = result.current.dismiss([rowA]); });
        act(() => { store.dispatch(identityChanged("authenticated")); store.dispatch(scopeSelectionsLoaded(selections(SB))); });
        rerender({ ...base, sessionId: SB });
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        hold.release();
        await act(async () => { await pending; });
        expect(result.current.updates.map((row) => row.code)).not.toContain("A-1");
    });
});

describe("the store side writes nothing to storage", () => {
    it("open, refresh and re-key leave the storage untouched", async () => {
        const writes: string[] = [];
        const original = window.sessionStorage;
        const real = Object.getOwnPropertyDescriptor(window, "sessionStorage")!;
        Object.defineProperty(window, "sessionStorage", {
            configurable: true,
            value: {
                getItem: (key: string) => original.getItem(key),
                setItem: (key: string) => void writes.push(`set ${key}`),
                removeItem: (key: string) => void writes.push(`remove ${key}`),
            },
        });
        try {
            const { result, rerender } = render();
            await waitFor(() => expect(result.current.updates).toEqual([rowA]));
            await act(async () => { await result.current.refresh(); });
            act(() => { store.dispatch(sessionSelected(SB)); });
            rerender({ ...base, sessionId: SB });
            await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        } finally {
            Object.defineProperty(window, "sessionStorage", real);
        }
        expect(writes).toEqual([]);
    });
});

describe("the request itself (production path, UUID session id)", () => {
    const initOf = (path_: string) => backend.fetchMock.mock.calls.find((call) => String(call[0]) === path_)![1] as RequestInit & Record<string, unknown>;

    it("through the endpoint: GET, the exact URL, cookies, the JSON content type, no body and no other init key but the abort signal", async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        expect(String(backend.fetchMock.mock.calls[0][0])).toBe(`/api/sessions/${SA}/print-updates`);
        const init = initOf(path(SA));
        expect(Object.keys(init).sort()).toEqual(["body", "credentials", "headers", "signal"]);
        expect(init.method).toBeUndefined(); // fetch's default: GET
        expect(init.body).toBeUndefined();
        expect(init.credentials).toBe("include");
        expect(init.headers).toEqual({ "Content-Type": "application/json" });
        expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it("the service without a signal sends exactly what it always sent (no signal key)", async () => {
        await fetchRosterPrintUpdates(SA);
        const init = initOf(path(SA));
        expect(Object.keys(init).sort()).toEqual(["body", "credentials", "headers"]);
        expect(init.method).toBeUndefined();
        expect(init.body).toBeUndefined();
        expect(init.credentials).toBe("include");
        expect(init.headers).toEqual({ "Content-Type": "application/json" });
    });
});

describe("local roster snapshots on arrival (UUID session id)", () => {
    it("a stored snapshot is loaded with the rows, and only a matching hash enables printing", async () => {
        backend.route(`POST ${path(SA)}`.replace("print-updates", "roster-hashes"), () => jsonResponse({
            classes: [{ code: "A-1", roster_hash: "hash-a", class_details: { code: "A-1", day: "Mo", serviceName: "Splash 1", time: "09:00", location: "Pool", schedule: "8 weeks", instructor: "Alex" } }],
        }));
        await trackUploadedRosters(SA, [{ code: "A-1", day: "Mo", serviceName: "Splash 1", time: "09:00", location: "Pool", schedule: "8 weeks", instructor: "Alex", students: [{ name: "Avery", phone: "", level: "Splash 1", instructor: "Alex" }] }]);
        expect(loadUploadedPrintRosters(SA)["A-1"].hash).toBe("hash-a");
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        expect(result.current.snapshots["A-1"].hash).toBe("hash-a");
        expect(result.current.ready(rowA)).toBe(true);
        expect(result.current.ready({ ...rowA, roster_hash: "other" })).toBe(false);
    });

    it("without a stored snapshot nothing is ready", async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        expect(result.current.snapshots).toEqual({});
        expect(result.current.ready(rowA)).toBe(false);
    });
});

describe("the prop and the store name the session", () => {
    it("compared case-insensitively: an upper-case stored id still reads once and shows the rows", async () => {
        const upper = SA.toUpperCase();
        backend.route(`GET ${path(upper)}`, () => jsonResponse({ updates: [rowA] }));
        store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        signIn(upper);
        const { result } = render({ sessionId: SA });
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        expect(reads()).toEqual([path(upper)]);
    });

    it.each([
        ["no session selected in the store", ""],
        ["a session the store cannot represent", "session-a"],
    ])("%s: the view does not wait forever, the original read serves it (one read, rows shown, nothing cached)", async (_name, stored) => {
        backend.route(`GET ${path(SA)}`, () => jsonResponse({ updates: [rowA] })); // the original read does not project
        store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        signIn(stored);
        const { result } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        expect(result.current.loading).toBe(false);
        expect(reads()).toEqual([path(SA)]);
        expect(queries()).toEqual({});
    });

    it("a store that names a different session waits (a facade catching up), and reads nothing for the wrong one", async () => {
        const { result } = render({ sessionId: SB });
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(reads()).toEqual([]);
        expect(result.current.loading).toBe(true);
    });
});

describe("failure text lifetime", () => {
    it("a late failure after the view unmounted leaves nothing behind", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return textResponse("secret-late-text", 500);
        });
        const { unmount } = render();
        await waitFor(() => expect(reads()).toEqual([path(SA)]));
        unmount();
        await act(async () => { hold.release(); await new Promise((resolve) => setTimeout(resolve, 15)); });
        expect(printUpdateFailureText({ generation: 0, sessionId: SA })).toBeUndefined();
    });

    it("a late failure after the session changed in the same generation leaves nothing behind", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return textResponse("secret-late-text", 500);
        });
        const { result, rerender } = render();
        await waitFor(() => expect(reads()).toEqual([path(SA)]));
        act(() => { store.dispatch(sessionSelected(SB)); });
        rerender({ ...base, sessionId: SB });
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        await act(async () => { hold.release(); await new Promise((resolve) => setTimeout(resolve, 15)); });
        expect(printUpdateFailureText({ generation: 0, sessionId: SA })).toBeUndefined();
    });

    it("an identity change drops every remembered text at once, without a later read", async () => {
        backend.route(`GET ${path(SA)}`, () => textResponse("Queue unavailable", 503));
        const { result } = render();
        await waitFor(() => expect(result.current.error).toBe("Queue unavailable"));
        expect(printUpdateFailureText({ generation: 0, sessionId: SA })).toBe("Queue unavailable");
        // another view of the key is still mounted (so reference counting alone would keep the text)
        const stillMounted = retainPrintUpdateFailureText({ generation: 0, sessionId: SA });
        act(() => { store.dispatch(identityChanged("guest")); });
        expect(printUpdateFailureText({ generation: 0, sessionId: SA })).toBeUndefined();
        stillMounted();
    });

    it("two views of one key: the first to unmount does not delete the text the other still needs", async () => {
        backend.route(`GET ${path(SA)}`, () => textResponse("Queue unavailable", 503));
        const first = render();
        const second = render();
        await waitFor(() => expect(first.result.current.error).toBe("Queue unavailable"));
        await waitFor(() => expect(second.result.current.error).toBe("Queue unavailable"));
        first.unmount();
        expect(printUpdateFailureText({ generation: 0, sessionId: SA })).toBe("Queue unavailable");
        second.unmount();
        expect(printUpdateFailureText({ generation: 0, sessionId: SA })).toBeUndefined();
    });

    it("an explicit refresh during an in-flight read joins it (no second GET)", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(SA)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [rowA] });
        });
        const { result } = render();
        await waitFor(() => expect(reads()).toEqual([path(SA)]));
        let refreshed!: Promise<void>;
        act(() => { refreshed = result.current.refresh(); });
        hold.release();
        await act(async () => { await refreshed; });
        expect(reads()).toEqual([path(SA)]);
    });

    it("refresh after sign-out is a silent no-op", async () => {
        const { result, rerender } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        act(() => { store.dispatch(identityChanged("guest")); });
        rerender({ ...base, isGuest: true });
        await act(async () => { await result.current.refresh(); });
        expect(reads()).toEqual([path(SA)]);
        expect(result.current.updates).toEqual([]);
    });
});
