// Unit tests for the pure row mappers: signed-in (full-time and part-time) rows with and without
// author and session, and the guest report normalisation.
import { describe, expect, it } from "vitest";
import type { SessionNote, SessionReport } from "../../../lib/serverApi";
import {
    getStaffEntryAuthorName,
    mapSessionNoteRow,
    mapSessionReportRow,
    mapSessionTodoRow,
    normalizeGuestReports,
} from "./StaffNotes.entries";
import type { ReportItem } from "./types";

const base = {
    id: "n1",
    session_id: "s1",
    created_by: "u1",
    created_at: "2026-09-01T10:00:00Z",
};
const session = {
    session_day: "Tu",
    session_season: "Winter",
    session_year: 2027,
    start_date: "2027-01-05",
    location: "East Pool",
};
const note = (extra: Record<string, unknown> = {}) =>
    ({ ...base, note_type: "general", text: "T", employee_name: null, done: false, ...extra }) as SessionNote;
const report = (extra: Record<string, unknown> = {}) =>
    ({
        ...base,
        id: "r1",
        title: "R",
        report_data: {},
        updated_at: "2026-09-02T10:00:00Z",
        ...extra,
    }) as SessionReport;

describe("getStaffEntryAuthorName", () => {
    it("uses the trimmed full name, then the email, then 'Unknown author'", () => {
        expect(getStaffEntryAuthorName(note({ author: { first_name: "Ann", last_name: "Lee", email: "a@x" } })))
            .toBe("Ann Lee");
        expect(getStaffEntryAuthorName(note({ author: { first_name: "Ann", last_name: "", email: "a@x" } })))
            .toBe("Ann");
        expect(getStaffEntryAuthorName(note({ author: { first_name: "", last_name: "", email: "a@x" } })))
            .toBe("a@x");
        expect(getStaffEntryAuthorName(note({ author: { first_name: "", last_name: "", email: "" } })))
            .toBe("Unknown author");
        expect(getStaffEntryAuthorName(note({ author: null }))).toBe("Unknown author");
        expect(getStaffEntryAuthorName(note())).toBe("Unknown author");
    });
});

describe("mapSessionNoteRow", () => {
    const withAuthor = note({
        employee_name: "Pat",
        author: { first_name: "Ann", last_name: "Lee", email: "a@x" },
        session,
    });
    it("full-time rows carry author and the row's own session context", () => {
        expect(mapSessionNoteRow(withAuthor, true, "Current | Ctx")).toEqual({
            id: "n1",
            createdAt: "2026-09-01T10:00:00Z",
            createdBy: "u1",
            text: "T",
            employeeName: "Pat",
            authorName: "Ann Lee",
            sessionContext: "Tuesday Winter 2027 | East Pool",
        });
    });
    it("full-time rows without author or session fall back to the unknown author and current context", () => {
        const mapped = mapSessionNoteRow(note(), true, "Current | Ctx");
        expect(mapped.authorName).toBe("Unknown author");
        expect(mapped.sessionContext).toBe("Current | Ctx");
        expect(mapped.employeeName).toBeUndefined();
    });
    it("full-time rows with an empty current context leave sessionContext undefined, not an empty string", () => {
        const mapped = mapSessionNoteRow(note(), true, "");
        expect(mapped.sessionContext).toBeUndefined();
        expect("sessionContext" in mapped && mapped.sessionContext === "").toBe(false);
    });
    it("part-time rows never expose author or session context", () => {
        const mapped = mapSessionNoteRow(withAuthor, false, "Current | Ctx");
        expect(mapped.authorName).toBeUndefined();
        expect(mapped.sessionContext).toBeUndefined();
        expect(mapped.employeeName).toBe("Pat");
        const bare = mapSessionNoteRow(note(), false, "Current | Ctx");
        expect(bare.authorName).toBeUndefined();
        expect(bare.sessionContext).toBeUndefined();
    });
});

