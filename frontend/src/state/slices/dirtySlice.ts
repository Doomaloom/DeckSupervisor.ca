import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { identityChanged } from "../actions";
import { safeFlag } from "../safeValues";

/** Booleans only. The draft content stays with its component. */
export type DirtyState = { instructorDraft: boolean };

export const initialDirtyState: DirtyState = { instructorDraft: false };

const dirtySlice = createSlice({
    name: "dirty",
    initialState: initialDirtyState,
    reducers: {
        instructorDraftDirtyChanged: {
            reducer(state, action: PayloadAction<boolean>) {
                state.instructorDraft = action.payload;
            },
            prepare: (value: boolean) => ({ payload: safeFlag(value) }),
        },
    },
    extraReducers: (builder) => {
        builder.addCase(identityChanged, (state) => {
            state.instructorDraft = false;
        });
    },
});

export const { instructorDraftDirtyChanged } = dirtySlice.actions;
export const dirtyReducer = dirtySlice.reducer;
