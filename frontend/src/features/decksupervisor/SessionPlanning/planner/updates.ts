import type { PlannerClassMoveType, PlannerClassStatus, PlannerDataset, PlannerParticipantCallRecord } from "../../../../types/planner";
import { normalizePlannerClassLanes, normalizePlannerClassMove, sortPlannerClasses } from "./dataset";

export function updatePlannerClassStatus(
    dataset: PlannerDataset,
    classKey: string,
    status: PlannerClassStatus,
): PlannerDataset {
    return {
        ...dataset,
        classes: dataset.classes.map((plannerClass) =>
            plannerClass.classKey === classKey
                ? { ...plannerClass, planningStatus: status }
                : plannerClass
        ),
    };
}

export function updatePlannerClassMove(
    dataset: PlannerDataset,
    classKey: string,
    update: {
        plannedMoveType?: PlannerClassMoveType;
        plannedMoveTime?: string;
        plannedMoveTargetClassKey?: string;
    },
): PlannerDataset {
    return {
        ...dataset,
        classes: dataset.classes.map((plannerClass) => {
            if (plannerClass.classKey !== classKey) {
                return plannerClass;
            }
            const move = normalizePlannerClassMove({
                plannedMoveType: update.plannedMoveType ??
                    plannerClass.plannedMoveType,
                plannedMoveTime: update.plannedMoveTime ??
                    plannerClass.plannedMoveTime,
                plannedMoveTargetClassKey: update.plannedMoveTargetClassKey ??
                    plannerClass.plannedMoveTargetClassKey,
            });
            return {
                ...plannerClass,
                plannedMoveType: move.plannedMoveType,
                plannedMoveTime: move.plannedMoveTime,
                plannedMoveTargetClassKey: move.plannedMoveTargetClassKey,
            };
        }),
    };
}

export function updatePlannerClassMetadata(
    dataset: PlannerDataset,
    classKey: string,
    update: {
        barcodeCancelledAt?: string;
    },
): PlannerDataset {
    return {
        ...dataset,
        classes: dataset.classes.map((plannerClass) =>
            plannerClass.classKey === classKey
                ? {
                    ...plannerClass,
                    barcodeCancelledAt: update.barcodeCancelledAt ??
                        plannerClass.barcodeCancelledAt,
                }
                : plannerClass
        ),
    };
}

export function updatePlannerClassLanes(
    dataset: PlannerDataset,
    laneIndexes: Record<string, number>,
): PlannerDataset {
    return {
        ...dataset,
        classes: normalizePlannerClassLanes(
            dataset.classes.map((plannerClass) => ({
                ...plannerClass,
                laneIndex: laneIndexes[plannerClass.classKey] !== undefined
                    ? Math.max(
                        0,
                        Math.floor(laneIndexes[plannerClass.classKey] ?? 0),
                    )
                    : plannerClass.laneIndex,
            })),
        ).sort(sortPlannerClasses),
    };
}

export function updatePlannerCallRecord(
    dataset: PlannerDataset,
    participantId: string,
    update: Partial<PlannerParticipantCallRecord>,
): PlannerDataset {
    const existing = dataset.callRecords[participantId];
    if (!existing) {
        return dataset;
    }
    return {
        ...dataset,
        callRecords: {
            ...dataset.callRecords,
            [participantId]: {
                ...existing,
                ...update,
            },
        },
    };
}
