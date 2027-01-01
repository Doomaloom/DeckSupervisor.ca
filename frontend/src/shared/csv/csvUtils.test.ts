import { describe, expect, it } from "vitest";
import { planClasses, validateBookedIdentities } from "./sessionImport";
import { validateCalendar } from "./importSelection";
import {
    buildCsvHeaderIndex,
    computeClassRosterHash,
    computeEmptyRosterHash,
    deriveStudentMatchKey,
    getCsvHeaderValue,
    hasAnyCsvHeader,
    matchLocalCsvToSessions,
    normalizeCsvHeader,
    normalizeMatchKeyInput,
    parseCsvText,
    parseRosterCsvLocal,
} from "./csvUtils";

describe("parseCsvText", () => {
    it("preserves strings, empty fields and multiline values after a BOM", () => {
        expect(parseCsvText('\uFEFF"Code",Active,Note,Extra\r\n0012,true,"one\r\ntwo",""')).toEqual([
            ["Code", "Active", "Note", "Extra"],
            ["0012", "true", "one\r\ntwo", ""],
        ]);
    });

    it("skips only blank single-field rows by default", () => {
        expect(parseCsvText(' \t\n""\n,,\na;b\n')).toEqual([["", "", ""], ["a;b"]]);
    });

    it("keeps mixed record endings out of field values without changing quoted line breaks", () => {
        const text = 'Code,Note\n1,"one\r\n""two\rthree""\nfour"\r\n2,plain\r3,last';
        expect(parseCsvText(text)).toEqual([
            ["Code", "Note"],
            ["1", 'one\r\n"two\rthree"\nfour'],
            ["2", "plain"],
            ["3", "last"],
        ]);
    });

    it("retains trailing blank worksheet rows with mixed record endings", () => {
        expect(parseCsvText("A\rB\n\r\n\r", { preserveBlankRows: true })).toEqual([
            ["A"], ["B"], [""], [""],
        ]);
    });

    it.each(["\r", "\n", "\r\n"])("retains worksheet row positions for %j", newline => {
        const text = ["", "A", " ", "", '""', "B", "", ""].join(newline);
        expect(parseCsvText(text, { preserveBlankRows: true })).toEqual([
            [""], ["A"], [" "], [""], [""], ["B"], [""],
        ]);
    });

    it("distinguishes an empty file from a final quoted empty field", () => {
        expect(parseCsvText("", { preserveBlankRows: true })).toEqual([]);
        expect(parseCsvText('""', { preserveBlankRows: true })).toEqual([[""]]);
    });

    it.each(['"private', '"private"x,1'])("reports malformed quotes without including field values", field => {
        expect(() => parseCsvText(`Name\r\n\n${field}`))
            .toThrow(/^Invalid CSV on row 3\. Check the quotation marks\.$/);
    });
});

