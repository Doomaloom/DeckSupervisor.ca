import type { Middleware, UnknownAction } from "@reduxjs/toolkit";
import { vi } from "vitest";
import type { AppStore } from "../app/store";

/** Synthetic private markers. Nothing here is real data. */
export const MARKERS = {
    name: "Zelda Quillfeather",
    phone: "555-0142-4417",
    email: "marker.person@example.invalid",
    token: "tok_SYNTH_9f8e7d6c5b",
    freeText: "free text marker allergic to kiwis",
} as const;

/** Fragments that identify a marker even when a value was split, lower-cased or embedded. */
const FRAGMENTS = [
    "quillfeather",
    "zelda",
    "555-0142",
    "5550142",
    "marker.person",
    "example.invalid",
    "tok_synth",
    "9f8e7d6c5b",
    "kiwis",
    "free text marker",
];
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export function findMarkers(text: string, extra: readonly string[] = []): string[] {
    const lower = text.toLowerCase();
    const hits = [...FRAGMENTS, ...extra.map((e) => e.toLowerCase())].filter((fragment) =>
        fragment.length > 0 && lower.includes(fragment)
    );
    const email = EMAIL_PATTERN.exec(text);
    if (email) hits.push(`email-pattern:${email[0]}`);
    return hits;
}

type RecordedAction = {
    type: string;
    payload: unknown;
    meta: unknown;
    error: unknown;
};

const describeValue = (value: unknown): string => {
    try {
        return JSON.stringify(value, (_key, inner) => {
            if (inner instanceof Error) {
                return { name: inner.name, message: inner.message, stack: inner.stack };
            }
            if (typeof inner === "function") return `[function ${inner.name}]`;
            return inner;
        }) ?? "undefined";
    } catch {
        return "[unserializable]";
    }
};

/**
 * Records, for one store: every dispatched action (type, payload, meta, error), every state
 * snapshot after each action, the RTK Query cache keys, and all console output. `scan()` returns
 * every marker found in any of them.
 */
/**
 * `markers`: extra strings that must never appear (the signed-in user's id and email, which are not
 * in the fixed list because they differ per test).
 */
export function createStoreRecorder(options: { markers?: readonly string[] } = {}) {
    const extraMarkers = options.markers ?? [];
    const actions: RecordedAction[] = [];
    const snapshots: string[] = [];
    const consoleLines: string[] = [];
    let store: AppStore | null = null;

    const middleware: Middleware = () => (next) => (action) => {
        const a = action as UnknownAction & { payload?: unknown; meta?: unknown; error?: unknown };
        actions.push({ type: String(a.type), payload: a.payload, meta: a.meta, error: a.error });
        const result = next(action);
        if (store) snapshots.push(describeValue(store.getState()));
        return result;
    };

    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
            consoleLines.push(`${level}: ${args.map(describeValue).join(" ")}`);
        })
    );

    const cacheKeys = () => {
        const api = store?.getState().api;
        if (!api) return [] as string[];
        return [
            ...Object.keys(api.queries),
            ...Object.keys(api.mutations),
            ...Object.keys(api.provided.tags ?? {}),
        ];
    };

    return {
        middleware,
        attach(next: AppStore) {
            store = next;
        },
        actions,
        consoleLines,
        snapshots,
        snapshotCount: () => snapshots.length,
        cacheKeys,
        scan(): Record<string, string[]> {
            const found: Record<string, string[]> = {};
            const add = (channel: string, text: string) => {
                const hits = findMarkers(text, extraMarkers);
                if (hits.length) found[channel] = [...(found[channel] ?? []), ...hits];
            };
            actions.forEach((a, i) => add(`action[${i}] ${a.type}`, describeValue(a)));
            snapshots.forEach((s, i) => add(`state[${i}]`, s));
            if (store) add("state(final)", describeValue(store.getState()));
            add("cacheKeys", describeValue(cacheKeys()));
            consoleLines.forEach((line, i) => add(`console[${i}]`, line));
            return found;
        },
        restoreConsole() {
            spies.forEach((spy) => spy.mockRestore());
        },
    };
}
