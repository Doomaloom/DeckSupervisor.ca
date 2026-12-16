import { request } from "../../http/request";
import type { RosterClassHash, RosterPrintUpdate } from "./rosterPrintUpdates";
import type { ClassRoster } from "../../../types/app";

export function syncRosterClassHashes(sessionId: string, classes: ClassRoster[]) {
    return request<{ classes: RosterClassHash[] }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/roster-hashes`,
        { method: "POST", body: { classes } },
    );
}
// `signal` is optional: a call without it sends exactly the request it always did.
export function fetchRosterPrintUpdates(sessionId: string, signal?: AbortSignal) {
    return request<{ updates: RosterPrintUpdate[] }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/print-updates`,
        signal ? { signal } : undefined,
    );
}
export function resolveRosterPrintUpdates(sessionId: string, updates: RosterPrintUpdate[]) {
    return request<{ removed: string[] }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/print-updates/resolve`,
        { method: "POST", body: { updates: updates.map(({ code, revision }) => ({ code, revision })) } },
    );
}
