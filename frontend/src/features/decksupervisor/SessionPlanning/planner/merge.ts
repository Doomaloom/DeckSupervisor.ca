import type { PlannerClass, PlannerDataset, PlannerParticipantCallRecord } from "../../../../types/planner";
import { normalizePlannerClassLanes, sortPlannerClasses } from "./dataset";

function mergeUnique(values: string[], additions: string[]) {
    return Array.from(new Set([...values, ...additions]));
}

function mergeSourceFileNames(current: string, next: string) {
    const names = `${current},${next}`
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
    return Array.from(new Set(names)).join(", ");
}

function hasParticipantData(plannerClass: PlannerClass) {
    return (
        plannerClass.participantIds.length > 0 ||
        plannerClass.waitingParticipantIds.length > 0 ||
        plannerClass.bookedCount > 0 ||
        plannerClass.waitlistCount > 0
    );
}

function mergePlannerClass(
    existing: PlannerClass,
    incoming: PlannerClass,
): PlannerClass {
    const existingHasParticipantData = hasParticipantData(existing);
    const incomingHasParticipantData = hasParticipantData(incoming);

    const authoritative =
        incomingHasParticipantData && !existingHasParticipantData
            ? incoming
            : existing;
    const fallback = authoritative === existing ? incoming : existing;

    return {
        ...existing,
        eventId: authoritative.eventId || fallback.eventId,
        sessionKey: authoritative.sessionKey || fallback.sessionKey,
        serviceName: authoritative.serviceName || fallback.serviceName,
        dayOfWeek: authoritative.dayOfWeek || fallback.dayOfWeek,
        eventTime: authoritative.eventTime || fallback.eventTime,
        facility: authoritative.facility || fallback.facility,
        sessionSeason: authoritative.sessionSeason || fallback.sessionSeason,
        sessionYear: authoritative.sessionYear || fallback.sessionYear,
        minimumCapacity: authoritative.minimumCapacity > 0
            ? authoritative.minimumCapacity
            : fallback.minimumCapacity,
        maximumCapacity: authoritative.maximumCapacity > 0
            ? authoritative.maximumCapacity
            : fallback.maximumCapacity,
        bookedCount: authoritative.bookedCount,
        waitlistCount: authoritative.waitlistCount,
        participantIds: mergeUnique(
            existing.participantIds,
            incoming.participantIds,
        ),
        waitingParticipantIds: mergeUnique(
            existing.waitingParticipantIds,
            incoming.waitingParticipantIds,
        ),
        laneIndex: existing.laneIndex,
        planningStatus: existing.planningStatus,
        plannedMoveType: existing.plannedMoveType,
        plannedMoveTime: existing.plannedMoveTime,
        plannedMoveTargetClassKey: existing.plannedMoveTargetClassKey,
        barcodeCancelledAt: existing.barcodeCancelledAt,
    };
}

export function mergePlannerDatasets(
    current: PlannerDataset,
    incoming: PlannerDataset,
): PlannerDataset {
    const sessionMap = new Map(
        current.sessions.map((session) => [session.sessionKey, { ...session }]),
    );
    incoming.sessions.forEach((session) => {
        const existing = sessionMap.get(session.sessionKey);
        if (!existing) {
            sessionMap.set(session.sessionKey, {
                ...session,
                classKeys: [...session.classKeys],
            });
            return;
        }
        existing.classKeys = mergeUnique(existing.classKeys, session.classKeys);
    });

    const classMap = new Map(
        current.classes.map((plannerClass) => [
            plannerClass.classKey,
            {
                ...plannerClass,
                participantIds: [...plannerClass.participantIds],
                waitingParticipantIds: [...plannerClass.waitingParticipantIds],
            },
        ]),
    );
    incoming.classes.forEach((plannerClass) => {
        const existing = classMap.get(plannerClass.classKey);
        if (!existing) {
            classMap.set(plannerClass.classKey, {
                ...plannerClass,
                participantIds: [...plannerClass.participantIds],
                waitingParticipantIds: [...plannerClass.waitingParticipantIds],
            });
            return;
        }
        classMap.set(
            plannerClass.classKey,
            mergePlannerClass(existing, plannerClass),
        );
    });

    const participantMap = new Map(
        current.participants.map((
            participant,
        ) => [participant.id, participant]),
    );
    incoming.participants.forEach((participant) => {
        if (!participantMap.has(participant.id)) {
            participantMap.set(participant.id, participant);
        }
    });

    const callRecords: Record<string, PlannerParticipantCallRecord> = {
        ...current.callRecords,
    };
    Object.entries(incoming.callRecords).forEach(([participantId, record]) => {
        if (!callRecords[participantId]) {
            callRecords[participantId] = record;
        }
    });

    return {
        sourceFileName: mergeSourceFileNames(
            current.sourceFileName,
            incoming.sourceFileName,
        ),
        importedAt: new Date().toISOString(),
        sessions: Array.from(sessionMap.values()).sort((left, right) => {
            if (left.dayOfWeek !== right.dayOfWeek) {
                return left.dayOfWeek.localeCompare(right.dayOfWeek);
            }
            return left.facility.localeCompare(right.facility);
        }),
        classes: normalizePlannerClassLanes(Array.from(classMap.values())).sort(
            sortPlannerClasses,
        ),
        participants: Array.from(participantMap.values()).sort((left, right) =>
            left.name.localeCompare(right.name)
        ),
        callRecords,
    };
}
