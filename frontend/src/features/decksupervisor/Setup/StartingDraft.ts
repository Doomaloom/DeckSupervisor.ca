import { createContext, type MutableRefObject } from "react";

export type InstructorRow = { link_account_id?: string; id?: string; display_name: string; account_id?: string | null };

// The CSV creates blank slots. Only apply the confirmed names when those same
// slots are still blank, in the same order, on the schedule just saved.
export type StartingDraft = {
    accountId: string;
    sessionId: string;
    sessionRevision: number;
    slotIds?: string[];
    names: string[];
    saveForLater: boolean;
};

export const StartingDraftContext = createContext<MutableRefObject<StartingDraft | null> | null>(null);
