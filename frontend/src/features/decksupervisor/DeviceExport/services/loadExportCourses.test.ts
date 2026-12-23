import { webcrypto } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { setExtractedClassesForSession } from "../../../../lib/storage/extractedClassesStorage";
import { setLoadedRosterSession } from "../../../../lib/storage/loadedRosterSession";
import { setStudentsForDay, setInstructorsForDay } from "../../../../lib/storage/storage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { classes, session, students } from "../../../../test/deviceExportFixtures";
import { loadExportCourses } from "./loadExportCourses";
beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("fetch", vi.fn());
    window.sessionStorage.clear();
    setStorageScope("guest");
    setExtractedClassesForSession(session.id, classes);
    setStudentsForDay("Fr", students, session.id);
    setLoadedRosterSession("Fr", session.id);
});

it("uses guest instructor assignments from the selected session and makes no network request", async () => {
    setInstructorsForDay("Fr", { codes: ["004201,004202", "004203"], names: ["Lee", "Sam"] });
    const result = await loadExportCourses(session);
    expect(result).toHaveLength(3);
    expect(result[0].instructor).toBe("Lee");
    expect(result[0].students).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
});

it("blocks duplicate instructor assignments", async () => {
    setInstructorsForDay("Fr", { codes: ["004201", "004201"], names: ["Lee", "Sam"] });
    await expect(loadExportCourses(session)).rejects.toThrow("more than one instructor");
});

it("refuses to read account-scoped storage as guest class data", async () => {
    setStorageScope("account");
    await expect(loadExportCourses(session)).rejects.toThrow("guest workspace");
    expect(fetch).not.toHaveBeenCalled();
});

it("does not export other loaded classes on the same day", async () => {
    setStudentsForDay(
        "Fr",
        [
            ...students,
            {
                ...students[0],
                code: "other-session-class",
                name: "Excluded",
            },
        ],
        session.id,
    );
    const result = await loadExportCourses(session);
    expect(result.flatMap((course) => course.students).some((student) => student.name === "Excluded")).toBe(
        false,
    );
});

it("never exports another same-weekday session's roster (triage W10)", async () => {
    setStudentsForDay("Fr", [], session.id);
    setStudentsForDay("Fr", students, "another-session");
    setLoadedRosterSession("Fr", "another-session");
    await expect(loadExportCourses(session)).rejects.toThrow("another session");
});

it("still exports this session after another same-weekday session uploads", async () => {
    const exportedNames = async () =>
        (await loadExportCourses(session))
            .flatMap((course) => course.students)
            .map((student) => student.name);
    const before = await exportedNames();
    setStudentsForDay("Fr", [{ ...students[0], name: "Other pool" }], "another-session");
    setLoadedRosterSession("Fr", "another-session");
    setInstructorsForDay("Fr", { codes: ["004201"], names: ["Another pool"] });
    expect((await loadExportCourses(session))[0].instructor).toBe("Alex");
    expect(await exportedNames()).toEqual(before);
    expect(before).not.toContain("Other pool");
});