describe("csvUtils", () => {
    it.each(["16:00-16:30", "16:15-16:45"])("rejects an imported column overlapping 16:00-16:30 at %s", time => {
        const rosters = ["16:00-16:30", time].map((time, index) => ({
            code: String(123456 + index), time, serviceName: "Splash", day: "Mo", location: "Pool",
            schedule: "Fall", instructor: "", students: [],
        }));
        expect(() => planClasses(rosters, [], [], [{ codes: ["123456", "123457"] }]))
            .toThrow(/Overlapping classes.*123456, 123457/);
    });

    it("allows adjacent classes in the same imported column and parallel classes in another", () => {
        const rosters = ["16:30-17:00", "16:00-16:30", "16:00-16:30"].map((time, index) => ({
            code: String(123456 + index), time, serviceName: "Splash", day: "Mo", location: "Pool",
            schedule: "Fall", instructor: "", students: [],
        }));
        const { rows } = planClasses(rosters, [], [], [{ codes: ["123456", "123457"] }, { codes: ["123458"] }]);
        expect(rows.map(row => row.session_instructor_id)).toEqual(["new-0", "new-0", "new-1"]);
    });

    it("creates one instructor slot per simultaneous class and reuses slots at lesson boundaries", () => {
        const rosters = ["10:30-11:00", "09:00-11:00", "10:00-10:30", "09:30-10:00"].map((time, index) => ({
            code: String(index + 1), time, serviceName: "Splash", day: "Mo", location: "Pool",
            schedule: "Fall", instructor: "", students: [],
        }));
        const { rows, extra } = planClasses(rosters, [], []);
        expect(extra).toHaveLength(2);
        expect(rows.map(row => row.session_instructor_id)).toEqual([extra[1], extra[0], extra[1], extra[1]]);
    });

    it("reserves a later assignment before allocating slots to an earlier new class", () => {
        const rosters = ["09:00-10:00", "09:30-10:00", "10:00-10:30"].map((time, index) => ({
            code: String(index + 1), time, serviceName: "Splash", day: "Mo", location: "Pool",
            schedule: "Fall", instructor: "", students: [],
        }));
        const existing = {
            id: "class", code: "002", level: "Splash", session_instructor_id: "reserved",
            start_time: "09:30:00", end_time: "10:00:00",
        };
        const { rows, extra } = planClasses(rosters, [existing], [
            { id: "linked", display_name: "", account_id: "account", position: 0, active: true },
            { id: "reserved", display_name: "", account_id: null, position: 1, active: true },
        ]);
        expect(extra).toEqual(["new-0"]);
        expect(rows.map(row => [row.code, row.session_instructor_id])).toEqual([
            ["1", "new-0"], ["002", "reserved"], ["3", "reserved"],
        ]);
    });

    it("parses CSV rows including quoted commas and escaped quotes", () => {
        const rows = parseCsvText('Name,Note\n"Alice, A.","He said ""Hi"""');

        expect(rows).toEqual([
            ["Name", "Note"],
            ["Alice, A.", 'He said "Hi"'],
        ]);
    });

    it("skips blank rows and supports CRLF endings", () => {
        const rows = parseCsvText("Name,Phone\r\n\r\nBob,123\r\n");

        expect(rows).toEqual([
            ["Name", "Phone"],
            ["Bob", "123"],
        ]);
    });

    it("normalizes headers with BOMs and optional stripping", () => {
        expect(normalizeCsvHeader("\uFEFF First Name ")).toBe("first name");
        expect(normalizeCsvHeader("First Name", { stripNonAlphanumeric: true }))
            .toBe("firstname");
    });

    it("builds a header index and finds alternate header names", () => {
        const headerIndex = buildCsvHeaderIndex([
            " First Name ",
            "Phone Number",
        ], {
            stripNonAlphanumeric: true,
        });

        expect(
            hasAnyCsvHeader(headerIndex, ["FirstName"], {
                stripNonAlphanumeric: true,
            }),
        ).toBe(true);
        expect(
            hasAnyCsvHeader(headerIndex, ["Instructor Name"], {
                stripNonAlphanumeric: true,
            }),
        ).toBe(false);
    });

    it("returns trimmed values for the first matching header and handles missing headers safely", () => {
        const headerIndex = buildCsvHeaderIndex(
            ["First Name", "Phone Number"],
            {
                stripNonAlphanumeric: true,
            },
        );
        const row = [" Alice ", " 555-1234 "];

        expect(
            getCsvHeaderValue(
                row,
                headerIndex,
                ["Student First Name", "First Name"],
                {
                    stripNonAlphanumeric: true,
                },
            ),
        ).toBe("Alice");
        expect(
            getCsvHeaderValue(row, headerIndex, ["Instructor Name"], {
                stripNonAlphanumeric: true,
            }),
        ).toBe("");
    });
});

