import { Provider } from "react-redux";
import { act } from "@testing-library/react";
import { beforeEach, vi } from "vitest";
import { readyStore } from "../../../test/readyStore";
import { identityChanged } from "../../../state/actions";
import { scopeSelectionsLoaded } from "../../../state/slices/selectionSlice";
import { defineInstructorReadScenarios } from "./instructorReads.scenarios";

const api = vi.hoisted(() => ({ fetchInstructorSessions: vi.fn(), fetchInstructorClasses: vi.fn() }));
const auth = vi.hoisted(() => ({ userId: "user-a" }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => ({ user: { id: auth.userId }, capabilities: { accountId: auth.userId } }) }));
vi.mock("../../../lib/serverApi", () => api);

let store = readyStore();
beforeEach(() => { store = readyStore(); });

defineInstructorReadScenarios("ready store, plain ids", {
    api,
    auth,
    ids: { a: "s1", b: "s2" },
    wrap: (children) => <Provider store={store}>{children}</Provider>,
    prepare: () => {},
    switchAccount: (userId) => {
        auth.userId = userId;
        act(() => {
            store.dispatch(identityChanged("guest"));
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
        });
    },
});
