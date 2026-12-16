// F4 characterization: pins how the print-update metadata READ behaves (requests, timing, screen state) for
// loading, empty, error, 401, 403, a session change, sign-out and unmount with a read pending. These tests were
// written against the hook BEFORE the read moved to RTK Query and must hold on both sides, except where a test
// says "F4 changes this" (those were flipped in the migration commit and named in docs/swimming-rebuild/frontend/f4-pilot.md).
// The wrapper supplies a ready store for the migrated hook; the original hook ignores it.
import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "../../../../app/store";
import { authResolved, identityChanged } from "../../../../state/actions";
import { scopeSelectionsLoaded, sessionSelected } from "../../../../state/slices/selectionSlice";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../../test/fakeBackend";
import { usePrintUpdatesModalLogic } from "./PrintUpdatesModal.logic";

vi.mock("../../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({ openAttendancePrintWindow: vi.fn() }));
vi.mock("../../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: vi.fn() }));

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const rowA = { code: "A-1", roster_hash: "hash-a", revision: "rev-a", changed_at: "2026-10-08T12:00:00Z" };
const rowB = { code: "B-1", roster_hash: "hash-b", revision: "rev-b", changed_at: "2026-10-09T12:00:00Z" };
const path = (id: string) => `/api/sessions/${id}/print-updates`;

let backend: ReturnType<typeof installFakeBackend>;
let store: ReturnType<typeof createAppStore>;

const selections = (sessionId: string) => ({ sessionId, teamId: "", termKey: "", day: "" });
const signedIn = (sessionId: string) => {
    store.dispatch(authResolved("authenticated"));
    store.dispatch(scopeSelectionsLoaded(selections(sessionId)));
};

type Props = Parameters<typeof usePrintUpdatesModalLogic>[0];
const render = (initial: Partial<Props> = {}, strict = false) => {
    const wrapper = ({ children }: { children: React.ReactNode }) => {
        const inner = <Provider store={store}>{children}</Provider>;
        return strict ? <React.StrictMode>{inner}</React.StrictMode> : inner;
    };
    return renderHook(
        (props: Props) => usePrintUpdatesModalLogic(props),
        { wrapper, initialProps: { sessionId: A, sessionTitle: "Fall", isGuest: false, onClose: vi.fn(), ...initial } as Props },
    );
};
const reads = () => backend.calls.filter((call) => call.method === "GET").map((call) => call.path);

beforeEach(() => {
    sessionStorage.clear();
    setStorageScope("print-updates");
    backend = installFakeBackend();
    store = createAppStore();
    signedIn(A);
    backend.route(`GET ${path(A)}`, () => jsonResponse({ updates: [rowA] }));
    backend.route(`GET ${path(B)}`, () => jsonResponse({ updates: [rowB] }));
});
afterEach(() => {
    vi.restoreAllMocks();
});

describe("opening the modal", () => {
    it("shows loading first, then the rows with every row selected, after exactly one read", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(A)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [rowA] });
        });
        const { result } = render();
        expect(result.current.loading).toBe(true);
        expect(result.current.updates).toEqual([]);
        hold.release();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.updates).toEqual([rowA]);
        expect(result.current.selected).toEqual(["A-1"]);
        expect(result.current.error).toBe("");
        expect(reads()).toEqual([path(A)]);
    });

    it("an empty queue is not an error", async () => {
        backend.route(`GET ${path(A)}`, () => jsonResponse({ updates: [] }));
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.updates).toEqual([]);
        expect(result.current.error).toBe("");
    });

    it("a re-render with the same session, a new callback or a new title makes no further read", async () => {
        const { result, rerender } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        rerender({ sessionId: A, sessionTitle: "Winter", isGuest: false, onClose: vi.fn() });
        rerender({ sessionId: A, sessionTitle: "Winter", isGuest: false, onClose: vi.fn() });
        expect(reads()).toEqual([path(A)]);
    });

    it("StrictMode: the mount-cleanup-mount makes ONE read (F4: simultaneous identical reads are deduplicated; the original hook made two) and shows its answer", async () => {
        const { result } = render({}, true);
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(reads().length).toBe(STRICT_MODE_READS);
        expect(result.current.updates).toEqual([rowA]);
    });

    it("a guest, or a missing session, makes no request and is not shown as loading", () => {
        const guest = render({ isGuest: true });
        const none = render({ sessionId: null });
        expect(guest.result.current.loading).toBe(false);
        expect(none.result.current.loading).toBe(false);
        expect(reads()).toEqual([]);
    });
});

describe("failures", () => {
    it.each([
        [401, "Unauthorized"],
        [403, "Forbidden"],
        [503, "Queue unavailable"],
    ])("HTTP %i shows the response text, stops loading and keeps the list empty", async (status, text) => {
        backend.route(`GET ${path(A)}`, () => textResponse(text, status));
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.error).toBe(text);
        expect(result.current.updates).toEqual([]);
        expect(reads()).toEqual([path(A)]);
    });

    it("an empty failure body shows 'Request failed'; a network failure shows the browser's message", async () => {
        backend.route(`GET ${path(A)}`, () => textResponse("", 500));
        const empty = render();
        await waitFor(() => expect(empty.result.current.loading).toBe(false));
        expect(empty.result.current.error).toBe("Request failed");
        backend.route(`GET ${path(A)}`, () => {
            throw new TypeError("Failed to fetch");
        });
        const offline = render();
        await waitFor(() => expect(offline.result.current.loading).toBe(false));
        expect(offline.result.current.error).toBe("Failed to fetch");
    });
});

