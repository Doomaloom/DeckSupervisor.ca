import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRemoteSignOut, bootstrapAuthSession, refreshSession, onAuthSessionChanged, getCurrentSession, signInWithPassword, signOut } from "./authClient";

const user = { id: "u1", email: "a@b.c" };

function sessionResponse(expiresAt: number) {
    return new Response(
        JSON.stringify({
            session: {
                token_type: "bearer",
                expires_in: 3600,
                expires_at: expiresAt,
                user,
            },
        }),
        { status: 200 },
    );
}

describe("authClient background refresh", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    });

    afterEach(async () => {
        vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
        await signOut();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it.each([404, 405, 501])("checks the session once when the bootstrap route is missing (%i)", async status => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(new Response(null, { status }))
            .mockResolvedValueOnce(sessionResponse(1));
        vi.stubGlobal("fetch", fetchMock);

        await expect(bootstrapAuthSession("home")).resolves.toMatchObject({ user });
        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
            "/api/account/bootstrap?include=home", "/api/auth/session",
        ]);
    });

    it.each([401, 403, 429, 503])("does not retry a refused or unavailable account bootstrap (%i)", async status => {
        const fetchMock = vi.fn().mockResolvedValue(new Response("Unavailable", { status }));
        vi.stubGlobal("fetch", fetchMock);
        const start = bootstrapAuthSession("home");
        if (status === 401) await expect(start).resolves.toBeNull();
        else await expect(start).rejects.toMatchObject({ status });
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/account/bootstrap?include=home", expect.any(Object));
        expect(getCurrentSession()).toBeNull();
    });

    it("does not request the legacy route if another tab signed out during bootstrap", async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response("Not found", { status: 404 }));
        vi.stubGlobal("fetch", fetchMock);
        const start = bootstrapAuthSession("account");
        handleRemoteSignOut();
        await expect(start).resolves.toBeNull();
        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it.each(["timer", "explicit", "bootstrap"])("orders logout after a deferred %s check", async mode => {
        let resolve!: (response: Response) => void;
        const pending = new Promise<Response>(done => { resolve = done; });
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(sessionResponse(1))
            .mockReturnValueOnce(pending)
            .mockResolvedValueOnce(new Response(null, { status: 204 }));
        vi.stubGlobal("fetch", fetchMock);
        await signInWithPassword(user.email, "pw");
        const listener = vi.fn();
        const stop = onAuthSessionChanged(listener);
        if (mode === "timer") await vi.advanceTimersByTimeAsync(60_000);
        const check = mode === "bootstrap" ? bootstrapAuthSession() : refreshSession();
        const done = signOut();
        expect(getCurrentSession()).toBeNull();
        await expect(refreshSession()).resolves.toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        resolve(sessionResponse(2));
        await expect(check).resolves.toBeNull();
        await done;
        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
            "/api/auth/sign-in", "/api/auth/session", "/api/auth/sign-out",
        ]);
        expect(listener.mock.calls).toEqual([[null]]);
        expect(getCurrentSession()).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
        stop();
    });

    it("forgets the session on remote logout even if a cookie check finishes later", async () => {
        let finish!: (response: Response) => void;
        const fetchMock = vi.fn().mockResolvedValueOnce(sessionResponse(1))
            .mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
        vi.stubGlobal("fetch", fetchMock);
        await signInWithPassword(user.email, "pw");
        const listener = vi.fn();
        const stop = onAuthSessionChanged(listener);
        const pending = bootstrapAuthSession();
        handleRemoteSignOut();
        finish(sessionResponse(2));
        await expect(pending).resolves.toBeNull();
        expect(getCurrentSession()).toBeNull();
        expect(listener.mock.calls).toEqual([[null]]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);
        stop();
    });

    it("asks the server to store refreshed cookies after the token expires", async () => {
        const now = Math.floor(Date.now() / 1000);
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(sessionResponse(now + 3600))
            .mockResolvedValueOnce(sessionResponse(now + 7200));
        vi.stubGlobal("fetch", fetchMock);

        await signInWithPassword("a@b.c", "pw");
        expect(fetchMock).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(3600 * 1000);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(6000);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/session");
        expect(getCurrentSession()?.expires_at).toBe(now + 7200);
    });

    it("keeps the session when the refresh fails for a non-auth reason", async () => {
        const now = Math.floor(Date.now() / 1000);
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(sessionResponse(now + 3600))
            .mockResolvedValueOnce(new Response("Bad gateway", { status: 503 }));
        vi.stubGlobal("fetch", fetchMock);

        await signInWithPassword("a@b.c", "pw");
        await vi.advanceTimersByTimeAsync(3606 * 1000);
        expect(getCurrentSession()).not.toBeNull();
    });

    it("signs out when the server says Unauthorized", async () => {
        const now = Math.floor(Date.now() / 1000);
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(sessionResponse(now + 3600))
            .mockResolvedValueOnce(new Response("Unauthorized\n", { status: 401 }));
        vi.stubGlobal("fetch", fetchMock);

        await signInWithPassword("a@b.c", "pw");
        await vi.advanceTimersByTimeAsync(3606 * 1000);
        expect(getCurrentSession()).toBeNull();
    });
});
