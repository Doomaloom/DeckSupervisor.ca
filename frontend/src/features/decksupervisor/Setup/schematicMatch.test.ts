import { describe, expect, it } from "vitest";
import { matchSchematic } from "./schematicMatch";

const classes = [
    { id: "a", code: "123456", level: "Splash 2A" },
    { id: "b", code: "1234567", level: "Swimming Private Lesson" },
    { id: "c", code: "01234567", level: "Otter" },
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
                ["", "01234567"],
            ] },
            { name: "Tuesday", rows: [["01234567"]] },
        ], classes);
        expect(matches.map(m => m.name)).toEqual(["Monday", "Friday", "Tuesday", "Notes"]);
        expect(matches[0].matched).toBe(3);
        expect(matches[0].columns).toEqual([
            { name: "Zoë O’Neill", classIds: ["a", "c"] },
            { name: "Instructor 2", classIds: ["b"] },
        ]);
    });

    it("reads loose single-column CSV and ignores longer numbers and duplicate occurrences", () => {
        const [match] = matchSchematic([{ name: "CSV", rows: [
            ["Sam"], ["ID123456x, #1234567 (0 of 4)"], ["123456 12345 001234567 888888 888888"],
        ] }], classes);
        expect(match.columns).toEqual([{ name: "Sam", classIds: ["a", "b"] }]);
        expect(match.unmatchedCodes).toEqual(["888888"]);
        expect(match.ambiguousCodes).toEqual([]);
    });

    it("leaves missing names blank even above multiple levels and counts", () => {
        const [match] = matchSchematic([{ name: "Monday", rows: [
            ["Elmwood Centre", "Fall Schedule"], ["Instructors / Level", "Time"], ["0 of 5", "9:30 AM"],
            ["Otter", "Swimming Private Lesson"], ["01234567", "1234567"],
        ] }], classes);
        expect(match.columns.map(c => c.name)).toEqual(["", ""]);
    });

    it("excludes conflicting columns, duplicate roster codes and inactive or unsaved classes", () => {
        const [match] = matchSchematic([{ name: "CSV", rows: [
            ["123456", "1234567"], ["01234567", "123456"], ["888888"],
        ] }], [
            ...classes.slice(0, 2), { ...classes[1], id: "other" }, { ...classes[2], active: false },
            { code: "888888", level: "Splash" },
        ]);
        expect(match.ambiguousCodes).toEqual(["123456", "1234567"]);
        expect(match.unmatchedCodes).toEqual(["01234567", "888888"]);
        expect(match.columns).toEqual([]);
        expect(match.matched).toBe(0);
    });
});
