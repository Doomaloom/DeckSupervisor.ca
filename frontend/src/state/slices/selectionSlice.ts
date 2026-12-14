import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { authResolved, identityChanged } from "../actions";
import { type Checked, checkDay, checkId, checkTermKey } from "../safeValues";

export type Unrepresentable = {
    session: boolean;
    team: boolean;
    term: boolean;
    day: boolean;
};

export type SelectionState = {
    /** "loaded" once the selections of the current storage scope were read. */
    status: "unloaded" | "loaded";
    sessionId: string;
    teamId: string;
    termKey: string;
    day: string;
    /**
     * True for a channel where something IS selected but its value cannot be represented here
     * (it failed the shape guard). The matching id above is "" then. Never read "" as "nothing
     * selected" without this flag: use the selectors in `state/selectors.ts`.
     */
    unrepresentable: Unrepresentable;
    /** Monotone counters, one step per mirrored event (a same-id reselection counts). */
    revisions: { scope: number; session: number; team: number; term: number };
};

export const initialSelectionState: SelectionState = {
    status: "unloaded",
    sessionId: "",
    teamId: "",
    termKey: "",
    day: "",
    unrepresentable: { session: false, team: false, term: false, day: false },
    revisions: { scope: 0, session: 0, team: 0, term: 0 },
};

export type ScopeSelections = {
    sessionId: string;
    teamId: string;
    termKey: string;
    day: string;
};

type ScopePayload = {
    sessionId: string;
    teamId: string;
    termKey: string;
    day: string;
    unrepresentable: Unrepresentable;
};
type ChannelPayload = { value: string; unrepresentable: boolean };

// Payloads are sanitised when the action is created (`prepare`), not only in the reducer: an
// action is visible to middleware, developer tools and logs before any reducer runs. A refused
// value travels as "" plus a boolean, never as the value.
const channel = (checked: Checked): { payload: ChannelPayload } => ({
    payload: { value: checked.value, unrepresentable: checked.rejected },
});

const selectionSlice = createSlice({
    name: "selection",
    initialState: initialSelectionState,
    reducers: {
        scopeSelectionsLoaded: {
            reducer(state, action: PayloadAction<ScopePayload>) {
                state.status = "loaded";
                state.sessionId = action.payload.sessionId;
                state.teamId = action.payload.teamId;
                state.termKey = action.payload.termKey;
                state.day = action.payload.day;
                state.unrepresentable = { ...action.payload.unrepresentable };
                state.revisions.scope += 1;
            },
            prepare: (selections: ScopeSelections) => {
                const session = checkId(selections.sessionId);
                const team = checkId(selections.teamId);
                const term = checkTermKey(selections.termKey);
                const day = checkDay(selections.day);
                return {
                    payload: {
                        sessionId: session.value,
                        teamId: team.value,
                        termKey: term.value,
                        day: day.value,
                        unrepresentable: {
                            session: session.rejected,
                            team: team.rejected,
                            term: term.rejected,
                            day: day.rejected,
                        },
                    },
                };
            },
        },
        sessionSelected: {
            reducer(state, action: PayloadAction<ChannelPayload>) {
                state.sessionId = action.payload.value;
                state.unrepresentable.session = action.payload.unrepresentable;
                state.revisions.session += 1;
            },
            prepare: (value: string) => channel(checkId(value)),
        },
        teamSelected: {
            reducer(state, action: PayloadAction<ChannelPayload>) {
                state.teamId = action.payload.value;
                state.unrepresentable.team = action.payload.unrepresentable;
                state.revisions.team += 1;
            },
            prepare: (value: string) => channel(checkId(value)),
        },
        // F4: the day has no event of its own (`setSelectedDay` emits nothing). `DayProvider` dispatches this
        // after it wrote the day. Ignored while the scope's selections are not loaded: the scope event that
        // loads them reads the day from storage anyway.
        daySelected: {
            reducer(state, action: PayloadAction<ChannelPayload>) {
                if (state.status !== "loaded") return;
                state.day = action.payload.value;
                state.unrepresentable.day = action.payload.unrepresentable;
            },
            prepare: (value: string) => channel(checkDay(value)),
        },
        termSelected: {
            reducer(state, action: PayloadAction<ChannelPayload>) {
                state.termKey = action.payload.value;
                state.unrepresentable.term = action.payload.unrepresentable;
                state.revisions.term += 1;
            },
            prepare: (value: string) => channel(checkTermKey(value)),
        },
    },
    extraReducers: (builder) => {
        const reset = (state: SelectionState) => {
            state.status = "unloaded";
            state.sessionId = "";
            state.teamId = "";
            state.termKey = "";
            state.day = "";
            state.unrepresentable = { session: false, team: false, term: false, day: false };
        };
        builder.addCase(authResolved, reset).addCase(identityChanged, reset);
    },
});

export const {
    scopeSelectionsLoaded,
    sessionSelected,
    teamSelected,
    termSelected,
    daySelected,
} = selectionSlice.actions;
export const selectionReducer = selectionSlice.reducer;
