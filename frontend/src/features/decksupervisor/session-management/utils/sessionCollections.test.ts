import { describe, expect, it } from "vitest";
import type { StoredSessionEntry } from "../../../../lib/storage/sessionStorage";
import { getSessionListDisplayMeta, groupSessionsByTerm } from "./sessionCollections";

const session: StoredSessionEntry = {
    id: "guest-1", sessionDay: "Tu", sessionSeason: "Winter", sessionYear: 2026,
    startDate: "2026-01-06", endDate: "2026-03-03", location: "Pool",
    sessionStartTime24: "09:00", sessionEndTime24: "11:00",
    instructors: [{ name: "Alex" }], rosterFileName: "example.csv",
};

describe("guest session list", () => {
    it("groups terms by season and year, newest first, and sorts sessions by start date", () => {
        const sessions = [
            session,
            { ...session, id: "fall", sessionSeason: "fall" },
            { ...session, id: "other", sessionSeason: "" },
            { ...session, id: "next", sessionYear: 2027 },
            { ...session, id: "later", sessionSeason: " winter ", sessionYear: null, startDate: "2026-01-13" },
        ];
        const groups = groupSessionsByTerm(sessions);
        expect(groups.map((g) => g.label)).toEqual(["Winter 2027", "Fall 2026", "Winter 2026", "Other Sessions"]);
        expect(groups[2].items.map((s) => s.id)).toEqual(["later", "guest-1"]);
        expect(sessions[0].id).toBe("guest-1");
    });

    it("uses the same title, instructor count, and source locations for selection and editing", () => {
        const meta = getSessionListDisplayMeta({ ...session, sourceLocations: [" Pool ", "pool", "Annex"] });
        expect(meta.title).toContain("Tuesday");
        expect(meta.title).toContain("Winter 2026");
        expect(meta).toMatchObject({
            instructorCount: 1, rosterFileName: "example.csv", location: "Pool",
            sourceLocations: ["Pool", "Annex"],
        });
    });

    it("fills missing dates and uses the display location if no raw locations were saved", () => {
        expect(getSessionListDisplayMeta({ ...session, startDate: "", endDate: "" })).toMatchObject({
            startDate: "Start date", endDate: "End date", sourceLocations: ["Pool"],
        });
    });
});
