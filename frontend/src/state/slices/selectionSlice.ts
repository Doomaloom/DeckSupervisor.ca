import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { authResolved, identityChanged } from "../actions";
import { safeDay, safeId, safeTermKey } from "../safeValues";

export type SelectionState = {
    /** "loaded" once the selections of the current storage scope were read. */
    status: "unloaded" | "loaded";
    sessionId: string;
    teamId: string;
    termKey: string;
    day: string;
    /** Monotone counters, one step per mirrored event (a same-id reselection counts). */
    revisions: { scope: number; session: number; team: number; term: number };
};

export const initialSelectionState: SelectionState = {
    status: "unloaded",
    sessionId: "",
    teamId: "",
    termKey: "",
    day: "",
    revisions: { scope: 0, session: 0, team: 0, term: 0 },
};

export type ScopeSelections = {
    sessionId: string;
    teamId: string;
    termKey: string;
    day: string;
};

// Payloads are sanitised when the action is created (`prepare`), not only in the reducer: an
// action is visible to middleware, developer tools and logs before any reducer runs.


const selectionSlice = createSlice({
    name: "selection",
    initialState: initialSelectionState,
    reducers: {
        scopeSelectionsLoaded: {
            reducer(state, action: PayloadAction<ScopeSelections>) {
                state.status = "loaded";
                state.sessionId = action.payload.sessionId;
                state.teamId = action.payload.teamId;
                state.termKey = action.payload.termKey;
                state.day = action.payload.day;
                state.revisions.scope += 1;
            },
            prepare: (selections: ScopeSelections) => ({
                payload: {
                    sessionId: safeId(selections.sessionId),
                    teamId: safeId(selections.teamId),
                    termKey: safeTermKey(selections.termKey),
                    day: safeDay(selections.day),
                },
            }),
        },
        sessionSelected: {
            reducer(state, action: PayloadAction<string>) {
                state.sessionId = action.payload;
                state.revisions.session += 1;
            },
            prepare: (value: string) => ({ payload: safeId(value) }),
        },
        teamSelected: {
            reducer(state, action: PayloadAction<string>) {
                state.teamId = action.payload;
                state.revisions.team += 1;
            },
            prepare: (value: string) => ({ payload: safeId(value) }),
        },
        termSelected: {
            reducer(state, action: PayloadAction<string>) {
                state.termKey = action.payload;
                state.revisions.term += 1;
            },
            prepare: (value: string) => ({ payload: safeTermKey(value) }),
        },
    },
    extraReducers: (builder) => {
        const reset = (state: SelectionState) => {
            state.status = "unloaded";
            state.sessionId = "";
            state.teamId = "";
            state.termKey = "";
            state.day = "";
        };
        builder.addCase(authResolved, reset).addCase(identityChanged, reset);
    },
});

export const {
    scopeSelectionsLoaded,
    sessionSelected,
    teamSelected,
    termSelected,
} = selectionSlice.actions;
export const selectionReducer = selectionSlice.reducer;
