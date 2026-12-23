import { Provider } from "react-redux";
import { act } from "@testing-library/react";
import { beforeEach, vi } from "vitest";
import { createAppStore } from "../../../app/store";
import { authResolved, identityChanged } from "../../../state/actions";
import { scopeSelectionsLoaded } from "../../../state/slices/selectionSlice";
import { defineInstructorReadScenarios } from "./instructorReads.scenarios";

const api = vi.hoisted(() => ({ fetchInstructorSessions: vi.fn(), fetchInstructorClasses: vi.fn() }));
const auth = vi.hoisted(() => ({ userId: "user-a" }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => ({ user: { id: auth.userId }, capabilities: { accountId: auth.userId } }) }));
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
});
