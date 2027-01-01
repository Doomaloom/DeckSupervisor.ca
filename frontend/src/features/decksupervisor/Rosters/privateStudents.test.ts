import { afterEach, expect, it, vi } from "vitest";
import { enrolmentsApi } from "../../../lib/serverApi";
import { makeFamilyMember, retainFamilyMembers } from "../../../shared/rosters/privateStudents";
import { rosterToStudents } from "../../../shared/rosters/rosterProcessing";
import { commitCsvImport } from "./rosterSync";

const roster = {
    code: "101", serviceName: "Private Lesson", day: "Sa", time: "09:00-09:30",
    location: "Pool", schedule: "Sa", instructor: "Sky",
    students: [{ name: "Jan King", phone: "", instructor: "", level: "Splash 1" }],
};
const [booking] = rosterToStudents([roster]);
const original = { ...booking, class_id: "class", enrolment_id: "original" };
const member = { ...makeFamilyMember(original, "Pat King", "Splash 2A", "sibling"), enrolment_id: "sibling" };

afterEach(() => vi.restoreAllMocks());

it.each(["original", "replacement"])("refreshes a private CSV with the %s booking", async enrolment => {
    const resolve = vi.spyOn(enrolmentsApi, "resolveBatch").mockResolvedValue({
        classes: [{ class_id: "class", revision: 2, enrolment_ids: [enrolment] }], revisions: { class: "proof" },
    });
    const workspace = {
        listRosterHandles: async () => [{ workId: "session" }],
        loadRoster: async () => ({ sessionId: "session", updatedAt: 1, students: [original, member] }),
        putRoster: vi.fn(),
    };
    const saved = await commitCsvImport({
        sessionId: "session", rosters: [roster], shared: true, check: vi.fn(),
        apply: async () => ({ classes: [{ code: "101", id: "class" }], revision: 2 }),
    } as never, workspace as never);
    expect(resolve.mock.calls[0][1][0].match_keys).toHaveLength(1);
    expect(resolve.mock.calls[0][4]?.booked_indices).toEqual([[0]]);
    expect(saved.students.map(s => s.id)).toEqual(enrolment === "original" ? ["original", "sibling"] : ["replacement"]);
    expect(workspace.putRoster).toHaveBeenCalledWith("session", expect.objectContaining({ students: saved.students }));
});

it("drops additions for a cancellation, waitlist, class change or new official booking", () => {
    for (const rows of [[], [{ ...original, waitlist: true }], [{ ...original, service_name: "Group" }],
        [{ ...original, class_id: "different" }], [original, { ...original, name: member.name, id: "new" }]]) {
        expect(retainFamilyMembers(rows, [member])).toEqual(rows);
    }
});

it.each([true, false])("retires a duplicate manual ID only on a shared CSV save (shared=%s)", async shared => {
    vi.spyOn(enrolmentsApi, "resolveBatch").mockResolvedValue({
        classes: [{ class_id: "class", revision: shared ? 8 : null, enrolment_ids: ["original", "official"] }],
        revisions: { class: "proof" },
    });
    const change = vi.spyOn(enrolmentsApi, "changeFamilyMember").mockResolvedValue({ revision: 10, level: null });
    const workspace = {
        listRosterHandles: async () => [{ workId: "session" }],
        loadRoster: async () => ({ sessionId: "session", updatedAt: 1, students: [original, member] }),
        putRoster: vi.fn(),
    };
    const saved = await commitCsvImport({
        sessionId: "session", shared, check: vi.fn(),
        rosters: [{ ...roster, students: [...roster.students, { ...roster.students[0], name: "Pat King" }] }],
        apply: async () => ({ classes: [{ code: "101", id: "class" }], revision: 2 }),
    } as never, workspace as never);
    expect(saved.students.map(s => s.id)).toEqual(["original", "official"]);
    if (shared) {
        expect(change).toHaveBeenCalledExactlyOnceWith("class", 9, {
            bookingId: "original", enrolmentId: "sibling", add: false,
        });
    } else expect(change).not.toHaveBeenCalled();
});

it("retains guest additions for the same booking with the current instructor", () => {
    const guest = makeFamilyMember(booking, "Pat King", "Splash 2A", "guest");
    expect(retainFamilyMembers([{ ...booking, instructor: "Sam" }], [guest])[1]).toMatchObject({
        instructor: "Sam", level: "Splash 2A", manual: true, id: "guest",
    });
});
