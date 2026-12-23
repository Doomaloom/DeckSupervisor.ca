import { request } from "../../http/request";
import type {
    PlannerCallRecordUpdate,
    PlannerClassMoveType,
    PlannerClassStatus,
    PlannerDataset,
    PlannerShareParticipant,
} from "../../../types/planner";

export type PlannerShareMeta = {
    code?: string;
    shareUrl?: string;
    hostParticipantId: string;
    participants: PlannerShareParticipant[];
    locationOverrides?: Record<string, string>;
    callbackPhoneNumber?: string;
    ccEmail?: string;
    expiresAt: string;
};

export type PlannerShareCreateBody = {
    dataset: PlannerDataset;
    displayName?: string;
    allowedAccountIds?: string[];
    locationOverrides?: Record<string, string>;
    callbackPhoneNumber?: string;
    ccEmail?: string;
};

export type PlannerShareCreateResponse = PlannerShareMeta & {
    code: string;
    participantId: string;
    version: number;
    dataset: PlannerDataset;
    shareUrl: string;
};

export type PlannerShareJoinResponse = PlannerShareMeta & {
    participantId: string;
    version: number;
    dataset: PlannerDataset;
};

export type PlannerSharePollResponse = PlannerShareMeta & {
    version: number;
    dataset?: PlannerDataset | null;
    unchanged?: boolean;
};

export type PlannerShareMutationResponse = PlannerShareMeta & {
    version: number;
    dataset: PlannerDataset;
};

export type PlannerShareMutationBase = {
    participantId: string;
    version: number;
};

/**
 * Authenticated planner rooms use an explicit account list,
 * version-checked mutations (409 on stale version), and conditional sinceVersion polling.
 */
export const plannerSharesApi = {
    create: (body: PlannerShareCreateBody) =>
        request<PlannerShareCreateResponse>("/api/planner-shares", {
            method: "POST",
            body,
        }),
    join: (code: string, body: { displayName?: string } = {}) =>
        request<PlannerShareJoinResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/join`,
            {
                method: "POST",
                body,
            },
        ),
    poll: (code: string, participantId: string, sinceVersion?: number) => {
        const params = new URLSearchParams({ participantId });
        if (sinceVersion !== undefined) {
            params.set("sinceVersion", String(sinceVersion));
        }
        return request<PlannerSharePollResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}?${params.toString()}`,
        );
    },
    callRecord: (
        code: string,
        body: PlannerShareMutationBase & {
            participantRecordId: string;
            update: PlannerCallRecordUpdate;
        },
    ) =>
        request<PlannerShareMutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/call-record`,
            {
                method: "POST",
                body,
            },
        ),
    classLanes: (
        code: string,
        body: PlannerShareMutationBase & {
            classLaneIndexes: Record<string, number>;
        },
    ) =>
        request<PlannerShareMutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/class-lanes`,
            {
                method: "POST",
                body,
            },
        ),
    classMetadata: (
        code: string,
        body: PlannerShareMutationBase & {
            classKey: string;
            barcodeCancelledAt: string;
        },
    ) =>
        request<PlannerShareMutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/class-metadata`,
            {
                method: "POST",
                body,
            },
        ),
    classMove: (
        code: string,
        body: PlannerShareMutationBase & {
            classKey: string;
            plannedMoveType: PlannerClassMoveType;
            plannedMoveTime: string;
            plannedMoveTargetClassKey: string;
        },
    ) =>
        request<PlannerShareMutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/class-move`,
            {
                method: "POST",
                body,
            },
        ),
    classStatus: (
        code: string,
        body: PlannerShareMutationBase & {
            classKey: string;
            status: PlannerClassStatus;
        },
    ) =>
        request<PlannerShareMutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/class-status`,
            {
                method: "POST",
                body,
            },
        ),
    details: (
        code: string,
        body: PlannerShareMutationBase & {
            locationOverrides: Record<string, string>;
            callbackPhoneNumber: string;
            ccEmail: string;
        },
    ) =>
        request<PlannerShareMutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/details`,
            {
                method: "POST",
                body,
            },
        ),
    saveState: (
        code: string,
        body: PlannerShareMutationBase & {
            classStatuses: Record<string, PlannerClassStatus>;
            classLaneIndexes: Record<string, number>;
            classMoves: Record<
                string,
                {
                    plannedMoveType: PlannerClassMoveType;
                    plannedMoveTime: string;
                    plannedMoveTargetClassKey: string;
                }
            >;
            classBarcodeCancelledAt: Record<string, string>;
            callRecords: Record<string, PlannerCallRecordUpdate>;
            locationOverrides: Record<string, string>;
            callbackPhoneNumber: string;
        },
    ) =>
        request<PlannerShareMutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/save-state`,
            {
                method: "POST",
                body,
            },
        ),
    heartbeat: (code: string, participantId: string) =>
        request<void>(
            `/api/planner-shares/${encodeURIComponent(code)}/heartbeat`,
            {
                method: "POST",
                body: { participantId },
            },
        ),
    leave: (code: string, participantId: string) =>
        request<void>(
            `/api/planner-shares/${encodeURIComponent(code)}/leave`,
            {
                method: "POST",
                body: { participantId },
            },
        ),
    close: (code: string, participantId: string) =>
        request<void>(
            `/api/planner-shares/${encodeURIComponent(code)}/close`,
            {
                method: "POST",
                body: { participantId },
            },
        ),
};
