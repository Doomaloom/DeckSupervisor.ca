import { describe, expect, it } from "vitest";
import { matchSchematic } from "./schematicMatch";

const rosters = [
    { code: "123456", serviceName: "Splash 2A" },
    { code: "1234567", serviceName: "Swimming Private Lesson" },
    { code: "07654321", serviceName: "Otter" },
];

describe("matchSchematic", () => {
    it("ranks sheets by unique hits and keeps staggered instructors in column order", () => {
        const matches = matchSchematic([
            { name: "Notes", rows: [["Fall"]] },
            { name: "Friday", rows: [["123456"]] },
            { name: "Monday", rows: [
                ["Fall Schedule"], [], [], [], ["Time", "Instructors / Level"],
                ["", "Zoë O’Neill", "", "Instructor 2", "Time"],
                ["9:00", "", "", "Swimming Private Lesson", "9:00"],
                ["", "", "", "#1234567"],
                ["9:30", "Splash 2A", "", "0 of 5"],
                ["", "123456"],
                ["", "Otter"],
                ["", "07654321"],
            ] },
            { name: "Tuesday", rows: [["07654321"]] },
        ], rosters);
        expect(matches.map(m => m.name)).toEqual(["Monday", "Friday", "Tuesday", "Notes"]);
        expect(matches[0].matched).toBe(3);
        expect(matches[0].columns).toEqual([
            { name: "Zoë O’Neill", codes: ["123456", "07654321"] },
            { name: "Instructor 2", codes: ["1234567"] },
        ]);
    });

    it("reads loose single-column CSV and ignores longer numbers and duplicate occurrences", () => {
        const [match] = matchSchematic([{ name: "CSV", rows: [
            ["Sam"], ["ID0123456x, #1234567 (0 of 4)"], ["123456 12345 007654321 0123456789 888888 888888"],
        ] }], rosters);
        expect(match.columns).toEqual([{ name: "Sam", codes: ["123456", "1234567", "07654321"] }]);
        expect(match.unmatchedCodes).toEqual(["888888"]);
        expect(match.ambiguousCodes).toEqual([]);
    });

    it("matches padded IDs without treating short counts or times as codes", () => {
        const [match] = matchSchematic([{ name: "Monday", rows: [
            ["Sam"], ["9:30 0 of 5"], ["000012345 000012345678 00000888888 000098765"],
        ] }], ["5", "12345", "12345678"].map(code => ({ code, serviceName: "Otter" })));
        expect(match.columns).toEqual([{ name: "Sam", codes: ["12345", "12345678"] }]);
        expect(match.unmatchedCodes).toEqual(["888888"]);
    });

    it("flags short IDs with conflicting instructors or duplicate rosters even with extra padding", () => {
        const [match] = matchSchematic([{ name: "Monday", rows: [
            ["Sam", "Jo"], ["012345", "000012345"], ["000054321"],
        ] }], ["12345", "54321", "054321"].map(code => ({ code, serviceName: "Otter" })));
        expect(match.ambiguousCodes).toEqual(["12345", "54321"]);
        expect(match.columns).toEqual([]);
        expect(match.matched).toBe(0);
    });

    it("leaves missing names blank even above multiple levels and counts", () => {
        const [match] = matchSchematic([{ name: "Monday", rows: [
            ["Elmwood Centre", "Fall Schedule"], ["Instructors / Level", "Time"], ["0 of 5", "9:30 AM"],
            ["Otter", "Swimming Private Lesson"], ["07654321", "1234567"],
        ] }], rosters);
        expect(match.columns.map(c => c.name)).toEqual(["", ""]);
    });

    it("detects conflicting columns and duplicate roster codes after removing leading zeros", () => {
        const [match] = matchSchematic([{ name: "CSV", rows: [
            ["123456", "1234567"], ["07654321", "0000123456"], ["888888"],
        ] }], [
            ...rosters.slice(0, 2), { ...rosters[1], code: "01234567" },
        ]);
        expect(match.ambiguousCodes).toEqual(["123456", "1234567"]);
        expect(match.unmatchedCodes).toEqual(["7654321", "888888"]);
        expect(match.columns).toEqual([]);
        expect(match.matched).toBe(0);
    });
});