describe("mapSessionTodoRow", () => {
    it("maps fields and defaults a missing or null done flag to false", () => {
        expect(mapSessionTodoRow(note({ done: true, text: "Do" }))).toEqual({
            id: "n1",
            createdAt: "2026-09-01T10:00:00Z",
            createdBy: "u1",
            text: "Do",
            done: true,
        });
        expect(mapSessionTodoRow(note({ done: undefined })).done).toBe(false);
        expect(mapSessionTodoRow(note({ done: null })).done).toBe(false);
    });
});

describe("mapSessionReportRow", () => {
    const data = { staff: { performance: [{ instructor: "Zed", text: "x" }] } };
    it("part-time rows merge the session instructors into the report data", () => {
        const mapped = mapSessionReportRow(report({ report_data: data }), false, ["Ann", "Bo"], "Ctx");
        expect(mapped.reportData.staff.performance.map((row) => row.instructor).sort()).toEqual([
            "Ann",
            "Bo",
            "Zed",
        ]);
    });
    it("full-time rows do not add the current session's instructors", () => {
        const mapped = mapSessionReportRow(report({ report_data: data }), true, ["Ann", "Bo"], "Ctx");
        expect(mapped.reportData.staff.performance.map((row) => row.instructor)).toEqual(["Zed"]);
        expect(mapSessionReportRow(report(), true, ["Ann"], "Ctx").reportData.staff.performance).toEqual([]);
    });
    it("maps title, dates, author and session context with their fallbacks", () => {
        const full = mapSessionReportRow(
            report({ title: "", author: { first_name: "Ann", last_name: "Lee", email: "" }, session }),
            false,
            [],
            "Ctx",
        );
        expect(full).toMatchObject({
            id: "r1",
            createdAt: "2026-09-01T10:00:00Z",
            updatedAt: "2026-09-02T10:00:00Z",
            title: "Untitled report",
            createdBy: "u1",
            authorName: "Ann Lee",
            sessionContext: "Tuesday Winter 2027 | East Pool",
        });
        const bare = mapSessionReportRow(report({ updated_at: undefined }), false, [], "Ctx");
        expect(bare.updatedAt).toBe("2026-09-01T10:00:00Z");
        expect(bare.authorName).toBe("Unknown author");
        expect(bare.sessionContext).toBe("Ctx");
        expect(mapSessionReportRow(report(), false, [], "").sessionContext).toBeUndefined();
    });
});

describe("normalizeGuestReports", () => {
    const item = (extra: Partial<ReportItem>): ReportItem => ({
        id: "g",
        createdAt: "2026-09-01T10:00:00.000Z",
        updatedAt: "2026-09-01T10:00:00.000Z",
        title: "T",
        reportData: {} as ReportItem["reportData"],
        ...extra,
    });
    it("keeps an existing or empty author name and only defaults a missing one to Guest", () => {
        const [kept, empty, missing] = normalizeGuestReports(
            [
                item({ id: "a", authorName: "Me", updatedAt: "2026-09-03T00:00:00.000Z" }),
                item({ id: "b", authorName: "", updatedAt: "2026-09-02T00:00:00.000Z" }),
                item({ id: "c", authorName: undefined }),
            ],
            [],
            "Ctx",
        );
        expect([kept.id, empty.id, missing.id]).toEqual(["a", "b", "c"]);
        expect(kept.authorName).toBe("Me");
        expect(empty.authorName).toBe("");
        expect(missing.authorName).toBe("Guest");
    });
    it("fills title, updatedAt and session context defaults", () => {
        const [row] = normalizeGuestReports(
            [item({ title: "", updatedAt: "", sessionContext: "" })],
            [],
            "Ctx",
        );
        expect(row.title).toBe("Untitled report");
        expect(row.updatedAt).toBe("2026-09-01T10:00:00.000Z");
        expect(row.sessionContext).toBe("Ctx");
        expect(normalizeGuestReports([item({ sessionContext: "Own" })], [], "Ctx")[0].sessionContext).toBe("Own");
        expect(normalizeGuestReports([item({ sessionContext: "" })], [], "")[0].sessionContext).toBeUndefined();
    });
});
