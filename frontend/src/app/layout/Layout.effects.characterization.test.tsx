import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin the side effects of the real Layout: the print-PDF cache prefetch (when and with what
// arguments), the custom-roster sync, the legacy PDF cache cleanup, document.title, the listeners and timers the
// shell registers (and releases on unmount, also under React.StrictMode) and the requests the shell makes itself.
// Mocked boundaries: the auth context value (useAuth), global fetch (served through the real serverApi and
// customRostersApi) and prefetchSchematicPdfs (it renders PDFs through the network and an IndexedDB cache; the test
// observes its arguments instead).
import { getStoredItem } from "../../lib/storage/browserStorage";
import { clearParticipantStorage } from "../../lib/storage/participantStorage";
import { saveSessions, setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { setCustomRostersForDay, setSelectedDay, setStudentsForDay } from "../../lib/storage/storage";
import type { CustomRoster, Student } from "../../types/app";
import { auth, type AuthValue, authState, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";

const mocks = vi.hoisted(() => ({ prefetch: vi.fn() }));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => mockedUseAuth() }));
vi.mock("../../features/decksupervisor/Print/services/printCachePrefetch", () => ({ prefetchSchematicPdfs: mocks.prefetch }));

// The shell remembers attempted prefetches in module state, so every test uses its own session id.
let counter = 0;
const nextId = (prefix: string) => `${prefix}-${++counter}`;

beforeEach(() => {
    sessionStorage.clear();
    clearParticipantStorage();
    mocks.prefetch.mockReset();
    mocks.prefetch.mockResolvedValue(undefined);
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    authState.value = undefined as unknown as AuthValue;
});

const student = (id: string, over: Partial<Student> = {}): Student => ({
    id, service_name: "Demo Swim 4", code: "DS4-A", day: "Th", time: "6:00 PM", location: "Lakeside Demo Pool", schedule: "",
    name: `Swimmer ${id}`, phone: "", instructor: "Ivy Instructor", level: "4", ...over,
} as Student);
const roster: CustomRoster = { id: "cr-1", serviceName: "Custom A", sourceCodes: ["DS4-A"], studentIds: ["s1"], createdAt: "2026-09-01T00:00:00.000Z" };

const localSession = (id: string, day = "Th") =>
    saveSessions([{
        id, sessionDay: day, sessionSeason: "fall", sessionYear: 2026, startDate: "2026-09-17", endDate: "2026-11-26",
        sessionStartTime24: "18:00", sessionEndTime24: "18:45", instructors: [],
    }]);
const serverSession = (id: string, day = "Th") => ({
    session: {
        id, team_id: null, created_by: "user-pt-1", session_day: day, session_season: "fall", session_year: 2026, start_date: "2026-09-17",
        end_date: "2026-11-26", location: "Lakeside Demo Pool", source_locations: [], session_start_time24: "18:00",
        session_end_time24: "18:45", instructors: [],
    },
    access: { mode: "owner", allowRosterEdits: true },
});

