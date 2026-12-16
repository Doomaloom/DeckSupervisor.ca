import { getScopedKey, getStorageScope } from "../../../../lib/storage/storageScope";
import { loadSessions } from "../../../../lib/storage/sessionStorage";
import { type ExportRegistry, readRegistry } from "./exportPackage";

function persistentStorage() {
    const storage = window.localStorage;
    if (!storage) {
        throw new Error(
            "This browser cannot save export IDs. Enable local storage before exporting.",
        );
    }
    return storage;
}
const key = (sessionId: string) =>
    getScopedKey(`rec-tablet-export:${sessionId}`);
const registries = new Map<string, string>();
const guestBindings = new Map<string, string>();
let epoch = 0;
export function clearExportRegistries() {
    epoch++;
    registries.clear();
    guestBindings.clear();
    window.dispatchEvent(new Event("export-ids-cleared"));
}
export function registryOwnerGuard() {
    const scope = getStorageScope(), current = epoch;
    return () => {
        if (scope !== getStorageScope() || epoch !== current) throw new Error("The export account changed.");
    };
}

export function legacySessions(scope: string) {
    if (scope !== getStorageScope()) return [];
    const storage = persistentStorage();
    const prefix = getScopedKey("rec-tablet-export:");
    const sessions: string[] = [];
    for (let i = 0; i < storage.length; i++) {
        const item = storage.key(i);
        if (item?.startsWith(prefix)) sessions.push(item.slice(prefix.length));
    }
    return sessions;
}

export function loadRegistry(sessionId: string): ExportRegistry | null {
    if (getStorageScope() === "guest") sessionId = guestBindings.get(sessionId) ?? sessionId;
    const id = key(sessionId);
    if (persistentStorage().getItem(id) !== null) {
        throw new Error("Recover this session’s old export IDs before continuing.");
    }
    const text = registries.get(id);
    return text ? readRegistry(text, sessionId) : null;
}

export function saveRegistry(registry: ExportRegistry) {
    readRegistry(JSON.stringify(registry), registry.sessionId);
    const existing = loadRegistry(registry.sessionId);
    if (existing && existing.datasetId !== registry.datasetId) {
        throw new Error(
            "This browser already has different export IDs for the session. Use its existing ID backup.",
        );
    }
    for (
        const [fingerprint, person] of Object.entries(existing?.people ?? {})
    ) {
        const next = registry.people[fingerprint];
        if (!next || JSON.stringify(next) !== JSON.stringify(person)) {
            throw new Error(
                "Export IDs changed in another tab. Reload the page before exporting.",
            );
        }
    }
    registries.set(key(registry.sessionId), JSON.stringify(registry));
}
export function restoreRegistry(text: string, sessionId: string) {
    const incoming = readRegistry(text, sessionId);
    const existing = loadRegistry(sessionId);
    if (existing && existing.datasetId !== incoming.datasetId) {
        throw new Error(
            "This session already has different export IDs. Restore this backup in the original browser profile or a fresh profile before making exports.",
        );
    }
    for (
        const [fingerprint, person] of Object.entries(existing?.people ?? {})
    ) {
        if (
            incoming.people[fingerprint] &&
            JSON.stringify(incoming.people[fingerprint]) !==
            JSON.stringify(person)
        ) throw new Error("The backup conflicts with existing swimmer IDs.");
    }
    saveRegistry({
        ...incoming,
        people: { ...existing?.people, ...incoming.people },
    });
}
// Called only after validating the offering and roster and obtaining explicit
// confirmation. Keep course IDs in the original session namespace on re-export.
export function bindGuestRegistry(incoming: ExportRegistry, current: string) {
    if (getStorageScope() !== "guest" || incoming.accountBackup ||
        loadSessions().some(session => session.id === incoming.sessionId) ||
        guestBindings.has(incoming.sessionId) ||
        [...guestBindings].some(([id, original]) => id !== current && original === incoming.sessionId) ||
        (loadRegistry(current) && guestBindings.get(current) !== incoming.sessionId)) {
        throw new Error("This backup belongs to another active session or this session already has IDs.");
    }
    restoreRegistry(JSON.stringify(incoming), incoming.sessionId);
    guestBindings.set(current, incoming.sessionId);
}
export function downloadJSON(value: unknown, filename: string) {
    const url = URL.createObjectURL(
        new Blob([JSON.stringify(value, null, 2) + "\n"], {
            type: "application/json",
        }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    try {
        anchor.click();
    } finally {
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}
export function exportFilename(instructor: string, sessionId: string) {
    const safe = (text: string) =>
        text.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 70);
    return `rec-tablet-${safe(instructor)}-${safe(sessionId)}.json`;
}

// A guest scope is shared. Require possession of the random dataset ID from a
// previous class file or ID backup before revealing any of its registry.
export function legacyRegistry(scope: string, sessionId: string, proof: string) {
    if (scope !== getStorageScope()) throw new Error("The export account changed.");
    try {
        const text = persistentStorage().getItem(key(sessionId));
        if (text !== null) {
            const registry = readRegistry(text, sessionId);
            if (scope !== "guest" || (proof.trim() && registry.datasetId === proof.trim())) return registry;
        }
    } catch {
        // Parsing errors may quote private fields from the original file.
    }
    throw new Error("Cannot verify the old IDs. Check the dataset ID or contact support. The original is unchanged.");
}

export function finishMigration(scope: string, original: ExportRegistry, verified: ExportRegistry, proof: string) {
    const id = key(original.sessionId);
    const latest = legacyRegistry(scope, original.sessionId, proof);
    const expected = JSON.stringify(original);
    if (JSON.stringify(verified) !== expected || JSON.stringify(latest) !== expected ||
        (registries.has(id) && registries.get(id) !== expected)) {
        throw new Error("These IDs changed or the backup differs. The original is unchanged.");
    }
    persistentStorage().removeItem(id);
    if (persistentStorage().getItem(id) !== null) throw new Error("The old IDs could not be removed.");
    registries.set(id, expected);
    window.dispatchEvent(new Event("export-ids-migrated"));
}
