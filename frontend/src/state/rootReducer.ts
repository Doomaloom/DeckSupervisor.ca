import { combineReducers } from "@reduxjs/toolkit";
import { baseApi } from "./api/baseApi";
import { identityChanged } from "./actions";
import { authReducer } from "./slices/authSlice";
import { dirtyReducer } from "./slices/dirtySlice";
import { selectionReducer } from "./slices/selectionSlice";

/** Core reducers are plain functions of their own state, available before any hydration. */
const combined = combineReducers({
    auth: authReducer,
    selection: selectionReducer,
    dirty: dirtyReducer,
    [baseApi.reducerPath]: baseApi.reducer,
});

/**
 * An identity change replaces the generation and empties the API cache in the same state
 * transition, so no subscriber ever sees the new generation next to the old cache. The identity
 * middleware still dispatches the real `resetApiState` afterwards (it aborts in-flight reads and
 * re-registers the API middleware).
 */
export const rootReducer: typeof combined = (state, action) => {
    const next = combined(state, action);
    if (!identityChanged.match(action)) return next;
    return { ...next, api: baseApi.reducer(next.api, baseApi.util.resetApiState()) };
};
