// The shared classes loader (outside Redux): sharing, nothing kept after settling, failures not cached, copies,
// key (generation, lower-cased session id), identity sweep.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sweepOnIdentityChange } from "../identityCleanup";
import { MARKERS } from "../../test/storeRecorder";
import { loadInstructorClasses, pendingInstructorClassReads, StaleInstructorRead } from "./instructorClasses";

const api = vi.hoisted(() => ({ fetchInstructorClasses: vi.fn() }));
vi.mock("../../lib/serverApi", () => api);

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
        expect(pendingInstructorClassReads()).toBe(0);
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
        expect(pendingInstructorClassReads()).toBe(0);
    });
    it("a synchronous throw of the service is a rejection, not an exception", async () => {
        api.fetchInstructorClasses.mockReset().mockImplementation(() => { throw new Error("boom"); });
        await expect(loadInstructorClasses(0, S)).rejects.toThrow("boom");
        expect(pendingInstructorClassReads()).toBe(0);
    });
});
