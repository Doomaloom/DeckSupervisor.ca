import type {
    PlannerClass,
    PlannerDataset,
    PlannerParticipant,
    PlannerParticipantCallRecord,
} from "../../../../types/planner";
import { normalizePlannerCallRecord, normalizePlannerClassLanes, sortPlannerClasses } from "./dataset";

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

function participantMatchKey(participant: PlannerParticipant): string {
    const normalizedName = participant.name.trim().replace(/\s+/g, " ").toLowerCase();
    const normalizedPhone = participant.phone.trim();
    return `${participant.classKey}::${normalizedName}::${normalizedPhone}`;
}

/**
 * New-schema (v2) merge (FD-09):
 * - Classes absent from `incoming` keep their existing participants and counts.
 * - Classes present in `incoming` reconcile against incoming registrations:
 *   returning swimmers preserve their opaque ID & call record, withdrawn swimmers
 *   are dropped cleanly, and booked/waitlist counts recalculate from current registrations.
 */
export function mergePlannerDatasetsV2(
    current: PlannerDataset,
    incoming: PlannerDataset,
): PlannerDataset {
    const incomingClassByKey = new Map(
        incoming.classes.map((plannerClass) => [plannerClass.classKey, plannerClass]),
    );
    const currentClassByKey = new Map(
        current.classes.map((plannerClass) => [plannerClass.classKey, plannerClass]),
    );

    const currentParticipantsByClass = new Map<string, PlannerParticipant[]>();
    for (const participant of current.participants) {
        const list = currentParticipantsByClass.get(participant.classKey) ?? [];
        list.push(participant);
        currentParticipantsByClass.set(participant.classKey, list);
    }

    const incomingParticipantsByClass = new Map<string, PlannerParticipant[]>();
    for (const participant of incoming.participants) {
        const list = incomingParticipantsByClass.get(participant.classKey) ?? [];
        list.push(participant);
        incomingParticipantsByClass.set(participant.classKey, list);
    }

    const nextParticipants: PlannerParticipant[] = [];
    const nextCallRecords: Record<string, PlannerParticipantCallRecord> = {};
    const nextClasses: PlannerClass[] = [];

    const addParticipantWithRecord = (
        participant: PlannerParticipant,
        sourceId: string,
        preferCurrentRecord: boolean,
    ) => {
        nextParticipants.push(participant);
        const currentRec = current.callRecords[participant.id];
        const incomingRec = incoming.callRecords[sourceId];
        const chosen = preferCurrentRecord
            ? (currentRec ?? incomingRec)
            : (incomingRec ?? currentRec);
        nextCallRecords[participant.id] = normalizePlannerCallRecord(
            participant.id,
            chosen ? { ...chosen, participantId: participant.id, classKey: participant.classKey } : undefined,
            participant.classKey,
        );
    };

    // 1. Keep classes that only exist in `current` untouched.
    for (const existing of current.classes) {
        if (incomingClassByKey.has(existing.classKey)) {
            continue;
        }
        nextClasses.push({
            ...existing,
            participantIds: [...existing.participantIds],
            waitingParticipantIds: [...existing.waitingParticipantIds],
        });
        for (const participant of currentParticipantsByClass.get(existing.classKey) ?? []) {
            addParticipantWithRecord(participant, participant.id, true);
        }
    }

    // 2. Merge or add classes present in `incoming`.
    for (const inc of incoming.classes) {
        const existing = currentClassByKey.get(inc.classKey);
        const existingParticipants = currentParticipantsByClass.get(inc.classKey) ?? [];
        const incomingParticipants = incomingParticipantsByClass.get(inc.classKey) ?? [];

        if (!existing) {
            const bookedIds = incomingParticipants
                .filter((p) => p.attendeeStatus !== "waiting")
                .map((p) => p.id);
            const waitingIds = incomingParticipants
                .filter((p) => p.attendeeStatus === "waiting")
                .map((p) => p.id);
            const finalBookedIds = bookedIds.length > 0 ? bookedIds : [...inc.participantIds];
            const finalWaitingIds = waitingIds.length > 0 ? waitingIds : [...inc.waitingParticipantIds];

            nextClasses.push({
                ...inc,
                participantIds: finalBookedIds,
                waitingParticipantIds: finalWaitingIds,
                bookedCount:
                    finalBookedIds.length > 0 || inc.bookedCount === 0
                        ? finalBookedIds.length
                        : inc.bookedCount,
                waitlistCount:
                    finalWaitingIds.length > 0 || inc.waitlistCount === 0
                        ? finalWaitingIds.length
                        : inc.waitlistCount,
            });
            for (const participant of incomingParticipants) {
                addParticipantWithRecord(participant, participant.id, false);
            }
            continue;
        }

        const incomingHasRosterSnapshot =
            incomingParticipants.length > 0 ||
            inc.participantIds.length > 0 ||
            inc.waitingParticipantIds.length > 0 ||
            (inc.bookedCount === 0 && inc.waitlistCount === 0);

        let nextBookedIds: string[];
        let nextWaitingIds: string[];
        let nextBookedCount: number;
        let nextWaitlistCount: number;

        if (incomingHasRosterSnapshot) {
            const existingById = new Map(existingParticipants.map((p) => [p.id, p]));
            const existingByKey = new Map(
                existingParticipants.map((p) => [participantMatchKey(p), p]),
            );
            nextBookedIds = [];
            nextWaitingIds = [];

            for (const incParticipant of incomingParticipants) {
                const matched =
                    existingById.get(incParticipant.id) ??
                    existingByKey.get(participantMatchKey(incParticipant));
                const resolvedId = matched ? matched.id : incParticipant.id;
                const resolvedParticipant: PlannerParticipant = {
                    ...incParticipant,
                    id: resolvedId,
                };
                if (resolvedParticipant.attendeeStatus === "waiting") {
                    nextWaitingIds.push(resolvedId);
                } else {
                    nextBookedIds.push(resolvedId);
                }
                addParticipantWithRecord(
                    resolvedParticipant,
                    incParticipant.id,
                    Boolean(matched),
                );
            }
            if (incomingParticipants.length === 0) {
                for (const id of inc.participantIds) {
                    nextBookedIds.push(id);
                    const existingMatch = existingById.get(id);
                    if (existingMatch) {
                        addParticipantWithRecord(existingMatch, id, true);
                    }
                }
                for (const id of inc.waitingParticipantIds) {
                    nextWaitingIds.push(id);
                    const existingMatch = existingById.get(id);
                    if (existingMatch) {
                        addParticipantWithRecord(existingMatch, id, true);
                    }
                }
            }

            nextBookedCount =
                nextBookedIds.length > 0 || inc.bookedCount === 0
                    ? nextBookedIds.length
                    : inc.bookedCount;
            nextWaitlistCount =
                nextWaitingIds.length > 0 || inc.waitlistCount === 0
                    ? nextWaitingIds.length
                    : inc.waitlistCount;
        } else {
            // Activity-summary-only incoming entry with non-zero counts and no roster rows:
            // keep existing roster snapshot and recalculate counts from existing registrations if present.
            nextBookedIds = [...existing.participantIds];
            nextWaitingIds = [...existing.waitingParticipantIds];
            nextBookedCount =
                nextBookedIds.length > 0 ? nextBookedIds.length : inc.bookedCount;
            nextWaitlistCount =
                nextWaitingIds.length > 0 ? nextWaitingIds.length : inc.waitlistCount;
            for (const participant of existingParticipants) {
                addParticipantWithRecord(participant, participant.id, true);
            }
        }

        nextClasses.push({
            ...existing,
            eventId: inc.eventId || existing.eventId,
            sessionKey: inc.sessionKey || existing.sessionKey,
            serviceName: inc.serviceName || existing.serviceName,
            dayOfWeek: inc.dayOfWeek || existing.dayOfWeek,
            eventTime: inc.eventTime || existing.eventTime,
            facility: inc.facility || existing.facility,
            sessionSeason: inc.sessionSeason || existing.sessionSeason,
            sessionYear: inc.sessionYear || existing.sessionYear,
            minimumCapacity:
                inc.minimumCapacity > 0 ? inc.minimumCapacity : existing.minimumCapacity,
            maximumCapacity:
                inc.maximumCapacity > 0 ? inc.maximumCapacity : existing.maximumCapacity,
            bookedCount: nextBookedCount,
            waitlistCount: nextWaitlistCount,
            participantIds: nextBookedIds,
            waitingParticipantIds: nextWaitingIds,
            laneIndex: existing.laneIndex,
            planningStatus: existing.planningStatus,
            plannedMoveType: existing.plannedMoveType,
            plannedMoveTime: existing.plannedMoveTime,
            plannedMoveTargetClassKey: existing.plannedMoveTargetClassKey,
            barcodeCancelledAt: existing.barcodeCancelledAt,
        });
    }

    const sessionMap = new Map(
        current.sessions.map((session) => [
            session.sessionKey,
            { ...session, classKeys: [...session.classKeys] },
        ]),
    );
    for (const session of incoming.sessions) {
        const existing = sessionMap.get(session.sessionKey);
        if (!existing) {
            sessionMap.set(session.sessionKey, {
                ...session,
                classKeys: [...session.classKeys],
            });
        } else {
            existing.classKeys = mergeUnique(existing.classKeys, session.classKeys);
        }
    }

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
        classes: normalizePlannerClassLanes(nextClasses).sort(sortPlannerClasses),
        participants: nextParticipants.sort((left, right) =>
            left.name.localeCompare(right.name)
        ),
        callRecords: nextCallRecords,
    };
}
