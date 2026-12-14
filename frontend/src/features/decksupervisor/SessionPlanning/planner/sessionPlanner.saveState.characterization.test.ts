// Characterization tests: pin CURRENT planner save-state v1 (build, serialise, parse, apply).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerDataset } from "../../../../types/planner";
import {
    applyPlannerSaveState,
    buildPlannerSaveState,
    PLANNER_SAVE_STATE_VERSION,
    parsePlannerSaveState,
    plannerSaveStateToSharePayload,
    plannerSaveStateToText,
} from "./index";

const KEY_A = "00450001|Mo|04:00 pm - 04:30 pm|test pool|spring|2026";
const KEY_B = "00450002|Mo|04:00 pm - 04:30 pm|test pool|spring|2026";
const KEY_C = "00450003|Tu|05:00 pm - 05:30 pm|test pool|spring|2026";
// Participant ids embed the class key, the lower-cased participant name and the phone number.
const PID_ONE = `${KEY_A}::one student::555-0101`;
const PID_TWO = `${KEY_C}::student two::555-0102`;

const blankClass = {
    sessionKey: "s", sessionSeason: "Spring", sessionYear: 2026, minimumCapacity: 2, maximumCapacity: 6, bookedCount: 0,
    waitlistCount: 0, participantIds: [] as string[], waitingParticipantIds: [] as string[], laneIndex: 0,
    planningStatus: "active" as const, plannedMoveType: "" as const, plannedMoveTime: "", plannedMoveTargetClassKey: "",
    barcodeCancelledAt: "",
};
const blankRecord = {
    notes: "", offeredAlternativeClassKey: "", acceptedAlternativeClassKey: "", completedAt: "", emailSentAt: "",
    withdrawRefundAt: "", refundReceiptSentAt: "", reRegisteredAt: "", registrationConfirmationSentAt: "",
};

// The freshly imported dataset (what the user re-loads from the CSVs before loading a state file).
const freshDataset = (): PlannerDataset => ({
    sourceFileName: "activity.csv, roster.csv",
    importedAt: "2026-09-01T12:00:00.000Z",
    sessions: [],
    classes: [
        { ...blankClass, classKey: KEY_A, eventId: "00450001", serviceName: "Splash 1", dayOfWeek: "Mo", eventTime: "04:00 PM - 04:30 PM", facility: "Test Pool", participantIds: [PID_ONE], bookedCount: 1 },
        { ...blankClass, classKey: KEY_B, eventId: "00450002", serviceName: "Splash 2", dayOfWeek: "Mo", eventTime: "04:00 PM - 04:30 PM", facility: "Test Pool" },
        { ...blankClass, classKey: KEY_C, eventId: "00450003", serviceName: "Private Lesson", dayOfWeek: "Tu", eventTime: "05:00 PM - 05:30 PM", facility: "Test Pool", participantIds: [PID_TWO], bookedCount: 1 },
    ],
    participants: [
        { id: PID_ONE, classKey: KEY_A, eventId: "00450001", serviceName: "Splash 1", name: "One Student", phone: "555-0101", email: "student@example.test", age: "7", attendeeStatus: "booked" },
        { id: PID_TWO, classKey: KEY_C, eventId: "00450003", serviceName: "Private Lesson", name: "Student Two", phone: "555-0102", email: "student2@example.test", age: "8", attendeeStatus: "booked" },
    ],
    callRecords: {
        [PID_ONE]: { participantId: PID_ONE, classKey: KEY_A, status: "not_started", ...blankRecord },
        [PID_TWO]: { participantId: PID_TWO, classKey: KEY_C, status: "not_started", ...blankRecord },
    },
});

// The same dataset after planning work.
const plannedDataset = (): PlannerDataset => {
    const ds = freshDataset();
    ds.classes[0] = { ...ds.classes[0], planningStatus: "planned_move", plannedMoveType: "new_time", plannedMoveTime: "6:00 PM", barcodeCancelledAt: "2026-09-02T10:00:00.000Z" };
    ds.classes[1] = { ...ds.classes[1], planningStatus: "pending_cancellation", laneIndex: 1 };
    ds.classes[2] = { ...ds.classes[2], plannedMoveType: "target_class", plannedMoveTargetClassKey: KEY_B };
    ds.callRecords[PID_ONE] = { ...ds.callRecords[PID_ONE], status: "accepted_alternative", notes: "fake note", offeredAlternativeClassKey: KEY_B, acceptedAlternativeClassKey: KEY_B, completedAt: "2026-09-03T09:00:00.000Z" };
    return ds;
};

