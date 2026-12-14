import type { PlannerClass, PlannerDataset } from "../../../../types/planner";
import { normalizePlannerClassMove } from "./dataset";

export type PlannerAlternativeGroups = {
    availableAlternatives: PlannerClass[];
    fullAlternatives: PlannerClass[];
};

export function getPlannerAlternativeClasses(
    dataset: PlannerDataset,
    sourceClass: PlannerClass,
) {
    const normalizedServiceName = sourceClass.serviceName.trim().toLowerCase();
    const alternatives = dataset.classes
        .filter((plannerClass) => {
            if (plannerClass.classKey === sourceClass.classKey) {
                return false;
            }
            if (
                plannerClass.planningStatus === "cancelled" ||
                plannerClass.planningStatus === "pending_cancellation"
            ) {
                return false;
            }
            return plannerClass.serviceName.trim().toLowerCase() ===
                normalizedServiceName;
        });

    const dayIndex = (day: string) => {
        const index = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].indexOf(day);
        return index === -1 ? Number.MAX_SAFE_INTEGER : index;
    };

    const compareWeekday = (left: PlannerClass, right: PlannerClass) => {
        const leftIndex = dayIndex(left.dayOfWeek);
        const rightIndex = dayIndex(right.dayOfWeek);
        if (leftIndex !== rightIndex) {
            return leftIndex - rightIndex;
        }
        if (left.dayOfWeek !== right.dayOfWeek) {
            return left.dayOfWeek.localeCompare(right.dayOfWeek);
        }
        if (left.facility !== right.facility) {
            return left.facility.localeCompare(right.facility);
        }
        return left.eventTime.localeCompare(right.eventTime);
    };

    const availableAlternatives = alternatives
        .filter((plannerClass) =>
            !(plannerClass.maximumCapacity > 0 &&
                plannerClass.bookedCount >= plannerClass.maximumCapacity)
        )
        .sort((left, right) => {
            const leftSameDay = left.dayOfWeek === sourceClass.dayOfWeek
                ? 0
                : 1;
            const rightSameDay = right.dayOfWeek === sourceClass.dayOfWeek
                ? 0
                : 1;
            if (leftSameDay !== rightSameDay) {
                return leftSameDay - rightSameDay;
            }
            return compareWeekday(left, right);
        });

    const fullAlternatives = alternatives
        .filter((plannerClass) =>
            plannerClass.maximumCapacity > 0 &&
            plannerClass.bookedCount >= plannerClass.maximumCapacity
        )
        .sort(compareWeekday);

    return {
        availableAlternatives,
        fullAlternatives,
    };
}

export function getPlannerMoveTargetLabel(
    dataset: PlannerDataset,
    plannerClass: PlannerClass,
) {
    const move = normalizePlannerClassMove(plannerClass);
    if (move.plannedMoveType === "new_time") {
        return move.plannedMoveTime || "New time not set";
    }
    if (move.plannedMoveType === "target_class") {
        const targetClass = dataset.classes.find((item) =>
            item.classKey === move.plannedMoveTargetClassKey
        );
        if (!targetClass) {
            return "Target class not found";
        }
        return `${targetClass.dayOfWeek} • ${targetClass.eventTime} • ${targetClass.facility} • ${targetClass.eventId}`;
    }
    return "";
}

export function summarizePlannerCalls(
    dataset: PlannerDataset,
    classKey: string,
) {
    const bookedParticipantIds =
        dataset.classes.find((plannerClass) =>
            plannerClass.classKey === classKey
        )
            ?.participantIds ?? [];
    let contacted = 0;
    let rebooked = 0;
    bookedParticipantIds.forEach((participantId) => {
        const record = dataset.callRecords[participantId];
        if (!record) {
            return;
        }
        if (record.status !== "not_started") {
            contacted += 1;
        }
        if (record.status === "accepted_alternative") {
            rebooked += 1;
        }
    });
    return {
        contacted,
        remaining: Math.max(0, bookedParticipantIds.length - contacted),
        rebooked,
    };
}

