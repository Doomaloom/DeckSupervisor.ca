import { describe, expect, it } from "vitest";
import type { Course } from "../types";
import {
    clearSelectionAndDrag,
    findSwapCandidatesForBlock,
    sortCoursesByStart,
} from "../utils/boardMoves";

function makeCourse(
    code: string,
    startMinutes: number,
    endMinutes: number,
    extra: Partial<Course> = {},
): Course {
    const clock = (minutes: number) =>
        `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    return {
        code,
        level: "Splash 2A",
        runningTime: endMinutes - startMinutes,
        startTime: clock(startMinutes),
        endTime: clock(endMinutes),
        startMinutes,
        endMinutes,
        studentCount: 4,
        ...extra,
    };
}

describe("schematic board helpers", () => {
    it("sortCoursesByStart orders by start time on a copy", () => {
        const input = [
            makeCourse("B", 600, 630),
            makeCourse("A", 540, 570),
            makeCourse("C", 570, 600),
        ];
        const sorted = sortCoursesByStart(input);
        expect(sorted.map((c) => c.code)).toEqual(["A", "C", "B"]);
        expect(input.map((c) => c.code)).toEqual(["B", "A", "C"]);
    });

    it("clearSelectionAndDrag selects only the dragged course in its column", () => {
        expect(clearSelectionAndDrag(makeCourse("A", 540, 570), 2)).toEqual({
            codes: ["A"],
            columnIndex: 2,
        });
    });

    describe("findSwapCandidatesForBlock", () => {
        const moving = [makeCourse("M1", 540, 570), makeCourse("M2", 570, 600)];

        it("returns nothing for an empty block or when nothing in the target overlaps", () => {
            expect(findSwapCandidatesForBlock([], [], [])).toEqual([]);
            expect(
                findSwapCandidatesForBlock(
                    [],
                    [makeCourse("T", 600, 630)],
                    moving,
                ),
            ).toEqual([]);
        });

        it("returns the overlapping target courses sorted by start when both columns can take the swap", () => {
            const target = [
                makeCourse("T2", 570, 600),
                makeCourse("T1", 540, 570),
                makeCourse("T3", 600, 630),
            ];
            expect(
                findSwapCandidatesForBlock([], target, moving).map((c) =>
                    c.code
                ),
            ).toEqual(["T1", "T2"]);
        });

        it("refuses when an overlapped course is locked to its instructor", () => {
            const target = [
                makeCourse("T1", 540, 570),
                makeCourse("T2", 570, 600, { isLockedToInstructor: true }),
            ];
            expect(findSwapCandidatesForBlock([], target, moving)).toEqual([]);
        });

        it("refuses when the displaced courses do not fit the source column", () => {
            const target = [makeCourse("T1", 540, 570)];
            const source = [makeCourse("S1", 545, 560)];
            expect(findSwapCandidatesForBlock(source, target, moving)).toEqual(
                [],
            );
        });
    });
});
