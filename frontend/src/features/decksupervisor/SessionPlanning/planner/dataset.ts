import type { PlannerClass, PlannerClassMoveType, PlannerDataset, PlannerParticipantCallRecord } from "../../../../types/planner";
import { extractEndTime, extractStartTime } from "../../../../lib/time";

export function getPlannerClassBounds(eventTime: string) {
    const startTime = extractStartTime(eventTime);
    const endTime = extractEndTime(eventTime);
    const [startHour, startMinute] = startTime.split(":").map(Number);
    const [endHour, endMinute] = endTime.split(":").map(Number);
    const startMinutes = startHour * 60 + startMinute;
    let endMinutes = endHour * 60 + endMinute;
    if (endMinutes < startMinutes) {
        endMinutes += 24 * 60;
    }
    return { startMinutes, endMinutes };
}

export function sortPlannerClasses(left: PlannerClass, right: PlannerClass) {
    if (left.dayOfWeek !== right.dayOfWeek) {
        return left.dayOfWeek.localeCompare(right.dayOfWeek);
    }
    if (left.facility !== right.facility) {
        return left.facility.localeCompare(right.facility);
    }
    if (left.laneIndex !== right.laneIndex) {
        return left.laneIndex - right.laneIndex;
    }
    return left.eventTime.localeCompare(right.eventTime);
}

export function normalizePlannerClassLanes(classes: PlannerClass[]) {
    const grouped = new Map<string, PlannerClass[]>();
    classes.forEach((plannerClass) => {
        const key = `${plannerClass.dayOfWeek}|${plannerClass.facility}`;
        if (!grouped.has(key)) {
            grouped.set(key, []);
        }
        grouped.get(key)!.push(plannerClass);
    });

    const laneMap = new Map<string, number>();

    grouped.forEach((group) => {
        const lanes: PlannerClass[][] = [];
        const ordered = [...group].sort((left, right) => {
            const leftHasLane = Number.isInteger(left.laneIndex) &&
                left.laneIndex >= 0;
            const rightHasLane = Number.isInteger(right.laneIndex) &&
                right.laneIndex >= 0;
            if (
                leftHasLane && rightHasLane &&
                left.laneIndex !== right.laneIndex
            ) {
                return left.laneIndex - right.laneIndex;
            }
            if (leftHasLane !== rightHasLane) {
                return leftHasLane ? -1 : 1;
            }
            const leftBounds = getPlannerClassBounds(left.eventTime);
            const rightBounds = getPlannerClassBounds(right.eventTime);
            if (leftBounds.startMinutes !== rightBounds.startMinutes) {
                return leftBounds.startMinutes - rightBounds.startMinutes;
            }
            return leftBounds.endMinutes - rightBounds.endMinutes;
        });

        ordered.forEach((plannerClass) => {
            const bounds = getPlannerClassBounds(plannerClass.eventTime);
            const preferredLane = Number.isInteger(plannerClass.laneIndex) &&
                    plannerClass.laneIndex >= 0
                ? plannerClass.laneIndex
                : -1;

            if (preferredLane >= 0) {
                while (lanes.length <= preferredLane) {
                    lanes.push([]);
                }
                const preferredColumn = lanes[preferredLane];
                const last = preferredColumn[preferredColumn.length - 1];
                if (
                    !last ||
                    getPlannerClassBounds(last.eventTime).endMinutes <=
                        bounds.startMinutes
                ) {
                    preferredColumn.push(plannerClass);
                    laneMap.set(plannerClass.classKey, preferredLane);
                    return;
                }
            }

            let nextLaneIndex = lanes.findIndex((column) => {
                const last = column[column.length - 1];
                return !last ||
                    getPlannerClassBounds(last.eventTime).endMinutes <=
                        bounds.startMinutes;
            });

            if (nextLaneIndex === -1) {
                nextLaneIndex = lanes.length;
                lanes.push([]);
            }

            lanes[nextLaneIndex].push(plannerClass);
            laneMap.set(plannerClass.classKey, nextLaneIndex);
        });
    });

    return classes.map((plannerClass) => ({
        ...plannerClass,
        laneIndex: laneMap.get(plannerClass.classKey) ?? 0,
    }));
}

