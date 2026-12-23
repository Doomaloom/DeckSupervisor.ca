// Verify the session API and guest storage against controlled response ordering.
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    getCustomRosterDayKey,
    getCustomRostersForDay,
    setCustomRostersForDay,
} from "../../../../lib/storage/storage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { installLocalStorage } from "../../../../test/storage";
import type { CustomRoster } from "../../../../types/app";
import type { RosterStudent } from "../types";
import { useCustomRosters } from "./useCustomRosters";

const auth = vi.hoisted(() => ({ user: { id: "user-1" } as { id: string } | null }));
vi.mock("../../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ user: auth.user, isGuest: !auth.user, capabilities: { accountId: auth.user?.id } }),
}));
const notices = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock("../../../../lib/browser/appNotice", () => ({ showAppNotice: notices.show }));

type Pending = {
    url: string;
    init: RequestInit | undefined;
    resolve: (r: Response) => void;
    reject: (e: unknown) => void;
};
const calls: Pending[] = [];
const fetchMock = vi.fn(
    (url: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
            calls.push({ url, init, resolve, reject });
        }),
);
const settle = (index: number, response: Response) =>
    act(async () => {
        calls[index].resolve(response);
        await new Promise((r) => setTimeout(r, 0));
    });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const sent = (n: number) => waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(n));

const SESSION = "sess-1";
const students: RosterStudent[] = [
    {
        id: "s1",
        class_id: "class-one",
        enrolment_id: "e1",
        name: "Pat Fake",
        service_name: "Splash 1",
        code: "1001",
        day: "Th",
        time: "09:00",
        location: "A",
        schedule: "",
        phone: "555-0101",
        instructor: "Coach Amy",
        level: "Splash 1",
        waitlist: false,
    },
    {
        id: "s2",
        class_id: "class-one",
        enrolment_id: "e2",
        name: "Sam Sample",
        service_name: "Splash 1",
        code: "1001",
        day: "Th",
        time: "09:00",
        location: "A",
        schedule: "",
        phone: "555-0102",
        instructor: "Coach Amy",
        level: "Splash 1",
        waitlist: false,
    },
];
const rosterOne: CustomRoster = {
    id: "r1",
    serviceName: "Splash 2",
    instructor: "Coach Amy",
    sourceCodes: ["1001"],
    studentIds: ["s1", "s2"],
    createdAt: "2026-10-01T00:00:00Z",
};
const rosterTwo: CustomRoster = {
    id: "r2",
    serviceName: "Splash 3",
    sourceCodes: ["1001"],
    studentIds: ["s2"],
    createdAt: "2026-10-02T00:00:00Z",
};
const group = {
    id: "r1",
    session_id: SESSION,
    label: "Splash 2",
    weekday: 4,
    class_ids: ["class-one"],
    enrolment_ids: ["e1", "e2"],
    session_instructor_id: "i1",
    revision: 7,
    created_at: rosterOne.createdAt,
};
const instructors = [{ id: "i1", display_name: "Coach Amy" }];
const key = getCustomRosterDayKey("Th", SESSION);

beforeEach(() => {
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("custom-rosters-char");
    auth.user = { id: "user-1" };
    calls.length = 0;
    fetchMock.mockClear();
    notices.show.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("loading", () => {
    it("reads groups by session and joins them to local names without sending student data", async () => {
        const { result } = renderHook(() =>
            useCustomRosters("Th", students, SESSION, undefined, { instructors }),
        );
        await sent(1);
        expect(calls[0].url).toBe("/api/sessions/sess-1/custom-rosters");
        expect(calls[0].init?.method ?? "GET").toBe("GET");
        expect(calls[0].init?.credentials).toBe("include");
        expect(calls[0].init?.body).toBeUndefined();
        await settle(0, json({ groups: [group, { ...group, weekday: 2 }] }));
        expect(result.current.customRosters).toMatchObject([{ ...rosterOne, revision: 7 }]);
        expect(getCustomRostersForDay(key)).toEqual([]);
    });

    it("a failed load keeps cached names hidden and the server error out of notices", async () => {
        setCustomRostersForDay(key, [rosterOne]);
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION));
        await sent(1);
        await settle(0, new Response("boom", { status: 500 }));
        expect(result.current.customRosters).toEqual([]);
        expect(console.error).toHaveBeenCalledWith("Failed to sync custom rosters", expect.any(Error));
        expect(notices.show).not.toHaveBeenCalled();
    });

    it("guests read the selected day locally", async () => {
        auth.user = null;
        setCustomRostersForDay("Th", [rosterOne]);
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION));
        await waitFor(() => expect(result.current.customRosters).toEqual([rosterOne]));
        expect(calls).toHaveLength(0);
    });

    it.each([
        ["Th", ""],
        ["", SESSION],
    ])("requires a selected day and session before reading or saving %s %s", async (day, session) => {
        setCustomRostersForDay("Th", [rosterOne]);
        const { result } = renderHook(() => useCustomRosters(day, students, session));
        await act(async () => result.current.saveCustomRosters([rosterTwo]));
        expect(result.current.customRosters).toEqual([]);
        expect(calls).toHaveLength(0);
        expect(getCustomRostersForDay("Th")).toEqual([rosterOne]);
    });

    it("maps a pending response against the latest local rows without a second request", async () => {
        const { result, rerender } = renderHook(
            (rows: RosterStudent[]) => useCustomRosters("Th", rows, SESSION),
            { initialProps: students },
        );
        await sent(1);
        rerender(students.map((student) => ({ ...student, id: "new-" + student.id })));
        await settle(0, json({ groups: [group] }));
        expect(result.current.customRosters[0].studentIds).toEqual(["new-s1", "new-s2"]);
        expect(calls).toHaveLength(1);
    });

    it("a slow initial load cannot overwrite a newer saved list", async () => {
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION));
        await sent(1);
        act(() => {
            void result.current.saveCustomRosters([rosterTwo]);
        });
        await sent(2);
        await settle(1, json({ group: { ...group, id: "r2", revision: 1 } }));
        await settle(0, json({ groups: [group] }));
        expect(result.current.customRosters).toMatchObject([{ id: "r2", revision: 1 }]);
        expect(getCustomRostersForDay(key)).toEqual([]);
    });
});