describe("localRosterCsv helpers", () => {
    it("keeps both classes when the header and roster rows use different line endings", () => {
        const csv = "EventID,Day,Time,Name\r\n101,Sa,09:00 - 09:30,Sam\n102,Sa,09:30 - 10:00,Jo\r\n";
        const { rosters } = parseRosterCsvLocal(csv);
        expect(rosters.map(roster => roster.code)).toEqual(["101", "102"]);
    });

    it("parses roster CSV locally without server calls and normalizes names and leading zeros", () => {
        const csv = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone,AttendeeStatus,Age",
            '00101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Main Pool,"Smith, Alice",416-555-0100,Confirmed,7',
            '00101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Main Pool,"Doe, Bob",416-555-0101,Waiting,8',
        ].join("\n");

        const parsed = parseRosterCsvLocal(csv);
        expect(parsed.rosters).toHaveLength(1);
        expect(parsed.rosters[0].code).toBe("101");
        expect(parsed.rosters[0].day).toBe("Sa");
        expect(parsed.rosters[0].time).toBe("09:00-09:30");
        expect(parsed.rosters[0].students).toEqual([
            expect.objectContaining({ name: "Alice Smith", waitlist: false, age: "7" }),
            expect.objectContaining({ name: "Bob Doe", waitlist: true, age: "8" }),
        ]);
        expect(parsed.defaultTerm).toBe("Fall 2026");
        expect(parsed.candidates).toHaveLength(1);
        expect(parsed.candidates[0].sessionSeason).toBe("Fall");
        expect(parsed.candidates[0].sessionYear).toBe(2026);
    });

    it("rejects empty, header-only, or malformed CSVs with descriptive errors", () => {
        expect(() => parseRosterCsvLocal("   ")).toThrow(/empty/i);
        expect(() => parseRosterCsvLocal("EventID,EventTime\n")).toThrow(/no roster rows/i);
        expect(() => parseRosterCsvLocal("Foo,Bar\n1,2\n")).toThrow(/EventID and EventTime/i);
    });

    it("derives deterministic 64-hex client match keys regardless of casing/punctuation", async () => {
        const k1 = await deriveStudentMatchKey({ name: "Smith, Alice", phone: "(416) 555-0100" });
        const k2 = await deriveStudentMatchKey({ name: "alice   smith", phone: "4165550100" });
        const k3 = await deriveStudentMatchKey({ name: "Bob Doe", phone: "4165550100" });
        expect(k1).toMatch(/^[0-9a-f]{64}$/);
        expect(k1).toBe(k2);
        expect(k1).not.toBe(k3);
    });

    it("matches local candidates to server session summaries without sending participant names", () => {
        const csv = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName",
            "101,Swimmer 1,Tuesday,17:00 - 17:30,From 2026-09-08 to 2026-11-10,Loafer's Lake,Alice Smith",
        ].join("\n");
        const parsed = parseRosterCsvLocal(csv);
        const matched = matchLocalCsvToSessions(parsed.candidates, [
            {
                id: "sess-1",
                program_id: "prog-1",
                centre_id: "centre-1",
                centre_name: "Loafer's Lake",
                season: "Fall",
                year: 2026,
                weekday: 2,
                start_date: "2026-09-08",
                end_date: "2026-11-10",
                start_time: "17:00",
                end_time: "19:00",
            },
        ]);
        expect(matched[0].matchedSession?.id).toBe("sess-1");
    });

    it("computes order-independent 64-hex class roster hashes", async () => {
        const h1 = await computeClassRosterHash([
            { name: "Alice Smith", level: "Swimmer 1", waitlist: false },
            { name: "Bob Doe", level: "Swimmer 1", waitlist: true },
        ]);
        const h2 = await computeClassRosterHash([
            { name: "bob   doe", level: "swimmer 1", waitlist: true },
            { name: "alice smith", level: "swimmer 1", waitlist: false },
        ]);
        const empty = await computeEmptyRosterHash();
        expect(h1).toMatch(/^[0-9a-f]{64}$/);
        expect(h1).toBe(h2);
        expect(empty).toMatch(/^[0-9a-f]{64}$/);
        expect(empty).not.toBe(h1);
    });
});

