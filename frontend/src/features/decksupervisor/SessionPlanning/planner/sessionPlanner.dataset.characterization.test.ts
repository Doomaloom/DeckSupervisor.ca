// Characterization tests: pin CURRENT dataset logic in sessionPlanner.ts (merge, lanes, moves, call records,
// alternatives, summaries). Existing sessionPlanner.test.ts pins basic move normalisation; this file does not repeat it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerClass, PlannerDataset, PlannerParticipant, PlannerParticipantCallRecord, PlannerSession } from "../../../../types/planner";
import {
    getPlannerAlternativeClasses,
    getPlannerClassCapacityBand,
    getPlannerFillPercent,
    getPlannerMoveTargetLabel,
    loadPlannerDataset,
    mergePlannerDatasets,
    plannerCallStatusOptions,
    savePlannerDataset,
    summarizePlannerCalls,
    updatePlannerCallRecord,
    updatePlannerClassLanes,
    updatePlannerClassMetadata,
    updatePlannerClassMove,
    updatePlannerClassStatus,
} from "./index";
import { setStorageScope } from "../../../../lib/storage/storageScope";

const cls = (overrides: Partial<PlannerClass> & { classKey: string }): PlannerClass => ({
    eventId: "E-" + overrides.classKey,
    sessionKey: "Mo|spring|2026|pool a",
    serviceName: "Fake Swim",
    dayOfWeek: "Mo",
    eventTime: "04:00 PM - 04:30 PM",
    facility: "Pool A",
    sessionSeason: "Spring",
    sessionYear: 2026,
    minimumCapacity: 2,
    maximumCapacity: 6,
    bookedCount: 0,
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
});
const person = (id: string, name: string, classKey = "A"): PlannerParticipant => ({
    id, classKey, eventId: "E-" + classKey, serviceName: "Fake Swim", name, phone: "555-0100",
    email: "p@example.test", age: "7", attendeeStatus: "booked",
});
const record = (participantId: string, overrides: Partial<PlannerParticipantCallRecord> = {}): PlannerParticipantCallRecord => ({
    participantId, classKey: "A", status: "not_started", notes: "", offeredAlternativeClassKey: "",
    acceptedAlternativeClassKey: "", completedAt: "", emailSentAt: "", withdrawRefundAt: "",
    refundReceiptSentAt: "", reRegisteredAt: "", registrationConfirmationSentAt: "", ...overrides,
});
const session = (sessionKey: string, dayOfWeek: string, facility: string, classKeys: string[]): PlannerSession => ({
    sessionKey, dayOfWeek, sessionSeason: "Spring", sessionYear: 2026, facility, classKeys,
});
const dataset = (parts: Partial<PlannerDataset>): PlannerDataset => ({
    sourceFileName: "x.csv", importedAt: "2026-01-01T00:00:00.000Z", sessions: [], classes: [], participants: [],
    callRecords: {}, ...parts,
});
const lanes = (ds: PlannerDataset) => ds.classes.map((c) => [c.classKey, c.laneIndex]);

