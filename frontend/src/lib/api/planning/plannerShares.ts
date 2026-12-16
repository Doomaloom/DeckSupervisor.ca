import { request } from "../../http/request";
import type { PlannerCallRecordUpdate, PlannerClassMoveType, PlannerClassStatus, PlannerDataset, PlannerShareJoinResponse, PlannerShareSession } from "../../../types/planner";

export function createPlannerShare(body: {
    dataset: PlannerDataset;
    displayName: string;
    locationOverrides: Record<string, string>;
    callbackPhoneNumber: string;
    ccEmail: string;
}) {
    return request<PlannerShareJoinResponse>("/api/planner-shares", {
        method: "POST",
        body,
    });
}
export function joinPlannerShare(code: string, body: { displayName: string }) {
    return request<PlannerShareJoinResponse>(
        `/api/planner-shares/${encodeURIComponent(code)}/join`,
        {
            method: "POST",
            body,
        },
    );
}
export function fetchPlannerShare(code: string, participantId: string) {
    const params = new URLSearchParams({ participantId });
    return request<{ session: PlannerShareSession }>(
        `/api/planner-shares/${encodeURIComponent(code)}?${params.toString()}`,
    );
}
export function leavePlannerShare(
    code: string,
    body: { participantId: string },
) {
    return request<void>(
        `/api/planner-shares/${encodeURIComponent(code)}/leave`,
        {
            method: "POST",
            body,
        },
    );
}
export function closePlannerShare(
    code: string,
    body: { participantId: string },
) {
    return request<void>(
        `/api/planner-shares/${encodeURIComponent(code)}/close`,
        {
            method: "POST",
            body,
        },
    );
}
export function updatePlannerShareClassStatus(
    code: string,
    body: {
        participantId: string;
        classKey: string;
        status: PlannerClassStatus;
    },
) {
    return request<{ session: PlannerShareSession }>(
        `/api/planner-shares/${encodeURIComponent(code)}/class-status`,
        {
            method: "POST",
            body,
        },
    );
}
export function updatePlannerShareClassLanes(
    code: string,
    body: { participantId: string; classLaneIndexes: Record<string, number> },
) {
    return request<{ session: PlannerShareSession }>(
        `/api/planner-shares/${encodeURIComponent(code)}/class-lanes`,
        {
            method: "POST",
            body,
        },
    );
}
export function updatePlannerShareClassMove(
    code: string,
    body: {
        participantId: string;
        classKey: string;
        plannedMoveType: PlannerClassMoveType;
        plannedMoveTime: string;
        plannedMoveTargetClassKey: string;
    },
) {
    return request<{ session: PlannerShareSession }>(
        `/api/planner-shares/${encodeURIComponent(code)}/class-move`,
        {
            method: "POST",
            body,
        },
    );
}
export function updatePlannerShareClassMetadata(
    code: string,
    body: {
        participantId: string;
        classKey: string;
        barcodeCancelledAt: string;
    },
) {
    return request<{ session: PlannerShareSession }>(
        `/api/planner-shares/${encodeURIComponent(code)}/class-metadata`,
        {
            method: "POST",
            body,
        },
    );
}
export function updatePlannerShareCallRecord(
    code: string,
    body: {
        participantId: string;
        participantRecordId: string;
        update: PlannerCallRecordUpdate;
    },
) {
    return request<{ session: PlannerShareSession }>(
        `/api/planner-shares/${encodeURIComponent(code)}/call-record`,
        {
            method: "POST",
            body,
        },
    );
}
export function updatePlannerShareDetails(
    code: string,
    body: {
        participantId: string;
        locationOverrides: Record<string, string>;
        callbackPhoneNumber: string;
        ccEmail: string;
    },
) {
    return request<{ session: PlannerShareSession }>(
        `/api/planner-shares/${encodeURIComponent(code)}/details`,
        {
            method: "POST",
            body,
        },
    );
}
export function applyPlannerShareSaveState(
    code: string,
    body: {
        participantId: string;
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
) {
    return request<{ session: PlannerShareSession }>(
        `/api/planner-shares/${encodeURIComponent(code)}/save-state`,
        {
            method: "POST",
            body,
        },
    );
}
