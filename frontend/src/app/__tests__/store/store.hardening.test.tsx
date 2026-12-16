// Review follow-up tests: bridge isolation (S1), restart identity (S2), representability (S3),
// no storage writes (S5), atomic identity reset (S6), opt-in bridge in customRender.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import type { Middleware } from "@reduxjs/toolkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signOut as clientSignOut, signInWithPassword } from "../../../lib/auth/authClient";
import { getStorageScope, setStorageScope } from "../../../lib/storage/storageScope";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setCurrentTeamId } from "../../../lib/storage/teamStorage";
import { setCurrentTermKey } from "../../../lib/storage/termStorage";
import { baseApi } from "../../../state/api/baseApi";
import { identityChanged } from "../../../state/actions";
import { type BridgeSources, browserBridgeSources, startStoreBridge } from "../../../state/bridge/storeBridge";
import { safeId, safeTermKey } from "../../../state/safeValues";
import {
    selectDaySelection,
    selectSessionSelection,
    selectTeamSelection,
    selectTermSelection,
} from "../../../state/selectors";
import { type Account, createAccountBackend, type DisplayLog, FacadeProbe, PASSWORD, type ProbeHandles } from "../../../test/accountHarness";
import { customRender } from "../../../test/render";
import { createStoreRecorder } from "../../../test/storeRecorder";
import { AuthProvider } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import { createTermKey, parseTermKey } from "../../hooks/useCurrentTerm";

const SESSION = "00000000-0000-4000-8000-0000000000b1";
const TEAM = "00000000-0000-4000-8000-0000000000c1";
const ACCOUNT: Account = {
    id: "user-h", email: "hana.h@example.invalid", first: "Hana", last: "H",
    sessionId: SESSION, location: "Pool", teamId: TEAM, teamName: "Team",
};

function silentConsole() {
    const lines: unknown[][] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((l) =>
        vi.spyOn(console, l).mockImplementation((...a: unknown[]) => void lines.push(a))
    );
    return { lines, restore: () => spies.forEach((s) => s.mockRestore()) };
}

beforeEach(() => {
    sessionStorage.clear();
    setStorageScope("guest");
});
afterEach(async () => {
    vi.restoreAllMocks();
    await clientSignOut().catch(() => {});
});

