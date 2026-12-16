import React from "react";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    type BridgeSources,
    startStoreBridge,
} from "../../../state/bridge/storeBridge";
import { clearCurrentSessionId, setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { setCurrentTeamId } from "../../../lib/storage/teamStorage";
import { clearCurrentTermKey, setCurrentTermKey } from "../../../lib/storage/termStorage";
import { setSelectedDay } from "../../../lib/storage/storage";
import { createStoreRecorder } from "../../../test/storeRecorder";
import { StoreProvider } from "../../providers/StoreProvider";
import { type AppStore, createAppStore } from "../../store";

const BRIDGED_EVENTS = [
    "cob:storage-scope-changed",
    "cob:current-session-changed",
    "cob:current-team-changed",
    "cob:current-term-changed",
    "instructor-draft",
];

/** Counts the bridged listeners that are added and not yet removed (spies call through). */
function watchWindowListeners() {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const counts = () =>
        Object.fromEntries(BRIDGED_EVENTS.map((type) => {
            const added = add.mock.calls.filter((c) => c[0] === type).length;
            const removed = remove.mock.calls.filter((c) => c[0] === type).length;
            return [type, added - removed];
        }));
    return {
        counts,
        restore: () => {
            add.mockRestore();
            remove.mockRestore();
        },
    };
}

/** Replaces window.sessionStorage with a counting, map-backed copy; returns the calls and a restore. */
function instrumentSessionStorage() {
    const values = new Map<string, string>();
    const calls: { op: "set" | "remove"; key: string }[] = [];
    const original = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => {
                calls.push({ op: "set", key });
                values.set(key, value);
            },
            removeItem: (key: string) => {
                calls.push({ op: "remove", key });
                values.delete(key);
            },
            clear: () => values.clear(),
        },
    });
    return {
        calls,
        restore: () => {
            if (original) Object.defineProperty(window, "sessionStorage", original);
        },
    };
}

const bridgeTypes = (recorder: ReturnType<typeof createStoreRecorder>) =>
    recorder.actions.map((a) => a.type).filter((t) => !t.startsWith("api/"));

function countEvent(type: string) {
    const seen: unknown[] = [];
    const listener = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener(type, listener);
    return { seen, stop: () => window.removeEventListener(type, listener) };
}

beforeEach(() => {
    sessionStorage.clear();
    setStorageScope("guest");
});
afterEach(() => {
    vi.restoreAllMocks();
});

function fakeSources() {
    const live: Record<string, Set<(...args: never[]) => void>> = {};
    const subscribe = (name: string) => (listener: (...args: never[]) => void) => {
        (live[name] ??= new Set()).add(listener);
        return () => live[name].delete(listener);
    };
    let user: string | null = null;
    let scope: string | undefined;
    const selections = { sessionId: "", teamId: "", termKey: "", day: "" };
    const sources: BridgeSources = {
        currentAuthUserId: () => user,
        onAuthUserChanged: subscribe("auth") as BridgeSources["onAuthUserChanged"],
        onScopeChanged: subscribe("scope") as BridgeSources["onScopeChanged"],
        onSessionChanged: subscribe("session") as BridgeSources["onSessionChanged"],
        onTeamChanged: subscribe("team") as BridgeSources["onTeamChanged"],
        onTermChanged: subscribe("term") as BridgeSources["onTermChanged"],
        onInstructorDraft: subscribe("draft") as BridgeSources["onInstructorDraft"],
        currentScope: () => scope ?? user ?? "guest",
        readSelections: () => ({ ...selections }),
    };
    const emit = (name: string, ...args: unknown[]) =>
        [...(live[name] ?? [])].forEach((l) => (l as (...a: unknown[]) => void)(...args));
    return {
        sources,
        emit,
        selections,
        setUser: (next: string | null) => (user = next),
        setScope: (next: string | undefined) => (scope = next),
        counts: () => Object.fromEntries(Object.entries(live).map(([k, v]) => [k, v.size])),
    };
}

