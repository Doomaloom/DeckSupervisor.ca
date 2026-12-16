// The real background refresh path of the auth client (`refreshStoredSession`, driven by its timer):
// a network or provider outage keeps the session (no identity change); an "Unauthorized" answer signs
// out (one identity change). Complements the explicit refreshSession() test in store.exit.accounts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentSession, refreshSession, signInWithPassword, signOut } from "../../../lib/auth/authClient";
import { startStoreBridge } from "../../../state/bridge/storeBridge";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { createStoreRecorder } from "../../../test/storeRecorder";
import { createAppStore } from "../../store";

const ACCOUNT: Account = {
    id: "user-r", email: "rhea.r@example.invalid", first: "Rhea", last: "R",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "Pool",
    teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "Team",
};
const HOUR = 3605_000; // expiry (1 h) plus the client's 5 s grace

let backend: ReturnType<typeof createAccountBackend>;
let recorder: ReturnType<typeof createStoreRecorder>;
let store: ReturnType<typeof createAppStore>;
let stop: () => void;

const identityChanges = () => recorder.actions.filter((a) => a.type === "auth/identityChanged").length;
const sessionChecks = () => backend.fake.callsTo("GET /api/auth/session").length;

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    backend = createAccountBackend([ACCOUNT]);
    recorder = createStoreRecorder({ markers: [ACCOUNT.id, ACCOUNT.email] });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    stop = startStoreBridge(store).stop;
    await refreshSession(); // bootstrap: guest, first answer
    await signInWithPassword(ACCOUNT.email, PASSWORD); // guest -> account: generation 1
    expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 1 });
});
afterEach(async () => {
    stop();
    await signOut().catch(() => {});
    vi.useRealTimers();
    recorder.restoreConsole();
});

describe("background session check", () => {
    it("under a provider outage the session is kept: no identity change, no generation increment, no API reset, and it tries again", async () => {
        const checksBefore = sessionChecks();
        const resets = recorder.actions.filter((a) => a.type === "api/resetApiState").length;
        backend.setOutage(true);
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sessionChecks()).toBe(checksBefore + 1);
        expect(getCurrentSession()?.user.id).toBe(ACCOUNT.id);
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 1 });
        expect(identityChanges()).toBe(1);
        await vi.advanceTimersByTimeAsync(60_000); // the client's minimum retry interval
        expect(sessionChecks()).toBe(checksBefore + 2);
        expect(store.getState().auth.generation).toBe(1);
        expect(recorder.actions.filter((a) => a.type === "api/resetApiState").length).toBe(resets);
        expect(recorder.scan()).toEqual({});
    });

    it("an Unauthorized answer signs out: exactly one identity change, and no further checks", async () => {
        backend.setServerUser(null); // the cookie no longer maps to a session
        const checksBefore = sessionChecks();
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sessionChecks()).toBe(checksBefore + 1);
        expect(getCurrentSession()).toBeNull();
        expect(store.getState().auth).toMatchObject({ status: "guest", generation: 2 });
        expect(identityChanges()).toBe(2);
        await vi.advanceTimersByTimeAsync(10 * HOUR);
        expect(sessionChecks()).toBe(checksBefore + 1);
        expect(store.getState().auth.generation).toBe(2);
    });

    it("a still-valid answer for the same user is a refresh: nothing changes", async () => {
        const checksBefore = sessionChecks();
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sessionChecks()).toBe(checksBefore + 1);
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 1 });
        expect(identityChanges()).toBe(1);
    });
});