describe("roster identity and schedule blocks", () => {
    it("preserves the ASCII key and canonical Unicode equivalents, rejecting unusable names", async () => {
        expect(normalizeMatchKeyInput("Smith, Alice", "555-0100")).toBe("alice smith|5550100");
        expect(await deriveStudentMatchKey({ name: "José" })).toBe(await deriveStudentMatchKey({ name: "Jose\u0301" }));
        expect(normalizeMatchKeyInput("李明 क़")).toBe("李明 क़|");
        await expect(deriveStudentMatchKey({ name: "---", phone: "123" })).rejects.toThrow(/name/);
    });

    const parsed = parseRosterCsvLocal([
        "EventID,Day,EventTime,Schedule",
        "101,Tuesday,17:00 - 17:30,From 2026-09-08 to 2026-09-29",
        "102,Tuesday,17:00 - 17:30,From 2026-10-06 to 2026-10-27",
    ].join("\n"));
    const sessions = parsed.candidates.map(candidate => ({
        id: candidate.courseCodes[0], program_id: "program", centre_id: "centre",
        weekday: 2, start_time: "17:00", end_time: "18:00",
        start_date: candidate.startDate, end_date: candidate.endDate,
    }));

    it("separates consecutive blocks and resolves dates in either response order", () => {
        expect(parsed.sessions.map(session => session.startDate)).toEqual(["2026-09-08", "2026-10-06"]);
        for (const order of [sessions, [...sessions].reverse()]) {
            const matches = matchLocalCsvToSessions(parsed.candidates, order);
            expect(matches.map(c => c.matchedSession?.id)).toEqual(["101", "102"]);
        }
    });

    it("uses active normalized codes when dates cannot distinguish sessions and rejects ties", () => {
        const sameDates = sessions.map(session => ({
            ...session, start_date: "", end_date: "",
            classes: [session.id, "102"].map((code, index) => ({
                id: code, code: "00" + code, level: "1", session_instructor_id: "i",
                start_time: "17:00", end_time: "17:30", active: index === 0,
            })),
        }));
        expect(matchLocalCsvToSessions(parsed.candidates, sameDates).map(c => c.matchedSession?.id)).toEqual(["101", "102"]);
        expect(() => matchLocalCsvToSessions([parsed.candidates[1]], [sameDates[0]])).toThrow(/active class codes/i);
        expect(() => matchLocalCsvToSessions(parsed.candidates, [sessions[0], { ...sessions[0], id: "tie" }])).toThrow(/multiple sessions/i);
    });
});

describe("supervisor import preflight", () => {
    it("checks lesson weekdays and the 120-date limit before creating a schedule", () => {
        expect(() => validateCalendar("2026-09-05", "2026-09-26", 6)).not.toThrow();
        expect(() => validateCalendar("2026-09-06", "2026-09-10", 6)).toThrow(/lesson dates/);
        expect(() => validateCalendar("2026-09-05", "2029-09-26", 6)).toThrow(/120 lesson dates/);
    });

    it("rejects booked and waitlisted collisions across batches, but preserves waitlist-only review", () => {
        const header = "EventID,Day,Time,Name,Phone,Status";
        const rows = [
            header, '101,Sa,09:00 - 09:30,"Smith, Jo",555-0101,Waiting',
            ...Array.from({ length: 200 }, (_, i) => `101,Sa,09:00 - 09:30,Student ${i},5550101,Booked`),
        ];
        const file = (status: string) => parseRosterCsvLocal(
            [...rows, `101,Sa,09:00 - 09:30,Jo Smith,5550101,${status}`].join("\n"),
        ).rosters;
        expect(() => validateBookedIdentities(file("Booked"))).toThrow(/duplicate attendee/);
        expect(() => validateBookedIdentities(file("Waiting"))).not.toThrow();
    });
});
