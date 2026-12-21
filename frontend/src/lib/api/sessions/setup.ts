import type { SchematicRecordV2, SwimmingSessionDetail } from "../../serverApi";
import { request } from "../../http/request";

/** Account-scoped choices only. Rosters stay in the private workspace. */
export type SetupProgress = {
    step: "instructors" | "schematic" | null;
    acceptedRevision: number | null;
    dayOneStatus: "pending" | "printed" | "skipped";
};

const path = (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}/setup`;

export function getSessionSetup(sessionId: string, signal: AbortSignal) {
    return request<{
        detail: SwimmingSessionDetail;
        record: SchematicRecordV2 | null;
        progress: SetupProgress | null;
    }>(path(sessionId) + "?include=session", { signal });
}

export function getSetupProgress(sessionId: string, signal?: AbortSignal) {
    return request<SetupProgress>(path(sessionId), signal ? { signal } : {});
}

export function updateSetupProgress(sessionId: string, patch: Partial<Omit<SetupProgress, "acceptedRevision">> & (
    | { acceptedRevision: number; expectedSessionRevision: number }
    | { acceptedRevision?: null }
)) {
    return request<SetupProgress>(path(sessionId), {
        method: "PATCH",
        body: patch,
    });
}
