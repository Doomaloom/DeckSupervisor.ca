// F5 (instructor, lesson plans): the outside-the-store lesson plan cache (`lib/cache/lessonPlanCache.ts`) is the loader.
// Its own tests (lib/cache/lessonPlanCache.test.ts) pin cloning, five-minute completion-based expiry, save/read ordering,
// failure eviction and guest bypass, and run unchanged. Here: what F5 adds, namely that the store's identity change also
// empties it, that a plan of one account is never served to another (markers), that nothing of a plan reaches the store,
// and that a same-user refresh keeps it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "../../store";
import { fetchLessonPlan, saveLessonPlan, type LessonPlan } from "../../../lib/serverApi";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { authResolved, identityChanged } from "../../../state/actions";
import { scopeSelectionsLoaded } from "../../../state/slices/selectionSlice";
import { gate, installFakeBackend, jsonResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, MARKERS } from "../../../test/storeRecorder";

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const CLASS = "00000000-0000-4000-8000-0000000000c1";
const WEEK = "2026-10-05";
const url = `/api/instructor/sessions/${SESSION}/classes/${CLASS}/plans/${WEEK}`;
const planOf = (text: string): LessonPlan => ({
    session_id: SESSION, class_id: CLASS, week: WEEK, updated_at: "2026-10-01T00:00:00Z",
    rows: [{ skill: "Swim", activity: text, location: "Lane 1", duration: 10 }],
});
const read = () => fetchLessonPlan(SESSION, CLASS, WEEK);

let backend: ReturnType<typeof installFakeBackend>;
let store: ReturnType<typeof createAppStore>;
let recorder: ReturnType<typeof createStoreRecorder>;
const signIn = () => {
    store.dispatch(authResolved("authenticated"));
    store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
};
const gets = () => backend.calls.filter((c) => c.method === "GET").length;

beforeEach(() => {
    setStorageScope("guest");
    setStorageScope("account-a");
    backend = installFakeBackend();
    recorder = createStoreRecorder();
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    signIn();
    backend.route(`GET ${url}`, () => jsonResponse({ plan: planOf(MARKERS.freeText) }));
});
afterEach(() => {
    recorder.restoreConsole();
    vi.restoreAllMocks();
    setStorageScope("guest");
});

describe("identity", () => {
    it("an identity change in the store empties the cache even when the storage scope did not change", async () => {
        await read();
        await read();
        expect(gets()).toBe(1);
        store.dispatch(identityChanged("authenticated"));
        await read();
        expect(gets()).toBe(2);
    });

    it("a same-user token refresh (no identity change) keeps the cached plan", async () => {
        await read();
        store.dispatch(authResolved("authenticated"));
        await read();
        expect(gets()).toBe(1);
    });

    it("account A's plan is never served to account B, in either order of the two switches", async () => {
        const first = await read();
        expect(JSON.stringify(first)).toContain(MARKERS.freeText);
        backend.route(`GET ${url}`, () => jsonResponse({ plan: planOf("account B plan") }));
        // The store moves first (the bridge is the first listener), then the storage scope.
        store.dispatch(identityChanged("authenticated"));
        setStorageScope("account-b");
        const second = await read();
        expect(JSON.stringify(second)).not.toContain(MARKERS.freeText);
        expect(second.plan!.rows[0].activity).toBe("account B plan");
        // And back: A's plan is read again, not remembered.
        backend.route(`GET ${url}`, () => jsonResponse({ plan: planOf("account A again") }));
        store.dispatch(identityChanged("authenticated"));
        setStorageScope("account-a");
        expect((await read()).plan!.rows[0].activity).toBe("account A again");
        expect(gets()).toBe(3);
    });

    it("a read that completes after the identity changed is delivered to its caller but never cached for anyone", async () => {
        const hold = gate<void>();
        backend.route(`GET ${url}`, async () => {
            await hold.promise;
            return jsonResponse({ plan: planOf(MARKERS.freeText) });
        });
        const running = read();
        await vi.waitFor(() => expect(gets()).toBe(1));
        store.dispatch(identityChanged("authenticated"));
        setStorageScope("account-b");
        backend.route(`GET ${url}`, () => jsonResponse({ plan: planOf("account B plan") }));
        hold.release();
        await running;
        expect((await read()).plan!.rows[0].activity).toBe("account B plan");
        expect(gets()).toBe(2);
    });

    it("a save that completes after the identity changed is not cached either", async () => {
        const hold = gate<void>();
        backend.route(`PUT ${url}`, async () => {
            await hold.promise;
            return jsonResponse({ plan: planOf(MARKERS.freeText) });
        });
        const saving = saveLessonPlan(SESSION, CLASS, WEEK, planOf("x").rows);
        await vi.waitFor(() => expect(backend.calls.some((c) => c.method === "PUT")).toBe(true));
        store.dispatch(identityChanged("authenticated"));
        hold.release();
        await saving;
        backend.route(`GET ${url}`, () => jsonResponse({ plan: planOf("fresh") }));
        expect((await read()).plan!.rows[0].activity).toBe("fresh");
    });

    it("guest reads are never cached and reach the network every time", async () => {
        setStorageScope("guest");
        await read();
        await read();
        expect(gets()).toBe(2);
    });
});

describe("what reaches the store", () => {
    it("lesson plan text, markers and keys never appear in an action, the state, the cache keys or the console", async () => {
        backend.route(`PUT ${url}`, () => jsonResponse({ plan: planOf(MARKERS.name) }));
        await read();
        await saveLessonPlan(SESSION, CLASS, WEEK, planOf(MARKERS.name).rows);
        store.dispatch(identityChanged("authenticated"));
        expect(recorder.scan()).toEqual({});
        expect(Object.keys(store.getState().api.queries)).toEqual([]);
    });

    it("clones on read: editing a returned plan changes nothing in the cache", async () => {
        const first = await read();
        first.plan!.rows[0].activity = "edited locally";
        expect(JSON.stringify(await read())).toContain(MARKERS.freeText);
        expect(gets()).toBe(1);
    });
});
