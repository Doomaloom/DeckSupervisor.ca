import { webcrypto } from "node:crypto";
import type { CryptoLike, Environment } from "../env";
import { MemoryKeyProvider } from "../keys";
import type { Scope } from "../types";
import { PrivateWorkspace } from "../workspace";
import { ControlledClock, flush } from "./controlledClock";
import { FakeBroadcastHub, FakeLocks, FakePage } from "./fakeBrowser";
import { FakeIndexedDbBackend } from "./fakeIndexedDb";

export const nodeCrypto = webcrypto as unknown as CryptoLike;

/** Synthetic markers. If any of these is ever found in storage or shared state, the test fails. */
export const MARKERS = {
    name: "Zebulon Quillfeather",
    phone: "555-0142",
    email: "marker@example.test",
    note: "allergic to marker-peanuts, ask for Dr Gruntwhistle",
} as const;
export const ALL_MARKERS = Object.values(MARKERS);

export const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
export const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
export const WORK_1 = "30000000-0000-4000-8000-000000000001";
export const WORK_2 = "30000000-0000-4000-8000-000000000002";
export const EPOCH = "epoch-2026-12";

export const sampleRoster = () => ({
    swimmers: [
        { name: MARKERS.name, phone: MARKERS.phone, email: MARKERS.email, note: MARKERS.note, level: 3 },
    ],
});

/** One fake browser: shared storage, channel hub, locks, clock and key authority; any number of tabs. */
export class FakeBrowser {
    readonly clock = new ControlledClock();
    readonly idb = new FakeIndexedDbBackend();
    readonly hub = new FakeBroadcastHub();
    readonly locks = new FakeLocks();
    readonly provider = new MemoryKeyProvider(
        () => this.clock.wallNow(),
        (bytes) => nodeCrypto.getRandomValues(bytes),
    );
    readonly tabs: Tab[] = [];

    tab(options: { scope?: Scope; epoch?: string; env?: Partial<Environment>; persistence?: "indexeddb" | "memory"; provider?: MemoryKeyProvider } = {}): Tab {
        const page = new FakePage();
        const scope = options.scope ?? { kind: "account", accountId: ACCOUNT_A };
        const workspace = new PrivateWorkspace({
            scope,
            schemaEpoch: options.epoch ?? EPOCH,
            keyProvider: options.provider ?? this.provider,
            persistence: options.persistence,
            tabId: `tab-${this.tabs.length + 1}`,
            env: {
                clock: this.clock,
                crypto: nodeCrypto,
                indexedDB: this.idb.factory(),
                createChannel: this.hub.factory(),
                locks: this.locks,
                page,
                ...options.env,
            },
        });
        const tab: Tab = { workspace, page, events: [] };
        workspace.subscribe((e) => tab.events.push(e));
        this.tabs.push(tab);
        return tab;
    }

    /** Open, prepare and (for accounts) unlock. */
    async openUnlocked(options: Parameters<FakeBrowser["tab"]>[0] = {}): Promise<Tab> {
        const tab = this.tab(options);
        await tab.workspace.prepare();
        if (tab.workspace.getState() === "locked") await tab.workspace.unlock();
        await flush();
        return tab;
    }
}

export interface Tab {
    readonly workspace: PrivateWorkspace;
    readonly page: FakePage;
    readonly events: import("../types").WorkspaceEvent[];
}

export function expectNoMarkers(text: string): string[] {
    const found: string[] = [];
    for (const marker of ALL_MARKERS) {
        const b64 = btoa(marker);
        if (text.includes(marker) || text.includes(b64)) found.push(marker);
        for (const part of marker.split(/[\s,]+/).filter((p) => p.length > 5)) {
            if (text.includes(part)) found.push(part);
        }
    }
    return found;
}

/** Advance time in small steps with real activity in between, so only the limit under test can end the session. */
export async function advanceActive(browser: FakeBrowser, tabs: Tab[], totalMs: number, stepMs = 5 * 60_000): Promise<void> {
    let left = totalMs;
    for (const t of tabs) if (t.workspace.getState() === "unlocked") t.workspace.noteActivity();
    while (left > 0) {
        const step = Math.min(left, stepMs);
        await browser.clock.advance(step);
        left -= step;
        if (left > 0) for (const t of tabs) t.workspace.noteActivity();
    }
    await flush();
}

/** Walk every reachable own property (Maps, Sets, typed arrays too) looking for marker text. */
export function reachableMarkers(root: unknown): string[] {
    const found = new Set<string>();
    const seen = new WeakSet<object>();
    const check = (text: string) => expectNoMarkers(text).forEach((m) => found.add(m));
    const visit = (value: unknown, depth: number): void => {
        if (depth > 12 || value === null || value === undefined) return;
        if (typeof value === "string") return check(value);
        if (typeof value !== "object") return;
        if (seen.has(value)) return;
        seen.add(value);
        if (typeof CryptoKey !== "undefined" && value instanceof CryptoKey) return;
        if (ArrayBuffer.isView(value)) {
            const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
            return check(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
        }
        if (value instanceof Map) {
            for (const [k, v] of value) {
                visit(k, depth + 1);
                visit(v, depth + 1);
            }
            return;
        }
        if (value instanceof Set) {
            for (const v of value) visit(v, depth + 1);
            return;
        }
        for (const key of Object.getOwnPropertyNames(value)) {
            check(key);
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            if (descriptor && "value" in descriptor) visit(descriptor.value, depth + 1);
        }
    };
    visit(root, 0);
    return [...found];
}

