import { request } from "../../http/request";
import type {
    PlannerCallRecordUpdate,
    PlannerClassMoveType,
    PlannerClassStatus,
    PlannerDataset,
    PlannerShareParticipant,
} from "../../../types/planner";

export type PlannerShareV2Meta = {
    code?: string;
    shareUrl?: string;
    allowedAccountIds?: string[];
    hostParticipantId?: string;
    participants?: PlannerShareParticipant[];
    locationOverrides?: Record<string, string>;
    callbackPhoneNumber?: string;
    ccEmail?: string;
    expiresAt?: string;
};

export type PlannerShareV2CreateBody = {
    dataset: PlannerDataset;
    displayName?: string;
    allowedAccountIds?: string[];
    locationOverrides?: Record<string, string>;
    callbackPhoneNumber?: string;
    ccEmail?: string;
};

export type PlannerShareV2CreateResponse = PlannerShareV2Meta & {
    code: string;
    participantId: string;
    version: number;
    dataset: PlannerDataset;
    shareUrl: string;
    allowedAccountIds: string[];
};

export type PlannerShareV2JoinResponse = PlannerShareV2Meta & {
    participantId: string;
    version: number;
    dataset: PlannerDataset;
};

export type PlannerShareV2PollResponse = PlannerShareV2Meta & {
    version: number;
    dataset?: PlannerDataset;
    unchanged?: boolean;
};

export type PlannerShareV2MutationResponse = PlannerShareV2Meta & {
    version: number;
    dataset: PlannerDataset;
};

export type PlannerShareV2MutationBase = {
    participantId: string;
    version: number;
};

/**
 * New-schema (v2) planner-shares API: authenticated rooms with allow-listed account IDs,
 * version-checked mutations (409 on stale version), and conditional sinceVersion polling.
 */
export const plannerSharesV2Api = {
    create: (body: PlannerShareV2CreateBody) =>
        request<PlannerShareV2CreateResponse>("/api/planner-shares", {
            method: "POST",
            body,
        }),
    join: (code: string, body: { displayName?: string } = {}) =>
        request<PlannerShareV2JoinResponse>(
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
        return request<PlannerShareV2PollResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}?${params.toString()}`,
        );
    },
    callRecord: (
        code: string,
        body: PlannerShareV2MutationBase & {
            participantRecordId: string;
            update: PlannerCallRecordUpdate;
        },
    ) =>
        request<PlannerShareV2MutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/call-record`,
            {
                method: "POST",
                body,
            },
        ),
    classLanes: (
        code: string,
        body: PlannerShareV2MutationBase & {
            classLaneIndexes: Record<string, number>;
        },
    ) =>
        request<PlannerShareV2MutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/class-lanes`,
            {
                method: "POST",
                body,
            },
        ),
    classMetadata: (
        code: string,
        body: PlannerShareV2MutationBase & {
            classKey: string;
            barcodeCancelledAt: string;
        },
    ) =>
        request<PlannerShareV2MutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/class-metadata`,
            {
                method: "POST",
                body,
            },
        ),
    classMove: (
        code: string,
        body: PlannerShareV2MutationBase & {
            classKey: string;
            plannedMoveType: PlannerClassMoveType;
            plannedMoveTime: string;
            plannedMoveTargetClassKey: string;
        },
    ) =>
        request<PlannerShareV2MutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/class-move`,
            {
                method: "POST",
                body,
            },
        ),
    classStatus: (
        code: string,
        body: PlannerShareV2MutationBase & {
            classKey: string;
            status: PlannerClassStatus;
        },
    ) =>
        request<PlannerShareV2MutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/class-status`,
            {
                method: "POST",
                body,
            },
        ),
    details: (
        code: string,
        body: PlannerShareV2MutationBase & {
            locationOverrides: Record<string, string>;
            callbackPhoneNumber: string;
            ccEmail: string;
        },
    ) =>
        request<PlannerShareV2MutationResponse>(
            `/api/planner-shares/${encodeURIComponent(code)}/details`,
            {
                method: "POST",
                body,
            },
        ),
    saveState: (
        code: string,
        body: PlannerShareV2MutationBase & {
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
        request<PlannerShareV2MutationResponse>(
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
