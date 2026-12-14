import type { Middleware } from "@reduxjs/toolkit";
import { baseApi } from "./api/baseApi";
import { sweepOnIdentityChange } from "./identityCleanup";
import { identityChanged } from "./actions";

/**
 * On a real identity change, reset the API slice: cached data is dropped and in-flight reads are
 * aborted, so nothing read for the previous identity can be shown or reused. Runs after the
 * reducers have incremented the generation. A same-user refresh never dispatches the action.
 */
export const identityResetMiddleware: Middleware = (api) => (next) => (action) => {
    const result = next(action);
    if (identityChanged.match(action)) {
        sweepOnIdentityChange();
        api.dispatch(baseApi.util.resetApiState());
    }
    return result;
};
