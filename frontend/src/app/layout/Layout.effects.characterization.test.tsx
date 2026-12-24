import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("print cache prefetch for a guest", () => {
    it.each(["/sign-in", "/staff", "/requests", "/full-timer-tools"])("skips the guest roster while signing in at %s", async path => {
        const id = nextId("pf-sign-in");
        installFetch();
        localSession(id);
        setCurrentSessionId(id);
        setStudentsForDay("Th", [student("s1")], id);
        renderShell(path, auth.guest());
        await act(async () => undefined);
        expect(mocks.prefetch).not.toHaveBeenCalled();
    });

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

it.each([auth.fullTime, auth.partTime])("keeps private roster and PDF reads off the home page", make => {
    const { calls } = installFetch();
    const id = nextId("private");
    setCurrentSessionId(id);
    setStudentsForDay("Th", [student("s1")], id);
    renderShell("/", make(), { strict: true });
    expect(mocks.prefetch).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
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
    const EXPECTED_LIVE = {
        "cob:current-session-changed": 1,
        "cob:storage-scope-changed": 2,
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
