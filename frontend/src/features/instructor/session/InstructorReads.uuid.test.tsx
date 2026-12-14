// F5 (instructor reads), the migrated path: the same scenarios as InstructorReads.characterization.test.tsx, now with
// a ready store (so the sessions list goes through the RTK Query endpoint and the classes through the shared loader),
// UUID ids, and the one intended difference: under StrictMode the duplicated reads are shared.
import { Provider } from "react-redux";
import { act } from "@testing-library/react";
import { beforeEach, expect, vi } from "vitest";
import { createAppStore } from "../../../app/store";
import { authResolved, identityChanged } from "../../../state/actions";
import { scopeSelectionsLoaded } from "../../../state/slices/selectionSlice";
import { defineInstructorReadScenarios } from "./instructorReads.scenarios";

const api = vi.hoisted(() => ({ fetchInstructorSessions: vi.fn(), fetchInstructorClasses: vi.fn() }));
const auth = vi.hoisted(() => ({ userId: "user-a" }));
vi.mock("../../../app/AuthContext", () => ({ useAuth: () => ({ user: { id: auth.userId } }) }));
vi.mock("../../../lib/serverApi", () => api);

const selections = { sessionId: "", teamId: "", termKey: "", day: "" };
let store = createAppStore();
beforeEach(() => { store = createAppStore(); });

defineInstructorReadScenarios("ready store, UUID ids", {
    api,
    auth,
    ids: { a: "00000000-0000-4000-8000-0000000000a1", b: "00000000-0000-4000-8000-0000000000a2" },
    wrap: (children) => <Provider store={store}>{children}</Provider>,
    prepare: () => {
        store.dispatch(authResolved("authenticated"));
        store.dispatch(scopeSelectionsLoaded(selections));
    },
    switchAccount: (userId) => {
        auth.userId = userId;
        act(() => {
            store.dispatch(identityChanged("guest"));
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded(selections));
        });
    },
    // Mount, cleanup, mount: the sessions read is shared (one request), the classes read starts once.
    strict: { sessions: 1, classes: 1 },
    sessionsArgs: (args) => {
        expect(args).toHaveLength(1);
        expect(args[0]).toBeInstanceOf(AbortSignal);
    },
});
