// The session id reader of useCurrentSession and of the scope-sync sibling: the store selection serves only once
// the gate (`selectIdentityAndSelectionReady`) is open and the selection is representable; before that, and for
// none or unrepresentable, the facade's value stays. Store-level inputs, no network (guest path).
import { renderHook } from "@testing-library/react";
import React from "react";
import { act } from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCurrentSessionScopeSync } from "../../features/decksupervisor/session-management/hooks/useCurrentSessionScopeSync";
import { authResolved } from "../../state/actions";
import { scopeSelectionsLoaded, sessionSelected } from "../../state/slices/selectionSlice";
import { createAppStore } from "../store";
import { useCurrentSession } from "./useCurrentSession";

vi.mock("../providers/AuthContext", () => ({ useAuth: () => ({ isGuest: true, user: null }) }));
vi.mock("../providers/DayContext", () => ({ useDay: () => ({ selectedDay: "", setSelectedDay: vi.fn() }) }));

const FACADE = "00000000-0000-4000-8000-0000000000f1";
const STORE = "00000000-0000-4000-8000-0000000000e2";

let store: ReturnType<typeof createAppStore>;
const wrapper = ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>;

beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem("cob:guest:currentSessionId", FACADE);
    store = createAppStore();
});

const loadedSelection = (sessionId: string) => ({ sessionId, teamId: "", termKey: "", day: "" });

describe.each([
    ["useCurrentSession", () => useCurrentSession().sessionId],
    ["useCurrentSessionScopeSync", () => useCurrentSessionScopeSync().currentSessionId],
])("%s", (_name, read) => {
    it("keeps the facade value while the store is unloaded", () => {
        const { result } = renderHook(read, { wrapper });
        expect(result.current).toBe(FACADE);
    });

    it("keeps the facade value when the selection is loaded but the identity is unresolved (a reload shows the stored scope, not a login)", () => {
        act(() => { store.dispatch(scopeSelectionsLoaded(loadedSelection(STORE))); });
        expect(store.getState().auth.status).toBe("unresolved");
        const { result } = renderHook(read, { wrapper });
        expect(result.current).toBe(FACADE);
    });

    it("follows the store once identity is resolved and the selection is loaded", () => {
        const { result } = renderHook(read, { wrapper });
        act(() => { store.dispatch(authResolved("guest")); store.dispatch(scopeSelectionsLoaded(loadedSelection(STORE))); });
        expect(result.current).toBe(STORE);
        act(() => { store.dispatch(sessionSelected(FACADE)); });
        expect(result.current).toBe(FACADE);
    });

    it("falls back to the facade when the store holds none or cannot represent the selection", () => {
        const { result } = renderHook(read, { wrapper });
        act(() => { store.dispatch(authResolved("guest")); store.dispatch(scopeSelectionsLoaded(loadedSelection(""))); });
        expect(result.current).toBe(FACADE); // none: facade
        act(() => { store.dispatch(sessionSelected("session-a")); });
        expect(store.getState().selection.unrepresentable.session).toBe(true);
        expect(result.current).toBe(FACADE); // unrepresentable: facade
    });

    it("works without a Provider (standalone fixtures): the facade value", () => {
        const { result } = renderHook(read);
        expect(result.current).toBe(FACADE);
    });
});