async function loaded(groups: (typeof group)[] = []) {
    const hook = renderHook(() => useCustomRosters("Th", students, SESSION, undefined, { instructors }));
    await sent(1);
    await settle(0, json({ groups }));
    calls.length = 0;
    return hook;
}

describe("saving", () => {
    it("updates optimistically and sends the instructor, classes and ordered enrolments by ID", async () => {
        const { result } = await loaded();
        const changed = { ...rosterOne, studentIds: ["s2", "s1"] };
        act(() => {
            void result.current.saveCustomRosters([changed]);
        });
        expect(result.current.customRosters).toMatchObject([changed]);
        expect(getCustomRostersForDay(key)).toEqual([]);
        await sent(1);
        expect(calls[0].url).toBe("/api/custom-rosters");
        expect(calls[0].init?.method).toBe("POST");
        expect(JSON.parse(String(calls[0].init?.body))).toEqual({
            id: "r1",
            session_id: SESSION,
            label: "Splash 2",
            weekday: 4,
            session_instructor_id: "i1",
            class_ids: ["class-one"],
            enrolment_ids: ["e2", "e1"],
            expected_revision: 0,
        });
        await settle(0, json({ group: { ...group, revision: 1, enrolment_ids: ["e2", "e1"] } }));
        expect(result.current.customRosters).toMatchObject([{ ...changed, revision: 1 }]);
        expect(getCustomRostersForDay(key)).toEqual([]);
    });

    it("skips unchanged rosters and uses the last server revision for edits and deletion", async () => {
        const { result } = await loaded([group, { ...group, id: "r2" }]);
        await act(async () => result.current.saveCustomRosters(result.current.customRosters));
        expect(calls).toHaveLength(0);
        act(() => result.current.updateCustomRosterLevel("r1", "Splash 5"));
        await sent(1);
        expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({
            id: "r1",
            label: "Splash 5",
            expected_revision: 7,
        });
        await settle(0, json({ group: { ...group, label: "Splash 5", revision: 8 } }));
        act(() => {
            void result.current.saveCustomRosters([result.current.customRosters[1]]);
        });
        await sent(2);
        expect(calls[1].url).toBe("/api/custom-rosters/r1?expected_revision=8");
        expect(calls[1].init?.method).toBe("DELETE");
        expect(calls[1].init?.body).toBeUndefined();
        await settle(1, new Response(null, { status: 204 }));
        expect(calls).toHaveLength(2);
        expect(result.current.customRosters).toMatchObject([{ id: "r2" }]);
    });

    it.each(["save", "delete"])(
        "a failed %s restores the prior list and shows one notice",
        async (operation) => {
            const { result } = await loaded([group]);
            const next = operation === "save" ? [rosterTwo, result.current.customRosters[0]] : [];
            act(() => {
                void result.current.saveCustomRosters(next);
            });
            await sent(1);
            await settle(0, new Response("server error", { status: 500 }));
            expect(result.current.customRosters).toMatchObject([{ ...rosterOne, revision: 7 }]);
            expect(notices.show).toHaveBeenCalledTimes(1);
            expect(notices.show).toHaveBeenCalledWith(
                "Your custom roster was not saved. Check your connection and try again.",
                "error",
            );
            expect(console.error).toHaveBeenCalledWith("Failed to save custom rosters", expect.any(Error));
            expect(getCustomRostersForDay(key)).toEqual([]);
            expect(calls).toHaveLength(1);
        },
    );

    it("a partial failure shows one notice without retrying the other write", async () => {
        const { result } = await loaded();
        act(() => {
            void result.current.saveCustomRosters([rosterOne, rosterTwo]);
        });
        await sent(2);
        await settle(0, new Response("", { status: 500 }));
        expect(notices.show).toHaveBeenCalledTimes(1);
        await settle(1, json({ group: { ...group, id: "r2" } }));
        expect(result.current.customRosters).toEqual([]);
        expect(calls).toHaveLength(2);
    });

    it("guests save to local storage only; the PDF-dirty callback gets the changed instructors, trimmed", async () => {
        auth.user = null;
        const dirty = vi.fn();
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION, dirty));
        await act(async () => {
            await result.current.saveCustomRosters([{ ...rosterOne, instructor: " Coach Amy " }]);
        });
        expect(calls).toHaveLength(0);
        expect(getCustomRostersForDay("Th")).toEqual([{ ...rosterOne, instructor: " Coach Amy " }]);
        expect(dirty).toHaveBeenCalledWith(["Coach Amy"]);
    });
});
