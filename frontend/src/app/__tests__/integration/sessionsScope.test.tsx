// The scope of a read: the generation is read when the read STARTS (never frozen at mount), and every consumer
// resolves the same real, lower-cased-in-the-key user id, so identical reads from different consumers share one request.
import { act, renderHook, render, waitFor } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { createAppStore } from "../../store";
import { StoreProvider } from "../../providers/StoreProvider";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { jsonResponse } from "../../../test/fakeBackend";
import { authResolved, identityChanged } from "../../../state/actions";
import { clearSessionLoader } from "../../../state/api/sessions/sessionsLoader";
import { loadSchematic } from "../../../state/api/planning/schematicsLoader";
import { useSessionLoaderScope } from "../../../state/api/sessions/sessionsScope";

const SESSION = "00000000-0000-4000-8000-0000000000b1";
const A: Account = { id: "User-A-Mixed", email: "alice.a@example.invalid", first: "AliceA", last: "P", sessionId: SESSION, location: "L", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "T" };

describe("getter", () => {
    it("reads the generation at call time, not at mount", () => {
        const store = createAppStore();
        const wrapper = ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>;
        const { result } = renderHook(() => useSessionLoaderScope(), { wrapper });
        const first = result.current;
        expect(first().generation).toBe(0);
        act(() => { store.dispatch(authResolved("guest")); store.dispatch(identityChanged("authenticated")); });
        expect(first().generation).toBe(1); // the getter obtained at mount sees the new generation
        expect(result.current().generation).toBe(1);
    });
});

describe("one convention for the user id", () => {
    let backend: ReturnType<typeof createAccountBackend>;
    beforeEach(() => { sessionStorage.clear(); clearSessionLoader(); backend = createAccountBackend([A]); backend.setServerUser(A); });
    afterEach(async () => { await clientSignOut().catch(() => {}); vi.restoreAllMocks(); });

    it("consumers passing no id, the real id, or another casing resolve the same account and share one request", async () => {
        backend.fake.route(`GET /api/schematics/${SESSION}`, async () => { await new Promise((r) => setTimeout(r, 20)); return jsonResponse({ schematic: null }); });
        const scopes: Array<ReturnType<ReturnType<typeof useSessionLoaderScope>>> = [];
        let authHandle: ReturnType<typeof useAuth> | undefined;
        function Consumer({ id }: { id?: string }) {
            const scopeOf = useSessionLoaderScope(id);
            const a = useAuth();
            authHandle = a;
            React.useEffect(() => {
                if (!a.user) return;
                const scope = scopeOf();
                scopes.push(scope);
                void loadSchematic(scope, SESSION);
            }, [a.user]);
            return null;
        }
        render(<StoreProvider store={createAppStore()}><AuthProvider><Consumer /><Consumer id="USER-A-MIXED" /><Consumer id="user-a-mixed" /></AuthProvider></StoreProvider>);
        await waitFor(() => expect(authHandle?.loading).toBe(false));
        await waitFor(() => expect(scopes.length).toBe(3));
        expect(new Set(scopes.map((s) => s.userId.toLowerCase())).size).toBe(1);
        expect(scopes.map((s) => s.userId.toLowerCase())).toEqual(["user-a-mixed", "user-a-mixed", "user-a-mixed"]);
        await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
        expect(backend.fake.calls.filter((c) => c.path === `/api/schematics/${SESSION}`).length).toBe(1);
        void PASSWORD;
    });
});
