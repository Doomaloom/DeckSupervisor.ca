import { request } from "../../http/request";

/** Allow-listed class details sent to `syncHashes`; never carries participant names, emails, or phones. */
export type PrintClassDetails = {
    code?: string;
    level?: string;
    pool?: string;
    weekday?: number;
    start_time?: string;
    end_time?: string;
    capacity?: number;
    registered?: number;
    waitlist?: number;
};

export type PrintBaselineClass = {
    class_id: string;
    hash_version: number;
    roster_hash: string;
    class_details: PrintClassDetails;
};

export type PrintUpdate = {
    class_id: string;
    code: string;
    revision: string;
    changed_at: string;
};

const PRINT_DETAIL_TEXT_SAFE = /^[A-Za-z0-9 +/.-]{1,40}$/;
const PRINT_DETAIL_TIME_SAFE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function safeClassDetailText(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!trimmed || !PRINT_DETAIL_TEXT_SAFE.test(trimmed) || /[0-9]{7,}/.test(trimmed)) {
        return undefined;
    }
    return trimmed;
}

function safeClassDetailInt(value: unknown, min: number, max: number): number | undefined {
    if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
    if (value < min || value > max) return undefined;
    return value;
}

export function sanitizePrintClassDetails(details: Record<string, unknown>): PrintClassDetails {
    const out: PrintClassDetails = {};
    const code = safeClassDetailText(details.code);
    if (code !== undefined) out.code = code;
    const level = safeClassDetailText(details.level);
    if (level !== undefined) out.level = level;
    const pool = safeClassDetailText(details.pool);
    if (pool !== undefined) out.pool = pool;
    const weekday = safeClassDetailInt(details.weekday, 1, 7);
    if (weekday !== undefined) out.weekday = weekday;
    if (typeof details.start_time === "string" && PRINT_DETAIL_TIME_SAFE.test(details.start_time)) {
        out.start_time = details.start_time;
    }
    if (typeof details.end_time === "string" && PRINT_DETAIL_TIME_SAFE.test(details.end_time)) {
        out.end_time = details.end_time;
    }
    const capacity = safeClassDetailInt(details.capacity, 0, 9999);
    if (capacity !== undefined) out.capacity = capacity;
    const registered = safeClassDetailInt(details.registered, 0, 9999);
    if (registered !== undefined) out.registered = registered;
    const waitlist = safeClassDetailInt(details.waitlist, 0, 9999);
    if (waitlist !== undefined) out.waitlist = waitlist;
    return out;
}

export const printUpdatesApi = {
    list: (sessionId: string, signal?: AbortSignal) =>
        request<{ updates: PrintUpdate[] }>(
            `/api/sessions/${encodeURIComponent(sessionId)}/print-updates`,
            signal ? { signal } : undefined,
        ),

    syncHashes: (sessionId: string, classes: PrintBaselineClass[], emptyHash?: string) =>
        request<{ revisions: Record<string, string> } | void>(
            `/api/sessions/${encodeURIComponent(sessionId)}/roster-hashes`,
            {
                method: "POST",
                body: {
                    include_revisions: true,
                    classes: classes.map((entry) => ({
                        class_id: entry.class_id,
                        hash_version: entry.hash_version,
                        roster_hash: entry.roster_hash,
                        class_details: sanitizePrintClassDetails(
                            entry.class_details as Record<string, unknown>,
                        ),
                    })),
                    ...(emptyHash !== undefined ? { empty_hash: emptyHash } : {}),
                },
            },
        ),

    resolve: (sessionId: string, updates: Array<{ class_id: string; revision: string }>) =>
        request<void>(
            `/api/sessions/${encodeURIComponent(sessionId)}/print-updates/resolve`,
            {
                method: "POST",
                body: {
                    updates: updates.map(({ class_id, revision }) => ({ class_id, revision })),
                },
            },
        ),
};
