import { getParticipantItem, removeParticipantItem, setParticipantItem } from "./participantStorage";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const memoryStorage = new Map<string, string>();

// Rosters, CSV data (including filenames), guest notes and derived caches must
// not survive a reload. Ignore existing browser copies without deleting them.
function memoryOnly(key: string) {
    return key === "cob:guest:sessions" || key.startsWith("cob:guest:notes::")
        || key.startsWith("cob:full-time-rosters:") || key.startsWith("cob:full-time-request-list:")
        || /^cob:.*:(sessionPlannerDataset|studentsBySession|studentsByDay|customRostersByDay|csvImportDatasetsBySession|print-update-rosters:.*)$/.test(key);
}

function getSessionStorage(): StorageLike | null {
    if (typeof window === "undefined") {
        return null;
    }
    try {
        return window.sessionStorage;
    } catch (error) {
        console.error("Session storage is unavailable", error);
        return null;
    }
}

export function getStoredItem(key: string): string | null {
    if (memoryOnly(key)) return getParticipantItem(key);
    const storage = getSessionStorage();
    if (storage) {
        return storage.getItem(key);
    }
    return memoryStorage.get(key) ?? null;
}

export function setStoredItem(key: string, value: string) {
    if (memoryOnly(key)) return setParticipantItem(key, value);
    const storage = getSessionStorage();
    if (storage) {
        storage.setItem(key, value);
        return;
    }
    memoryStorage.set(key, value);
}

export function removeStoredItem(key: string) {
    if (memoryOnly(key)) return removeParticipantItem(key);
    const storage = getSessionStorage();
    if (storage) {
        storage.removeItem(key);
        return;
    }
    memoryStorage.delete(key);
}