describe("storeBridge: one owner, one set of listeners", () => {
    it("registers exactly one listener per source and removes all of them on stop", () => {
        const fake = fakeSources();
        const store = createAppStore();
        const handle = startStoreBridge(store, fake.sources);
        expect(fake.counts()).toEqual({ auth: 1, scope: 1, session: 1, team: 1, term: 1, draft: 1 });
        handle.stop();
        expect(fake.counts()).toEqual({ auth: 0, scope: 0, session: 0, team: 0, term: 0, draft: 0 });
    });

    it("shares one bridge between owners of the same store and stops it with the last owner", () => {
        const fake = fakeSources();
        const store = createAppStore();
        const first = startStoreBridge(store, fake.sources);
        const second = startStoreBridge(store, fake.sources);
        expect(fake.counts().session).toBe(1);
        first.stop();
        first.stop(); // a second stop of the same owner changes nothing
        expect(fake.counts().session).toBe(1);
        second.stop();
        expect(fake.counts().session).toBe(0);
    });

    it("a restart on a store that an earlier run filled dispatches nothing new (StrictMode remount)", () => {
        const fake = fakeSources();
        fake.selections.sessionId = "00000000-0000-4000-8000-0000000000a1";
        const recorder = createStoreRecorder();
        const store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        const first = startStoreBridge(store, fake.sources);
        fake.emit("auth", null);
        fake.emit("scope");
        first.stop();
        const before = bridgeTypes(recorder).length;
        startStoreBridge(store, fake.sources).stop();
        expect(bridgeTypes(recorder)).toHaveLength(before);
        // a guest-versus-account change that happened while stopped is still reported
        fake.setUser("user-a");
        const handle = startStoreBridge(store, fake.sources);
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 1 });
        handle.stop();
        recorder.restoreConsole();
    });

    it("keeps separate stores independent", () => {
        const fake = fakeSources();
        const a = createAppStore();
        const b = createAppStore();
        const ha = startStoreBridge(a, fake.sources);
        const hb = startStoreBridge(b, fake.sources);
        expect(fake.counts().session).toBe(2);
        fake.emit("session", "00000000-0000-4000-8000-0000000000a1");
        expect(a.getState().selection.revisions.session).toBe(1);
        expect(b.getState().selection.revisions.session).toBe(1);
        ha.stop();
        hb.stop();
    });

    it("StrictMode mount, unmount and remount leaves exactly one set of window listeners and no timers", () => {
        vi.useFakeTimers();
        const watcher = watchWindowListeners();
        const store = createAppStore();
        const first = render(
            <React.StrictMode>
                <StoreProvider store={store}><span>x</span></StoreProvider>
            </React.StrictMode>,
        );
        expect(watcher.counts()).toEqual(Object.fromEntries(BRIDGED_EVENTS.map((t) => [t, 1])));
        first.unmount();
        expect(watcher.counts()).toEqual(Object.fromEntries(BRIDGED_EVENTS.map((t) => [t, 0])));
        const second = render(
            <React.StrictMode>
                <StoreProvider store={store}><span>x</span></StoreProvider>
            </React.StrictMode>,
        );
        expect(watcher.counts()).toEqual(Object.fromEntries(BRIDGED_EVENTS.map((t) => [t, 1])));
        expect(vi.getTimerCount()).toBe(0);
        second.unmount();
        expect(watcher.counts()).toEqual(Object.fromEntries(BRIDGED_EVENTS.map((t) => [t, 0])));
        watcher.restore();
        vi.useRealTimers();
    });

    it("StrictMode mount yields exactly one dispatch per mirrored event", () => {
        const recorder = createStoreRecorder();
        const store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        const view = render(
            <React.StrictMode>
                <StoreProvider store={store}><span>x</span></StoreProvider>
            </React.StrictMode>,
        );
        recorder.actions.length = 0;
        setCurrentSessionId("00000000-0000-4000-8000-0000000000a1");
        expect(bridgeTypes(recorder)).toEqual(["selection/sessionSelected"]);
        view.unmount();
        setCurrentSessionId("00000000-0000-4000-8000-0000000000a2");
        expect(bridgeTypes(recorder)).toHaveLength(1);
        recorder.restoreConsole();
    });

    it("StoreProvider with bridge={false} registers nothing", () => {
        const watcher = watchWindowListeners();
        const view = render(
            <StoreProvider store={createAppStore()} bridge={false}><span>x</span></StoreProvider>,
        );
        expect(Object.values(watcher.counts()).every((n) => n === 0)).toBe(true);
        view.unmount();
        watcher.restore();
    });
});

