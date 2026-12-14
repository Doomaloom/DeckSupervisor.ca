import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "./types";

export const selectAuthStatus = (state: RootState) => state.auth.status;
export const selectGeneration = (state: RootState) => state.auth.generation;
export const selectCapabilities = (state: RootState) => state.auth.capabilities;
export const selectSelection = (state: RootState) => state.selection;
export const selectInstructorDraftDirty = (state: RootState) =>
    state.dirty.instructorDraft;

/**
 * True when identity is resolved and the selections of the current storage scope were read.
 * User-specific queries and renders that read Redux MUST wait for this. Never gate on
 * `selection.status` alone: after a reload it is "loaded" with the stored scope's ids while
 * `auth.status` is still "unresolved", and the stored scope is not proof of login.
 */
export const selectIdentityAndSelectionReady = (state: RootState) =>
    state.auth.status !== "unresolved" && state.selection.status === "loaded";

/** What one selection channel holds. Readers must use this, not the raw id (where "" is ambiguous). */
export type SelectionValue =
    | { readonly kind: "none" }
    | { readonly kind: "unrepresentable" }
    | { readonly kind: "selected"; readonly id: string };

const NONE: SelectionValue = { kind: "none" };
const UNREPRESENTABLE: SelectionValue = { kind: "unrepresentable" };

const channelValue = (id: string, unrepresentable: boolean): SelectionValue =>
    unrepresentable ? UNREPRESENTABLE : id ? { kind: "selected", id } : NONE;

export const selectSessionSelection = createSelector(
    [(s: RootState) => s.selection.sessionId, (s: RootState) => s.selection.unrepresentable.session],
    channelValue,
);
export const selectTeamSelection = createSelector(
    [(s: RootState) => s.selection.teamId, (s: RootState) => s.selection.unrepresentable.team],
    channelValue,
);
export const selectTermSelection = createSelector(
    [(s: RootState) => s.selection.termKey, (s: RootState) => s.selection.unrepresentable.term],
    channelValue,
);
export const selectDaySelection = createSelector(
    [(s: RootState) => s.selection.day, (s: RootState) => s.selection.unrepresentable.day],
    channelValue,
);