const buildArgs = (dataset: PlannerDataset) => ({
    dataset,
    shareDisplayName: "  Fake Supervisor ",
    locationOverrides: { "Test Pool": " Fake Aquatic Centre ", "Blank Pool": "  ", " ": "x" },
    callbackPhoneNumber: " 555-0100 ",
    selectedDay: "Mo",
    selectedLocation: "Test Pool",
    selectedClassKey: KEY_A,
});

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-05T08:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const EXPECTED_TEXT = `{
  "version": 1,
  "exportedAt": "2026-10-05T08:00:00.000Z",
  "shareDisplayName": "Fake Supervisor",
  "locationOverrides": {
    "Test Pool": "Fake Aquatic Centre"
  },
  "callbackPhoneNumber": "555-0100",
  "selection": {
    "selectedDay": "Mo",
    "selectedLocation": "Test Pool",
    "selectedClassKey": "${KEY_A}"
  },
  "classStatuses": {
    "${KEY_A}": "planned_move",
    "${KEY_B}": "pending_cancellation",
    "${KEY_C}": "active"
  },
  "classLaneIndexes": {
    "${KEY_A}": 0,
    "${KEY_B}": 1,
    "${KEY_C}": 0
  },
  "classMoves": {
    "${KEY_A}": {
      "plannedMoveType": "new_time",
      "plannedMoveTime": "6:00 PM",
      "plannedMoveTargetClassKey": ""
    },
    "${KEY_B}": {
      "plannedMoveType": "",
      "plannedMoveTime": "",
      "plannedMoveTargetClassKey": ""
    },
    "${KEY_C}": {
      "plannedMoveType": "target_class",
      "plannedMoveTime": "",
      "plannedMoveTargetClassKey": "${KEY_B}"
    }
  },
  "classBarcodeCancelledAt": {
    "${KEY_A}": "2026-09-02T10:00:00.000Z",
    "${KEY_B}": "",
    "${KEY_C}": ""
  },
  "callRecords": {
    "${PID_ONE}": {
      "participantId": "${PID_ONE}",
      "classKey": "${KEY_A}",
      "status": "accepted_alternative",
      "notes": "fake note",
      "offeredAlternativeClassKey": "${KEY_B}",
      "acceptedAlternativeClassKey": "${KEY_B}",
      "completedAt": "2026-09-03T09:00:00.000Z",
      "emailSentAt": "",
      "withdrawRefundAt": "",
      "refundReceiptSentAt": "",
      "reRegisteredAt": "",
      "registrationConfirmationSentAt": ""
    },
    "${PID_TWO}": {
      "participantId": "${PID_TWO}",
      "classKey": "${KEY_C}",
      "status": "not_started",
      "notes": "",
      "offeredAlternativeClassKey": "",
      "acceptedAlternativeClassKey": "",
      "completedAt": "",
      "emailSentAt": "",
      "withdrawRefundAt": "",
      "refundReceiptSentAt": "",
      "reRegisteredAt": "",
      "registrationConfirmationSentAt": ""
    }
  }
}`;

describe("save-state v1 export", () => {
    it("the version marker is the number 1", () => {
        expect(PLANNER_SAVE_STATE_VERSION).toBe(1);
    });

    it("serialises to this exact 2-space JSON text: field order, trimmed strings, one entry per class and call record", () => {
        const state = buildPlannerSaveState(buildArgs(plannedDataset()));
        expect(plannerSaveStateToText(state)).toBe(EXPECTED_TEXT);
    });

    it("the file holds no dataset, no participant names, phones or emails as fields; but participant ids (record keys and participantId values) embed the lower-cased name and phone", () => {
        const text = plannerSaveStateToText(buildPlannerSaveStateFor());
        expect(Object.keys(JSON.parse(text))).toEqual([
            "version", "exportedAt", "shareDisplayName", "locationOverrides", "callbackPhoneNumber", "selection",
            "classStatuses", "classLaneIndexes", "classMoves", "classBarcodeCancelledAt", "callRecords",
        ]);
        expect(text).not.toContain("student@example.test");
        // characterization: current behaviour, see report
        expect(text).toContain("::one student::555-0101");
        expect(text).toContain("::student two::555-0102");
        // the supervisor's own display name and callback phone are also written
        expect(text).toContain("Fake Supervisor");
        expect(text).toContain("555-0100");
    });

    it("call-record notes (free text typed by the supervisor) are written verbatim", () => {
        const state = buildPlannerSaveState(buildArgs(plannedDataset()));
        expect(state.callRecords[PID_ONE].notes).toBe("fake note");
    });

    it("call records get defaults filled in and take classKey from the record, empty when absent", () => {
        const ds = freshDataset();
        ds.callRecords = { orphan: { participantId: "ignored", status: "called" } as never };
        const state = buildPlannerSaveState(buildArgs(ds));
        expect(state.callRecords).toEqual({
            orphan: { participantId: "orphan", classKey: "", status: "called", ...blankRecord },
        });
    });

    it("class moves are normalised on export (stale fields dropped, unknown move types blanked)", () => {
        const ds = freshDataset();
        ds.classes[0] = { ...ds.classes[0], plannedMoveType: "new_time", plannedMoveTime: " 7:00 PM ", plannedMoveTargetClassKey: "stale" };
        ds.classes[1] = { ...ds.classes[1], plannedMoveType: "bogus" as never, plannedMoveTime: "stale" };
        const state = buildPlannerSaveState(buildArgs(ds));
        expect(state.classMoves[KEY_A]).toEqual({ plannedMoveType: "new_time", plannedMoveTime: "7:00 PM", plannedMoveTargetClassKey: "" });
        expect(state.classMoves[KEY_B]).toEqual({ plannedMoveType: "", plannedMoveTime: "", plannedMoveTargetClassKey: "" });
    });
});

