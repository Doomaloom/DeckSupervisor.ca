import type { PlannerCallRecordUpdate, PlannerClassMoveType, PlannerClassStatus, PlannerDataset, PlannerParticipantCallRecord } from "../../../../types/planner";
import { normalizePlannerCallRecord, normalizePlannerClassLanes, normalizePlannerClassMove, sortPlannerClasses } from "./dataset";
import { sha256HexFallback } from "../../../../shared/csv/localRosterCsv";

export const PLANNER_SAVE_STATE_VERSION = 2;

type RosterMapping = { digest: string; ids: string[] };

// Use positions in the imported roster snapshot, including after a merge or
// room round trip. Hash the whole ordered roster locally, never individual contacts.
function rosterDigest(dataset: PlannerDataset, ids: string[]) {
    const rows = dataset.participants.map((p) => [
        p.classKey, p.eventId, p.serviceName, p.name, p.phone, p.email, p.age, p.attendeeStatus,
    ]);
    const uniqueRows = new Set(rows.map((row) => JSON.stringify(row)));
    if (uniqueRows.size !== rows.length) {
        return undefined;
    }
    return sha256HexFallback(new TextEncoder().encode(JSON.stringify([ids, rows])));
}

function rosterMapping(dataset: PlannerDataset): RosterMapping | undefined {
    const ids = dataset.participants.map((p) => p.id);
    if (!ids.length || ids.some((id) => !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))) {
        return undefined;
    }
    const digest = rosterDigest(dataset, ids);
    return digest ? { ids, digest } : undefined;
}

function matchParticipants(dataset: PlannerDataset, state: PlannerSaveState) {
    const ids = dataset.participants.map((p) => p.id);
    const matches = new Map(ids.map((id) => [id, id]));
    const roster = state.roster;
    // Reimporting the same roster generates fresh IDs. Recompute the digest with
    // the saved IDs and current rows before transferring call notes by position.
    // If the rows changed order or a shared ID moved, trust only exact ID matches.
    if (state.version !== PLANNER_SAVE_STATE_VERSION || !roster?.digest || roster.ids.length !== ids.length ||
        new Set(roster.ids).size !== ids.length || matches.size !== ids.length ||
        roster.ids.some((id, index) => matches.has(id) && id !== ids[index]) ||
        roster.digest !== rosterDigest(dataset, roster.ids)) {
        return matches;
    }
    return new Map(roster.ids.map((id, index) => [id, ids[index]]));
}

export type PlannerSaveState = {
    version: number;
    roster?: RosterMapping;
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
    matchedState: PlannerSaveState;
    matchedClasses: number;
    skippedClasses: number;
    matchedCallRecords: number;
    skippedCallRecords: number;
};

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
        roster: rosterMapping(args.dataset),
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
    if (state.version !== 1 && state.version !== PLANNER_SAVE_STATE_VERSION) {
        throw new Error("This planner state file version is not supported.");
    }

    return {
        version: state.version,
        roster: state.version === 2 && Array.isArray(state.roster?.ids) &&
            state.roster.ids.every((id) => typeof id === "string") &&
            typeof state.roster.digest === "string"
            ? { ids: state.roster.ids, digest: state.roster.digest }
            : undefined,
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
    const matches = matchParticipants(dataset, state);
    const matchedRecords: Record<string, PlannerParticipantCallRecord> = {};
    const matchedClassesOnly = <T,>(entries: Record<string, T>) =>
        Object.fromEntries(Object.entries(entries).filter(([key]) => classKeySet.has(key)));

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
    Object.entries(state.callRecords).forEach(([savedId, record]) => {
        const participantId = matches.get(savedId);
        if (!participantId || !Object.prototype.hasOwnProperty.call(dataset.callRecords, participantId)) {
            return;
        }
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
        matchedRecords[participantId] = nextCallRecords[participantId];
    });

    return {
        dataset: {
            ...dataset,
            classes: normalizePlannerClassLanes(nextClasses).sort(
                sortPlannerClasses,
            ),
            callRecords: nextCallRecords,
        },
        matchedState: {
            ...state,
            roster: undefined,
            classStatuses: matchedClassesOnly(state.classStatuses),
            classLaneIndexes: matchedClassesOnly(state.classLaneIndexes),
            classMoves: matchedClassesOnly(state.classMoves),
            classBarcodeCancelledAt: matchedClassesOnly(state.classBarcodeCancelledAt),
            callRecords: matchedRecords,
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
        skippedCallRecords: Object.keys(state.callRecords).length - matchedCallRecords,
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
