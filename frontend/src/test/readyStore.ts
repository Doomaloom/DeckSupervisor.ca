import { createAppStore } from "../app/store";
import { authResolved } from "../state/actions";
import { scopeSelectionsLoaded } from "../state/slices/selectionSlice";

/**
 * A store whose identity is resolved (signed in) and whose selections were read: the state the running
 * app is in once its bridge has answered. For tests that mock `useAuth` (the bridge would never hear them).
 * Generation 0; the supervisor selections are empty (the pure-instructor case).
 */
export function readyStore() {
    const store = createAppStore();
    store.dispatch(authResolved("authenticated"));
    store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
    return store;
}
