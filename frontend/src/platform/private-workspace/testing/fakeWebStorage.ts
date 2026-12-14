import { vi } from "vitest";

/** A recording Storage. Node's experimental Web Storage can mask jsdom's, so tests install their own. */
export class RecordingStorage implements Storage {
    readonly values = new Map<string, string>();
    writes = 0;
    get length(): number {
        return this.values.size;
    }
    clear(): void {
        this.values.clear();
    }
    getItem(key: string): string | null {
        return this.values.get(key) ?? null;
    }
    key(index: number): string | null {
        return [...this.values.keys()][index] ?? null;
    }
    removeItem(key: string): void {
        this.values.delete(key);
    }
    setItem(key: string, value: string): void {
        this.writes++;
        this.values.set(key, value);
    }
    [name: string]: unknown;
}

export function installRecordingWebStorage(): { local: RecordingStorage; session: RecordingStorage; cookieWrites: () => number } {
    const local = new RecordingStorage();
    const session = new RecordingStorage();
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);
    let cookieWrites = 0;
    const descriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
    Object.defineProperty(document, "cookie", {
        configurable: true,
        get: () => descriptor?.get?.call(document) ?? "",
        set: (value: string) => {
            cookieWrites++;
            descriptor?.set?.call(document, value);
        },
    });
    return { local, session, cookieWrites: () => cookieWrites };
}

export function allStorageText(web: ReturnType<typeof installRecordingWebStorage>): string {
    return [...web.local.values.entries(), ...web.session.values.entries()].flat().join("\n") + document.cookie;
}