describe("storeBridge: mirroring the existing setters", () => {
    let store: AppStore;
    let recorder: ReturnType<typeof createStoreRecorder>;
    let stop: () => void;
    beforeEach(() => {
        recorder = createStoreRecorder();
        store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        stop = startStoreBridge(store).stop;
    });
    afterEach(() => {
        stop();
        recorder.restoreConsole();
    });

    it("loads the current scope's selections when it starts", () => {
        expect(store.getState().selection.status).toBe("loaded");
        expect(bridgeTypes(recorder)).toEqual(["selection/scopeSelectionsLoaded"]);
    });

    it("mirrors each setter once, with one storage write and one window event per call, and never writes back", () => {
        const sessionEvents = countEvent("cob:current-session-changed");
        const teamEvents = countEvent("cob:current-team-changed");
        const termEvents = countEvent("cob:current-term-changed");
        const storage = instrumentSessionStorage();
        recorder.actions.length = 0;

        setCurrentSessionId("00000000-0000-4000-8000-0000000000a1");
        setCurrentTeamId("00000000-0000-4000-8000-0000000000c3");
        setCurrentTermKey("fall-2026");
        clearCurrentTermKey();
        clearCurrentSessionId();

        expect(sessionEvents.seen).toEqual([{ id: "00000000-0000-4000-8000-0000000000a1" }, { id: "" }]);
        expect(teamEvents.seen).toEqual([{ id: "00000000-0000-4000-8000-0000000000c3" }]);
        expect(termEvents.seen).toEqual([{ key: "fall-2026" }, { key: "" }]);
        expect(storage.calls).toEqual([
            { op: "set", key: "cob:guest:currentSessionId" },
            { op: "set", key: "cob:guest:currentTeamId" },
            { op: "set", key: "cob:guest:currentTermKey" },
            { op: "remove", key: "cob:guest:currentTermKey" },
            { op: "remove", key: "cob:guest:currentSessionId" },
        ]);
        storage.restore();
        expect(bridgeTypes(recorder)).toEqual([
            "selection/sessionSelected",
            "selection/teamSelected",
            "selection/termSelected",
            "selection/termSelected",
            "selection/sessionSelected",
        ]);
        expect(store.getState().selection).toMatchObject({
            sessionId: "",
            teamId: "00000000-0000-4000-8000-0000000000c3",
            termKey: "",
            revisions: { session: 2, team: 1, term: 2 },
        });
        [sessionEvents, teamEvents, termEvents].forEach((e) => e.stop());
    });

    it("counts a same-id reselection as a new revision", () => {
        setCurrentSessionId("00000000-0000-4000-8000-0000000000a1");
        setCurrentSessionId("00000000-0000-4000-8000-0000000000a1");
        expect(store.getState().selection.revisions.session).toBe(2);
    });

    it("re-reads the new scope's selections on a scope change and leaves the other scope's data alone", () => {
        setStorageScope("user-a");
        setCurrentSessionId("00000000-0000-4000-8000-0000000000d1");
        setSelectedDay("Monday");
        setStorageScope("user-b");
        expect(store.getState().selection).toMatchObject({ status: "loaded", sessionId: "", day: "" });
        setCurrentTermKey("winter-2027");
        setStorageScope("user-a");
        expect(store.getState().selection).toMatchObject({ sessionId: "00000000-0000-4000-8000-0000000000d1", termKey: "", day: "Monday" });
        expect(sessionStorage.getItem("cob:user-b:currentTermKey")).toBe("winter-2027");
    });

    it("mirrors only a strict true from the instructor-draft event", () => {
        window.dispatchEvent(new CustomEvent("instructor-draft", { detail: true }));
        expect(store.getState().dirty.instructorDraft).toBe(true);
        window.dispatchEvent(new CustomEvent("instructor-draft", { detail: "Zelda" }));
        expect(store.getState().dirty.instructorDraft).toBe(false);
    });

    it("contains a rogue store subscriber that writes back: the re-entrant event is ignored, not looped", () => {
        const handle = startStoreBridge(store); // shared with the one started above
        const writer = vi.fn();
        const unsubscribe = store.subscribe(() => {
            writer();
            if (store.getState().selection.sessionId === "00000000-0000-4000-8000-0000000000a1") setCurrentTeamId("echo");
        });
        setCurrentSessionId("00000000-0000-4000-8000-0000000000a1");
        expect(writer.mock.calls.length).toBeGreaterThan(0);
        expect(handle.suppressedReentrantEvents()).toBe(1);
        expect(store.getState().selection.teamId).toBe("");
        unsubscribe();
        handle.stop();
    });
});

