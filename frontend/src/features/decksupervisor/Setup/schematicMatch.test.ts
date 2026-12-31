import { describe, expect, it } from "vitest";
import { matchSchematic, worksheetName } from "./schematicMatch";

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

describe("worksheet instructor rows", () => {
    function detect(rows: string[][]) {
        return matchSchematic([{ name: "Sheet", rows }], rosters)[0];
    }

    it("prefers the earliest complete row including repeats and late-starting columns", () => {
        const rows = [
            ["", "Ari", "", "Lee"], ["", "Sam", "", "Sam", "Lane F"], ["", "Jo", "", "Kai", "Ali"],
            ["", "123456", "", "07654321"], ["", "", "", "", "1234567"],
        ];
        const match = detect(rows);
        expect(match.worksheet).toEqual({ rows, columns: [1, 3, 4], nameRow: 1 });
        expect(match.columns.map(column => column.name)).toEqual(["Sam", "Sam", "Lane F"]);
    });

    it("keeps lane labels across six active columns", () => {
        const names = [..."ABCDEF"].map(letter => "Lane " + letter);
        const courses = names.map((_, index) => ({ code: String(200000 + index), serviceName: "Otter" }));
        const rows = [names, courses.map(course => course.code)];
        expect(matchSchematic([{ name: "Sheet", rows }], courses)[0].columns.map(column => column.name)).toEqual(names);
    });

    it("accepts exactly half filled once, leaving blanks intact", () => {
        const match = detect([["Sam"], ["Otter", "Swimming Private Lesson"], ["123456", "1234567"]]);
        expect(match.worksheet?.nameRow).toBe(0);
        expect(match.columns.map(column => column.name)).toEqual(["Sam", ""]);
    });

    it("respects the standard heading below a title containing session hours", () => {
        const match = detect([["Sunday 9:00 AM to noon"], ["Instructors / Level"], ["Ari", "Jo"], ["123456", "1234567"]]);
        expect(match.worksheet?.nameRow).toBe(2);
        expect(match.columns.map(column => column.name)).toEqual(["Ari", "Jo"]);
    });

    it("keeps program labels out of the automatic names while allowing explicit selection", () => {
        const match = detect([["Swimming", "Inclusion"], ["123456", "1234567"]]);
        expect(match.worksheet?.nameRow).toBeNull();
        expect(worksheetName("Inclusion")).toBe("Inclusion");
    });

    it("does not combine competing partial rows or guess from a minority", () => {
        expect(detect([["Sam"], ["", "Lee"], ["123456", "1234567"]]).worksheet?.nameRow).toBeNull();
        expect(detect([["Sam"], ["123456", "1234567", "07654321"]]).worksheet?.nameRow).toBeNull();
    });

    it.each(["09:30", "4pm", "9 AM", "13:00", "0.375"])("stops before schedule time %s", time => {
        const match = detect([[time, "Ari"], ["", "Jo"], ["", "123456"]]);
        expect(match.worksheet?.nameRow).toBeNull();
        expect(match.columns[0].name).toBe("");
    });

    it("stops at the first known code even for columns starting later", () => {
        const match = detect([["123456"], ["Ari", "Jo"], ["", "1234567"]]);
        expect(match.worksheet?.nameRow).toBeNull();
    });

    it("normalizes manual selections and excludes codes, counts and times", () => {
        expect(worksheetName(" Lane  \n A ")).toBe("Lane A");
        for (const value of ["#123456", "0 of 4", "4", "9:00 AM", "4pm", "0.375"]) {
            expect(worksheetName(value)).toBe("");
        }
    });
});