// ---------------------------------------------------------------------------------------------
describe("S1: a failing bridge never breaks its host", () => {
    const throwingMiddleware = (types: string[] | "*"): Middleware => () => (next) => (action) => {
        const type = (action as { type?: string }).type ?? "";
        if ((types === "*" && /^(auth|selection|dirty)\//.test(type)) || (types !== "*" && types.includes(type))) {
            throw new Error("forced bridge failure Zelda Quillfeather");
        }
        return next(action);
    };

    const TYPES = [
        "auth/resolved",
        "auth/identityChanged",
        "selection/scopeSelectionsLoaded",
        "selection/sessionSelected",
        "selection/teamSelected",
        "selection/termSelected",
        "dirty/instructorDraftDirtyChanged",
    ];

    const CASES: { name: string; types: string[] | "*" }[] = [
        ...TYPES.map((t) => ({ name: t, types: [t] })),
        { name: "every bridge action", types: "*" },
    ];
    it.each(CASES)(
        "forced throw on $name: the app mounts, AuthProvider gets the session, sign-in resolves, nothing reaches the console",
        async ({ types }) => {
            const backend = createAccountBackend([ACCOUNT]);
            void backend;
            const out = silentConsole();
            const store = createAppStore(undefined, { extraMiddleware: [throwingMiddleware(types)] });
            const log: DisplayLog = [];
            const handles: ProbeHandles = {};
            const view = render(
                <React.StrictMode>
                    <StoreProvider store={store}>
                        <AuthProvider>
                            <DayProvider>
                                <FacadeProbe log={log} handles={handles} />
                            </DayProvider>
                        </AuthProvider>
                    </StoreProvider>
                </React.StrictMode>,
            );
            await waitFor(() => expect(handles.auth?.loading).toBe(false));
            await act(async () => handles.auth!.signIn(ACCOUNT.email, PASSWORD)); // resolves (does not reject)
            await waitFor(() => expect(log.at(-1)).toContain('"user":"user-h"'));
            act(() => setCurrentSessionId(SESSION));
            act(() => setCurrentTeamId(TEAM));
            act(() => setCurrentTermKey("fall-2026"));
            act(() => void window.dispatchEvent(new CustomEvent("instructor-draft", { detail: true })));
            expect(handles.auth?.user?.id).toBe("user-h");
            expect(out.lines).toEqual([]);
            view.unmount();
            out.restore();
        },
    );

    function fakeThrowingSources(overrides: Partial<BridgeSources> = {}) {
        const live: Array<(...a: never[]) => void> = [];
        const reg = (l: (...a: never[]) => void) => {
            live.push(l);
            return () => void live.splice(live.indexOf(l), 1);
        };
        const sources: BridgeSources = {
            currentAuthUserId: () => null,
            onAuthUserChanged: reg as BridgeSources["onAuthUserChanged"],
            onScopeChanged: reg as BridgeSources["onScopeChanged"],
            onSessionChanged: reg as BridgeSources["onSessionChanged"],
            onTeamChanged: reg as BridgeSources["onTeamChanged"],
            onTermChanged: reg as BridgeSources["onTermChanged"],
            onInstructorDraft: reg as BridgeSources["onInstructorDraft"],
            currentScope: () => "guest",
            readSelections: () => ({ sessionId: "", teamId: "", termKey: "", day: "" }),
            ...overrides,
        };
        return { sources, fire: () => [...live].forEach((l) => (l as () => void)()) };
    }

    it("a store whose dispatch always throws: every listener swallows it, start-up does not throw, the store is untouched", () => {
        const out = silentConsole();
        const real = createAppStore();
        const before = real.getState();
        const store = { dispatch: () => { throw new Error("boom"); }, getState: real.getState };
        const fake = fakeThrowingSources();
        let handle!: ReturnType<typeof startStoreBridge>;
        expect(() => (handle = startStoreBridge(store, fake.sources))).not.toThrow();
        expect(() => fake.fire()).not.toThrow();
        expect(handle.containedFaults()).toBeGreaterThan(0);
        expect(real.getState()).toBe(before);
        handle.stop();
        expect(out.lines).toEqual([]);
        out.restore();
    });

    it("sources that throw at start-up (reads and registrations) do not stop the bridge from starting or the other listeners from registering", () => {
        const out = silentConsole();
        const store = createAppStore();
        const fake = fakeThrowingSources({
            currentAuthUserId: () => { throw new Error("no"); },
            readSelections: () => { throw new Error("storage blocked"); },
            onTeamChanged: () => { throw new Error("cannot register"); },
        });
        let handle!: ReturnType<typeof startStoreBridge>;
        expect(() => (handle = startStoreBridge(store, fake.sources))).not.toThrow();
        expect(handle.containedFaults()).toBeGreaterThanOrEqual(2);
        handle.stop();
        expect(out.lines).toEqual([]);
        expect(store.getState().auth.status).toBe("unresolved");
        out.restore();
    });

    it("the real authClient: a throwing bridge listener does not stop the next listener of the notify loop", async () => {
        const backend = createAccountBackend([ACCOUNT]);
        void backend;
        const store = createAppStore(undefined, { extraMiddleware: [throwingMiddleware("*")] });
        const handle = startStoreBridge(store); // registered first, throws on every dispatch
        const { onAuthSessionChanged } = await import("../../../lib/auth/authClient");
        const seen: unknown[] = [];
        const stop = onAuthSessionChanged((s) => seen.push(s?.user.id ?? null));
        await expect(signInWithPassword(ACCOUNT.email, PASSWORD)).resolves.toBeTruthy();
        expect(seen).toEqual(["user-h"]);
        stop();
        handle.stop();
    });
});

// ---------------------------------------------------------------------------------------------
describe("S2: identity while the bridge was stopped", () => {
    function setup() {
        const state = { user: null as string | null, scope: undefined as string | undefined };
        let authListener: ((u: string | null) => void) | null = null;
        const sources: BridgeSources = {
            ...browserBridgeSources,
            currentAuthUserId: () => state.user,
            onAuthUserChanged: (l) => {
                authListener = l;
                return () => void (authListener = null);
            },
            onScopeChanged: () => () => {},
            onSessionChanged: () => () => {},
            onTeamChanged: () => () => {},
            onTermChanged: () => () => {},
            onInstructorDraft: () => () => {},
            currentScope: () => state.scope ?? state.user ?? "guest",
            readSelections: () => ({ sessionId: SESSION, teamId: "", termKey: "", day: "" }),
        };
        const recorder = createStoreRecorder();
        const store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        const resets = () => recorder.actions.filter((a) => a.type === "api/resetApiState").length;
        return { state, sources, store, recorder, resets, emit: (u: string | null) => authListener?.(u) };
    }

    it("A seen, bridge stops, user becomes B, restart: one identity change, API reset, selections reloaded", () => {
        const t = setup();
        t.state.user = "user-a";
        const first = startStoreBridge(t.store, t.sources);
        expect(t.store.getState().auth).toMatchObject({ status: "authenticated", generation: 0 });
        first.stop();
        t.state.user = "user-b";
        const resetsBefore = t.resets();
        const second = startStoreBridge(t.store, t.sources);
        expect(t.store.getState().auth).toMatchObject({ status: "authenticated", generation: 1 });
        expect(t.resets()).toBe(resetsBefore + 1);
        expect(t.store.getState().selection).toMatchObject({ status: "loaded", sessionId: SESSION });
        second.stop();
        t.recorder.restoreConsole();
    });

    it("A to guest to B while stopped is one change; A to A is none; guest to guest is none", () => {
        const t = setup();
        t.state.user = "user-a";
        startStoreBridge(t.store, t.sources).stop();
        t.state.user = "user-a";
        startStoreBridge(t.store, t.sources).stop();
        expect(t.store.getState().auth.generation).toBe(0);
        t.state.user = null; // guest in between: never observed by a bridge
        t.state.user = "user-b";
        startStoreBridge(t.store, t.sources).stop();
        expect(t.store.getState().auth.generation).toBe(1);
        t.state.user = null;
        startStoreBridge(t.store, t.sources).stop();
        expect(t.store.getState().auth).toMatchObject({ status: "guest", generation: 2 });
        startStoreBridge(t.store, t.sources).stop();
        expect(t.store.getState().auth.generation).toBe(2);
        t.recorder.restoreConsole();
    });

    it("keeps the selections unloaded when the storage scope still belongs to the old identity", () => {
        const t = setup();
        t.state.user = "user-a";
        startStoreBridge(t.store, t.sources).stop();
        t.state.user = "user-b";
        t.state.scope = "user-a"; // the scope event for B has not happened yet
        const handle = startStoreBridge(t.store, t.sources);
        expect(t.store.getState().auth.generation).toBe(1);
        expect(t.store.getState().selection).toMatchObject({ status: "unloaded", sessionId: "" });
        handle.stop();
        t.recorder.restoreConsole();
    });

    it("the last seen user is not kept in the store", () => {
        const t = setup();
        t.state.user = "user-a";
        startStoreBridge(t.store, t.sources).stop();
        expect(JSON.stringify(t.store.getState())).not.toContain("user-a");
        t.recorder.restoreConsole();
    });
});

// ---------------------------------------------------------------------------------------------
describe("S3: the store and the facades agree, or say that they cannot", () => {
    it("every id the application produces is representable", () => {
        const ids: string[] = [];
        for (let i = 0; i < 30; i++) {
            ids.push(crypto.randomUUID());
            ids.push(`${Date.now()}-${Math.random().toString(16).slice(2)}`);
        }
        for (const id of ids) expect(safeId(id)).toBe(id);
    });

    const seasons = ["fall", "Fall", "  Winter ", "spring", "summer", "a", "supercalifragilisticexpialidocious", "spring/summer", "spring summer", "fall-winter", "été", "x1", "FALL"];
    const years = [2026, 1999, 5, 12345];

    it("the term guard accepts exactly the keys parseTermKey can read", () => {
        let representable = 0;
        let unrepresentable = 0;
        for (const season of seasons) {
            for (const year of years) {
                const key = createTermKey(season, year);
                if (!key) continue;
                const parses = parseTermKey(key) !== null;
                expect(safeTermKey(key) === key, `${key}`).toBe(parses);
                parses ? representable++ : unrepresentable++;
            }
        }
        expect(representable).toBeGreaterThan(0);
        expect(unrepresentable).toBeGreaterThan(0);
        // a key stored in another case is emitted by the facade as stored, and parses
        expect(safeTermKey("Fall-2026")).toBe("Fall-2026");
    });

    it("a key the guard cannot hold is shown as unrepresentable, never as nothing selected; both channels of the reported case", () => {
        const store = createAppStore();
        const handle = startStoreBridge(store);
        setCurrentSessionId("session-abc"); // a look-alike the guard refuses
        setCurrentTermKey(createTermKey("spring/summer", 2026));
        setCurrentTeamId(TEAM);
        const state = store.getState();
        expect(state.selection.sessionId).toBe("");
        expect(state.selection.termKey).toBe("");
        expect(selectSessionSelection(state)).toEqual({ kind: "unrepresentable" });
        expect(selectTermSelection(state)).toEqual({ kind: "unrepresentable" });
        expect(selectTeamSelection(state)).toEqual({ kind: "selected", id: TEAM });
        expect(selectDaySelection(state)).toEqual({ kind: "none" });
        // clearing the channel returns it to none; selecting a good value replaces the flag
        setCurrentSessionId("");
        expect(selectSessionSelection(store.getState())).toEqual({ kind: "none" });
        setCurrentTermKey("fall-2026");
        expect(selectTermSelection(store.getState())).toEqual({ kind: "selected", id: "fall-2026" });
        handle.stop();
    });

    it("a scope load flags each unrepresentable channel too, and the action carries no value", () => {
        const recorder = createStoreRecorder();
        const store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        sessionStorage.setItem("cob:guest:currentSessionId", "not an id Zelda");
        sessionStorage.setItem("cob:guest:selectedDay", "Someday");
        const handle = startStoreBridge(store);
        expect(selectSessionSelection(store.getState())).toEqual({ kind: "unrepresentable" });
        expect(selectDaySelection(store.getState())).toEqual({ kind: "unrepresentable" });
        expect(recorder.scan()).toEqual({});
        handle.stop();
        recorder.restoreConsole();
    });
});

// ---------------------------------------------------------------------------------------------
function recordStorage() {
    const writes: string[] = [];
    const make = () => {
        const values = new Map<string, string>();
        return {
            getItem: (k: string) => values.get(k) ?? null,
            setItem: (k: string, v: string) => {
                writes.push(`set ${k}`);
                values.set(k, v);
            },
            removeItem: (k: string) => {
                writes.push(`remove ${k}`);
                values.delete(k);
            },
            clear: () => values.clear(),
        };
    };
    const originals = (["sessionStorage", "localStorage"] as const).map((name) => {
        const d = Object.getOwnPropertyDescriptor(window, name);
        Object.defineProperty(window, name, { configurable: true, value: make() });
        return [name, d] as const;
    });
    return {
        writes,
        restore: () => originals.forEach(([n, d]) => d && Object.defineProperty(window, n, d)),
    };
}

describe("S5: the bridge never writes storage (protocol item 3)", () => {
    const eventCounter = (type: string) => {
        let n = 0;
        const l = () => void n++;
        window.addEventListener(type, l);
        return { n: () => n, stop: () => window.removeEventListener(type, l) };
    };

    it("zero storage writes and zero emitted events from start, catch-up, restart and every mirrored event", () => {
        const rec = recordStorage();
        const emitted = ["cob:storage-scope-changed", "cob:current-session-changed", "cob:current-team-changed", "cob:current-term-changed", "instructor-draft"]
            .map(eventCounter);
        const store = createAppStore();
        const handle = startStoreBridge(store); // start + initial catch-up
        handle.stop();
        const again = startStoreBridge(store); // restart catch-up
        expect(rec.writes).toEqual([]);
        expect(emitted.map((e) => e.n())).toEqual([0, 0, 0, 0, 0]);

        const fire = (type: string, detail: unknown) => window.dispatchEvent(new CustomEvent(type, { detail }));
        const before = emitted.map(() => 0);
        void before;
        fire("cob:storage-scope-changed", { scope: "user-z" });
        fire("cob:current-session-changed", { id: SESSION });
        fire("cob:current-team-changed", { id: TEAM });
        fire("cob:current-term-changed", { key: "fall-2026" });
        fire("instructor-draft", true);
        expect(rec.writes).toEqual([]); // only our own dispatches happened, none of the bridge's
        // each of the five events was seen exactly once (ours), so the bridge emitted none of its own
        expect(emitted.map((e) => e.n())).toEqual([1, 1, 1, 1, 1]);
        again.stop();
        emitted.forEach((e) => e.stop());
        rec.restore();
    });

    it("zero storage writes through real sign-in, refresh and sign-out events, and through an identity change on restart", async () => {
        const backend = createAccountBackend([ACCOUNT]);
        void backend;
        const rec = recordStorage();
        const store = createAppStore();
        const handle = startStoreBridge(store);
        await signInWithPassword(ACCOUNT.email, PASSWORD);
        await clientSignOut();
        expect(store.getState().auth.generation).toBe(1);
        await signInWithPassword(ACCOUNT.email, PASSWORD);
        handle.stop();
        await clientSignOut(); // stopped bridge misses it
        startStoreBridge(store).stop(); // restart sees the change
        expect(store.getState().auth).toMatchObject({ status: "guest", generation: 3 });
        expect(rec.writes).toEqual([]);
        rec.restore();
    });

    it("the writers it must never call are not called: a scope load leaves stored values alone", () => {
        const rec = recordStorage();
        window.sessionStorage.setItem("cob:user-q:currentSessionId", SESSION);
        rec.writes.length = 0;
        const store = createAppStore();
        const handle = startStoreBridge(store);
        window.dispatchEvent(new CustomEvent("cob:storage-scope-changed", { detail: { scope: "user-q" } }));
        expect(rec.writes).toEqual([]);
        expect(getStorageScope()).toBe("guest"); // the bridge did not move the scope either
        handle.stop();
        rec.restore();
    });
});

// ---------------------------------------------------------------------------------------------
describe("S6: the identity reset is atomic", () => {
    const probe = baseApi.injectEndpoints({
        endpoints: (build) => ({
            atomicProbe: build.query<{ ok: true }, { n: number }>({ queryFn: async () => ({ data: { ok: true as const } }) }),
        }),
    });

    it("no state a plain subscriber sees pairs a new generation with old cached entries", async () => {
        const store = createAppStore();
        store.dispatch({ type: "auth/resolved", payload: { status: "authenticated" } });
        await store.dispatch(probe.endpoints.atomicProbe.initiate({ n: 1 }));
        await store.dispatch(probe.endpoints.atomicProbe.initiate({ n: 2 }));
        expect(Object.keys(store.getState().api.queries)).toHaveLength(2);
        const seen: Array<{ generation: number; entries: number }> = [];
        store.subscribe(() => {
            const s = store.getState();
            seen.push({ generation: s.auth.generation, entries: Object.keys(s.api.queries).length });
        });
        store.dispatch(identityChanged("guest"));
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.filter((s) => s.generation >= 1 && s.entries > 0)).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------
describe("customRender: opt-in bridge", () => {
    it("default renders have no bridge; bridge: true runs the real one and stops it on unmount", () => {
        const plain = customRender(<span>x</span>);
        act(() => setCurrentSessionId(SESSION));
        expect(plain.store.getState().selection.revisions.session).toBe(0);
        plain.unmount();

        const on = customRender(<span>x</span>, { bridge: true });
        expect(on.store.getState().selection.status).toBe("loaded");
        act(() => setCurrentSessionId(SESSION));
        expect(selectSessionSelection(on.store.getState())).toEqual({ kind: "selected", id: SESSION });
        expect(on.store.getState().selection.revisions.session).toBe(1);
        on.unmount();
        setCurrentSessionId("");
        expect(on.store.getState().selection.revisions.session).toBe(1);
    });
});