describe("print cache prefetch for a guest", () => {
    it("runs once with the session's own day when no day is selected: exact argument keys, no stored layout, local custom rosters, and no network", async () => {
        const id = nextId("pf-guest");
        const { calls } = installFetch();
        localSession(id);
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        setCustomRostersForDay("Th", [roster]);
        renderShell("/", auth.guest());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        const args = mocks.prefetch.mock.calls[0][0];
        expect(Object.keys(args).sort()).toEqual(["customRostersOverride", "day", "session", "sessionId", "storedLayout"]);
        expect(args).toMatchObject({ day: "Th", sessionId: id, storedLayout: null, customRostersOverride: [roster] });
        expect(args.session).toMatchObject({ id, session_day: "Th", session_season: "fall", session_year: 2026 });
        expect(calls).toEqual([]);
    });

    it("prefers the selected day over the session day", async () => {
        const id = nextId("pf-day");
        installFetch();
        localSession(id, "Th");
        setCurrentSessionId(id);
        setSelectedDay("Fr");
        setStudentsForDay("Fr", [student("s1", { day: "Fr" })], id);
        renderShell("/", auth.guest());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        expect(mocks.prefetch.mock.calls[0][0]).toMatchObject({ day: "Fr", sessionId: id, customRostersOverride: [] });
    });

    it("does not run: with no current session, with a session but no students for the day, or with students only for another day", async () => {
        installFetch();
        const none = renderShell("/", auth.guest());
        await act(async () => undefined);
        none.unmount();
        const noStudents = nextId("pf-empty");
        localSession(noStudents);
        setCurrentSessionId(noStudents);
        const empty = renderShell("/", auth.guest());
        await act(async () => undefined);
        empty.unmount();
        const otherDay = nextId("pf-other");
        localSession(otherDay, "Th");
        setCurrentSessionId(otherDay);
        setStudentsForDay("Mo", [student("s1", { day: "Mo" })], otherDay);
        renderShell("/", auth.guest());
        await act(async () => undefined);
        expect(mocks.prefetch).not.toHaveBeenCalled();
    });

    it("does not run for a session id the guest store does not know (the session never resolves)", async () => {
        installFetch();
        const id = nextId("pf-unknown");
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/", auth.guest());
        await act(async () => undefined);
        expect(mocks.prefetch).not.toHaveBeenCalled();
    });

    it("is attempted only once per session and day, even across remounts", async () => {
        const id = nextId("pf-once");
        installFetch();
        localSession(id);
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        const first = renderShell("/", auth.guest());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        first.unmount();
        renderShell("/rosters", auth.guest());
        await act(async () => undefined);
        expect(mocks.prefetch).toHaveBeenCalledTimes(1);
    });

    it("a rejected prefetch is logged and forgotten, so the next mount tries again", async () => {
        const id = nextId("pf-retry");
        installFetch();
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        localSession(id);
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        mocks.prefetch.mockRejectedValueOnce(new Error("pdf service down"));
        const first = renderShell("/", auth.guest());
        await waitFor(() => expect(error).toHaveBeenCalledWith("Failed to prefetch print PDFs", expect.any(Error)));
        first.unmount();
        renderShell("/", auth.guest());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(2));
    });

    // characterization: current behaviour, see report (the popout shell does not suppress the prefetch)
    it("also runs inside the popout shell", async () => {
        const id = nextId("pf-popout");
        installFetch();
        localSession(id);
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/session-planning?popout=1", auth.guest());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        expect(document.querySelector("#layout-popout-shell")).not.toBeNull();
    });

    it("runs exactly once under React.StrictMode", async () => {
        const id = nextId("pf-strict");
        installFetch();
        localSession(id);
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/", auth.guest(), { strict: true });
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        await act(async () => undefined);
        expect(mocks.prefetch).toHaveBeenCalledTimes(1);
    });
});

describe("print cache prefetch for a signed-in caller", () => {
    const resolveBody = (id: string) => ({ sessionId: id, day: "Th", students: [{ id: "s1", name: "Swimmer s1" }] });
    const routes = (id: string, schematic: unknown) => ({
        "/api/teams/current": { teams: [] },
        [`/api/sessions/current/${id}`]: serverSession(id),
        "/api/custom-rosters/resolve": { rosters: [roster] },
        [`/api/schematics/${id}`]: schematic,
    });

    it("waits for the session, then resolves custom rosters (POST) and loads the schematic (GET) before prefetching with the remote layout", async () => {
        const id = nextId("pf-user");
        const { calls } = installFetch(routes(id, { schematic: { session_id: id, data: { codes: ["DS4-A"], instructors: ["Ivy"] } } }));
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/", auth.partTime());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        expect(mocks.prefetch.mock.calls[0][0]).toMatchObject({
            day: "Th", sessionId: id, storedLayout: { codes: ["DS4-A"], instructors: ["Ivy"] }, customRostersOverride: [roster],
        });
        const mine = calls.filter((c) => !c.path.startsWith("/api/teams"));
        // with no selected day the roster sync effect stays idle: one resolve (from the prefetch), one schematic, one session
        expect(mine.map((c) => `${c.method} ${c.path}`).sort()).toEqual([
            `GET /api/schematics/${id}`,
            `GET /api/sessions/current/${id}`,
            "POST /api/custom-rosters/resolve",
        ]);
        for (const c of mine.filter((m) => m.method === "POST")) expect(c.body).toEqual(resolveBody(id));
    });

    it("does not prefetch while the session request is still pending", async () => {
        const id = nextId("pf-pending");
        const releases: Array<(v: unknown) => void> = [];
        installFetch({ ...routes(id, { schematic: null }), [`/api/sessions/current/${id}`]: () => new Promise((r) => releases.push(r)) });
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/", auth.partTime());
        await act(async () => undefined);
        expect(mocks.prefetch).not.toHaveBeenCalled();
        await act(async () => releases.forEach((r) => r(serverSession(id))));
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
    });

    it("passes no stored layout when the remote schematic is empty or absent", async () => {
        const a = nextId("pf-nolayout");
        installFetch(routes(a, { schematic: { session_id: a, data: { codes: [], instructors: [] } } }));
        setCurrentSessionId(a);
        setStudentsForDay("Th", [student("s1")], a);
        const view = renderShell("/", auth.partTime());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        expect(mocks.prefetch.mock.calls[0][0].storedLayout).toBeNull();
        view.unmount();
        const b = nextId("pf-nullschem");
        installFetch(routes(b, { schematic: null }));
        setCurrentSessionId(b);
        setStudentsForDay("Th", [student("s1")], b);
        renderShell("/", auth.partTime());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(2));
        expect(mocks.prefetch.mock.calls[1][0].storedLayout).toBeNull();
    });

    it("keeps going when the schematic request fails (logs it, no stored layout) and when the roster resolve fails (falls back to the local rosters under day::session)", async () => {
        const id = nextId("pf-fail");
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        installFetch({ "/api/teams/current": { teams: [] }, [`/api/sessions/current/${id}`]: serverSession(id) });
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        setCustomRostersForDay(`Th::${id}`, [roster]);
        setSelectedDay("Th");
        renderShell("/", auth.partTime());
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        expect(mocks.prefetch.mock.calls[0][0]).toMatchObject({ storedLayout: null, customRostersOverride: [roster] });
        const messages = error.mock.calls.map((c) => c[0]);
        expect(messages).toContain("Failed to resolve custom rosters for schematic prefetch");
        expect(messages).toContain("Failed to load schematic for print prefetch");
        expect(messages).toContain("Failed to sync custom rosters");
    });

    it("runs exactly once under React.StrictMode", async () => {
        const id = nextId("pf-user-strict");
        installFetch(routes(id, { schematic: null }));
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/", auth.partTime(), { strict: true });
        await waitFor(() => expect(mocks.prefetch).toHaveBeenCalledTimes(1));
        await act(async () => undefined);
        expect(mocks.prefetch).toHaveBeenCalledTimes(1);
    });
});

