// Characterization tests: pin CURRENT roster-edit request shapes, ordering, error handling and late responses.
// Unlike useRosterEdits.test.ts (which mocks lib/api/rosterEdits), the real rosterEditsApi and serverApi run against a mocked
// global fetch, so URLs, methods and bodies are asserted exactly as the browser would send them.
// Storage keys and events of the roster cache are pinned by storage.characterization.test.ts; only what the edits add is pinned here.
import { act, renderHook, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getStudentsForDay, setStudentsForDay } from "../../../../lib/storage/storage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { installLocalStorage } from "../../../../test/storage";
import type { Student } from "../../../../types/app";
import { useRosterEdits } from "./useRosterEdits";

type Pending = { url: string; init: RequestInit | undefined; resolve: (r: Response) => void; reject: (e: unknown) => void };
const calls: Pending[] = [];
const fetchMock = vi.fn((url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
        calls.push({ url, init, resolve, reject });
    })
);
const ok = () => new Response(null, { status: 204 });
const text = (body: string, status: number) => new Response(body, { status });
const settle = (index: number, response: Response) => act(async () => { calls[index].resolve(response); await new Promise((r) => setTimeout(r, 0)); });
const sent = (n: number) => waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(n));

// SHA-256 of the normalised (lower-case, alphanumeric words) name, written out by hand rather than imported.
const HASH_PAT = "f137fec8ad73ad1a772d87f01abfaa7f724b548bd904a98faedb8088d727f29f"; // "pat fake"
const HASH_SAM = "80f65faa82b625ba02fa7cae98689dee25f1296c4b043a98f073526807b1cea4"; // "sam sample"

const SESSION = "sess-1";
const student = (id: string, name: string, extra: Partial<Student> = {}): Student => ({
    id, service_name: "Splash 4", code: "1001", day: "Th", time: "09:00-09:30", location: "Pool A", schedule: "Morning",
    name, phone: "", instructor: "Coach Amy", level: "Splash 4", registered_level: "Splash 4", waitlist: false, ...extra,
});
const roster = () => [
    student("a", "Pat Fake"),
    student("b", "Sam Sample"),
    student("c", 'Quo"te Fake'),
    student("d", "Dana Fake", { code: "2002", service_name: "Splash 6", level: "Splash 6", registered_level: "Splash 6", instructor: "Coach Bo" }),
];

