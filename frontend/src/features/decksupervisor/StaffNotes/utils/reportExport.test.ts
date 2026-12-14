// Unit tests for the report export payload: title, context and author precedence and the covers filter.
import { describe, expect, it } from "vitest";
import type { ReportItem } from "../types";
import { createEmptyReportData } from "./reportData";
import { buildReportExportPayload } from "./reportExport";

const selected = (extra: Partial<ReportItem> = {}): ReportItem => ({
    id: "r",
    createdAt: "c",
    updatedAt: "u",
    title: "Stored title",
    reportData: createEmptyReportData([]),
    ...extra,
});

describe("buildReportExportPayload", () => {
    const draft = createEmptyReportData([]);
    it("trims the title and falls back to the stored title, then 'Session Report'", () => {
        expect(buildReportExportPayload(selected(), draft, "  My title  ", "Ctx").title).toBe("My title");
        expect(buildReportExportPayload(selected(), draft, "   ", "Ctx").title).toBe("Stored title");
        expect(buildReportExportPayload(selected({ title: "" }), draft, "", "Ctx").title).toBe("Session Report");
    });
    it("prefers the report's own session context over the current one", () => {
        expect(buildReportExportPayload(selected({ sessionContext: "Own" }), draft, "t", "Current").sessionContext)
            .toBe("Own");
        expect(buildReportExportPayload(selected({ sessionContext: "" }), draft, "t", "Current").sessionContext)
            .toBe("Current");
        expect(buildReportExportPayload(selected(), draft, "t", "Current").sessionContext).toBe("Current");
    });
    it("keeps the author name as is and uses an empty string when missing", () => {
        expect(buildReportExportPayload(selected({ authorName: "Ann" }), draft, "t", "c").authorName).toBe("Ann");
        expect(buildReportExportPayload(selected({ authorName: "" }), draft, "t", "c").authorName).toBe("");
        expect(buildReportExportPayload(selected({ authorName: undefined }), draft, "t", "c").authorName).toBe("");
    });
    it("keeps a cover row that only has coveredBy and drops fully blank ones", () => {
        const withCovers = {
            ...draft,
            staff: {
                ...draft.staff,
                instructorCovers: [
                    { instructor: " ", coveredBy: " Bo ", details: " " },
                    { instructor: "", coveredBy: "", details: "  " },
                    { instructor: "", coveredBy: "", details: "note" },
                    { instructor: " Ann ", coveredBy: "", details: "" },
                ],
            },
        };
        expect(buildReportExportPayload(selected(), withCovers, "t", "c").staff.instructorCovers).toEqual([
            { instructor: "", coveredBy: "Bo", details: " " },
            { instructor: "", coveredBy: "", details: "note" },
            { instructor: "Ann", coveredBy: "", details: "" },
        ]);
    });
});
