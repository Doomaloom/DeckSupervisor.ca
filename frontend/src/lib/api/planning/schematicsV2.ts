import type { SwimmingClass, SwimmingClassInput } from "../sessions/sessions";
import { request, type RequestError } from "../../http/request";
import { notifySessionDataWritten } from "../../sessionDataEvents";

export type SchematicSpaceKindV2 = "lane" | "area" | "deck" | "bench" | "board";

export type SchematicAssignmentV2 = {
    instructorId?: string;
    classIds: string[];
    lane: number;
    order: number;
};

export type SchematicSpaceV2 = {
    id: string;
    kind: SchematicSpaceKindV2;
    x: number;
    y: number;
    w: number;
    h: number;
    classId?: string;
    instructorId?: string;
};

export type SchematicLayoutV2 = {
    version: 1;
    cover?: boolean;
    assignments: SchematicAssignmentV2[];
    spaces: SchematicSpaceV2[];
};

export type SchematicRecordV2 = {
    session_id: string;
    data: SchematicLayoutV2;
    revision: number;
    updated_at?: string;
    updated_by_account_id?: string;
};

export type SchematicMakerClassInputV2 = {
    code: string;
    label: string;
    location: string;
    start: string;
    end: string;
    capacity: number;
    registered: number;
};

export type SchematicMakerV2Result = {
    blob: Blob;
    filename: string;
};

/**
 * New-schema (v2) schematics API: stores strictly ID-based layouts with optimistic-concurrency revisions.
 */
export const schematicsV2Api = {
    list: (sessionIds: string[]) => {
        const params = new URLSearchParams({ sessionIds: sessionIds.join(",") });
        return request<{ schematics: SchematicRecordV2[] }>(
            `/api/schematics?${params.toString()}`,
        );
    },
    get: (sessionId: string) =>
        request<SchematicRecordV2>(
            `/api/schematics/${encodeURIComponent(sessionId)}`,
        ),
    save: (
        sessionId: string,
        body: { data: SchematicLayoutV2; expected_revision: number } & (
            | { classes: SwimmingClassInput[]; expected_session_revision: number }
            | { classes?: never; expected_session_revision?: never }
        ),
    ) =>
        request<SchematicRecordV2 & { classes?: SwimmingClass[]; session_revision?: number }>(
            `/api/schematics/${encodeURIComponent(sessionId)}`,
            {
                method: "PUT",
                body,
            },
        ).then((response) => {
            notifySessionDataWritten("schematic");
            if (body.classes) notifySessionDataWritten("session");
            return response;
        }),
};

/**
 * New-schema (v2) schematic-maker API: sends parsed allow-listed class JSON instead of raw CSV multipart uploads.
 */
export const schematicMakerV2Api = {
    generate: async (
        classes: SchematicMakerClassInputV2[],
    ): Promise<SchematicMakerV2Result> => {
        const response = await fetch("/api/schematic-maker", {
            method: "POST",
            credentials: "include",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ classes }),
        });

        if (!response.ok) {
            const message = await response.text();
            const error = new Error(
                message || "Failed to generate schematic maker workbook.",
            ) as RequestError;
            error.status = response.status;
            throw error;
        }

        const blob = await response.blob();
        const contentDisposition = response.headers.get("Content-Disposition") ?? "";
        const match = /filename="?([^";]+)"?/i.exec(contentDisposition);
        const filename = match?.[1] ?? "schematic-maker-output.zip";
        return { blob, filename };
    },
};