type Setup = { signedIn?: boolean; canEdit?: boolean; onDirty?: (names: string[]) => void; day?: string };
function setup(initial: Student[] = roster(), options: Setup = {}) {
    const { signedIn = true, canEdit = true, onDirty } = options;
    setStudentsForDay("Th", initial, SESSION);
    return renderHook((props: { day: string }) => {
        const [students, setStudents] = useState(initial);
        const edits = useRosterEdits({
            selectedDay: props.day, students, setStudents, sessionId: SESSION,
            currentUserId: signedIn ? "user-1" : undefined, canEdit, onInstructorPdfDirty: onDirty,
        });
        return { students, ...edits };
    }, { initialProps: { day: options.day ?? "Th" } });
}
const screenLevel = (r: { current: { students: Student[] } }, id: string) => r.current.students.find((s) => s.id === id)?.level;
const cacheLevel = (id: string, day = "Th") => getStudentsForDay(day, SESSION).find((s) => s.id === id)?.level;

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("roster-edits-char");
    calls.length = 0;
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("exact requests", () => {
    it("a class level change is ONE request: POST /api/roster-edits/class {session_id, code, level}", async () => {
        const { result } = setup();
        act(() => result.current.handleClassLevelChange("1001", "Splash 5"));
        await sent(1);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe("/api/roster-edits/class");
        expect(calls[0].init?.method).toBe("POST");
        expect(calls[0].init?.credentials).toBe("include");
        expect(calls[0].init?.headers).toEqual({ "Content-Type": "application/json" });
        expect(calls[0].init?.body).toBe('{"session_id":"sess-1","code":"1001","level":"Splash 5"}');
    });

    it("moving the class back to its registered level sends level \"\" (the server clears the class edit)", async () => {
        const { result } = setup();
        act(() => result.current.handleClassLevelChange("1001", "Splash 4"));
        await sent(1);
        expect(calls[0].init?.body).toBe('{"session_id":"sess-1","code":"1001","level":""}');
    });

    it("Set all to a level uses the same endpoint and body as a class change", async () => {
        const { result } = setup();
        act(() => result.current.handleSetAllToLevel("1001", "Splash 3"));
        await sent(1);
        expect(calls[0].url).toBe("/api/roster-edits/class");
        expect(calls[0].init?.body).toBe('{"session_id":"sess-1","code":"1001","level":"Splash 3"}');
    });

    it("a swimmer level change is POST /api/roster-edits/student with the SHA-256 of the normalised name, never the name", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        expect(calls[0].url).toBe("/api/roster-edits/student");
        expect(calls[0].init?.method).toBe("POST");
        expect(calls[0].init?.body).toBe(
            `{"session_id":"sess-1","created_by":"user-1","code":"1001","student_name_hash":"${HASH_PAT}","level":"Splash 5"}`,
        );
        expect(String(calls[0].init?.body)).not.toContain("Pat");
    });

    it("names are normalised before hashing: case, punctuation and repeated spaces do not change the hash", async () => {
        const { result } = setup([student("a", "  PAT,   fake!! ")]);
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        expect(JSON.parse(String(calls[0].init?.body)).student_name_hash).toBe(HASH_PAT);
    });

    it("putting a swimmer back on the class level is DELETE /api/roster-edits/student?sessionId=&code=&studentNameHash= with no body", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("b", "Splash 4"));
        await sent(1);
        expect(calls[0].url).toBe(`/api/roster-edits/student?sessionId=sess-1&code=1001&studentNameHash=${HASH_SAM}`);
        expect(calls[0].init?.method).toBe("DELETE");
        expect(calls[0].init?.body).toBeUndefined();
        expect(calls[0].init?.credentials).toBe("include");
    });

    // characterization: current behaviour, see report
    it("a swimmer whose name has no letters or digits hashes to \"\": no request is sent, yet the edit is reported as saved and cached", async () => {
        const { result } = setup([student("z", "*** ---")]);
        act(() => result.current.handleStudentLevelChange("z", "Splash 5"));
        await waitFor(() => expect(result.current.saveStates["1001"]?.status).toBe("saved"));
        expect(calls).toHaveLength(0);
        expect(cacheLevel("z")).toBe("Splash 5");
    });

    it("signed-in edits are optimistic: the screen changes at once, the cache only after the server confirms", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        expect(screenLevel(result, "a")).toBe("Splash 5");
        expect(cacheLevel("a")).toBe("Splash 4");
        expect(result.current.saveStates["1001"]).toEqual({ status: "saving", failures: [] });
        await sent(1);
        await settle(0, ok());
        expect(cacheLevel("a")).toBe("Splash 5");
        expect(result.current.saveStates["1001"]).toEqual({ status: "saved", failures: [] });
    });

    it("\"Saved\" disappears 1500 ms after the last save settles", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        await settle(0, ok());
        const settledAt = Date.now();
        await waitFor(() => expect(result.current.saveStates["1001"]?.status).toBe(""), { timeout: 3000 });
        expect(Date.now() - settledAt).toBeGreaterThanOrEqual(1400);
    });

    it("the confirmed cache write is silent: it emits no students-updated event", async () => {
        const events: string[] = [];
        const spy = vi.spyOn(window, "dispatchEvent").mockImplementation((e) => { events.push(e.type); return true; });
        const { result } = setup();
        spy.mockClear();
        events.length = 0;
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        await settle(0, ok());
        expect(events.filter((t) => t.includes("students-updated"))).toEqual([]);
    });

    it("guests and viewers send nothing: guests cache directly, viewers change nothing", async () => {
        const guest = setup(roster(), { signedIn: false });
        act(() => guest.result.current.handleStudentLevelChange("a", "Splash 5"));
        expect(calls).toHaveLength(0);
        expect(cacheLevel("a")).toBe("Splash 5");
        const viewer = setup(roster(), { canEdit: false });
        act(() => viewer.result.current.handleClassLevelChange("1001", "Splash 5"));
        expect(screenLevel(viewer.result, "a")).toBe("Splash 4");
        expect(calls).toHaveLength(0);
    });

    it("tells the instructor-PDF owner which instructors changed immediately, trimmed and de-duplicated, even if the save later fails", async () => {
        const onDirty = vi.fn();
        const { result } = setup([student("a", "Pat Fake", { instructor: " Coach Amy " }), student("b", "Sam Sample", { instructor: "Coach Amy" })], { onDirty });
        act(() => result.current.handleClassLevelChange("1001", "Splash 5"));
        expect(onDirty).toHaveBeenCalledTimes(1);
        expect(onDirty).toHaveBeenCalledWith(["Coach Amy"]);
        await sent(1);
        await settle(0, text("nope", 500));
        expect(onDirty).toHaveBeenCalledTimes(1);
    });
});

