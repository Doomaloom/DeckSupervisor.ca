const key = "decksupervisor:guest-tab";

// sessionStorage survives a reload, but window.open can copy it into the
// new tab. A separately chosen guest visit gets its own marker.
function restoreGuest() {
    try {
        const marker = sessionStorage.getItem(key);
        if (!marker) return false;
        if (!window.opener || window.opener.sessionStorage.getItem(key) !== marker) return true;
        sessionStorage.removeItem(key);
    } catch {
        // Storage or a cross-origin opener may be inaccessible.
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
