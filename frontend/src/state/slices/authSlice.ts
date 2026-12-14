import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { authResolved, type AuthStatus, identityChanged } from "../actions";
import { safeFlag } from "../safeValues";

export type AuthState = {
    status: AuthStatus;
    /** Opaque counter. Changes only when the identity really changes. Carries no user information. */
    generation: number;
    capabilities: { instructor: boolean; supervisor: boolean };
};

const noCapabilities = () => ({ instructor: false, supervisor: false });

export const initialAuthState: AuthState = {
    status: "unresolved",
    generation: 0,
    capabilities: noCapabilities(),
};

const authSlice = createSlice({
    name: "auth",
    initialState: initialAuthState,
    reducers: {
        capabilitiesChanged: {
            reducer(
                state,
                action: PayloadAction<{ instructor: boolean; supervisor: boolean }>,
            ) {
                const allowed = state.status === "authenticated";
                state.capabilities = {
                    instructor: allowed && action.payload.instructor,
                    supervisor: allowed && action.payload.supervisor,
                };
            },
            prepare: (flags: { instructor: boolean; supervisor: boolean }) => ({
                payload: {
                    instructor: safeFlag(flags.instructor),
                    supervisor: safeFlag(flags.supervisor),
                },
            }),
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(authResolved, (state, action) => {
                state.status = action.payload.status;
                state.capabilities = noCapabilities();
            })
            .addCase(identityChanged, (state, action) => {
                state.status = action.payload.status;
                state.generation += 1;
                state.capabilities = noCapabilities();
            });
    },
});

export const { capabilitiesChanged } = authSlice.actions;
export const authReducer = authSlice.reducer;