describe("ordering", () => {
    it("edits to swimmers of one class go out one at a time, in the order they were made", async () => {
        const { result } = setup();
        act(() => {
            result.current.handleStudentLevelChange("a", "Splash 5");
            result.current.handleStudentLevelChange("b", "Splash 3");
            result.current.handleStudentLevelChange("c", "Splash 2");
        });
        await sent(1);
        await new Promise((r) => setTimeout(r, 30));
        expect(calls).toHaveLength(1);
        expect(String(calls[0].init?.body)).toContain(HASH_PAT);
        await settle(0, ok());
        await sent(2);
        expect(String(calls[1].init?.body)).toContain(HASH_SAM);
        expect(calls).toHaveLength(2);
        await settle(1, ok());
        await sent(3);
        expect(JSON.parse(String(calls[2].init?.body)).level).toBe("Splash 2");
    });

    it("a later failure does not stop the queue: the next edit of that class is still sent", async () => {
        const { result } = setup();
        act(() => {
            result.current.handleStudentLevelChange("a", "Splash 5");
            result.current.handleStudentLevelChange("b", "Splash 3");
        });
        await sent(1);
        await settle(0, text("down", 503));
        await sent(2);
        await settle(1, ok());
        await waitFor(() => expect(cacheLevel("b")).toBe("Splash 3"));
        expect(cacheLevel("a")).toBe("Splash 4");
    });

    it("different classes are independent: the second class is sent while the first is still in flight", async () => {
        const { result } = setup();
        act(() => {
            result.current.handleStudentLevelChange("a", "Splash 5");
            result.current.handleStudentLevelChange("d", "Splash 7");
        });
        await sent(2);
        expect(calls).toHaveLength(2);
    });

    it("responses for two classes arriving in reverse order both reach the cache (each write is rebuilt from the cache itself)", async () => {
        const { result } = setup();
        act(() => {
            result.current.handleStudentLevelChange("a", "Splash 5");
            result.current.handleStudentLevelChange("d", "Splash 7");
        });
        await sent(2);
        // The two hashes finish in either order, so find each request by its content.
        const forA = calls.findIndex((c) => String(c.init?.body).includes(HASH_PAT));
        const forD = 1 - forA;
        await settle(forD, ok());
        expect(cacheLevel("d")).toBe("Splash 7");
        expect(cacheLevel("a")).toBe("Splash 4");
        await settle(forA, ok());
        expect(cacheLevel("a")).toBe("Splash 5");
        expect(cacheLevel("d")).toBe("Splash 7");
        await waitFor(() => expect(result.current.saveStates["1001"]?.status).toBe("saved"));
    });

    it("a class change made while a swimmer save is in flight waits behind it", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        act(() => result.current.handleClassLevelChange("1001", "Splash 3"));
        await new Promise((r) => setTimeout(r, 30));
        expect(calls).toHaveLength(1);
        await settle(0, ok());
        await sent(2);
        expect(calls[1].url).toBe("/api/roster-edits/class");
    });

    // characterization: current behaviour, see report
    it("after the class change confirms, the cache holds the class level for everyone, including a swimmer edit confirmed just before", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        act(() => result.current.handleClassLevelChange("1001", "Splash 3"));
        await sent(1);
        await settle(0, ok());
        await sent(2);
        await settle(1, ok());
        await waitFor(() => expect(cacheLevel("a")).toBe("Splash 3"));
        expect(cacheLevel("b")).toBe("Splash 3");
        expect(cacheLevel("d")).toBe("Splash 6");
    });
});

