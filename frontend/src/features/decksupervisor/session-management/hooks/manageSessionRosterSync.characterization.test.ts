import { beforeEach, describe, expect, it } from "vitest";
import { setCsvImportDatasetForSession } from "../../../../lib/storage/csvImportDatasetStorage";
import { getExtractedClassesForSession } from "../../../../lib/storage/extractedClassesStorage";
import {
    getStudentsForDay,
    setCustomRostersForDay,
    setInstructorCoursesForDay,
    setScheduleForDay,
    setStudentsForDay,
} from "../../../../lib/storage/storage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import type { ClassRoster, ExtractedClass, Student } from "../../../../types/app";
import {
    applyAssignedInstructorsToRosters,
    buildAssignedInstructorMap,
    getRemovedCodeDependencyMessage,
    refreshImportedSessionDataForSession,
} from "../utils/manageSessionRosterSync";

beforeEach(() => {
    window.sessionStorage.clear();
    setStorageScope("guest");
});

const roster = (code: string, instructor = ""): ClassRoster => ({
    code,
    serviceName: "Little Splash 1",
    day: "Th",
    time: "09:00-09:30",
    location: "Pool A",
    schedule: "Morning",
    instructor,
    students: [
        { name: "Ann", phone: "1", instructor: "" },
        { name: "Bob", phone: "2", instructor: "Old Coach" },
    ] as ClassRoster["students"],
});

describe("buildAssignedInstructorMap / applyAssignedInstructorsToRosters", () => {
    it("maps trimmed codes to trimmed names and skips blank names and codes", () => {
        setInstructorCoursesForDay("Th", {
            instructors: [
                { name: " Alex ", codes: [" 1001 ", "", "1002"] },
                { name: "  ", codes: ["1003"] },
            ],
        });
        expect(Array.from(buildAssignedInstructorMap("Th").entries())).toEqual([
            ["1001", "Alex"],
            ["1002", "Alex"],
        ]);
        expect(buildAssignedInstructorMap("Fr").size).toBe(0);
    });

    it("assigned instructor wins, else roster instructor, else blank; students follow", () => {
        setInstructorCoursesForDay("Th", {
            instructors: [{ name: "Alex", codes: ["1001"] }],
        });
        const result = applyAssignedInstructorsToRosters("Th", [
            roster("1001", "Kept"),
            roster("1002", "Kept"),
            roster("1003"),
        ]);
        expect(result.map((r) => r.instructor)).toEqual(["Alex", "Kept", ""]);
        expect(result[0].students.map((s) => s.instructor)).toEqual([
            "Alex",
            "Alex",
        ]);
        expect(result[1].students.map((s) => s.instructor)).toEqual([
            "Kept",
            "Kept",
        ]);
        expect(result[2].students.map((s) => s.instructor)).toEqual([
            "",
            "Old Coach",
        ]);
    });
});

describe("getRemovedCodeDependencyMessage", () => {
    it("returns an empty message when nothing is removed or nothing depends on the codes", () => {
        expect(getRemovedCodeDependencyMessage("Th", "s1", false, [])).toBe("");
        expect(getRemovedCodeDependencyMessage("Th", "s1", false, ["1001"]))
            .toBe("");
        expect(getRemovedCodeDependencyMessage("Th", "s1", false, [" ", ""]))
            .toBe("");
    });

    it("checks the schematic first, then instructor assignments, then custom rosters", () => {
        setCustomRostersForDay("Th::s1", [{
            id: "c1",
            serviceName: "X",
            sourceCodes: [" 1001 "],
            studentIds: [],
            createdAt: "2026-01-01",
        }]);
        expect(getRemovedCodeDependencyMessage("Th", "s1", false, ["1001"]))
            .toBe(
                "Cannot remove that raw location because custom rosters depend on classes from it. Remove those custom rosters first.",
            );
        // A guest reads the day-only custom roster key, so the session one is invisible.
        expect(getRemovedCodeDependencyMessage("Th", "s1", true, ["1001"]))
            .toBe("");

        setInstructorCoursesForDay("Th", {
            instructors: [{ name: "Alex", codes: ["1001"] }],
        });
        expect(getRemovedCodeDependencyMessage("Th", "s1", false, ["1001"]))
            .toBe(
                "Cannot remove that raw location because classes from it already have instructor assignments. Clear those assignments first.",
            );

        setScheduleForDay("Th", { instructors: ["A"], codes: ["1009,1001"] });
        expect(getRemovedCodeDependencyMessage("Th", "s1", false, ["1001"]))
            .toBe(
                "Cannot remove that raw location because some of its classes are already placed in the schematic. Clear those assignments first.",
            );
    });
});

