import { describe, expect, it } from "vitest";
import type { ClassRoster } from "../../../../types/app";
import { selectPrintStudents } from "./selectPrintStudents";

const classes: ClassRoster[] = [{
    code: "C1", serviceName: "Splash", day: "Mo", time: "09:00", location: "Pool", schedule: "Weekly", instructor: "Coach",
    students: [{ name: "Private", phone: "555-0100", age: "6", instructor: "Coach", level: "Splash", waitlist: false }],
}];
const input = { authorized: true, locked: false, day: "Mo", teamId: "team-a", sessionId: "session-a", teamRoster: { teamId: "team-a", sessionId: "session-a", classes }, sessionRoster: null };

describe("selectPrintStudents", () => {
    it("uses only the current Team's authorized, unlocked roster for the selected day", () => {
        expect(selectPrintStudents(input).map((s) => s.name)).toEqual(["Private"]);
        expect(selectPrintStudents({ ...input, teamId: "team-b" })).toEqual([]);
        expect(selectPrintStudents({ ...input, sessionId: "session-b" })).toEqual([]);
        expect(selectPrintStudents({ ...input, locked: true })).toEqual([]);
        expect(selectPrintStudents({ ...input, authorized: false })).toEqual([]);
        expect(selectPrintStudents({ ...input, day: "Tu" })).toEqual([]);
    });
});