describe("errors", () => {
    it.each([[401, "Unauthorized"], [403, "Forbidden"], [500, ""], [404, "not found"]])(
        "a %i answer shows the same fixed text (the response body is not shown), keeps the screen, leaves the cache alone, and logs to the console",
        async (status, body) => {
            const { result } = setup();
            act(() => result.current.handleStudentLevelChange("c", "Splash 5"));
            await sent(1);
            await settle(0, text(body, status));
            await waitFor(() => expect(result.current.saveStates["1001"]?.failures).toHaveLength(1));
            expect(result.current.saveStates["1001"]).toEqual({
                status: "",
                failures: [{ target: "c", message: "Couldn't save Quote Fake's level (Splash 5). Check your connection, then press Retry." }],
            });
            expect(screenLevel(result, "c")).toBe("Splash 5");
            expect(cacheLevel("c")).toBe("Splash 4");
            expect(console.error).toHaveBeenCalledWith("Failed to save roster level edit", expect.any(Error));
            expect((vi.mocked(console.error).mock.calls[0][1] as Error).message).toBe(body || "Request failed");
        },
    );

    it("a network failure gets the same text", async () => {
        const { result } = setup();
        act(() => result.current.handleClassLevelChange("1001", "Splash 5"));
        await sent(1);
        await act(async () => { calls[0].reject(new TypeError("Failed to fetch")); await new Promise((r) => setTimeout(r, 0)); });
        await waitFor(() => expect(result.current.saveStates["1001"]?.failures).toHaveLength(1));
        expect(result.current.saveStates["1001"].failures[0]).toEqual({
            target: "class",
            message: "Couldn't save the class level (Splash 5). Check your connection, then press Retry.",
        });
    });

    it("Set all failing says 'Couldn't set all swimmers to <level>'", async () => {
        const { result } = setup();
        act(() => result.current.handleSetAllToLevel("1001", "Splash 3"));
        await sent(1);
        await settle(0, text("", 500));
        await waitFor(() => expect(result.current.saveStates["1001"]?.failures).toHaveLength(1));
        expect(result.current.saveStates["1001"].failures[0].message).toBe(
            "Couldn't set all swimmers to Splash 3. Check your connection, then press Retry.",
        );
    });

    it("Retry sends the identical request again and a success clears the failure and fills the cache", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        await settle(0, text("", 500));
        await waitFor(() => expect(result.current.saveStates["1001"]?.failures).toHaveLength(1));
        act(() => result.current.retrySave("1001", "a"));
        await sent(2);
        expect(calls[1].url).toBe(calls[0].url);
        expect(calls[1].init?.body).toBe(calls[0].init?.body);
        await settle(1, ok());
        await waitFor(() => expect(result.current.saveStates["1001"]).toEqual({ status: "saved", failures: [] }));
        expect(cacheLevel("a")).toBe("Splash 5");
    });

    it("there is no automatic retry: nothing else is sent after a failure however long we wait", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        await settle(0, text("", 500));
        await new Promise((r) => setTimeout(r, 1800));
        expect(calls).toHaveLength(1);
    });

    it("a new edit of the same swimmer replaces the failed one: the failure stays listed and Retry for it no longer does anything while the new save is in flight", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        await settle(0, text("", 500));
        await waitFor(() => expect(result.current.saveStates["1001"]?.failures).toHaveLength(1));
        act(() => result.current.handleStudentLevelChange("a", "Splash 2"));
        await sent(2);
        expect(JSON.parse(String(calls[1].init?.body)).level).toBe("Splash 2");
        act(() => result.current.retrySave("1001", "a"));
        await new Promise((r) => setTimeout(r, 30));
        expect(calls).toHaveLength(2);
    });

    it("after a failed class save the cache is rebuilt from GET /api/roster-edits?sessionId=<id>; the screen keeps the change", async () => {
        const { result } = setup();
        act(() => result.current.handleClassLevelChange("1001", "Splash 5"));
        await sent(1);
        await settle(0, text("", 500));
        await sent(2);
        expect(calls[1].url).toBe("/api/roster-edits?sessionId=sess-1");
        expect(calls[1].init?.method).toBeUndefined();
        await settle(1, new Response(JSON.stringify({
            rosterEdits: [{ code: "1001", level: "Splash 3" }],
            studentEdits: [{ code: "1001", student_name_hash: HASH_PAT, level: "Splash 6" }],
        }), { status: 200 }));
        await waitFor(() => expect(cacheLevel("a")).toBe("Splash 6"));
        expect(cacheLevel("b")).toBe("Splash 3");
        expect(cacheLevel("d")).toBe("Splash 6");
        expect(screenLevel(result, "b")).toBe("Splash 5");
    });

    it("a failing reload after a failed class save is only logged ('Failed to reload saved levels')", async () => {
        const { result } = setup();
        act(() => result.current.handleClassLevelChange("1001", "Splash 5"));
        await sent(1);
        await settle(0, text("", 500));
        await sent(2);
        await settle(1, text("", 500));
        await waitFor(() => expect(console.error).toHaveBeenCalledWith("Failed to reload saved levels", expect.any(Error)));
        expect(cacheLevel("a")).toBe("Splash 4");
    });

    it("a failed swimmer save does not reload anything", async () => {
        const { result } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        await settle(0, text("", 500));
        await new Promise((r) => setTimeout(r, 30));
        expect(calls).toHaveLength(1);
    });
});