describe("refreshImportedSessionDataForSession", () => {
    const target = {
        sessionDay: "Th",
        sessionSeason: "Winter",
        sessionYear: 2026,
        sourceLocations: ["Pool A"],
    };
    const extracted: ExtractedClass = {
        sessionKey: "k",
        dayOfWeek: "Th",
        sessionSeason: "Winter",
        sessionYear: 2026,
        courseCode: "1001",
        serviceName: "Little Splash 1",
        location: "Pool A",
        startTime24: "09:00",
        endTime24: "09:30",
        durationMinutes: 30,
        studentCount: 2,
        waitlistCount: 0,
    };
    const dataset = (withRosters: boolean) => ({
        fileName: "f.csv",
        importedAt: "2026-01-01T00:00:00.000Z",
        candidates: [],
        classesBySession: { k: [extracted] },
        rostersByCandidate: (withRosters ? { k: [roster("1001")] } : {}) as Record<
            string,
            ClassRoster[]
        >,
    });

    it("returns false without a session id, a day, or a stored dataset", () => {
        expect(refreshImportedSessionDataForSession("", target)).toBe(false);
        expect(
            refreshImportedSessionDataForSession("s1", {
                ...target,
                sessionDay: " ",
            }),
        ).toBe(false);
        expect(refreshImportedSessionDataForSession("s1", target)).toBe(false);
    });

    it("stores derived classes but leaves students alone when the dataset has no rosters", () => {
        setStudentsForDay("Th", [{ id: "keep" } as Student], "s1");
        setCsvImportDatasetForSession("s1", dataset(false));
        expect(refreshImportedSessionDataForSession("s1", target)).toBe(true);
        expect(getExtractedClassesForSession("s1")).toEqual([extracted]);
        expect(getStudentsForDay("Th", "s1").map((s) => s.id)).toEqual([
            "keep",
        ]);
    });

    it("rebuilds students with assigned instructors and puts level edits back", () => {
        setInstructorCoursesForDay("Th", {
            instructors: [{ name: "Alex", codes: ["1001"] }],
        });
        setCsvImportDatasetForSession("s1", dataset(true));
        // First build to learn the generated ids, then edit and refresh again.
        refreshImportedSessionDataForSession("s1", target);
        const built = getStudentsForDay("Th", "s1");
        expect(built.map((s) => s.name)).toEqual(["Ann", "Bob"]);
        expect(built.map((s) => s.instructor)).toEqual(["Alex", "Alex"]);
        setStudentsForDay(
            "Th",
            built.map((s, i) =>
                i === 0 ? { ...s, level: "Little Splash 3" } : s
            ),
            "s1",
        );
        expect(refreshImportedSessionDataForSession("s1", target)).toBe(true);
        expect(getStudentsForDay("Th", "s1").map((s) => s.level)).toEqual([
            "Little Splash 3",
            built[1].level,
        ]);
    });

    it("clears the day's students when the dataset has rosters but none match", () => {
        setStudentsForDay("Th", [{ id: "old" } as Student], "s1");
        setCsvImportDatasetForSession("s1", {
            ...dataset(true),
            rostersByCandidate: {
                k: [{ ...roster("9999"), location: "Elsewhere" }],
            },
        });
        expect(refreshImportedSessionDataForSession("s1", target)).toBe(true);
        expect(getStudentsForDay("Th", "s1")).toEqual([]);
    });
});
