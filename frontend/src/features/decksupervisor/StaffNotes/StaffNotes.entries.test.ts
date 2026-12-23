import { describe, expect, it } from "vitest";
import { normalizeGuestReports } from "./StaffNotes.entries";
import type { ReportItem } from "./types";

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