describe("late responses", () => {
    // characterization: current behaviour, see report
    it("a response that arrives after unmount still writes the confirmed edit to the cache but sets no state", async () => {
        const { result, unmount } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        unmount();
        await settle(0, ok());
        expect(cacheLevel("a")).toBe("Splash 5");
        expect(console.error).not.toHaveBeenCalled();
    });

    it("a failure that arrives after unmount sets no state and is only logged", async () => {
        const { result, unmount } = setup();
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        unmount();
        await settle(0, text("", 500));
        expect(cacheLevel("a")).toBe("Splash 4");
        expect(console.error).toHaveBeenCalledTimes(1);
    });

    // characterization: current behaviour, see report
    it("a response that arrives after the selected day changed is written to the day the edit was made on, not the new day", async () => {
        const { result, rerender } = setup();
        setStudentsForDay("Fr", [student("a", "Pat Fake", { day: "Fr" })], SESSION);
        act(() => result.current.handleStudentLevelChange("a", "Splash 5"));
        await sent(1);
        rerender({ day: "Fr" });
        await settle(0, ok());
        expect(cacheLevel("a", "Th")).toBe("Splash 5");
        expect(cacheLevel("a", "Fr")).toBe("Splash 4");
    });

    it("the reload after a failed class save is skipped when the page has gone", async () => {
        const { result, unmount } = setup();
        act(() => result.current.handleClassLevelChange("1001", "Splash 5"));
        await sent(1);
        await settle(0, text("", 500));
        await sent(2);
        unmount();
        await settle(1, new Response(JSON.stringify({ rosterEdits: [{ code: "1001", level: "Splash 3" }], studentEdits: [] }), { status: 200 }));
        expect(cacheLevel("b")).toBe("Splash 4");
    });
});