describe("mergePlannerDatasets", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-10-05T08:00:00.000Z"));
    });
    afterEach(() => vi.useRealTimers());

    it("stamps importedAt with the current time and joins distinct source file names with ', '", () => {
        const merged = mergePlannerDatasets(dataset({ sourceFileName: "a.csv, b.csv" }), dataset({ sourceFileName: "b.csv, c.csv" }));
        expect(merged.sourceFileName).toBe("a.csv, b.csv, c.csv");
        expect(merged.importedAt).toBe("2026-10-05T08:00:00.000Z");
        expect(mergePlannerDatasets(dataset({ sourceFileName: "" }), dataset({ sourceFileName: "z.csv" })).sourceFileName).toBe("z.csv");
    });

    it("never drops anything: classes, participants and call records absent from the incoming data are kept", () => {
        const current = dataset({
            classes: [cls({ classKey: "A", participantIds: ["p1"], bookedCount: 1 })],
            participants: [person("p1", "Ann Fake")],
            callRecords: { p1: record("p1", { status: "called" }) },
        });
        const merged = mergePlannerDatasets(current, dataset({}));
        expect(merged.classes.map((c) => c.classKey)).toEqual(["A"]);
        expect(merged.participants.map((p) => p.id)).toEqual(["p1"]);
        expect(merged.callRecords.p1.status).toBe("called");
    });

    it("adds classes that exist only in the incoming data, with their incoming status and move untouched", () => {
        const incoming = dataset({
            classes: [cls({ classKey: "B", planningStatus: "cancelled", plannedMoveType: "new_time", plannedMoveTime: "7:00 PM", laneIndex: 0 })],
        });
        const merged = mergePlannerDatasets(dataset({ classes: [cls({ classKey: "A" })] }), incoming);
        const added = merged.classes.find((c) => c.classKey === "B");
        expect(added).toMatchObject({ planningStatus: "cancelled", plannedMoveType: "new_time", plannedMoveTime: "7:00 PM" });
    });

    it("for a class in both, the existing planning state always wins (status, move, lane, barcode flag), the incoming state is ignored", () => {
        const current = dataset({
            classes: [cls({
                classKey: "A", participantIds: ["p1"], bookedCount: 1, planningStatus: "pending_cancellation",
                plannedMoveType: "target_class", plannedMoveTargetClassKey: "Z", barcodeCancelledAt: "2026-09-01T00:00:00.000Z",
            })],
        });
        const incoming = dataset({
            classes: [cls({
                classKey: "A", participantIds: ["p1"], bookedCount: 1, planningStatus: "cancelled",
                plannedMoveType: "new_time", plannedMoveTime: "9:00 PM", barcodeCancelledAt: "",
            })],
        });
        const merged = mergePlannerDatasets(current, incoming).classes[0];
        expect(merged).toMatchObject({
            planningStatus: "pending_cancellation", plannedMoveType: "target_class", plannedMoveTime: "",
            plannedMoveTargetClassKey: "Z", barcodeCancelledAt: "2026-09-01T00:00:00.000Z",
        });
    });

    it("when both sides have participant data the existing side is authoritative for counts and capacity; participant id lists are unioned existing-first", () => {
        const current = dataset({
            classes: [cls({ classKey: "A", participantIds: ["p1", "p2"], waitingParticipantIds: ["w1"], bookedCount: 2, waitlistCount: 1, minimumCapacity: 2, maximumCapacity: 6, serviceName: "Old Name" })],
        });
        const incoming = dataset({
            classes: [cls({ classKey: "A", participantIds: ["p2", "p3"], waitingParticipantIds: ["w2", "w1"], bookedCount: 9, waitlistCount: 4, minimumCapacity: 3, maximumCapacity: 8, serviceName: "New Name" })],
        });
        const merged = mergePlannerDatasets(current, incoming).classes[0];
        expect(merged.participantIds).toEqual(["p1", "p2", "p3"]);
        expect(merged.waitingParticipantIds).toEqual(["w1", "w2"]);
        // characterization: current behaviour, see report
        // bookedCount stays 2 although three participant ids are now listed
        expect(merged).toMatchObject({ bookedCount: 2, waitlistCount: 1, minimumCapacity: 2, maximumCapacity: 6, serviceName: "Old Name" });
    });

    it("when the existing class has no participant data and the incoming one does, the incoming metadata and counts replace it, falling back to existing for blanks and zero capacities", () => {
        const current = dataset({
            classes: [cls({ classKey: "A", serviceName: "Old Name", eventTime: "04:00 PM - 04:30 PM", facility: "Pool A", minimumCapacity: 1, maximumCapacity: 5 })],
        });
        const incoming = dataset({
            classes: [cls({
                classKey: "A", participantIds: ["p1"], bookedCount: 1, waitlistCount: 2, serviceName: "New Name",
                eventTime: "", eventId: "", minimumCapacity: 0, maximumCapacity: 8, sessionYear: 0,
            })],
        });
        expect(mergePlannerDatasets(current, incoming).classes[0]).toMatchObject({
            serviceName: "New Name", eventTime: "04:00 PM - 04:30 PM", eventId: "E-A", minimumCapacity: 1,
            maximumCapacity: 8, bookedCount: 1, waitlistCount: 2, sessionYear: 2026, participantIds: ["p1"],
        });
    });

    it("an empty incoming class does not override an existing empty class's counts or labels", () => {
        const merged = mergePlannerDatasets(
            dataset({ classes: [cls({ classKey: "A", serviceName: "Keep", maximumCapacity: 4 })] }),
            dataset({ classes: [cls({ classKey: "A", serviceName: "Ignore", maximumCapacity: 9 })] }),
        ).classes[0];
        expect(merged).toMatchObject({ serviceName: "Keep", maximumCapacity: 4 });
    });

    it("participants: existing record wins on the same id, new ids are added, result sorted by name", () => {
        const current = dataset({ participants: [person("p2", "Zed Fake"), person("p1", "Ann Fake")] });
        const incoming = dataset({ participants: [{ ...person("p1", "Changed Name"), phone: "555-0199" }, person("p3", "Mia Fake")] });
        const merged = mergePlannerDatasets(current, incoming);
        expect(merged.participants.map((p) => [p.id, p.name, p.phone])).toEqual([
            ["p1", "Ann Fake", "555-0100"],
            ["p3", "Mia Fake", "555-0100"],
            ["p2", "Zed Fake", "555-0100"],
        ]);
    });

    it("call records: existing records are kept untouched, incoming records are added only for new participant ids", () => {
        const current = dataset({ callRecords: { p1: record("p1", { status: "reached", notes: "mine" }) } });
        const incoming = dataset({ callRecords: { p1: record("p1", { status: "not_started" }), p2: record("p2", { notes: "new" }) } });
        const merged = mergePlannerDatasets(current, incoming);
        expect(merged.callRecords).toEqual({
            p1: record("p1", { status: "reached", notes: "mine" }),
            p2: record("p2", { notes: "new" }),
        });
    });

    it("sessions: an existing session keeps its own fields and gains new class keys (union, existing-first); new sessions are copied; sorted by day then facility", () => {
        const current = dataset({ sessions: [session("s-mo", "Mo", "Pool B", ["A"]), session("s-fr", "Fr", "Pool A", ["F"])] });
        const incoming = dataset({
            sessions: [
                { ...session("s-mo", "Mo", "Other Name", ["A", "B"]), sessionSeason: "Fall" },
                session("s-mo-a", "Mo", "Pool A", ["C"]),
            ],
        });
        const merged = mergePlannerDatasets(current, incoming);
        expect(merged.sessions).toEqual([
            session("s-fr", "Fr", "Pool A", ["F"]),
            session("s-mo-a", "Mo", "Pool A", ["C"]),
            session("s-mo", "Mo", "Pool B", ["A", "B"]),
        ]);
    });

    it("does not mutate its inputs", () => {
        const current = dataset({ classes: [cls({ classKey: "A", participantIds: ["p1"], bookedCount: 1 })], sessions: [session("s", "Mo", "Pool A", ["A"])] });
        const incoming = dataset({ classes: [cls({ classKey: "A", participantIds: ["p2"], bookedCount: 1 })], sessions: [session("s", "Mo", "Pool A", ["B"])] });
        const before = JSON.stringify([current, incoming]);
        mergePlannerDatasets(current, incoming);
        expect(JSON.stringify([current, incoming])).toBe(before);
    });

    it("re-normalises lanes across the merged classes and sorts them by day, facility, lane, then eventTime text", () => {
        const current = dataset({
            classes: [
                cls({ classKey: "A", eventTime: "04:00 PM - 05:00 PM", laneIndex: 0 }),
                cls({ classKey: "Z", dayOfWeek: "Tu", eventTime: "04:00 PM - 05:00 PM" }),
            ],
        });
        const incoming = dataset({ classes: [cls({ classKey: "B", eventTime: "04:30 PM - 05:30 PM", laneIndex: 0 })] });
        const merged = mergePlannerDatasets(current, incoming);
        expect(lanes(merged)).toEqual([["A", 0], ["B", 1], ["Z", 0]]);
    });
});