describe("custom roster sync", () => {
    it("keeps resolved custom rosters in scoped memory by day and session", async () => {
        const id = nextId("sync");
        const { calls } = installFetch({
            "/api/teams/current": { teams: [] }, [`/api/sessions/current/${id}`]: serverSession(id),
            "/api/custom-rosters/resolve": { rosters: [roster] },
        });
        setCurrentSessionId(id);
        setSelectedDay("Th");
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/", auth.partTime());
        await waitFor(() => expect(getStoredItem("cob:guest:customRostersByDay")).not.toBeNull());
        // with a selected day the sync effect and the prefetch each POST a resolve
        await waitFor(() => expect(calls.filter((c) => c.path === "/api/custom-rosters/resolve")).toHaveLength(2));
        expect(sessionStorage.getItem("cob:guest:customRostersByDay")).toBeNull();
        expect(JSON.parse(getStoredItem("cob:guest:customRostersByDay")!)).toEqual({ [`Th::${id}`]: [roster] });
    });

    it("an empty resolve with nothing stored writes nothing", async () => {
        const id = nextId("sync-empty");
        const { calls } = installFetch({
            "/api/teams/current": { teams: [] }, [`/api/sessions/current/${id}`]: serverSession(id),
            "/api/custom-rosters/resolve": { rosters: [] },
        });
        setCurrentSessionId(id);
        setSelectedDay("Th");
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/", auth.partTime());
        await waitFor(() => expect(calls.filter((c) => c.path === "/api/custom-rosters/resolve").length).toBeGreaterThan(0));
        await act(async () => undefined);
        expect(getStoredItem("cob:guest:customRostersByDay")).toBeNull();
        expect(sessionStorage.getItem("cob:guest:customRostersByDay")).toBeNull();
    });

    it("a guest never syncs (no request, no write)", async () => {
        const id = nextId("sync-guest");
        const { calls } = installFetch();
        localSession(id);
        setCurrentSessionId(id);
        setSelectedDay("Th");
        setStudentsForDay("Th", [student("s1")], id);
        renderShell("/", auth.guest());
        await act(async () => undefined);
        expect(calls).toEqual([]);
        expect(getStoredItem("cob:guest:customRostersByDay")).toBeNull();
        expect(sessionStorage.getItem("cob:guest:customRostersByDay")).toBeNull();
    });
});

