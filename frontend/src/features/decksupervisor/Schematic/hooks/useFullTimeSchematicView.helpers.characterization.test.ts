import { describe, expect, it } from "vitest";
import type { Student } from "../../../../types/app";
import {
    buildBookedCountByCode,
    getSessionSeason,
    locationToKey,
    normalizeLocation,
    normalizeLocationMatch,
} from "../utils/fullTimeSchematicSessions";

const student = (
    code: string,
    location: string,
    waitlist = false,
): Student => ({
    id: `${code}-${location}-${waitlist}`,
    service_name: "Splash 1",
    code,
    day: "Mo",
    time: "09:00-09:30",
    location,
    schedule: "Morning",
    name: "N",
    phone: "",
    instructor: "",
    level: "Splash 1",
    waitlist,
} as Student);

describe("full-time schematic view helpers", () => {
    it("normalises location text", () => {
        expect(normalizeLocation("  Pool A ")).toBe("Pool A");
        expect(normalizeLocation(null)).toBe("");
        expect(normalizeLocation(undefined)).toBe("");
        expect(normalizeLocationMatch("  Pool A ")).toBe("pool a");
        expect(locationToKey("Pool A")).toBe("Pool A");
        expect(locationToKey("")).toBe("__no_location__");
        expect(getSessionSeason(" Winter ")).toBe("winter");
        expect(getSessionSeason(null)).toBe("");
    });

    it("counts booked swimmers per normalised course code and tracks every roster code seen", () => {
        const result = buildBookedCountByCode(
            [
                student("1001", "Pool A"),
                student("1001", "Pool A"),
                student("1001", "Pool A", true),
                student("2002", "Pool A", true),
                student("", "Pool A"),
            ],
            [],
        );
        expect(Array.from(result.bookedCountByCode.entries())).toEqual([
            ["1001", 2],
        ]);
        expect(Array.from(result.seenRosterCodes).sort()).toEqual([
            "1001",
            "2002",
        ]);
    });

    it("limits the count to the given source locations when there are any", () => {
        const students = [
            student("1001", "Pool A"),
            student("1001", "Pool B"),
            student("3003", "Pool B"),
        ];
        const result = buildBookedCountByCode(students, ["Pool A"]);
        expect(Array.from(result.bookedCountByCode.entries())).toEqual([
            ["1001", 1],
        ]);
        expect(Array.from(result.seenRosterCodes)).toEqual(["1001"]);
    });
});
