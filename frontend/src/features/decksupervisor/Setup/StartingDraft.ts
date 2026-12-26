import { createContext, type MutableRefObject } from "react";

export type InstructorRow = { link_account_id?: string; slot?: number; id?: string; display_name: string; account_id?: string | null };

// Only held in memory for this CSV operation. Provisional slot numbers must
// match the IDs created by the import before an edit can be saved.
export type StartingDraft = {
    accountId: string;
    sessionId?: string;
    slotIds?: string[];
    schematic?: string;
    rows: InstructorRow[];
    form?: HTMLFormElement | null;
};

export const StartingDraftContext = createContext<MutableRefObject<StartingDraft | null> | null>(null);
