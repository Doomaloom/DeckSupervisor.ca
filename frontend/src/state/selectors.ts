import type { RootState } from "./types";

export const selectAuthStatus = (state: RootState) => state.auth.status;
export const selectGeneration = (state: RootState) => state.auth.generation;
export const selectCapabilities = (state: RootState) => state.auth.capabilities;
export const selectSelection = (state: RootState) => state.selection;
export const selectInstructorDraftDirty = (state: RootState) =>
    state.dirty.instructorDraft;

/**
 * True when identity is resolved and the selections of the current storage scope were read.
 * User-specific queries and renders that read Redux must wait for this.
 */
export const selectIdentityAndSelectionReady = (state: RootState) =>
    state.auth.status !== "unresolved" && state.selection.status === "loaded";