describe("mount effects, listeners and timers", () => {
    // Tracks the (type, listener) pairs currently registered on window through addEventListener / removeEventListener.
    const sink = () => {
        const added: Array<[string, unknown]> = [];
        const originalAdd = window.addEventListener.bind(window);
        const originalRemove = window.removeEventListener.bind(window);
        vi.spyOn(window, "addEventListener").mockImplementation(((type: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
            added.push([type, fn]);
            originalAdd(type, fn, o);
        }) as typeof window.addEventListener);
        vi.spyOn(window, "removeEventListener").mockImplementation(((type: string, fn: EventListenerOrEventListenerObject, o?: boolean | EventListenerOptions) => {
            const index = added.findIndex(([t, f]) => t === type && f === fn);
            if (index >= 0) added.splice(index, 1);
            originalRemove(type, fn, o);
        }) as typeof window.removeEventListener);
        return () => {
            const net: Record<string, number> = {};
            for (const [type] of added) net[type] = (net[type] ?? 0) + 1;
            return Object.fromEntries(Object.entries(net).sort(([a], [b]) => a.localeCompare(b)));
        };
    };
    // 1 DayProvider + 1 Layout + 3 hooks (session, team, term) in Layout + 2 hooks (team, term) in the CSV import provider
    const EXPECTED_LIVE = {
        "cob:current-session-changed": 1,
        "cob:current-team-changed": 2,
        "cob:current-term-changed": 2,
        "cob:storage-scope-changed": 7,
        "decksupervisor:app-notice": 1,
    };

    it("holds exactly these window listeners while mounted (one per owner) and none after unmount", () => {
        installFetch();
        const live = sink();
        const view = renderShell("/", auth.guest());
        expect(live()).toEqual(EXPECTED_LIVE);
        view.unmount();
        expect(live()).toEqual({});
    });

    it("holds the same listeners under React.StrictMode, balanced after the double invocation, and none after unmount", () => {
        installFetch();
        const live = sink();
        const view = renderShell("/", auth.guest(), { strict: true });
        expect(live()).toEqual(EXPECTED_LIVE);
        view.unmount();
        expect(live()).toEqual({});
    });

    it("the popout shell registers the same listeners", () => {
        installFetch();
        const live = sink();
        const view = renderShell("/session-planning?popout=1", auth.guest());
        expect(live()).toEqual(EXPECTED_LIVE);
        view.unmount();
        expect(live()).toEqual({});
    });

    it("opening the mobile menu adds exactly one keydown listener and closing it removes it", async () => {
        installFetch();
        const live = sink();
        const user = (await import("@testing-library/user-event")).default.setup();
        renderShell("/", auth.guest());
        await user.click(screen.getByRole("button", { name: "Open menu" }));
        expect(live()["keydown"]).toBe(1);
        await user.click(screen.getByRole("button", { name: "Close menu" }));
        expect(live()["keydown"]).toBeUndefined();
    });

    it("registers no timers or intervals of its own (fake-timer count stays 0 while mounted)", async () => {
        installFetch();
        vi.useFakeTimers();
        const view = renderShell("/", auth.guest());
        expect(vi.getTimerCount()).toBe(0);
        act(() => void vi.advanceTimersByTime(60 * 60 * 1000));
        expect(vi.getTimerCount()).toBe(0);
        view.unmount();
    });

    it("makes no request at all for a guest, and requests only the team list for a signed-in caller without a session", async () => {
        const guest = installFetch();
        const view = renderShell("/", auth.guest());
        await act(async () => undefined);
        expect(guest.calls).toEqual([]);
        view.unmount();
        const signed = installFetch({ "/api/teams/current": { teams: [] } });
        renderShell("/", auth.partTime());
        // F5: the two hook instances of the shell now share one request (was two GETs)
        await waitFor(() => expect(signed.calls).toHaveLength(1));
        await act(async () => undefined);
        expect(signed.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/teams/current"]);
    });

    it("under StrictMode a signed-in mount issues the (aborted) team request once more per owner, i.e. four GETs, none else", async () => {
        const signed = installFetch({ "/api/teams/current": { teams: [] } });
        renderShell("/", auth.partTime(), { strict: true });
        // F5: concurrent identical reads are one request (was four GETs)
        await waitFor(() => expect(signed.calls.length).toBeGreaterThanOrEqual(1));
        await act(async () => undefined);
        expect(signed.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/teams/current"]);
    });

    it("asks the browser to delete the legacy PDF cache database once per mount (twice under StrictMode: no idempotency guard on the effect)", () => {
        installFetch();
        const deleteDatabase = vi.fn(() => ({}));
        vi.stubGlobal("indexedDB", { deleteDatabase });
        const view = renderShell("/", auth.guest());
        expect(deleteDatabase.mock.calls).toEqual([["decksupervisor-pdf-cache"]]);
        view.unmount();
        deleteDatabase.mockClear();
        renderShell("/", auth.guest(), { strict: true });
        expect(deleteDatabase).toHaveBeenCalledTimes(2);
    });

    it("sets document.title per route and does not restore it on unmount", () => {
        installFetch();
        document.title = "before";
        const view = renderShell("/print", auth.guest());
        expect(document.title).toBe("Print | DeckSupervisor.ca");
        view.unmount();
        // characterization: current behaviour, see report
        expect(document.title).toBe("Print | DeckSupervisor.ca");
    });
});
