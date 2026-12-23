// The shared session loader: identity of a read, deduplication of concurrent reads only, no cache after delivery,
// late answers after an identity change, copies per caller, write epoch, and that nothing is ever stored.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifySessionDataWritten } from "../../../lib/sessionDataEvents";
import { sweepOnIdentityChange } from "../../identityCleanup";
import {
    clearSessionLoader, isSupersededRead, SupersededReadError,
    loadCurrentSession, loadTeamSessions, sessionLoaderStats,
} from "./sessionsLoader";

const m = vi.hoisted(() => ({ current: vi.fn(), team: vi.fn() }));
vi.mock("../../../lib/serverApi", () => ({
    sessionsApi: { current: m.current }, fetchTeamSessions: m.team,
}));

const S1 = "00000000-0000-4000-8000-0000000000b1";
const S2 = "00000000-0000-4000-8000-0000000000b2";
const scope = { generation: 1, userId: "User-A" };
const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};
const answer = (centre_name: string) => ({
    session: { id: S1, centre_name },
    instructors: [{ display_name: "Zelda Quillfeather" }],
    access: { mode: "responsible" },
});

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
    for (const fn of Object.values(m)) fn.mockReset();
    clearSessionLoader();
});
afterEach(() => vi.useRealTimers());

describe("identity of a read", () => {
    it("the same identity in flight is one request, and every caller gets an answer", async () => {
        const d = deferred<unknown>();
        m.current.mockReturnValue(d.promise);
        const calls = [loadCurrentSession(scope, S1), loadCurrentSession(scope, S1), loadCurrentSession({ ...scope, userId: "user-a" }, S1)];
        expect(m.current).toHaveBeenCalledTimes(1); // user id is compared in lower case
        d.resolve(answer("POOL"));
        const results = await Promise.all(calls);
        expect(results.map((r) => (r as ReturnType<typeof answer>).session.centre_name)).toEqual(["POOL", "POOL", "POOL"]);
        expect(sessionLoaderStats().inflight).toBe(0);
    });

    it.each([
        ["generation", () => loadCurrentSession({ ...scope, generation: 2 }, S1)],
        ["user", () => loadCurrentSession({ ...scope, userId: "user-b" }, S1)],
        ["session", () => loadCurrentSession(scope, S2)],
    ])("a different %s is a different read", async (_name, other) => {
        m.current.mockImplementation(() => new Promise(() => {}));
        void loadCurrentSession(scope, S1);
        void other();
        expect(m.current).toHaveBeenCalledTimes(2);
    });

    it("shares reads across UTC midnight but starts a fresh check at Toronto midnight", () => {
        m.current.mockImplementation(() => new Promise(() => {}));
        vi.setSystemTime(new Date("2026-12-15T23:30:00Z")); // 18:30 Toronto, Dec 15
        void loadCurrentSession(scope, S1);
        vi.setSystemTime(new Date("2026-12-16T04:30:00Z")); // 23:30 Toronto, Dec 15
        void loadCurrentSession(scope, S1);
        expect(m.current).toHaveBeenCalledTimes(1);
        vi.setSystemTime(new Date("2026-12-16T05:00:01Z")); // 00:00 Toronto, Dec 16
        void loadCurrentSession(scope, S1);
        expect(m.current).toHaveBeenCalledTimes(2);
    });

    it("scopes team lists by team, account and generation separately from session details", () => {
        m.current.mockImplementation(() => new Promise(() => {}));
        m.team.mockImplementation(() => new Promise(() => {}));
        void loadCurrentSession(scope, S1);
        void loadTeamSessions(scope, S1);
        void loadTeamSessions(scope, S1);
        void loadTeamSessions(scope, S2);
        void loadTeamSessions({ ...scope, userId: "user-b" }, S1);
        void loadTeamSessions({ ...scope, generation: 2 }, S1);
        expect(m.team.mock.calls).toEqual([[S1], [S2], [S1], [S1]]);
        expect(m.current.mock.calls).toEqual([[S1]]);
    });
});