describe("lane normalisation through updatePlannerClassLanes", () => {
    it("floors fractional lanes, clamps negatives to 0, and leaves classes not named in the map on their current lane", () => {
        const ds = dataset({
            classes: [
                cls({ classKey: "A", eventTime: "01:00 PM - 02:00 PM", laneIndex: 0 }),
                cls({ classKey: "B", eventTime: "03:00 PM - 04:00 PM", laneIndex: 2 }),
                cls({ classKey: "C", eventTime: "05:00 PM - 06:00 PM", laneIndex: 0 }),
            ],
        });
        const out = updatePlannerClassLanes(ds, { A: 1.9, C: -4, Unknown: 3 });
        expect(lanes(out)).toEqual([["C", 0], ["A", 1], ["B", 2]]);
    });

    it("keeps a requested lane with a gap when the lane is free (lane 5 stays lane 5)", () => {
        const out = updatePlannerClassLanes(dataset({ classes: [cls({ classKey: "A" })] }), { A: 5 });
        expect(lanes(out)).toEqual([["A", 5]]);
    });

    it("two overlapping classes on the same preferred lane: the earlier keeps it, the later is moved to the first free lane", () => {
        const ds = dataset({
            classes: [
                cls({ classKey: "A", eventTime: "04:00 PM - 05:00 PM" }),
                cls({ classKey: "B", eventTime: "04:30 PM - 05:30 PM" }),
            ],
        });
        expect(lanes(updatePlannerClassLanes(ds, { A: 3, B: 3 }))).toEqual([["B", 0], ["A", 3]]);
    });

    it("back-to-back classes (end == next start) share a lane; one minute of overlap does not", () => {
        const touching = dataset({
            classes: [
                cls({ classKey: "A", eventTime: "04:00 PM - 04:30 PM" }),
                cls({ classKey: "B", eventTime: "04:30 PM - 05:00 PM" }),
            ],
        });
        expect(lanes(updatePlannerClassLanes(touching, {}))).toEqual([["A", 0], ["B", 0]]);
        const overlapping = dataset({
            classes: [
                cls({ classKey: "A", eventTime: "04:00 PM - 04:31 PM" }),
                cls({ classKey: "B", eventTime: "04:30 PM - 05:00 PM" }),
            ],
        });
        expect(lanes(updatePlannerClassLanes(overlapping, {}))).toEqual([["A", 0], ["B", 1]]);
    });

    it("non-integer or non-finite requested lanes (NaN, Infinity) are treated as no preference", () => {
        const ds = dataset({
            classes: [
                cls({ classKey: "A", eventTime: "04:00 PM - 05:00 PM" }),
                cls({ classKey: "B", eventTime: "04:00 PM - 05:00 PM" }),
            ],
        });
        expect(lanes(updatePlannerClassLanes(ds, { A: Number.NaN, B: Number.POSITIVE_INFINITY }))).toEqual([["A", 0], ["B", 1]]);
    });

    it("lanes are computed independently per day and facility", () => {
        const ds = dataset({
            classes: [
                cls({ classKey: "A", eventTime: "04:00 PM - 05:00 PM" }),
                cls({ classKey: "B", eventTime: "04:00 PM - 05:00 PM", facility: "Pool B" }),
                cls({ classKey: "C", eventTime: "04:00 PM - 05:00 PM", dayOfWeek: "Tu" }),
            ],
        });
        expect(lanes(updatePlannerClassLanes(ds, {}))).toEqual([["A", 0], ["B", 0], ["C", 0]]);
    });

    it("sorts output by day text, facility text, lane, then eventTime text", () => {
        const ds = dataset({
            classes: [
                cls({ classKey: "T", dayOfWeek: "Tu" }),
                cls({ classKey: "Pb", facility: "Pool B" }),
                cls({ classKey: "L1", eventTime: "02:00 PM - 03:00 PM", laneIndex: 1 }),
                cls({ classKey: "L0", eventTime: "02:00 PM - 03:00 PM", laneIndex: 0 }),
            ],
        });
        expect(lanes(updatePlannerClassLanes(ds, {}))).toEqual([["L0", 0], ["L1", 1], ["Pb", 0], ["T", 0]]);
    });

    it("a class that ends after midnight (end text earlier than start) is treated as running into the next day", () => {
        const ds = dataset({
            classes: [
                cls({ classKey: "A", eventTime: "11:00 PM - 12:30 AM" }),
                cls({ classKey: "B", eventTime: "11:30 PM - 12:00 AM" }),
            ],
        });
        expect(lanes(updatePlannerClassLanes(ds, {}))).toEqual([["A", 0], ["B", 1]]);
    });

    it("does not mutate the input dataset", () => {
        const ds = dataset({ classes: [cls({ classKey: "A" })] });
        updatePlannerClassLanes(ds, { A: 4 });
        expect(ds.classes[0].laneIndex).toBe(0);
    });
});