function buildPlannerSaveStateFor() {
    return buildPlannerSaveState(buildArgs(plannedDataset()));
}

describe("save-state v1 round trip", () => {
    it("text -> parse yields the same state, and applying it to a freshly imported dataset restores the planned dataset exactly", () => {
        const state = buildPlannerSaveStateFor();
        const parsed = parsePlannerSaveState(plannerSaveStateToText(state));
        expect(parsed).toEqual(state);

        const result = applyPlannerSaveState(freshDataset(), parsed);
        expect(result.dataset).toEqual(plannedDataset());
        expect(result).toMatchObject({ matchedClasses: 3, skippedClasses: 0, matchedCallRecords: 2, skippedCallRecords: 0 });
    });

    it("applying a state onto a dataset that has no matching classes or participants skips everything and changes nothing", () => {
        const state = buildPlannerSaveStateFor();
        const unrelated: PlannerDataset = { ...freshDataset(), classes: [{ ...freshDataset().classes[0], classKey: "other|key" }], participants: [], callRecords: {} };
        const result = applyPlannerSaveState(unrelated, state);
        expect(result.dataset.classes.map((c) => [c.classKey, c.planningStatus, c.plannedMoveType])).toEqual([["other|key", "active", ""]]);
        expect(result.dataset.callRecords).toEqual({});
        expect(result).toMatchObject({ matchedClasses: 0, skippedClasses: 3, matchedCallRecords: 0, skippedCallRecords: 2 });
    });

    it("applying keeps the live dataset's classKey on a matched call record even if the file says otherwise", () => {
        const state = buildPlannerSaveStateFor();
        state.callRecords[PID_ONE] = { ...state.callRecords[PID_ONE], classKey: "tampered" };
        const result = applyPlannerSaveState(freshDataset(), state);
        expect(result.dataset.callRecords[PID_ONE].classKey).toBe(KEY_A);
        expect(result.dataset.callRecords[PID_ONE].notes).toBe("fake note");
    });

    it("a class listed in the file only partly (status only) keeps its other live fields", () => {
        const state = parsePlannerSaveState(JSON.stringify({ version: 1, classStatuses: { [KEY_C]: "cancelled" } }));
        const live = plannedDataset();
        const result = applyPlannerSaveState(live, state);
        const cClass = result.dataset.classes.find((c) => c.classKey === KEY_C)!;
        expect(cClass).toMatchObject({ planningStatus: "cancelled", plannedMoveType: "target_class", plannedMoveTargetClassKey: KEY_B });
        expect(result.matchedClasses).toBe(1);
    });

    it("the share payload carries class maps, call-record updates (without participantId/classKey), overrides and phone only", () => {
        const payload = plannerSaveStateToSharePayload(buildPlannerSaveStateFor());
        expect(Object.keys(payload)).toEqual(["classStatuses", "classLaneIndexes", "classMoves", "classBarcodeCancelledAt", "callRecords", "locationOverrides", "callbackPhoneNumber"]);
        expect(payload.callRecords[PID_ONE]).toEqual({
            status: "accepted_alternative", notes: "fake note", offeredAlternativeClassKey: KEY_B, acceptedAlternativeClassKey: KEY_B,
            completedAt: "2026-09-03T09:00:00.000Z", emailSentAt: "", withdrawRefundAt: "", refundReceiptSentAt: "", reRegisteredAt: "",
            registrationConfirmationSentAt: "",
        });
        expect(payload.locationOverrides).toEqual({ "Test Pool": "Fake Aquatic Centre" });
        expect(payload.callbackPhoneNumber).toBe("555-0100");
    });
});

