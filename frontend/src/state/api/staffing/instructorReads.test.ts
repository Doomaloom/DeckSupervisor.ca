// The shared classes loader (outside Redux): sharing, nothing kept after settling, failures not cached, copies,
// key (generation, lower-cased session id), identity sweep.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sweepOnIdentityChange } from "../../identityCleanup";
import { MARKERS } from "../../../test/storeRecorder";
import { loadInstructorClasses, loadInstructorSessions, pendingInstructorReads, StaleInstructorRead } from "./instructorReads";

const api = vi.hoisted(() => ({ fetchInstructorClasses: vi.fn(), fetchInstructorSessions: vi.fn() }));
vi.mock("../../../lib/serverApi", () => api);

const S = "00000000-0000-4000-8000-0000000000A1";
const row = (instructor: string) => ({ id: "c", session_id: S, assignment_id: "a", instructor, code: "C", level: "L", start_time: "09:00", end_time: "10:00" });
const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};

beforeEach(() => {
    api.fetchInstructorClasses.mockReset().mockImplementation(async () => ({ classes: [row(MARKERS.name)] }));
});

describe("instructor classes loader", () => {
    it("concurrent reads of one key share one request and get independent copies", async () => {
        const [a, b] = await Promise.all([loadInstructorClasses(0, S), loadInstructorClasses(0, S)]);
        expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(1);
        expect(api.fetchInstructorClasses).toHaveBeenCalledWith(S);
        a.classes[0].instructor = "edited";
        expect(b.classes[0].instructor).toBe(MARKERS.name);
    });
    it("keeps nothing after the request settles: the next read asks again", async () => {
        await loadInstructorClasses(0, S);
        expect(pendingInstructorReads()).toBe(0);
        await loadInstructorClasses(0, S);
        expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(2);
    });
    it("a failure is shared with the joined readers, then forgotten", async () => {
        const hold = deferred<unknown>();
        api.fetchInstructorClasses.mockReset().mockImplementationOnce(() => hold.promise);
        const first = loadInstructorClasses(0, S);
        const second = loadInstructorClasses(0, S);
        hold.reject(new Error("Unable to load classes"));
        await expect(first).rejects.toThrow("Unable to load classes");
        await expect(second).rejects.toThrow("Unable to load classes");
        api.fetchInstructorClasses.mockResolvedValue({ classes: [] });
        expect(await loadInstructorClasses(0, S)).toEqual({ classes: [] });
        expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(2);
    });
    it("another generation or another session is another read; the id is compared in lower case", async () => {
        await Promise.all([loadInstructorClasses(0, S), loadInstructorClasses(1, S), loadInstructorClasses(0, "other"), loadInstructorClasses(0, S.toLowerCase())]);
        expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(3);
    });
    it("an answer that completes after an identity change is refused, and a read after it starts fresh", async () => {
        const hold = deferred<unknown>();
        api.fetchInstructorClasses.mockReset().mockImplementationOnce(() => hold.promise).mockResolvedValue({ classes: [] });
        const old = loadInstructorClasses(0, S);
        sweepOnIdentityChange();
        const next = loadInstructorClasses(0, S);
        hold.resolve({ classes: [row(MARKERS.name)] });
        await expect(old).rejects.toBeInstanceOf(StaleInstructorRead);
        expect(await next).toEqual({ classes: [] });
        expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(2);
        expect(pendingInstructorReads()).toBe(0);
    });
    it("a synchronous throw of the service is a rejection, not an exception", async () => {
        api.fetchInstructorClasses.mockReset().mockImplementation(() => { throw new Error("boom"); });
        await expect(loadInstructorClasses(0, S)).rejects.toThrow("boom");
        expect(pendingInstructorReads()).toBe(0);
    });

    it("the sessions read: concurrent reads share one request with their own copies, nothing is kept, a stale answer or failure is the marker", async () => {
        const session = { id: "s", session_day: "Monday", session_season: null, session_year: null, location: MARKERS.freeText, start_date: null, end_date: null, weeks: [] };
        api.fetchInstructorSessions.mockReset().mockResolvedValue({ sessions: [session] });
        const [a, b] = await Promise.all([loadInstructorSessions(0), loadInstructorSessions(0)]);
        expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(1);
        a.sessions[0].location = "edited";
        expect(b.sessions[0].location).toBe(MARKERS.freeText);
        expect(pendingInstructorReads()).toBe(0);
        const hold = deferred<unknown>();
        api.fetchInstructorSessions.mockReset().mockImplementationOnce(() => hold.promise);
        const old = loadInstructorSessions(0);
        sweepOnIdentityChange();
        hold.reject(new Error(`Failed ${MARKERS.token}`));
        await expect(old).rejects.toBeInstanceOf(StaleInstructorRead);
        expect(pendingInstructorReads()).toBe(0);
        api.fetchInstructorSessions.mockReset().mockResolvedValue({ sessions: "x" });
        await expect(loadInstructorSessions(1)).rejects.toThrow("Unable to load sessions");
    });

    it("the sessions of another generation are another read", async () => {
        api.fetchInstructorSessions.mockReset().mockResolvedValue({ sessions: [] });
        await Promise.all([loadInstructorSessions(0), loadInstructorSessions(1), loadInstructorSessions(0)]);
        expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(2);
    });
});

it("shares schedule reads only for the same generation, access revision and selection", async () => {
    const session = { id: S, session_day: "Monday", weeks: [] };
    api.fetchInstructorSessions.mockReset().mockResolvedValue({
        sessions: [session], classes: [{ ...row("Jo"), private: "unrelated" }],
    });
    const [first, twin] = await Promise.all([
        loadInstructorSessions(1, 0, S), loadInstructorSessions(1, 0, S), loadInstructorSessions(1, 1, S),
        loadInstructorSessions(1, 0),
    ]);
    expect(api.fetchInstructorSessions.mock.calls).toEqual([[S], [S], []]);
    expect(first.classes).toEqual([row("Jo")]);
    first.classes![0].instructor = "local";
    expect(twin.classes![0].instructor).toBe("Jo");
    expect(pendingInstructorReads()).toBe(0);
});
