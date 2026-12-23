import { useState } from "react";
import type { TabKey } from "./types";
import { buildStorageKey, loadJson, saveJson } from "./utils/storage";

// The tab is keyed by session and category. Load its temporary entries once
// and persist edits synchronously so switching tabs cannot drop a draft.
export function useGuestEntries<T>(
    sessionId: string,
    tab: TabKey,
    normalize?: (stored: T[]) => T[],
) {
    const key = buildStorageKey(sessionId, tab);
    const [entries, setEntries] = useState(() => {
        const stored = sessionId ? loadJson<T[]>(key, []) : [];
        return normalize ? normalize(stored) : stored;
    });
    function save(next: T[]) {
        if (!sessionId) return;
        saveJson(key, next);
        setEntries(next);
    }
    return [entries, save] as const;
}
