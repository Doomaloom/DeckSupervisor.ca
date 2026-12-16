import { request } from "../../http/request";
import { notifySessionDataWritten } from "../../sessionDataEvents";

export function fetchSchematic(sessionId: string) {
    return request<
        {
            schematic: {
                session_id: string;
                data: { codes?: string[]; instructors?: string[] };
            } | null;
        }
    >(
        `/api/schematics/${encodeURIComponent(sessionId)}`,
    );
}
export function fetchSchematics(sessionIds: string[]) {
    const params = new URLSearchParams({ sessionIds: sessionIds.join(",") });
    return request<
        {
            schematics: Array<
                {
                    session_id: string;
                    data: { codes?: string[]; instructors?: string[] } | null;
                }
            >;
        }
    >(
        `/api/schematics?${params.toString()}`,
    );
}
export function upsertSchematic(
    sessionId: string,
    data: {
        codes: string[];
        instructors: string[];
        assignmentIds?: string[];
        instructorIds?: (string | null)[];
        assignments?: unknown[];
    },
) {
    return request<{ schematic: any }>(
        `/api/schematics/${encodeURIComponent(sessionId)}`,
        {
            method: "PUT",
            body: { data },
        },
    ).then((response) => {
        notifySessionDataWritten("schematic");
        return response;
    });
}
