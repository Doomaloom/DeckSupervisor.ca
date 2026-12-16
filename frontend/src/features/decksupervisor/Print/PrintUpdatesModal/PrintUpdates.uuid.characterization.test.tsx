// F4 mirror of PrintUpdates.characterization.test.tsx over a UUID session id, i.e. through the RTK Query endpoint
// (the original file keeps "session-a", which the store cannot represent, and so pins the original read). Same
// tests, same assertions; only the id, the ready store in the wrapper, and one removed test (see below).
import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Provider } from "react-redux";
import { createAppStore } from "../../../../app/store";
import { authResolved } from "../../../../state/actions";
import { scopeSelectionsLoaded } from "../../../../state/slices/selectionSlice";
import { trackUploadedRosters, loadUploadedPrintRosters } from "../../../../lib/api/rosters/rosterPrintUpdates";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import type { ClassRoster } from "../../../../types/app";
import { usePrintUpdatesModalLogic } from "./PrintUpdatesModal.logic";

const m = vi.hoisted(() => ({ events: [] as string[], open: vi.fn(), print: vi.fn() }));
vi.mock("../../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({ openAttendancePrintWindow: m.open }));
vi.mock("../../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: m.print }));

type Call = { url: string; init: RequestInit & { body?: string } };
let calls: Call[];
let replies: Record<string, () => Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const roster: ClassRoster = {
    code: "A-1", day: "Mo", serviceName: "Splash 1", time: "09:00 - 09:30", location: "Pool", schedule: "8 weeks", instructor: "Alex",
    students: [{ name: "Avery Example", phone: "555-0101", level: "Splash 1", instructor: "Alex" }],
};
const update = { code: "A-1", roster_hash: "hash-1", revision: "rev-1", changed_at: "2026-10-08T12:00:00Z" };

beforeEach(() => {
    sessionStorage.clear();
    setStorageScope("print-updates-uuid");
    m.events.length = 0;
    calls = [];
    replies = {};
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init: (init ?? {}) as Call["init"] });
        const reply = replies[`${init?.method ?? "GET"} ${url}`];
        if (!reply) throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
        return reply();
    }));
    m.open.mockReset().mockImplementation(() => { m.events.push("open"); return { close: vi.fn() }; });
    m.print.mockReset().mockImplementation(async () => { m.events.push("print"); return { status: "printed" }; });
    replies["GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates"] = () => json({ updates: [update] });
});

// F4: the hook reads the store, so it needs a Provider. "00000000-0000-4000-8000-0000000000e1" is not a representable id, so these tests keep exercising the original read.
const storeWrapper = () => {
    const store = createAppStore();
    store.dispatch(authResolved("authenticated"));
    store.dispatch(scopeSelectionsLoaded({ sessionId: "00000000-0000-4000-8000-0000000000e1", teamId: "", termKey: "", day: "" }));
    return ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>;
};
const hook = (over: Partial<Parameters<typeof usePrintUpdatesModalLogic>[0]> = {}) =>
    renderHook(() => usePrintUpdatesModalLogic({ sessionId: "00000000-0000-4000-8000-0000000000e1", sessionTitle: "Fall 2026", isGuest: false, onClose: vi.fn(), ...over }), { wrapper: storeWrapper() });
const loaded = async (result: { current: ReturnType<typeof usePrintUpdatesModalLogic> }) => {
    await waitFor(() => expect(result.current.loading).toBe(false));
};
const seedSnapshot = async () => {
    replies["POST /api/sessions/00000000-0000-4000-8000-0000000000e1/roster-hashes"] = () => json({ classes: [{ code: "A-1", roster_hash: "hash-1", class_details: { ...roster, students: undefined } }] });
    await trackUploadedRosters("00000000-0000-4000-8000-0000000000e1", [roster]);
};