describe("explicit refresh", () => {
    it("makes one more read, replaces the rows and drops selections of rows that disappeared", async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        backend.route(`GET ${path(A)}`, () => jsonResponse({ updates: [{ ...rowA, revision: "rev-a2" }] }));
        await act(async () => { await result.current.refresh(); });
        expect(reads()).toEqual([path(A), path(A)]);
        expect(result.current.updates[0].revision).toBe("rev-a2");
        expect(result.current.selected).toEqual(["A-1"]);
        backend.route(`GET ${path(A)}`, () => jsonResponse({ updates: [] }));
        await act(async () => { await result.current.refresh(); });
        expect(result.current.updates).toEqual([]);
        expect(result.current.selected).toEqual([]);
    });

    it("a failing refresh rejects with the response text and leaves rows and selection untouched", async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        backend.route(`GET ${path(A)}`, () => textResponse("Queue unavailable", 503));
        let failure: unknown;
        await act(async () => { await result.current.refresh().catch((cause: unknown) => { failure = cause; }); });
        expect(String(failure)).toBe("Error: Queue unavailable");
        expect(result.current.updates).toEqual([rowA]);
        expect(result.current.selected).toEqual(["A-1"]);
    });
});

describe("a read that is still pending when things change", () => {
    it("session change: the answer for the first session is never shown, the second session's rows are", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(A)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [rowA] });
        });
        const { result, rerender } = render();
        act(() => { store.dispatch(sessionSelected(B)); });
        rerender({ sessionId: B, sessionTitle: "Fall", isGuest: false, onClose: vi.fn() });
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        await act(async () => { hold.release(); await Promise.resolve(); });
        expect(result.current.updates).toEqual([rowB]);
        expect(result.current.selected).toEqual(["B-1"]);
        expect(reads()).toEqual([path(A), path(B)]);
        expect(result.current.error).toBe("");
    });

    it("session change: a late FAILURE of the first session shows no error", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(A)}`, async () => {
            await hold.promise;
            return textResponse("late failure", 500);
        });
        const { result, rerender } = render();
        act(() => { store.dispatch(sessionSelected(B)); });
        rerender({ sessionId: B, sessionTitle: "Fall", isGuest: false, onClose: vi.fn() });
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
        await act(async () => { hold.release(); await Promise.resolve(); });
        expect(result.current.error).toBe("");
        expect(result.current.updates).toEqual([rowB]);
    });

    it("sign-out: the late answer is dropped; the hook stays on 'loading' with nothing shown (the guest panel is what the screen renders)", async () => {
        const hold = gate<void>();
        backend.route(`GET ${path(A)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [rowA] });
        });
        const { result, rerender } = render();
        act(() => { store.dispatch(identityChanged("guest")); });
        rerender({ sessionId: A, sessionTitle: "Fall", isGuest: true, onClose: vi.fn() });
        await act(async () => { hold.release(); await Promise.resolve(); });
        expect(result.current.updates).toEqual([]);
        expect(result.current.error).toBe("");
        expect(result.current.loading).toBe(true);
        expect(result.current.isGuest).toBe(true);
    });

    it("account switch inside one mounted hook: the first account's rows are cleared at the switch (F4; the original hook kept showing them until the second account's arrived)", async () => {
        const { result, rerender } = render();
        await waitFor(() => expect(result.current.updates).toEqual([rowA]));
        const hold = gate<void>();
        backend.route(`GET ${path(A)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [rowB] });
        });
        act(() => { store.dispatch(identityChanged("guest")); });
        rerender({ sessionId: A, sessionTitle: "Fall", isGuest: true, onClose: vi.fn() });
        act(() => {
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded(selections(A)));
        });
        rerender({ sessionId: A, sessionTitle: "Fall", isGuest: false, onClose: vi.fn() });
        expect(result.current.updates).toEqual(STALE_ROWS_DURING_SWITCH);
        await act(async () => { hold.release(); await Promise.resolve(); });
        await waitFor(() => expect(result.current.updates).toEqual([rowB]));
    });

    it("unmount while the read is pending: one read, no warning, and the late answer changes nothing", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const hold = gate<void>();
        backend.route(`GET ${path(A)}`, async () => {
            await hold.promise;
            return jsonResponse({ updates: [rowA] });
        });
        const { result, unmount } = render();
        expect(result.current.loading).toBe(true);
        unmount();
        await act(async () => { hold.release(); await Promise.resolve(); });
        expect(reads()).toEqual([path(A)]);
        expect(error).not.toHaveBeenCalled();
    });
});

// Measured on the original hook: STRICT_MODE_READS was 2 and STALE_ROWS_DURING_SWITCH was [rowA]. Flipped in the
// migration commit on purpose (plan F4 item 2: deduplicate simultaneous identical reads, never render prior arguments' data).
const STRICT_MODE_READS = 1;
const STALE_ROWS_DURING_SWITCH: unknown[] = [];
