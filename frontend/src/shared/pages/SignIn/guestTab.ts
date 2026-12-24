const key = "decksupervisor:guest-tab";

// sessionStorage survives a reload, but window.open can copy it into the
// new tab. A separately chosen guest visit gets its own marker.
function copiedFromOpener(marker: string) {
    if (!window.opener) return false;
    try {
        return window.opener.sessionStorage.getItem(key) === marker;
    } catch {
        // A cross-origin opener cannot be inspected. Reject a possible copy
        // on first entry, but keep a choice this tab made before reloading.
        const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
        return navigation?.type !== "reload";
    }
}

function restoreGuest() {
    try {
        const marker = sessionStorage.getItem(key);
        if (!marker) return false;
        if (!copiedFromOpener(marker)) return true;
        sessionStorage.removeItem(key);
    } catch {
        // Session storage may be inaccessible in this tab.
    }
    return false;
}

let active = restoreGuest();

export function hasGuestVisit() {
    return active;
}

export function setGuestVisit(enabled: boolean) {
    active = enabled;
    try {
        if (enabled) sessionStorage.setItem(key, crypto.getRandomValues(new Uint32Array(4)).join("-"));
        else sessionStorage.removeItem(key);
    } catch {
        // Continue in memory when the browser blocks storage.
    }
}
