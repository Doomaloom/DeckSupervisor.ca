import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { baseApi } from "../../../state/api/baseApi";
import { authResolved, identityChanged } from "../../../state/actions";
import { selectIdentityAndSelectionReady } from "../../../state/selectors";
import { capabilitiesChanged } from "../../../state/slices/authSlice";
import { instructorDraftDirtyChanged } from "../../../state/slices/dirtySlice";
import {
    scopeSelectionsLoaded,
    sessionSelected,
    teamSelected,
    termSelected,
} from "../../../state/slices/selectionSlice";
import { createAppStore, storePolicy } from "../../store";

describe("createAppStore", () => {
    it("creates a fresh, independent store on every call", () => {
        const a = createAppStore();
        const b = createAppStore();
        expect(a).not.toBe(b);
        a.dispatch(authResolved("authenticated"));
        a.dispatch(sessionSelected("00000000-0000-4000-8000-0000000000a1"));
        expect(a.getState().auth.status).toBe("authenticated");
        expect(b.getState().auth.status).toBe("unresolved");
        expect(b.getState().selection.sessionId).toBe("");
    });

    it("has exactly the allowed top-level slices plus the single API slice", () => {
        expect(Object.keys(createAppStore().getState()).sort()).toEqual(["api", "auth", "dirty", "selection"]);
    });

    it("starts unresolved with generation 0, no capabilities and no selection", () => {
        expect(createAppStore().getState()).toMatchObject({
            auth: { status: "unresolved", generation: 0, capabilities: { instructor: false, supervisor: false } },
            selection: { status: "unloaded", sessionId: "", teamId: "", termKey: "", day: "" },
            dirty: { instructorDraft: false },
        });
    });

    it("accepts a partial preloaded state without touching the other slices", () => {
        const store = createAppStore({ dirty: { instructorDraft: true } });
        expect(store.getState().dirty.instructorDraft).toBe(true);
        expect(store.getState().auth.status).toBe("unresolved");
    });
});

// Redux Toolkit reads the extension hook once, when its module loads. Install the hook before any import.
const devtools = vi.hoisted(() => {
    const compose = vi.fn(() => (inner: unknown) => inner);
    (globalThis as unknown as { window?: Record<string, unknown> }).window ??= globalThis as never;
    (window as unknown as Record<string, unknown>).__REDUX_DEVTOOLS_EXTENSION_COMPOSE__ = compose;
    return compose;
});

describe("environment policy", () => {
    beforeEach(() => devtools.mockClear());
    afterEach(() => vi.restoreAllMocks());

    it("connects developer tooling only in development", () => {
        expect(storePolicy("development")).toEqual({ devTools: true, checks: true });
        expect(storePolicy("test")).toEqual({ devTools: false, checks: true });
        expect(storePolicy("production")).toEqual({ devTools: false, checks: false });
    });

    it.each([["production", false], ["test", false], ["development", true]])(
        "mode %s: extension compose hook used = %s",
        (mode, used) => {
            createAppStore(undefined, { mode });
            expect(devtools.mock.calls.length > 0).toBe(used);
        },
    );

    it("the default mode under test does not connect the extension", () => {
        createAppStore();
        expect(devtools).not.toHaveBeenCalled();
    });

    it("warns about a non-serializable action outside production, and not in production", () => {
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        createAppStore().dispatch({ type: "probe", payload: () => 1 });
        expect(spy).toHaveBeenCalled();
        spy.mockClear();
        createAppStore(undefined, { mode: "production" }).dispatch({ type: "probe", payload: () => 1 });
        expect(spy).not.toHaveBeenCalled();
    });

    it("hands out frozen state outside production, so a mutation fails loudly", () => {
        const store = createAppStore();
        expect(() => {
            (store.getState().auth as { status: string }).status = "authenticated";
        }).toThrow(TypeError);
    });

    it("prints nothing while the slices work (no action or state logging)", () => {
        const spies = (["log", "info", "warn", "error", "debug"] as const).map((l) =>
            vi.spyOn(console, l).mockImplementation(() => {})
        );
        const store = createAppStore();
        store.dispatch(authResolved("guest"));
        store.dispatch(scopeSelectionsLoaded({ sessionId: "s", teamId: "t", termKey: "fall-2026", day: "Monday" }));
        store.dispatch(identityChanged("authenticated"));
        spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
    });
});

