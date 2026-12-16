import { getStoredItem, setStoredItem } from "../../../../lib/storage/browserStorage";
import { getScopedKey } from "../../../../lib/storage/storageScope";
import type { TabKey } from "../types";

const NOTES_STORAGE_PREFIX = () => getScopedKey("notes");

export const buildStorageKey = (sessionId: string, tab: TabKey) =>
    `${NOTES_STORAGE_PREFIX()}::${sessionId}::${tab}`;

export const loadJson = <T>(key: string, fallback: T): T => {
    if (!key.startsWith("cob:guest:notes::")) {
        return fallback;
    }
    try {
        const value = getStoredItem(key);
        if (!value) {
            return fallback;
        }
        return JSON.parse(value) as T;
    } catch {
        return fallback;
    }
};

export const saveJson = <T>(key: string, value: T) => {
    if (!key.startsWith("cob:guest:notes::")) {
        return;
    }
    setStoredItem(key, JSON.stringify(value));
};
