import type { PlannerCallRecordUpdate, PlannerCallStatus, PlannerClass, PlannerClassMoveType, PlannerClassStatus, PlannerDataset, PlannerParticipantCallRecord } from "../types/planner";
import { getStoredItem, setStoredItem } from "./storage/browserStorage";
import { getScopedKey } from "./storage/storageScope";
import { extractEndTime, extractStartTime } from "./time";

const plannerDatasetKey = () => getScopedKey("sessionPlannerDataset");
export const PLANNER_SAVE_STATE_VERSION = 1;

export type PlannerSaveState = {
    version: number;
    exportedAt: string;
    shareDisplayName: string;
    locationOverrides: Record<string, string>;
    callbackPhoneNumber: string;
    selection: {
        selectedDay: string;
        selectedLocation: string;
        selectedClassKey: string;
    };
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
    callRecords: Record<string, PlannerParticipantCallRecord>;
};

export type PlannerSaveStateApplyResult = {
    dataset: PlannerDataset;
    matchedClasses: number;
    skippedClasses: number;
    matchedCallRecords: number;
    skippedCallRecords: number;
};

export type PlannerAlternativeGroups = {
    availableAlternatives: PlannerClass[];
    fullAlternatives: PlannerClass[];
};

function getPlannerClassBounds(eventTime: string) {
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

function sortPlannerClasses(left: PlannerClass, right: PlannerClass) {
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

function normalizePlannerClassLanes(classes: PlannerClass[]) {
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

function normalizePlannerClassMove(input: {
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

function normalizePlannerCallRecord(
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

function normalizePlannerDataset(dataset: PlannerDataset): PlannerDataset {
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

export function loadPlannerDataset(): PlannerDataset | null {
    if (typeof window === "undefined") {
        return null;
    }
    const stored = getStoredItem(plannerDatasetKey());
    if (!stored) {
        return null;
    }
    try {
        return normalizePlannerDataset(JSON.parse(stored) as PlannerDataset);
    } catch (error) {
        console.error("Failed to parse planner dataset", error);
        return null;
    }
}

export function savePlannerDataset(dataset: PlannerDataset) {
    if (typeof window === "undefined") {
        return;
    }
    setStoredItem(
        plannerDatasetKey(),
        JSON.stringify(normalizePlannerDataset(dataset)),
    );
}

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

export function buildPlannerSaveState(args: {
    dataset: PlannerDataset;
    shareDisplayName: string;
    locationOverrides: Record<string, string>;
    callbackPhoneNumber: string;
    selectedDay: string;
    selectedLocation: string;
    selectedClassKey: string;
}): PlannerSaveState {
    return {
        version: PLANNER_SAVE_STATE_VERSION,
        exportedAt: new Date().toISOString(),
        shareDisplayName: args.shareDisplayName.trim(),
        locationOverrides: normalizeLocationOverrides(args.locationOverrides),
        callbackPhoneNumber: args.callbackPhoneNumber.trim(),
        selection: {
            selectedDay: args.selectedDay,
            selectedLocation: args.selectedLocation,
            selectedClassKey: args.selectedClassKey,
        },
        classStatuses: Object.fromEntries(
            args.dataset.classes.map(
                (
                    plannerClass,
                ) => [plannerClass.classKey, plannerClass.planningStatus],
            ),
        ),
        classLaneIndexes: Object.fromEntries(
            args.dataset.classes.map(
                (
                    plannerClass,
                ) => [plannerClass.classKey, plannerClass.laneIndex],
            ),
        ),
        classMoves: Object.fromEntries(
            args.dataset.classes.map((plannerClass) => [
                plannerClass.classKey,
                normalizePlannerClassMove(plannerClass),
            ]),
        ),
        classBarcodeCancelledAt: Object.fromEntries(
            args.dataset.classes.map(
                (plannerClass) => [
                    plannerClass.classKey,
                    plannerClass.barcodeCancelledAt ?? "",
                ],
            ),
        ),
        callRecords: Object.fromEntries(
            Object.entries(args.dataset.callRecords).map((
                [participantId, record],
            ) => [
                participantId,
                normalizePlannerCallRecord(
                    participantId,
                    record,
                    record?.classKey ?? "",
                ),
            ]),
        ),
    };
}

export function parsePlannerSaveState(text: string): PlannerSaveState {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error("The planner state file is not valid JSON.");
    }

    if (!parsed || typeof parsed !== "object") {
        throw new Error("The planner state file is invalid.");
    }

    const state = parsed as Partial<PlannerSaveState>;
    if (state.version !== PLANNER_SAVE_STATE_VERSION) {
        throw new Error("This planner state file version is not supported.");
    }

    return {
        version: state.version,
        exportedAt: typeof state.exportedAt === "string"
            ? state.exportedAt
            : "",
        shareDisplayName: typeof state.shareDisplayName === "string"
            ? state.shareDisplayName
            : "",
        locationOverrides: normalizeLocationOverrides(state.locationOverrides),
        callbackPhoneNumber: typeof state.callbackPhoneNumber === "string"
            ? state.callbackPhoneNumber
            : "",
        selection: {
            selectedDay: typeof state.selection?.selectedDay === "string"
                ? state.selection.selectedDay
                : "",
            selectedLocation:
                typeof state.selection?.selectedLocation === "string"
                    ? state.selection.selectedLocation
                    : "",
            selectedClassKey:
                typeof state.selection?.selectedClassKey === "string"
                    ? state.selection.selectedClassKey
                    : "",
        },
        classStatuses: normalizeClassStatuses(state.classStatuses),
        classLaneIndexes: Object.fromEntries(
            Object.entries(state.classLaneIndexes ?? {})
                .filter(([, laneIndex]) =>
                    Number.isInteger(laneIndex) && Number(laneIndex) >= 0
                )
                .map(([classKey, laneIndex]) => [classKey, Number(laneIndex)]),
        ),
        classMoves: normalizeClassMoves(state.classMoves),
        classBarcodeCancelledAt: Object.fromEntries(
            Object.entries(state.classBarcodeCancelledAt ?? {})
                .filter(([classKey]) => classKey.trim().length > 0)
                .map((
                    [classKey, value],
                ) => [classKey, typeof value === "string" ? value : ""]),
        ),
        callRecords: normalizeCallRecords(state.callRecords),
    };
}

export function applyPlannerSaveState(
    dataset: PlannerDataset,
    state: PlannerSaveState,
): PlannerSaveStateApplyResult {
    const classKeySet = new Set(
        dataset.classes.map((plannerClass) => plannerClass.classKey),
    );
    const participantIdSet = new Set(Object.keys(dataset.callRecords));

    let matchedClasses = 0;
    const nextClasses = dataset.classes.map((plannerClass) => {
        const status = state.classStatuses[plannerClass.classKey];
        const laneIndex = state.classLaneIndexes[plannerClass.classKey];
        const move = state.classMoves[plannerClass.classKey];
        const barcodeCancelledAt =
            state.classBarcodeCancelledAt[plannerClass.classKey];
        if (
            !status && laneIndex === undefined && !move &&
            barcodeCancelledAt === undefined
        ) {
            return plannerClass;
        }
        matchedClasses += 1;
        const normalizedMove = normalizePlannerClassMove(move ?? plannerClass);
        return {
            ...plannerClass,
            planningStatus: status ?? plannerClass.planningStatus,
            laneIndex: laneIndex ?? plannerClass.laneIndex,
            plannedMoveType: normalizedMove.plannedMoveType,
            plannedMoveTime: normalizedMove.plannedMoveTime,
            plannedMoveTargetClassKey: normalizedMove.plannedMoveTargetClassKey,
            barcodeCancelledAt: barcodeCancelledAt ??
                plannerClass.barcodeCancelledAt,
        };
    });

    let matchedCallRecords = 0;
    const nextCallRecords: Record<string, PlannerParticipantCallRecord> = {
        ...dataset.callRecords,
    };
    Object.entries(state.callRecords).forEach(([participantId, record]) => {
        const existingRecord = dataset.callRecords[participantId];
        if (!existingRecord) {
            return;
        }
        matchedCallRecords += 1;
        nextCallRecords[participantId] = normalizePlannerCallRecord(
            participantId,
            {
                ...existingRecord,
                ...record,
                participantId,
                classKey: existingRecord.classKey,
            },
            existingRecord.classKey,
        );
    });

    return {
        dataset: {
            ...dataset,
            classes: normalizePlannerClassLanes(nextClasses).sort(
                sortPlannerClasses,
            ),
            callRecords: nextCallRecords,
        },
        matchedClasses,
        skippedClasses: Array.from(
            new Set([
                ...Object.keys(state.classStatuses),
                ...Object.keys(state.classLaneIndexes),
                ...Object.keys(state.classMoves),
                ...Object.keys(state.classBarcodeCancelledAt),
            ]),
        ).filter((classKey) => !classKeySet.has(classKey)).length,
        matchedCallRecords,
        skippedCallRecords:
            Object.keys(state.callRecords).filter((participantId) =>
                !participantIdSet.has(participantId)
            )
                .length,
    };
}

export function plannerSaveStateToText(state: PlannerSaveState) {
    return JSON.stringify(state, null, 2);
}

export function plannerSaveStateToSharePayload(state: PlannerSaveState): {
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
} {
    return {
        classStatuses: state.classStatuses,
        classLaneIndexes: state.classLaneIndexes,
        classMoves: state.classMoves,
        classBarcodeCancelledAt: state.classBarcodeCancelledAt,
        callRecords: Object.fromEntries(
            Object.entries(state.callRecords).map(([participantId, record]) => [
                participantId,
                {
                    status: record.status,
                    notes: record.notes,
                    offeredAlternativeClassKey:
                        record.offeredAlternativeClassKey,
                    acceptedAlternativeClassKey:
                        record.acceptedAlternativeClassKey,
                    completedAt: record.completedAt,
                    emailSentAt: record.emailSentAt,
                    withdrawRefundAt: record.withdrawRefundAt,
                    refundReceiptSentAt: record.refundReceiptSentAt,
                    reRegisteredAt: record.reRegisteredAt,
                    registrationConfirmationSentAt:
                        record.registrationConfirmationSentAt,
                },
            ]),
        ),
        locationOverrides: state.locationOverrides,
        callbackPhoneNumber: state.callbackPhoneNumber,
    };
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

function normalizeLocationOverrides(input: unknown): Record<string, string> {
    if (!input || typeof input !== "object") {
        return {};
    }
    return Object.fromEntries(
        Object.entries(input as Record<string, unknown>)
            .map((
                [facility, value],
            ) => [
                facility.trim(),
                typeof value === "string" ? value.trim() : "",
            ])
            .filter(([facility, value]) => facility && value),
    );
}

function normalizeClassStatuses(
    input: unknown,
): Record<string, PlannerClassStatus> {
    if (!input || typeof input !== "object") {
        return {};
    }
    return Object.fromEntries(
        Object.entries(input as Record<string, unknown>).filter((
            entry,
        ): entry is [string, PlannerClassStatus] =>
            entry[0].trim().length > 0 &&
            (entry[1] === "active" || entry[1] === "pending_cancellation" ||
                entry[1] === "cancelled" || entry[1] === "planned_move")
        ),
    );
}

function normalizeClassMoves(
    input: unknown,
): Record<
    string,
    {
        plannedMoveType: PlannerClassMoveType;
        plannedMoveTime: string;
        plannedMoveTargetClassKey: string;
    }
> {
    if (!input || typeof input !== "object") {
        return {};
    }
    return Object.fromEntries(
        Object.entries(
            input as Record<
                string,
                {
                    plannedMoveType?: PlannerClassMoveType;
                    plannedMoveTime?: string;
                    plannedMoveTargetClassKey?: string;
                }
            >,
        )
            .filter(([classKey]) => classKey.trim().length > 0)
            .map((
                [classKey, move],
            ) => [classKey, normalizePlannerClassMove(move ?? {})]),
    );
}

function normalizeCallRecords(
    input: unknown,
): Record<string, PlannerParticipantCallRecord> {
    if (!input || typeof input !== "object") {
        return {};
    }
    return Object.fromEntries(
        Object.entries(
            input as Record<string, PlannerParticipantCallRecord | undefined>,
        ).map(
            ([participantId, record]) => [
                participantId,
                normalizePlannerCallRecord(
                    participantId,
                    record,
                    record?.classKey ?? "",
                ),
            ],
        ),
    );
}