describe("requests sent to the print-update routes", () => {
    it("loading the queue is a GET of /api/sessions/<id>/print-updates with cookies and a JSON content type, and selects every row", async () => {
        const { result } = hook();
        await loaded(result);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe("/api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates");
        expect(calls[0].init.credentials).toBe("include");
        expect(calls[0].init.method).toBeUndefined();
        expect(calls[0].init.body).toBeUndefined();
        expect((calls[0].init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
        expect(result.current.updates).toEqual([update]);
        expect(result.current.selected).toEqual(["A-1"]);
    });

    it("dismissing resolves with only {code, revision} per update (roster hash and change time are not sent), then reloads the queue", async () => {
        replies["POST /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates/resolve"] = () => json({ removed: ["A-1"] });
        const { result } = hook();
        await loaded(result);
        replies["GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates"] = () => json({ updates: [] });
        await act(async () => { await result.current.dismiss([update]); });
        const resolve = calls.find((call) => call.url.endsWith("/resolve"))!;
        expect(resolve.init.method).toBe("POST");
        expect(resolve.init.body).toBe('{"updates":[{"code":"A-1","revision":"rev-1"}]}');
        expect(calls.map((call) => `${call.init.method ?? "GET"} ${call.url}`)).toEqual([
            "GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates",
            "POST /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates/resolve",
            "GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates",
        ]);
        expect(result.current.message).toBe("1 class dismissed.");
        expect(result.current.updates).toEqual([]);
    });

    it("uploaded rosters: POST /roster-hashes sends {classes}; the response's students stay local under cob:<scope>:print-update-rosters:<sessionId>", async () => {
        await seedSnapshot();
        expect(calls[0].url).toBe("/api/sessions/00000000-0000-4000-8000-0000000000e1/roster-hashes");
        expect(calls[0].init.method).toBe("POST");
        expect(JSON.parse(calls[0].init.body!)).toEqual({ classes: [roster] });
        expect(sessionStorage.getItem("cob:print-updates-uuid:print-update-rosters:00000000-0000-4000-8000-0000000000e1")).toBeNull();
        const stored = loadUploadedPrintRosters("00000000-0000-4000-8000-0000000000e1");
        expect(stored).toEqual({
            "A-1": { hash: "hash-1", roster: { code: "A-1", serviceName: "Splash 1", day: "Mo", time: "09:00 - 09:30", location: "Pool", schedule: "8 weeks", instructor: "Alex", students: roster.students } },
        });
        expect(loadUploadedPrintRosters("00000000-0000-4000-8000-0000000000e1")["A-1"].hash).toBe("hash-1");
        expect(loadUploadedPrintRosters("other")).toEqual({});
    });

    it("corrupt stored snapshots read back as empty", () => {
        sessionStorage.setItem("cob:print-updates-uuid:print-update-rosters:00000000-0000-4000-8000-0000000000e1", "{broken");
        expect(loadUploadedPrintRosters("00000000-0000-4000-8000-0000000000e1")).toEqual({});
    });
});

describe("load and resolve failures", () => {
    it("a server error shows the response text; an empty body shows 'Request failed'; a network failure shows the browser's message", async () => {
        replies["GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates"] = () => new Response("Queue unavailable", { status: 503 });
        const a = hook();
        await loaded(a.result);
        expect(a.result.current.error).toBe("Queue unavailable");
        expect(a.result.current.updates).toEqual([]);
        replies["GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates"] = () => new Response("", { status: 500 });
        const b = hook();
        await loaded(b.result);
        expect(b.result.current.error).toBe("Request failed");
        replies["GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates"] = () => { throw new TypeError("Failed to fetch"); };
        const c = hook();
        await loaded(c.result);
        expect(c.result.current.error).toBe("Failed to fetch");
    });

    it("a non-Error failure shows 'Unable to load print updates.'", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => { throw "offline"; }));
        const { result } = hook();
        await loaded(result);
        expect(result.current.error).toBe("Unable to load print updates.");
    });

    it("guests and missing sessions make no request, and a guest is not shown as loading", async () => {
        const guest = hook({ isGuest: true });
        expect(guest.result.current.loading).toBe(false);
        const none = hook({ sessionId: null });
        expect(none.result.current.loading).toBe(false);
        expect(calls).toHaveLength(0);
    });

    it("resolve failure keeps the rows and shows the server text; a partial removal says the classes remain queued", async () => {
        replies["POST /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates/resolve"] = () => new Response("Connection lost", { status: 502 });
        const { result } = hook();
        await loaded(result);
        await act(async () => { await result.current.dismiss([update]); });
        expect(result.current.error).toBe("Connection lost");
        expect(result.current.updates).toEqual([update]);
        replies["POST /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates/resolve"] = () => json({ removed: [] });
        await act(async () => { await result.current.dismiss([update]); });
        expect(result.current.message).toBe("Some classes changed again during this action and remain queued.");
    });

    it("a failed refresh after a successful resolve says the updates were resolved but the queue could not be refreshed", async () => {
        replies["POST /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates/resolve"] = () => json({ removed: ["A-1"] });
        const { result } = hook();
        await loaded(result);
        replies["GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates"] = () => new Response("down", { status: 500 });
        await act(async () => { await result.current.dismiss([update]); });
        expect(result.current.error).toBe("The selected updates were resolved, but the queue could not be refreshed. Use Refresh to check for newer changes.");
        expect(result.current.updates).toEqual([]);
    });
});