describe("auth slice", () => {
    it("increments the generation only on identityChanged, never on the first answer", () => {
        const store = createAppStore();
        store.dispatch(authResolved("guest"));
        expect(store.getState().auth).toMatchObject({ status: "guest", generation: 0 });
        store.dispatch(identityChanged("authenticated"));
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 1 });
        store.dispatch(identityChanged("authenticated"));
        expect(store.getState().auth.generation).toBe(2);
    });

    it("grants capability flags only to an authenticated status, as strict booleans, and clears them on identity change", () => {
        const store = createAppStore();
        store.dispatch(capabilitiesChanged({ instructor: true, supervisor: true }));
        expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false });
        store.dispatch(authResolved("authenticated"));
        store.dispatch(capabilitiesChanged({ instructor: true, supervisor: "yes" as unknown as boolean }));
        expect(store.getState().auth.capabilities).toEqual({ instructor: true, supervisor: false });
        store.dispatch(identityChanged("authenticated"));
        expect(store.getState().auth.capabilities).toEqual({ instructor: false, supervisor: false });
    });
});

describe("selection and dirty slices", () => {
    let store: ReturnType<typeof createAppStore>;
    beforeEach(() => {
        store = createAppStore();
    });

    it("mirrors ids and keys and counts every event, including a same-id reselection", () => {
        store.dispatch(sessionSelected("00000000-0000-4000-8000-0000000000a1"));
        store.dispatch(sessionSelected("00000000-0000-4000-8000-0000000000a1"));
        store.dispatch(teamSelected("00000000-0000-4000-8000-0000000000c3"));
        store.dispatch(termSelected("fall-2026"));
        expect(store.getState().selection).toMatchObject({
            sessionId: "00000000-0000-4000-8000-0000000000a1",
            teamId: "00000000-0000-4000-8000-0000000000c3",
            termKey: "fall-2026",
            revisions: { scope: 0, session: 2, team: 1, term: 1 },
        });
    });

    it("turns anything that is not an id or key into an empty value", () => {
        store.dispatch(sessionSelected("Zelda Quillfeather"));
        store.dispatch(teamSelected("a@example.invalid"));
        store.dispatch(termSelected({ key: "x" } as unknown as string));
        store.dispatch(scopeSelectionsLoaded({ sessionId: "555 0142", teamId: "00000000-0000-4000-8000-0000000000c6", termKey: "", day: "Monday" }));
        expect(store.getState().selection).toMatchObject({
            sessionId: "",
            teamId: "00000000-0000-4000-8000-0000000000c6",
            termKey: "",
            day: "Monday",
        });
    });

    it("blanks selections and dirty flags on identity change and on the first auth answer, keeping revisions", () => {
        store.dispatch(scopeSelectionsLoaded({ sessionId: "00000000-0000-4000-8000-0000000000a1", teamId: "t-1", termKey: "fall-2026", day: "Monday" }));
        store.dispatch(instructorDraftDirtyChanged(true));
        store.dispatch(authResolved("guest"));
        expect(store.getState().selection).toMatchObject({ status: "unloaded", sessionId: "", day: "" });
        expect(store.getState().selection.revisions.scope).toBe(1);
        expect(selectIdentityAndSelectionReady(store.getState())).toBe(false);
        store.dispatch(scopeSelectionsLoaded({ sessionId: "00000000-0000-4000-8000-0000000000a2", teamId: "", termKey: "", day: "" }));
        expect(selectIdentityAndSelectionReady(store.getState())).toBe(true);
        store.dispatch(instructorDraftDirtyChanged(true));
        store.dispatch(identityChanged("authenticated"));
        expect(store.getState().selection.sessionId).toBe("");
        expect(store.getState().dirty.instructorDraft).toBe(false);
    });

    it("keeps the dirty flag a strict boolean", () => {
        store.dispatch(instructorDraftDirtyChanged("true" as unknown as boolean));
        expect(store.getState().dirty.instructorDraft).toBe(false);
    });
});

describe("baseApi", () => {
    it("starts with no endpoints, no tags and conservative cache settings, and registers once", () => {
        expect(Object.keys(baseApi.endpoints)).toEqual([]);
        const state = createAppStore().getState().api;
        expect(state.config).toMatchObject({
            reducerPath: "api",
            keepUnusedDataFor: 30,
            refetchOnMountOrArgChange: true,
            refetchOnFocus: false,
            refetchOnReconnect: false,
        });
        expect(state.queries).toEqual({});
    });
});