describe("only concurrent reads are shared", () => {
    it("after the answer arrived the next ask is a fresh read (nothing is cached)", async () => {
        m.current.mockResolvedValueOnce(answer("FIRST")).mockResolvedValueOnce(answer("SECOND"));
        expect(((await loadCurrentSession(scope, S1)) as ReturnType<typeof answer>).session.centre_name).toBe("FIRST");
        expect(((await loadCurrentSession(scope, S1)) as ReturnType<typeof answer>).session.centre_name).toBe("SECOND");
        expect(m.current).toHaveBeenCalledTimes(2);
    });

    it("a failure is delivered to every caller and then forgotten", async () => {
        const d = deferred<unknown>();
        m.current.mockReturnValueOnce(d.promise).mockResolvedValueOnce(answer("AFTER"));
        const a = loadCurrentSession(scope, S1);
        const b = loadCurrentSession(scope, S1);
        d.reject(new Error("Forbidden"));
        await expect(a).rejects.toThrow("Forbidden");
        await expect(b).rejects.toThrow("Forbidden");
        expect(sessionLoaderStats().inflight).toBe(0);
        expect(((await loadCurrentSession(scope, S1)) as ReturnType<typeof answer>).session.centre_name).toBe("AFTER");
    });

    it("every caller gets its own copy", async () => {
        m.current.mockResolvedValue(answer("POOL"));
        const [a, b] = (await Promise.all([loadCurrentSession(scope, S1), loadCurrentSession(scope, S1)])) as ReturnType<typeof answer>[];
        a.instructors.push({ display_name: "changed" });
        expect(b.instructors).toHaveLength(1);
        expect(a).not.toBe(b);
    });
});

describe("late answers and writes", () => {
    it("an answer that arrives after an identity change is never delivered: the caller gets the superseded sentinel", async () => {
        const d = deferred<unknown>();
        m.current.mockReturnValueOnce(d.promise);
        const delivered = vi.fn();
        void loadCurrentSession(scope, S1).then(delivered, delivered);
        sweepOnIdentityChange(); // what the identity middleware runs
        expect(sessionLoaderStats().inflight).toBe(0);
        d.resolve(answer("OLD-ACCOUNT"));
        await vi.advanceTimersByTimeAsync(10);
        // the waiting caller gets the fixed sentinel, never the old account's data
        expect(delivered).toHaveBeenCalledTimes(1);
        const outcome = delivered.mock.calls[0][0];
        expect(isSupersededRead(outcome)).toBe(true);
        expect(JSON.stringify(outcome)).not.toContain("OLD-ACCOUNT");
        // the new identity reads for itself, never joining the old read
        m.current.mockResolvedValueOnce(answer("NEW"));
        expect(((await loadCurrentSession({ ...scope, generation: 2 }, S1)) as ReturnType<typeof answer>).session.centre_name).toBe("NEW");
        expect(m.current).toHaveBeenCalledTimes(2);
    });

    it("a failure that arrives after an identity change is replaced by the sentinel too", async () => {
        const d = deferred<unknown>();
        m.current.mockReturnValueOnce(d.promise);
        const delivered = vi.fn();
        void loadCurrentSession(scope, S1).then(delivered, delivered);
        sweepOnIdentityChange();
        d.reject(new Error("Forbidden for the old account"));
        await vi.advanceTimersByTimeAsync(10);
        const outcome = delivered.mock.calls[0][0];
        expect(outcome).toBeInstanceOf(SupersededReadError);
        expect((outcome as Error).message).toBe("superseded"); // fixed text, none from the server
    });

    it("a successful write ends joining: a read started after it is a new request, readers already waiting still get their answer", async () => {
        const d = deferred<unknown>();
        m.current.mockReturnValueOnce(d.promise).mockResolvedValueOnce(answer("AFTER-WRITE"));
        const before = loadCurrentSession(scope, S1);
        notifySessionDataWritten("session");
        const after = loadCurrentSession(scope, S1);
        expect(m.current).toHaveBeenCalledTimes(2);
        expect(((await after) as ReturnType<typeof answer>).session.centre_name).toBe("AFTER-WRITE");
        d.resolve(answer("BEFORE-WRITE"));
        expect(((await before) as ReturnType<typeof answer>).session.centre_name).toBe("BEFORE-WRITE");
    });

    it.each(["session", "share", "schematic"] as const)("a %s write bumps the epoch once", (kind) => {
        const before = sessionLoaderStats().writeEpoch;
        notifySessionDataWritten(kind);
        expect(sessionLoaderStats().writeEpoch).toBe(before + 1);
    });

    it("holds no data once everything settled", async () => {
        m.current.mockResolvedValue(answer("POOL"));
        await loadCurrentSession(scope, S1);
        expect(sessionLoaderStats()).toMatchObject({ inflight: 0 });
    });
});
