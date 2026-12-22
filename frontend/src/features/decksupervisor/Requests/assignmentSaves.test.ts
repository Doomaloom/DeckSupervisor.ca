import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestAssignmentsV2Api } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import { assignmentIssues, saveMissingAssignments } from "./assignmentSaves";

vi.mock("../../../lib/serverApi", () => ({
    requestAssignmentsV2Api: { create: vi.fn(), createBatch: vi.fn() },
}));

const centres = {
    ids: new Map([["cedar", "centre-1"], ["lake", null]]),
    names: new Map([["centre-1", "Cedar"]]),
};
const candidates = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
        eventId: String(101 + i),
        instructor: "Coach",
        term: "Fall",
        location: "CEDAR",
    }));

const batch = vi.mocked(requestAssignmentsV2Api.createBatch);
beforeEach(() => vi.resetAllMocks());

describe("scoped missing assignments", () => {
    it("retains the single-write API when the server did not supply a centre list", async () => {
        const rows = candidates(3);
        const single = vi.mocked(requestAssignmentsV2Api.create);
        single.mockImplementation(async row => ({ assignment: { ...row, id: "saved-" + row.event_id } }));
        const result = await saveMissingAssignments(rows, centres, () => true, false);
        expect(single.mock.calls.map(([row]) => row.event_id)).toEqual(["101", "102", "103"]);
        expect(result?.created).toHaveLength(3);
        expect(batch).not.toHaveBeenCalled();
    });

    it("retains positions across ambiguous locations and duplicate or refused writes", async () => {
        const rows = candidates(4);
        rows[1].location = "Lake";
        batch.mockImplementation(async inputs => ({
            assignments: inputs.map((row, i) => i === 1 ? null : { ...row, id: "saved-" + row.event_id }),
        }));

        const result = await saveMissingAssignments(rows, centres, () => true, true);
        expect(batch).toHaveBeenCalledExactlyOnceWith(["101", "103", "104"].map(event_id => ({
            event_id,
            program_id: SWIMMING,
            centre_id: "centre-1",
            term: "Fall",
            instructor_label: "Coach",
        })));
        expect(result?.created.map(row => [row.eventId, row.location])).toEqual([
            ["101", "Cedar"],
            ["104", "Cedar"],
        ]);
        expect(result?.skipped).toEqual([rows[1]]);
        expect(result?.failures).toEqual([rows[2]]);
        expect(assignmentIssues([rows[1]], [rows[2]])).toBe(
            "Skipped assignments without a unique centre match — 102 (Lake). Failed to save 1 assignment: 103 (Fall • CEDAR)",
        );
    });

    it("sends at most 100 in order and retains successful rows across batches", async () => {
        batch.mockImplementation(async inputs => ({
            assignments: inputs.map(row => ({ ...row, id: "saved-" + row.event_id })),
        }));
        const rows = candidates(202);
        const result = await saveMissingAssignments(rows, centres, () => true, true);
        expect(batch.mock.calls.map(([rows]) => rows.length)).toEqual([100, 100, 2]);
        expect(result?.created.map(row => row.eventId)).toEqual(rows.map(row => row.eventId));
        expect(result?.failures).toEqual([]);
    });

    it("stops before another write when the active account, scope or workspace changes", async () => {
        let active = true;
        batch.mockImplementation(async inputs => {
            active = false;
            return { assignments: inputs.map(() => null) };
        });
        const result = await saveMissingAssignments(candidates(101), centres, () => active, true);
        expect(result).toBeUndefined();
        expect(batch).toHaveBeenCalledTimes(1);
        expect(requestAssignmentsV2Api.create).not.toHaveBeenCalled();
    });

    it("does not replay an incomplete or lost batch response as individual saves", async () => {
        const rows = candidates(3);
        batch.mockRejectedValueOnce(new TypeError("Disconnected")).mockResolvedValueOnce({ assignments: [null] });
        for (let i = 0; i < 2; ++i) {
            const result = await saveMissingAssignments(rows, centres, () => true, true);
            expect(result?.created).toEqual([]);
            expect(result?.failures).toEqual(rows);
        }
        expect(batch).toHaveBeenCalledTimes(2);
        expect(requestAssignmentsV2Api.create).not.toHaveBeenCalled();
    });
});
