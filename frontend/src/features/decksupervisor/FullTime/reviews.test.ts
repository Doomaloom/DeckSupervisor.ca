import { expect, it } from "vitest";
import type { ManagedSession } from "../../../lib/api/sessions/managedReviews";
import { reviewSession, reviewSessions } from "./reviews";

const session: ManagedSession = {
    id: "session", season: "Fall", year: 2026, centre_id: "east", centre_name: "East",
    supervisor: "Leo", responsible: false, weekday: 7, start_date: "2026-09-13", end_date: "2026-12-06",
    start_time: "12:00:00", end_time: "13:00:00", assignments: null,
    instructors: [{ id: "m", account_id: null, display_name: "Mina", position: 1 }],
    classes: [{ id: "A", code: "42", level: "Splash 2", start_time: "12:00", end_time: "12:30",
        session_instructor_id: "m", levels: { "Splash 2": 2, "Splash 3": 3 } }],
};
it("distinguishes a known zero, missing data and a current total", () => {
    const row = reviewSession({ ...session, classes: [session.classes[0],
        { ...session.classes[0], id: "B", levels: {} }, { ...session.classes[0], id: "C", levels: null }] });
    expect(row).toMatchObject({ day: "Sunday", period: "PM", time: "12:00 PM-1:00 PM", term: "Fall 2026" });
    expect(row.classes.map(c => c.count)).toEqual([5, 0, null]);
    expect(row.classes[0].teacher).toBe("Mina");
});
it("does not credit a provisional slot for unassigned, duplicate or retired placements", () => {
    const placement = { instructorId: "m", classIds: ["A"], lane: 0, order: 0 };
    for (const assignments of [[], [placement, placement], [{ ...placement, instructorId: "former" }]]) {
        expect(reviewSession({ ...session, assignments }).classes[0].instructorId).toBeNull();
    }
    expect(reviewSession({ ...session, assignments: [placement] }).classes[0].instructorId).toBe("m");
});
it("checks duplicate codes across overlapping sessions before filters hide a match", () => {
    const other = { ...session, id: "second", classes: [{ ...session.classes[0], code: "0042" }] };
    const rows = reviewSessions([session, other, { ...other, id: "third", centre_name: "West" }]);
    expect(rows.map(row => row.classes[0].csvAmbiguous)).toEqual([true, true, undefined]);
});