describe("storeBridge: identity rules", () => {
    it("first answer resolves without a generation; account changes increment it; a same-user refresh does not", () => {
        const fake = fakeSources();
        const recorder = createStoreRecorder();
        const store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        const handle = startStoreBridge(store, fake.sources);
        const generation = () => store.getState().auth.generation;
        const types = () => bridgeTypes(recorder).filter((t) => t.startsWith("auth/"));

        fake.emit("auth", null); // bootstrap: guest
        expect([store.getState().auth.status, generation()]).toEqual(["guest", 0]);
        fake.emit("auth", "user-a"); // guest -> A
        expect([store.getState().auth.status, generation()]).toEqual(["authenticated", 1]);
        fake.emit("auth", "user-a"); // token refresh, same user
        fake.emit("auth", "user-a");
        expect(generation()).toBe(1);
        fake.emit("auth", "user-b"); // A -> B
        expect(generation()).toBe(2);
        fake.emit("auth", "user-a"); // B -> A
        expect(generation()).toBe(3);
        fake.emit("auth", null); // sign-out
        fake.emit("auth", null);
        expect([store.getState().auth.status, generation()]).toEqual(["guest", 4]);
        expect(types()).toEqual([
            "auth/resolved",
            "auth/identityChanged",
            "auth/identityChanged",
            "auth/identityChanged",
            "auth/identityChanged",
        ]);
        handle.stop();
        recorder.restoreConsole();
    });

    it("starting after sign-in already happened resolves as authenticated without a generation", () => {
        const fake = fakeSources();
        fake.setUser("user-a");
        const store = createAppStore();
        const handle = startStoreBridge(store, fake.sources);
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 0 });
        fake.emit("auth", "user-a");
        expect(store.getState().auth.generation).toBe(0);
        handle.stop();
    });

    it("blanks the old identity's selections at once and marks them unloaded until the new scope is read", () => {
        const fake = fakeSources();
        fake.selections.sessionId = "00000000-0000-4000-8000-0000000000d1";
        const store = createAppStore();
        const handle = startStoreBridge(store, fake.sources);
        expect(store.getState().selection.sessionId).toBe("00000000-0000-4000-8000-0000000000d1");
        fake.emit("auth", "user-a");
        fake.emit("auth", "user-b");
        expect(store.getState().selection).toMatchObject({ status: "unloaded", sessionId: "" });
        fake.selections.sessionId = "00000000-0000-4000-8000-0000000000d2";
        fake.emit("scope");
        expect(store.getState().selection).toMatchObject({ status: "loaded", sessionId: "00000000-0000-4000-8000-0000000000d2" });
        handle.stop();
    });
});
