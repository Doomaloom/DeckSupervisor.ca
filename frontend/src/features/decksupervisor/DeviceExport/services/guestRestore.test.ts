import { webcrypto } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { installLocalStorage } from "../../../../test/storage";
import { classes, session, students } from "../../../../test/deviceExportFixtures";
import { buildCourses, buildPackage, newRegistry } from "./exportPackage";
import { bindGuestRegistry, clearExportRegistries, loadRegistry, saveRegistry } from "./exportStorage";
import { guestSchedule, validateGuestRestore } from "./guestRestore";

const courses = buildCourses(session, classes, students);
const fresh = { ...session, id: "fresh-csv-id" };
const original = () => buildPackage(session.id, "Alex", courses, newRegistry(session.id));

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    clearExportRegistries();
    setStorageScope("guest");
});

it("keeps the original course, swimmer and dataset IDs when importing a new guest session", async () => {
    const first = await original();
    const incoming = { ...first.registry, guestSchedule: await guestSchedule(session, courses) };
    await validateGuestRestore(incoming, fresh, courses);
    bindGuestRegistry(incoming, fresh.id);
    const saved = loadRegistry(fresh.id)!;
    const again = await buildPackage(saved.sessionId, "Alex", courses, saved);
    expect(again.package).toEqual(first.package);
    saveRegistry(again.registry);
    expect(() => bindGuestRegistry(incoming, "another")).toThrow("another active session");
    clearExportRegistries();
    expect(loadRegistry(fresh.id)).toBeNull();
});

it("requires matching term, class times and original roster signatures before guest recovery", async () => {
    const { registry } = await original();
    const incoming = { ...registry, guestSchedule: await guestSchedule(session, courses) };
    await expect(validateGuestRestore(incoming, { ...fresh, session_year: 2027 }, courses)).rejects.toThrow("does not match");
    await expect(validateGuestRestore(incoming, fresh, courses.map(c => ({ ...c, startTime: "10:00" })))).rejects.toThrow();
    const strangers = courses.map(c => ({ ...c, students: c.students.map(s => ({ ...s, phone: "other" })) }));
    await expect(validateGuestRestore(incoming, fresh, strangers)).rejects.toThrow();
    await expect(validateGuestRestore({ ...incoming, accountBackup: true }, fresh, courses)).rejects.toThrow();
    expect(loadRegistry(fresh.id)).toBeNull();
});

it("requires every old signature and in-range reviewed dates for legacy files without a schedule", async () => {
    const { registry } = await original();
    await validateGuestRestore(registry, fresh, courses);
    await expect(validateGuestRestore(registry, { ...fresh, start_date: "2027-01-01" }, courses)).rejects.toThrow();
    await expect(validateGuestRestore(registry, fresh, courses.map(c => ({ ...c, students: c.students.slice(1) })))).rejects.toThrow();
    saveRegistry(newRegistry(fresh.id));
    expect(() => bindGuestRegistry(registry, fresh.id)).toThrow("already has IDs");
});
