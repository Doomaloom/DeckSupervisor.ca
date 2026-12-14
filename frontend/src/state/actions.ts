import { createAction } from "@reduxjs/toolkit";

/** Authentication status as the store knows it. The user and profile objects never enter the store. */
export type AuthStatus = "unresolved" | "guest" | "authenticated";
export type ResolvedAuthStatus = Exclude<AuthStatus, "unresolved">;

/**
 * The first auth answer after start-up (bootstrap result). Not an identity change: nothing
 * private could have been loaded for a previous identity, so the generation stays.
 */
export const authResolved = createAction(
    "auth/resolved",
    (status: ResolvedAuthStatus) => ({ payload: { status } }),
);

/**
 * A real identity change: guest to account, account to guest, or account A to account B.
 * Increments the generation, resets capability flags, selections and dirty flags, and (through
 * the identity middleware) resets the API slice. Never dispatched for a same-user refresh.
 */
export const identityChanged = createAction(
    "auth/identityChanged",
    (status: ResolvedAuthStatus) => ({ payload: { status } }),
);
