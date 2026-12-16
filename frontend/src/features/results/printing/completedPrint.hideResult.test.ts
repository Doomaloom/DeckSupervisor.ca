// Plan "Results acceptance cases": `hideResult` hides the completed sheet result, recommendation and highlights but
// "Report cards ignore it". completedAttendance.test.ts pins the sheet side; this pins the report-card side.
import { describe, expect, it } from "vitest";
import { buildReportCards } from "./completedPrint";
import { buildReportCardHtml } from "../../../workflows/swimming/report-cards/reportCards";
import { CURRENT_CURRICULUM_VERSION as NEW } from "../../../workflows/swimming/curriculum/results/translate";
import type { ResultRecord, Results } from "../../../lib/api/results/results";

const course = { sourceId: "src", classId: "class-one", instructorId: "i", lessonDates: ["2026-09-04"], swimmers: [] };
const local = { name: "Sam", level: "Splash 1", matchKey: "k", enrollmentId: "enr", course: { code: "1", name: "Splash 1", level: "Splash 1", startTime: "16:00", location: "Pool", instructor: "Pat", lessonDates: course.lessonDates, students: [] } };
const swimmers = [{ enrollmentId: "enr", local }] as never;
const override = (payload: ResultRecord["payload"]): ResultRecord => ({
    operationId: "o", sessionId: "s", datasetId: "d", classId: "class-one", enrollmentId: "enr", recordId: "outcome:enr", kind: "outcome", action: "upsert", baseRevision: 0,
    lessonDate: "2026-09-04", curriculumVersion: NEW, payload, revision: 1, deleted: false, success: false, updatedAt: "2026-09-04T12:00:00Z",
});
const html = (payload?: ResultRecord["payload"]) => {
    const data: Results = { schemaVersion: 1, records: payload ? [override(payload)] : [], history: [], conflicts: [] };
    const { items } = buildReportCards({ course, swimmers, data, session: "Fall", curriculumVersion: NEW });
    return buildReportCardHtml(items, { paper: "blank", imageBase: "/report-cards/", title: "Report card" });
};

describe("report cards ignore hideResult", () => {
    it("a card with only hideResult prints exactly like a card with no override", () => {
        expect(html({ hideResult: true })).toBe(html());
    });
    it("hideResult next to a pass or a next level changes nothing on the card", () => {
        expect(html({ pass: true, hideResult: true })).toBe(html({ pass: true }));
        expect(html({ nextLevel: "Splash2A", hideResult: true })).toBe(html({ nextLevel: "Splash2A" }));
        expect(html({ pass: true })).not.toBe(html());
    });
});
