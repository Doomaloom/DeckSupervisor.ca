import type { PlannerCallStatus, PlannerClass } from "../../../../types/planner";

function getCapacityBand(plannerClass: PlannerClass) {
    if (plannerClass.maximumCapacity <= 0) {
        return "neutral";
    }
    if (plannerClass.bookedCount < plannerClass.maximumCapacity / 2) {
        return "red";
    }
    if (
        plannerClass.bookedCount < Math.ceil(plannerClass.maximumCapacity * 0.7)
    ) {
        return "yellow";
    }
    return "green";
}

export function getPlannerClassCapacityBand(plannerClass: PlannerClass) {
    return getCapacityBand(plannerClass);
}

export function getPlannerFillPercent(plannerClass: PlannerClass) {
    if (plannerClass.maximumCapacity <= 0) {
        return 0;
    }
    return Math.round(
        (plannerClass.bookedCount / plannerClass.maximumCapacity) * 100,
    );
}

export const plannerCallStatusOptions: Array<
    { key: PlannerCallStatus; label: string }
> = [
    { key: "not_started", label: "Not started" },
    { key: "called", label: "Called" },
    { key: "voicemail", label: "Voicemail" },
    { key: "reached", label: "Reached" },
    { key: "declined_alternatives", label: "Declined alternatives" },
    { key: "accepted_alternative", label: "Accepted alternative" },
];
