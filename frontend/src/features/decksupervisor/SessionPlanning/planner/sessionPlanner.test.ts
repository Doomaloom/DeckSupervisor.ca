import { describe, expect, it } from "vitest";
import type { PlannerClass, PlannerDataset } from "../../../../types/planner";
import { updatePlannerClassMove } from "./index";

function makeClass(overrides: Partial<PlannerClass> = {}): PlannerClass {
    return {
        classKey: "class-a",
        eventId: "event-a",
        sessionKey: "session-a",
        serviceName: "Swim Kids 3",
        dayOfWeek: "Monday",
        eventTime: "5:00 PM",
        facility: "Main Pool",
        sessionSeason: "Fall",
        sessionYear: 2026,
        minimumCapacity: 2,
        maximumCapacity: 6,
        bookedCount: 3,
        waitlistCount: 0,
        participantIds: [],
        waitingParticipantIds: [],
        laneIndex: 0,
        planningStatus: "active",
        plannedMoveType: "",
        plannedMoveTime: "",
        plannedMoveTargetClassKey: "",
        barcodeCancelledAt: "",
        ...overrides,
    };
}

function makeDataset(plannerClass: PlannerClass): PlannerDataset {
    return {
        sourceFileName: "test.csv",
        importedAt: "2026-01-01T00:00:00.000Z",
        sessions: [],
        classes: [plannerClass],
        participants: [],
        callRecords: {},
    };
}

function applyMove(
    start: PlannerClass,
    update: Parameters<typeof updatePlannerClassMove>[2],
) {
    const result = updatePlannerClassMove(makeDataset(start), "class-a", update);
    const plannerClass = result.classes[0];
    return {
        plannedMoveType: plannerClass.plannedMoveType,
        plannedMoveTime: plannerClass.plannedMoveTime,
        plannedMoveTargetClassKey: plannerClass.plannedMoveTargetClassKey,
    };
}

describe("updatePlannerClassMove move normalisation", () => {
    it("returns an empty move when no move type is set", () => {
        expect(
            applyMove(makeClass(), {
                plannedMoveTime: "6:00 PM",
                plannedMoveTargetClassKey: "class-b",
            }),
        ).toEqual({
            plannedMoveType: "",
            plannedMoveTime: "",
            plannedMoveTargetClassKey: "",
        });
    });

    it("keeps a trimmed time and clears the target for a new-time move", () => {
        expect(
            applyMove(makeClass({ plannedMoveTargetClassKey: "class-b" }), {
                plannedMoveType: "new_time",
                plannedMoveTime: "  6:00 PM  ",
            }),
        ).toEqual({
            plannedMoveType: "new_time",
            plannedMoveTime: "6:00 PM",
            plannedMoveTargetClassKey: "",
        });
    });

    it("keeps a trimmed target and clears the time for a target-class move", () => {
        expect(
            applyMove(makeClass({ plannedMoveTime: "6:00 PM" }), {
                plannedMoveType: "target_class",
                plannedMoveTargetClassKey: "  class-b  ",
            }),
        ).toEqual({
            plannedMoveType: "target_class",
            plannedMoveTime: "",
            plannedMoveTargetClassKey: "class-b",
        });
    });
});
