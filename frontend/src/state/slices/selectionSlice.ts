import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { authResolved, identityChanged } from "../actions";
import { safeKey } from "../safeValues";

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

const selectionSlice = createSlice({
    name: "selection",
    initialState: initialSelectionState,
    reducers: {
        scopeSelectionsLoaded(state, action: PayloadAction<ScopeSelections>) {
            state.status = "loaded";
            state.sessionId = safeKey(action.payload.sessionId);
            state.teamId = safeKey(action.payload.teamId);
            state.termKey = safeKey(action.payload.termKey);
            state.day = safeKey(action.payload.day);
            state.revisions.scope += 1;
        },
        sessionSelected(state, action: PayloadAction<string>) {
            state.sessionId = safeKey(action.payload);
            state.revisions.session += 1;
        },
        teamSelected(state, action: PayloadAction<string>) {
            state.teamId = safeKey(action.payload);
            state.revisions.team += 1;
        },
        termSelected(state, action: PayloadAction<string>) {
            state.termKey = safeKey(action.payload);
            state.revisions.term += 1;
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
