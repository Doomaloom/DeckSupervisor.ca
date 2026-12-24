import { afterEach, expect, it, vi } from "vitest";

const key = "decksupervisor:guest-tab";

async function visit(type: "navigate" | "reload") {
    vi.stubGlobal("performance", { getEntriesByType: () => [{ type }] });
    vi.resetModules();
    return import("./guestTab");
}

afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
});

it("discards a copied marker even if the opener has navigated to another origin", async () => {
    vi.stubGlobal("opener", {
        get sessionStorage() { throw new DOMException("Cross-origin opener", "SecurityError"); },
    });
    sessionStorage.setItem(key, "copied");
    const child = await visit("navigate");
    expect(child.hasGuestVisit()).toBe(false);
    expect(sessionStorage.getItem(key)).toBeNull();
    const reloaded = await visit("reload");
    expect(reloaded.hasGuestVisit()).toBe(false);
    reloaded.setGuestVisit(true);
    expect((await visit("reload")).hasGuestVisit()).toBe(true);
});

it("keeps a child's independent choice on reload without changing the opener", async () => {
    const parent = new Map([[key, "parent"]]);
    vi.stubGlobal("opener", { sessionStorage: { getItem: (name: string) => parent.get(name) } });
    sessionStorage.setItem(key, "parent");
    const child = await visit("navigate");
    expect(child.hasGuestVisit()).toBe(false);
    child.setGuestVisit(true);
    expect(sessionStorage.getItem(key)).toBeTruthy();
    expect(sessionStorage.getItem(key)).not.toBe("parent");
    expect((await visit("reload")).hasGuestVisit()).toBe(true);
    expect(parent.get(key)).toBe("parent");
});

it("allows a guest visit in memory when storage is unavailable", async () => {
    const blocked = () => { throw new DOMException("Storage blocked", "SecurityError"); };
    vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    const tab = await visit("navigate");
    expect(tab.hasGuestVisit()).toBe(false);
    tab.setGuestVisit(true);
    expect(tab.hasGuestVisit()).toBe(true);
    tab.setGuestVisit(false);
    expect(tab.hasGuestVisit()).toBe(false);
});