describe("class status, move and metadata updates", () => {
    const base = dataset({
        classes: [
            cls({ classKey: "A", plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" }),
            cls({ classKey: "B", eventTime: "05:00 PM - 05:30 PM", eventId: "EB" }),
        ],
    });
    const byKey = (ds: PlannerDataset, key: string) => ds.classes.find((c) => c.classKey === key)!;

    it("updatePlannerClassStatus changes only that class's status, and leaves any planned move in place", () => {
        const out = updatePlannerClassStatus(base, "A", "cancelled");
        expect(byKey(out, "A")).toMatchObject({ planningStatus: "cancelled", plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" });
        expect(byKey(out, "B").planningStatus).toBe("active");
        expect(updatePlannerClassStatus(base, "missing", "cancelled").classes).toEqual(base.classes);
    });

    it("updatePlannerClassMove falls back to the existing fields for anything not supplied", () => {
        const out = updatePlannerClassMove(base, "A", { plannedMoveTime: "  7:15 PM " });
        expect(byKey(out, "A")).toMatchObject({ plannedMoveType: "new_time", plannedMoveTime: "7:15 PM", plannedMoveTargetClassKey: "" });
    });

    it("an explicit empty type clears the whole move; an unknown type string also clears it", () => {
        const cleared = updatePlannerClassMove(base, "A", { plannedMoveType: "" });
        expect(byKey(cleared, "A")).toMatchObject({ plannedMoveType: "", plannedMoveTime: "", plannedMoveTargetClassKey: "" });
        const unknown = updatePlannerClassMove(base, "A", { plannedMoveType: "bogus" as never });
        expect(byKey(unknown, "A")).toMatchObject({ plannedMoveType: "", plannedMoveTime: "", plannedMoveTargetClassKey: "" });
    });

    it("switching from new_time to target_class drops the time; changing a move does not change planningStatus", () => {
        const out = updatePlannerClassMove(base, "A", { plannedMoveType: "target_class", plannedMoveTargetClassKey: "B" });
        expect(byKey(out, "A")).toMatchObject({ plannedMoveType: "target_class", plannedMoveTime: "", plannedMoveTargetClassKey: "B", planningStatus: "active" });
    });

    it("a move to a target class key that does not exist is accepted as typed (no validation)", () => {
        const out = updatePlannerClassMove(base, "B", { plannedMoveType: "target_class", plannedMoveTargetClassKey: "nope" });
        expect(byKey(out, "B").plannedMoveTargetClassKey).toBe("nope");
    });

    it("an unknown class key leaves every class unchanged", () => {
        expect(updatePlannerClassMove(base, "missing", { plannedMoveType: "new_time" }).classes).toEqual(base.classes);
    });

    it("updatePlannerClassMetadata sets or keeps barcodeCancelledAt (undefined keeps, empty string clears)", () => {
        const set = updatePlannerClassMetadata(base, "B", { barcodeCancelledAt: "2026-09-02T10:00:00.000Z" });
        expect(byKey(set, "B").barcodeCancelledAt).toBe("2026-09-02T10:00:00.000Z");
        expect(byKey(updatePlannerClassMetadata(set, "B", {}), "B").barcodeCancelledAt).toBe("2026-09-02T10:00:00.000Z");
        expect(byKey(updatePlannerClassMetadata(set, "B", { barcodeCancelledAt: "" }), "B").barcodeCancelledAt).toBe("");
    });

    it("getPlannerMoveTargetLabel describes the move, 'New time not set', or 'Target class not found'", () => {
        const target = cls({ classKey: "T", dayOfWeek: "We", eventTime: "06:00 PM - 06:30 PM", facility: "Pool C", eventId: "E-T" });
        const ds = dataset({ classes: [target, cls({ classKey: "A" })] });
        expect(getPlannerMoveTargetLabel(ds, cls({ classKey: "A", plannedMoveType: "new_time", plannedMoveTime: "7:00 PM" }))).toBe("7:00 PM");
        expect(getPlannerMoveTargetLabel(ds, cls({ classKey: "A", plannedMoveType: "new_time" }))).toBe("New time not set");
        expect(getPlannerMoveTargetLabel(ds, cls({ classKey: "A", plannedMoveType: "target_class", plannedMoveTargetClassKey: "T" }))).toBe("We • 06:00 PM - 06:30 PM • Pool C • E-T");
        expect(getPlannerMoveTargetLabel(ds, cls({ classKey: "A", plannedMoveType: "target_class", plannedMoveTargetClassKey: "gone" }))).toBe("Target class not found");
        expect(getPlannerMoveTargetLabel(ds, cls({ classKey: "A" }))).toBe("");
    });
});

describe("call records", () => {
    const base = dataset({ callRecords: { p1: record("p1", { notes: "keep" }) } });

    it("merges the update into the existing record", () => {
        const out = updatePlannerCallRecord(base, "p1", { status: "voicemail", completedAt: "2026-09-03T00:00:00.000Z" });
        expect(out.callRecords.p1).toEqual(record("p1", { notes: "keep", status: "voicemail", completedAt: "2026-09-03T00:00:00.000Z" }));
        expect(base.callRecords.p1.status).toBe("not_started");
    });

    it("an unknown participant id returns the very same dataset object (no record is created)", () => {
        expect(updatePlannerCallRecord(base, "nobody", { status: "called" })).toBe(base);
    });

    // characterization: current behaviour, see report
    it("the update is spread over the record without validation: it can overwrite participantId and classKey, and accepts any status text", () => {
        const out = updatePlannerCallRecord(base, "p1", { classKey: "other", participantId: "p9", status: "nonsense" as never });
        expect(out.callRecords.p1).toMatchObject({ classKey: "other", participantId: "p9", status: "nonsense" });
        expect(Object.keys(out.callRecords)).toEqual(["p1"]);
    });

    it("summarizePlannerCalls counts contacted, remaining and accepted-alternative among booked participants only", () => {
        const ds = dataset({
            classes: [cls({ classKey: "A", participantIds: ["p1", "p2", "p3", "p4"], waitingParticipantIds: ["w1"] })],
            callRecords: {
                p1: record("p1", { status: "reached" }),
                p2: record("p2", { status: "accepted_alternative" }),
                p3: record("p3"),
                w1: record("w1", { status: "called" }),
            },
        });
        expect(summarizePlannerCalls(ds, "A")).toEqual({ contacted: 2, remaining: 2, rebooked: 1 });
        expect(summarizePlannerCalls(ds, "missing")).toEqual({ contacted: 0, remaining: 0, rebooked: 0 });
    });

    it("exposes the six call statuses in display order", () => {
        expect(plannerCallStatusOptions).toEqual([
            { key: "not_started", label: "Not started" },
            { key: "called", label: "Called" },
            { key: "voicemail", label: "Voicemail" },
            { key: "reached", label: "Reached" },
            { key: "declined_alternatives", label: "Declined alternatives" },
            { key: "accepted_alternative", label: "Accepted alternative" },
        ]);
    });
});

describe("alternatives and capacity helpers", () => {
    const source = cls({ classKey: "S", serviceName: "Fake Swim", dayOfWeek: "We", maximumCapacity: 6, bookedCount: 3 });
    const ds = dataset({
        classes: [
            source,
            cls({ classKey: "Mo-open", dayOfWeek: "Mo", maximumCapacity: 6, bookedCount: 2 }),
            cls({ classKey: "We-open-late", dayOfWeek: "We", eventTime: "06:00 PM - 06:30 PM", maximumCapacity: 6, bookedCount: 5 }),
            cls({ classKey: "We-open-early", dayOfWeek: "We", eventTime: "02:00 PM - 02:30 PM", maximumCapacity: 6, bookedCount: 0 }),
            cls({ classKey: "Fr-full", dayOfWeek: "Fr", maximumCapacity: 4, bookedCount: 4 }),
            cls({ classKey: "Tu-over", dayOfWeek: "Tu", maximumCapacity: 4, bookedCount: 7 }),
            cls({ classKey: "Su-nocap", dayOfWeek: "Su", maximumCapacity: 0, bookedCount: 30 }),
            cls({ classKey: "Xx-unknown-day", dayOfWeek: "Xx", maximumCapacity: 6, bookedCount: 1 }),
            cls({ classKey: "Th-cancelled", dayOfWeek: "Th", planningStatus: "cancelled" }),
            cls({ classKey: "Th-pending", dayOfWeek: "Th", planningStatus: "pending_cancellation" }),
            cls({ classKey: "Th-moved", dayOfWeek: "Th", planningStatus: "planned_move" }),
            cls({ classKey: "Other-service", serviceName: "Different Class" }),
            cls({ classKey: "Cased", dayOfWeek: "Sa", serviceName: "  FAKE swim " }),
        ],
    });

    it("lists same-service classes, excluding the source, cancelled and pending-cancellation classes (planned_move stays)", () => {
        const { availableAlternatives, fullAlternatives } = getPlannerAlternativeClasses(ds, source);
        const all = [...availableAlternatives, ...fullAlternatives].map((c) => c.classKey).sort();
        expect(all).toEqual(["Cased", "Fr-full", "Mo-open", "Su-nocap", "Th-moved", "Tu-over", "We-open-early", "We-open-late", "Xx-unknown-day"]);
    });

    it("available alternatives: same weekday as the source first, then Mo..Su order, unknown days last; capacity 0 never counts as full", () => {
        const { availableAlternatives } = getPlannerAlternativeClasses(ds, source);
        expect(availableAlternatives.map((c) => c.classKey)).toEqual([
            "We-open-early", "We-open-late", "Mo-open", "Th-moved", "Cased", "Su-nocap", "Xx-unknown-day",
        ]);
    });

    it("full alternatives are those with capacity > 0 and booked >= capacity (including over-booked), in weekday order", () => {
        const { fullAlternatives } = getPlannerAlternativeClasses(ds, source);
        expect(fullAlternatives.map((c) => c.classKey)).toEqual(["Tu-over", "Fr-full"]);
    });

    it("capacity bands: neutral without a max, red under half, yellow under 70% (rounded up), otherwise green", () => {
        const band = (booked: number, max: number) => getPlannerClassCapacityBand(cls({ classKey: "X", bookedCount: booked, maximumCapacity: max }));
        expect(band(5, 0)).toBe("neutral");
        expect(band(2, 6)).toBe("red");
        expect(band(3, 6)).toBe("yellow");
        expect(band(4, 6)).toBe("yellow");
        expect(band(5, 6)).toBe("green");
        expect(band(7, 10)).toBe("green");
        expect(band(6, 10)).toBe("yellow");
        expect(band(4, 10)).toBe("red");
    });

    it("fill percent is rounded booked/max, 0 without a max, and is not capped above 100", () => {
        const pct = (booked: number, max: number) => getPlannerFillPercent(cls({ classKey: "X", bookedCount: booked, maximumCapacity: max }));
        expect(pct(1, 3)).toBe(33);
        expect(pct(2, 3)).toBe(67);
        expect(pct(3, 0)).toBe(0);
        expect(pct(9, 6)).toBe(150);
    });
});

describe("normalisation on save and load (memory round trip)", () => {
    const store = new Map<string, string>();
    beforeEach(() => {
        store.clear();
        vi.stubGlobal("sessionStorage", {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => void store.set(k, v),
            removeItem: (k: string) => void store.delete(k),
        });
        setStorageScope("user-1");
    });
    afterEach(() => vi.unstubAllGlobals());

    it("fills a missing call record for every participant, clears move fields that do not fit the move type, and repairs bad lane numbers", () => {
        const ds = dataset({
            classes: [
                cls({ classKey: "A", participantIds: ["p1"], laneIndex: -3, plannedMoveType: "new_time", plannedMoveTime: " 6:00 PM ", plannedMoveTargetClassKey: "stale" }),
                cls({ classKey: "B", eventTime: "05:00 PM - 05:30 PM", laneIndex: 1.5, plannedMoveType: "garbage" as never, plannedMoveTime: "stale" }),
            ],
            participants: [person("p1", "Ann Fake", "A")],
            callRecords: { orphan: { participantId: "orphan", status: "called" } as never },
        });
        savePlannerDataset(ds);
        expect([...store.values()].join("")).not.toContain("Ann Fake");
        const loaded = loadPlannerDataset()!;
        expect(loaded.classes.map((c) => [c.classKey, c.laneIndex, c.plannedMoveType, c.plannedMoveTime, c.plannedMoveTargetClassKey])).toEqual([
            ["A", 0, "new_time", "6:00 PM", ""],
            ["B", 0, "", "", ""],
        ]);
        expect(loaded.callRecords.p1).toEqual(record("p1", { classKey: "A" }));
        // an orphan record with no participant is kept, with defaults filled and an empty classKey
        expect(loaded.callRecords.orphan).toEqual(record("orphan", { classKey: "", status: "called" }));
    });
});
