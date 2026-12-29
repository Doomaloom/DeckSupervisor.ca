import type { SwimmingClass, SwimmingClassInput } from "../sessions/sessions";
import { request, type RequestError } from "../../http/request";
import { notifySessionDataWritten } from "../../sessionDataEvents";

export type SchematicSpaceKind = "lane" | "area" | "deck" | "bench" | "board";

export type SchematicAssignment = {
    instructorId?: string;
    classIds: string[];
    lane: number;
    order: number;
};

export type SchematicSpace = {
    id: string;
    kind: SchematicSpaceKind;
    x: number;
    y: number;
    w: number;
    h: number;
    classId?: string;
    instructorId?: string;
};

export type SchematicLayout = {
    version: 1;
    cover?: boolean;
    assignments: SchematicAssignment[];
    spaces: SchematicSpace[];
};

export type SchematicRecord = {
    session_id: string;
    data: SchematicLayout;
    revision: number;
    updated_at?: string;
    updated_by_account_id?: string;
};

export type SchematicMakerClassInput = {
    code: string;
    label: string;
    location: string;
    start: string;
    end: string;
    capacity: number;
    registered: number;
};

export type SchematicMakerResult = {
    blob: Blob;
    filename: string;
};

/**
 * Layouts contain class and instructor IDs. A teaching assignment change also checks the session revision.
 */
export const schematicsApi = {
    list: (sessionIds: string[]) => {
        const params = new URLSearchParams({ sessionIds: sessionIds.join(",") });
        return request<{ schematics: SchematicRecord[] }>(
            `/api/schematics?${params.toString()}`,
        );
    },
    get: (sessionId: string) =>
        request<SchematicRecord>(
            `/api/schematics/${encodeURIComponent(sessionId)}`,
        ),
    save: (
        sessionId: string,
        body: { data: SchematicLayout; expected_revision: number } & (
            | { classes: SwimmingClassInput[]; expected_session_revision: number }
            | { classes?: never; expected_session_revision?: never }
        ),
    ) =>
        request<SchematicRecord & { classes?: SwimmingClass[]; session_revision?: number }>(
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
 * Only parsed class fields can be sent to the workbook generator.
 */
export const schematicMakerApi = {
    generate: async (
        classes: SchematicMakerClassInput[],
        signal?: AbortSignal,
    ): Promise<SchematicMakerResult> => {
        const response = await fetch("/api/schematic-maker", {
            signal,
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