describe("loading malformed or wrong-version files", () => {
    it.each([
        ["", "The planner state file is not valid JSON."],
        ["{not json", "The planner state file is not valid JSON."],
        ["null", "The planner state file is invalid."],
        ["0", "The planner state file is invalid."],
        ['"text"', "The planner state file is invalid."],
        ["[]", "This planner state file version is not supported."],
        ["{}", "This planner state file version is not supported."],
        ['{"version":2}', "This planner state file version is not supported."],
        ['{"version":0}', "This planner state file version is not supported."],
        ['{"version":"1"}', "This planner state file version is not supported."],
    ])("rejects %j with %j", (text, message) => {
        expect(() => parsePlannerSaveState(text)).toThrowError(new Error(message));
    });

    it("a version-1 file with every other field missing parses to the empty state", () => {
        expect(parsePlannerSaveState('{"version":1}')).toEqual({
            version: 1, exportedAt: "", shareDisplayName: "", locationOverrides: {}, callbackPhoneNumber: "",
            selection: { selectedDay: "", selectedLocation: "", selectedClassKey: "" }, classStatuses: {},
            classLaneIndexes: {}, classMoves: {}, classBarcodeCancelledAt: {}, callRecords: {},
        });
    });

    it("wrong-typed fields are coerced or dropped: non-string text becomes '', bad statuses and lanes are filtered, bad moves blanked", () => {
        const parsed = parsePlannerSaveState(JSON.stringify({
            version: 1, exportedAt: 5, shareDisplayName: null, callbackPhoneNumber: 12,
            locationOverrides: { " Pool ": " Alias ", Empty: "", Num: 3 },
            selection: { selectedDay: 1, selectedLocation: "Pool", selectedClassKey: null },
            classStatuses: { A: "cancelled", B: "unknown", " ": "active", C: 3 },
            classLaneIndexes: { A: 2, B: -1, C: 1.5, D: "3" },
            classMoves: { A: { plannedMoveType: "new_time", plannedMoveTime: " 6 PM ", plannedMoveTargetClassKey: "x" }, B: { plannedMoveType: "nope" }, " ": {}, C: null },
            classBarcodeCancelledAt: { A: "2026-09-02T10:00:00.000Z", B: 7, " ": "x" },
            callRecords: { p1: { status: "reached", notes: "n" }, p2: null },
        }));
        expect(parsed).toEqual({
            version: 1, exportedAt: "", shareDisplayName: "", callbackPhoneNumber: "",
            locationOverrides: { Pool: "Alias" },
            selection: { selectedDay: "", selectedLocation: "Pool", selectedClassKey: "" },
            classStatuses: { A: "cancelled" },
            classLaneIndexes: { A: 2 },
            classMoves: {
                A: { plannedMoveType: "new_time", plannedMoveTime: "6 PM", plannedMoveTargetClassKey: "" },
                B: { plannedMoveType: "", plannedMoveTime: "", plannedMoveTargetClassKey: "" },
                C: { plannedMoveType: "", plannedMoveTime: "", plannedMoveTargetClassKey: "" },
            },
            classBarcodeCancelledAt: { A: "2026-09-02T10:00:00.000Z", B: "" },
            callRecords: {
                p1: { participantId: "p1", classKey: "", status: "reached", notes: "n", offeredAlternativeClassKey: "", acceptedAlternativeClassKey: "", completedAt: "", emailSentAt: "", withdrawRefundAt: "", refundReceiptSentAt: "", reRegisteredAt: "", registrationConfirmationSentAt: "" },
                p2: { participantId: "p2", classKey: "", status: "not_started", notes: "", offeredAlternativeClassKey: "", acceptedAlternativeClassKey: "", completedAt: "", emailSentAt: "", withdrawRefundAt: "", refundReceiptSentAt: "", reRegisteredAt: "", registrationConfirmationSentAt: "" },
            },
        });
    });

    // characterization: current behaviour, see report
    it("a call record's status text is not validated on load: an unknown status string is kept", () => {
        const parsed = parsePlannerSaveState(JSON.stringify({ version: 1, callRecords: { p1: { status: "mystery" } } }));
        expect(parsed.callRecords.p1.status).toBe("mystery");
    });
});
