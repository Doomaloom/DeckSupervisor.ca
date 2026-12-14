import { configureStore, type Middleware } from "@reduxjs/toolkit";
import { baseApi } from "../state/api/baseApi";
import { identityResetMiddleware } from "../state/identityMiddleware";
import { rootReducer } from "../state/rootReducer";
import type { RootState } from "../state/types";

/**
 * Environment policy, decided from the Vite mode:
 * - the Redux DevTools extension is connected only in development (never in production or tests);
 * - serializability and immutability checks run everywhere except production;
 * - there is no logging middleware: nothing prints actions or state.
 */
export function storePolicy(mode: string) {
    return {
        devTools: mode === "development",
        checks: mode !== "production",
    };
}

export type CreateAppStoreOptions = {
    /** Vite mode; defaults to the build's own. */
    mode?: string;
    /** Observers appended after the built-in middleware. For tests (recording every action). */
    extraMiddleware?: Middleware[];
};

/** One store per app (created in main.tsx) and a fresh one per test. */
export function createAppStore(
    preloadedState?: Partial<RootState>,
    options: CreateAppStoreOptions = {},
) {
    const policy = storePolicy(options.mode ?? import.meta.env.MODE);
    return configureStore({
        reducer: rootReducer,
        preloadedState,
        devTools: policy.devTools,
        middleware: (getDefaultMiddleware) =>
            getDefaultMiddleware({
                serializableCheck: policy.checks,
                immutableCheck: policy.checks,
            })
                .concat(
                    baseApi.middleware,
                    identityResetMiddleware,
                    ...(options.extraMiddleware ?? []),
                ),
    });
}

export type AppStore = ReturnType<typeof createAppStore>;