describe("printing updates", () => {
    it("opens the popup synchronously (before the dynamic import and the print call), titled 'Print Updates', and sends the stored roster", async () => {
        await seedSnapshot();
        const { result } = hook();
        await loaded(result);
        await waitFor(() => expect(result.current.ready(update)).toBe(true));
        let pending!: Promise<void>;
        act(() => { pending = result.current.print([update]); });
        expect(m.events).toEqual(["open"]);
        expect(m.open).toHaveBeenCalledWith("Print Updates");
        await act(async () => { await pending; });
        expect(m.events).toEqual(["open", "print"]);
        const [request, popup] = m.print.mock.calls[0];
        expect(popup).toBe(m.open.mock.results[0].value);
        expect(request.session).toBe("Fall 2026");
        expect(request.title).toBe("Print Updates");
        expect(request.rosters).toEqual([{
            template: "Splash1",
            roster: { code: "A-1", level: "Splash 1", serviceName: "Splash 1", time: "09:00 - 09:30", instructor: "Alex", location: "Pool", schedule: "8 weeks", students: [{ name: "Avery Example" }] },
        }]);
        // Printing alone resolves nothing on the server; the rows wait for the explicit confirmation.
        expect(result.current.printedRows).toEqual([update]);
        expect(calls.some((call) => call.url.endsWith("/resolve"))).toBe(false);
    });

    it("a stale or missing local roster refuses before any popup is opened, with the class code in the text", async () => {
        const { result } = hook();
        await loaded(result);
        await act(async () => { await result.current.print([update]); });
        expect(result.current.error).toBe("Upload the latest roster for class A-1 on this device before printing.");
        expect(m.open).not.toHaveBeenCalled();
    });

    it("a blocked popup shows the exact text and keeps the classes queued, without marking anything printed", async () => {
        await seedSnapshot();
        m.open.mockReturnValue(null);
        const { result } = hook();
        await loaded(result);
        await act(async () => { await result.current.print([update]); });
        expect(result.current.error).toBe("The print popup was blocked. Allow popups for this site, then try again. These classes remain queued.");
        expect(m.print).not.toHaveBeenCalled();
        expect(result.current.printedRows).toBeNull();
        expect(result.current.busy).toBe(false);
    });

    it("a failed result closes the popup and shows the message; a 'popup-blocked' result shows the not-started text and also closes it", async () => {
        await seedSnapshot();
        const popup = { close: vi.fn() };
        m.open.mockReturnValue(popup);
        m.print.mockResolvedValueOnce({ status: "failed", error: new Error("Template failed") });
        const { result } = hook();
        await loaded(result);
        await act(async () => { await result.current.print([update]); });
        expect(result.current.error).toBe("Template failed");
        expect(popup.close).toHaveBeenCalledTimes(1);
        // characterization: current behaviour, see report
        m.print.mockResolvedValueOnce({ status: "popup-blocked" });
        await act(async () => { await result.current.print([update]); });
        expect(result.current.error).toBe("Printing did not start. These classes remain queued.");
        expect(popup.close).toHaveBeenCalledTimes(2);
        expect(result.current.printedRows).toBeNull();
    });

    it("marking printed resolves the rows with the message '<n> class(es) printed.' and clears the printed state", async () => {
        await seedSnapshot();
        replies["POST /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates/resolve"] = () => json({ removed: ["A-1"] });
        const { result } = hook();
        await loaded(result);
        await waitFor(() => expect(result.current.ready(update)).toBe(true));
        await act(async () => { await result.current.print([update]); });
        replies["GET /api/sessions/00000000-0000-4000-8000-0000000000e1/print-updates"] = () => json({ updates: [] });
        await act(async () => { await result.current.markPrinted(); });
        expect(result.current.message).toBe("1 class printed.");
        expect(result.current.printedRows).toBeNull();
        expect(JSON.parse(calls.find((call) => call.url.endsWith("/resolve"))!.init.body!)).toEqual({ updates: [{ code: "A-1", revision: "rev-1" }] });
    });
});