export function normalizePlannerClassMove(input: {
    plannedMoveType?: PlannerClassMoveType | string;
    plannedMoveTime?: string;
    plannedMoveTargetClassKey?: string;
}): {
    plannedMoveType: PlannerClassMoveType;
    plannedMoveTime: string;
    plannedMoveTargetClassKey: string;
} {
    const plannedMoveType: PlannerClassMoveType = input.plannedMoveType === "new_time" ||
            input.plannedMoveType === "target_class"
        ? input.plannedMoveType
        : "";

    if (plannedMoveType === "new_time") {
        return {
            plannedMoveType,
            plannedMoveTime: input.plannedMoveTime?.trim() ?? "",
            plannedMoveTargetClassKey: "",
        };
    }

    if (plannedMoveType === "target_class") {
        return {
            plannedMoveType,
            plannedMoveTime: "",
            plannedMoveTargetClassKey:
                input.plannedMoveTargetClassKey?.trim() ?? "",
        };
    }

    return {
        plannedMoveType: "",
        plannedMoveTime: "",
        plannedMoveTargetClassKey: "",
    };
}

function normalizePlannerClassEntry(plannerClass: PlannerClass): PlannerClass {
    const move = normalizePlannerClassMove(plannerClass);
    return {
        ...plannerClass,
        laneIndex: Number.isInteger(plannerClass.laneIndex) &&
                plannerClass.laneIndex >= 0
            ? plannerClass.laneIndex
            : 0,
        plannedMoveType: move.plannedMoveType,
        plannedMoveTime: move.plannedMoveTime,
        plannedMoveTargetClassKey: move.plannedMoveTargetClassKey,
        barcodeCancelledAt: plannerClass.barcodeCancelledAt?.trim() ?? "",
    };
}

export function normalizePlannerCallRecord(
    participantId: string,
    record: PlannerParticipantCallRecord | undefined,
    classKey: string,
): PlannerParticipantCallRecord {
    return {
        participantId,
        classKey: record?.classKey ?? classKey,
        status: record?.status ?? "not_started",
        notes: record?.notes ?? "",
        offeredAlternativeClassKey: record?.offeredAlternativeClassKey ?? "",
        acceptedAlternativeClassKey: record?.acceptedAlternativeClassKey ?? "",
        completedAt: record?.completedAt ?? "",
        emailSentAt: record?.emailSentAt ?? "",
        withdrawRefundAt: record?.withdrawRefundAt ?? "",
        refundReceiptSentAt: record?.refundReceiptSentAt ?? "",
        reRegisteredAt: record?.reRegisteredAt ?? "",
        registrationConfirmationSentAt:
            record?.registrationConfirmationSentAt ??
                "",
    };
}

export function normalizePlannerDataset(dataset: PlannerDataset): PlannerDataset {
    const classKeyByParticipantId = new Map<string, string>();
    const normalizedClasses = normalizePlannerClassLanes(
        dataset.classes.map((plannerClass) =>
            normalizePlannerClassEntry(plannerClass)
        ),
    ).sort(sortPlannerClasses);

    dataset.participants.forEach((participant) => {
        classKeyByParticipantId.set(participant.id, participant.classKey);
    });

    const normalizedCallRecords: Record<string, PlannerParticipantCallRecord> =
        {};
    Object.entries(dataset.callRecords ?? {}).forEach(
        ([participantId, record]) => {
            normalizedCallRecords[participantId] = normalizePlannerCallRecord(
                participantId,
                record,
                classKeyByParticipantId.get(participantId) ?? "",
            );
        },
    );

    dataset.participants.forEach((participant) => {
        normalizedCallRecords[participant.id] = normalizePlannerCallRecord(
            participant.id,
            normalizedCallRecords[participant.id],
            participant.classKey,
        );
    });

    return {
        ...dataset,
        classes: normalizedClasses,
        callRecords: normalizedCallRecords,
    };
}

