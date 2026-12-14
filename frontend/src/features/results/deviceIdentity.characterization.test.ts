// Characterization tests: pin CURRENT device/browser identity for Results: how the export registry (the "device identity" that
// ties a swimmer to a stable opaque id) is created, stored, reused and recovered, and what is sent to the server.
// exportStorage.characterization.test.ts pins the storage key and write/refusal rules; this file adds creation, package ids,
// recovery from the server when the local value is missing/malformed/blocked, and the wire format of the registration.
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPackage, newRegistry, type ExportCourse } from "../decksupervisor/DeviceExport/services/exportPackage";
import { loadRegistry, saveRegistry } from "../decksupervisor/DeviceExport/services/exportStorage";
import { assertRegisteredRoster, courseSourceId, recoverRegistry, registerResults, studentMatchKey } from "../decksupervisor/DeviceExport/services/resultRegistry";
import { setStorageScope } from "../../lib/storage/storageScope";
import { installLocalStorage } from "../../test/storage";
import type { Student } from "../../types/app";

type Call = { method: string; url: string; body?: any; credentials?: RequestCredentials };
let calls: Call[];
let remote: unknown; // what GET /result-identities answers; null = 404
let remoteStatus: number;
let classMapping: { classes: { id: string; code: string; instructorId: string }[] };

const SESSION = "s1";
const SOURCE = "session:s1:course:004201";
// Reviewed literals: SHA-256 of JSON.stringify([sourceId, name, phone]).
const KEY_PAT = "2a2777de699962319a0fa8f60d10c7bae93f9119e9166f29703313ff59754935"; // ["session:s1:course:004201","Pat Fake","555-0101"]
const KEY_PAT_NO_PHONE = "30ac08b4006a2c263e9a77ecf14b96c0594085175a9f3db5741ced40c2646f5d"; // [... ,"Pat Fake",""]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const student = (name: string, phone: string, extra: Partial<Student> = {}): Student => ({
    id: name, service_name: "Splash 1", code: "004201", day: "Fr", time: "16:00", location: "Fake pool", schedule: "", name, phone,
    instructor: "Fake Teacher", level: "Splash 1", waitlist: false, ...extra,
});
const course = (students: Student[]): ExportCourse => ({
    code: "004201", name: "Splash 1", level: "Splash 1", startTime: "4:00 PM", location: "Fake pool", instructor: "Fake Teacher",
    students, lessonDates: ["2026-09-04", "2026-09-11"],
});
const remoteRegistry = (over: Record<string, unknown> = {}) => ({
    schemaVersion: 1, sessionId: SESSION, datasetId: "remote-dataset",
    courses: [{ sourceId: SOURCE, classId: "class-one", instructorId: "instructor-one", lessonDates: ["2026-09-04"],
        swimmers: [{ sourceId: "remote-source-pat", enrollmentId: "enrollment-pat", matchKey: KEY_PAT }] }],
    ...over,
});
const keyOfLocal = () => `cob:identity-char:rec-tablet-export:${SESSION}`;

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("identity-char");
    calls = [];
    remote = remoteRegistry();
    remoteStatus = 200;
    classMapping = { classes: [{ id: "class-one", code: "004201", instructorId: "instructor-one" }] };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const call: Call = { method: init?.method ?? "GET", url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined, credentials: init?.credentials };
        calls.push(call);
        if (call.url.endsWith("/result-identities") && call.method === "GET") {
            if (remote === null) return new Response("not registered", { status: 404 });
            return new Response(JSON.stringify(remote), { status: remoteStatus });
        }
        if (call.url.endsWith("/result-identities") && call.method === "PUT") return new Response(JSON.stringify(call.body), { status: 200 });
        if (call.url.endsWith("/result-classes")) return new Response(JSON.stringify(classMapping), { status: 200 });
        return new Response("unexpected", { status: 500 });
    }));
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("creation", () => {
    it("a new identity is exactly {schemaVersion, kind, sessionId, datasetId, people: {}} with a random 'decksupervisor:<uuid v4>' dataset id", () => {
        const registry = newRegistry(SESSION);
        expect(Object.keys(registry).sort()).toEqual(["datasetId", "kind", "people", "schemaVersion", "sessionId"]);
        expect(registry).toMatchObject({ schemaVersion: 1, kind: "rec-tablet-export-ids", sessionId: SESSION, people: {} });
        expect(registry.datasetId.startsWith("decksupervisor:")).toBe(true);
        expect(registry.datasetId.slice("decksupervisor:".length)).toMatch(UUID);
    });

    it("every call mints a different dataset id, and creating one stores nothing", () => {
        const setItem = vi.spyOn(window.sessionStorage, "setItem");
        const first = newRegistry(SESSION);
        const second = newRegistry(SESSION);
        expect(first.datasetId).not.toBe(second.datasetId);
        expect(localStorage.length).toBe(0);
        expect(setItem).not.toHaveBeenCalled();
        expect(loadRegistry(SESSION)).toBeNull();
    });

    it("a blank session id is refused with a text error", () => {
        expect(() => newRegistry("   ")).toThrow("Session ID must contain 1–1000 characters.");
    });

    it("the identity holds no personal data of its own: no name, phone, email, instructor or class fields", () => {
        const text = JSON.stringify(newRegistry(SESSION));
        expect(text).not.toMatch(/name|phone|email|contact|instructor|level/i);
    });
});

describe("storage and reuse", () => {
    it("saving puts the JSON in LOCAL storage under cob:<scope>:rec-tablet-export:<session> and loading returns it", () => {
        const registry = newRegistry(SESSION);
        saveRegistry(registry);
        expect(JSON.parse(localStorage.getItem(keyOfLocal())!)).toEqual(registry);
        expect(loadRegistry(SESSION)).toEqual(registry);
    });

    it("building a package mints one random UUID v4 per swimmer, keyed by the SHA-256 of [courseSourceId, name, phone]; the same registry reuses the same ids", async () => {
        const c = course([student("Pat Fake", "555-0101")]);
        const first = await buildPackage(SESSION, "Fake Teacher", [c], newRegistry(SESSION));
        const person = first.registry.people[KEY_PAT];
        expect(Object.keys(first.registry.people)).toEqual([KEY_PAT]);
        expect(person).toMatchObject({ courseId: SOURCE, name: "Pat Fake" });
        expect(person.sourceId).toMatch(UUID);
        expect(first.package.courses[0].swimmers).toEqual([{ sourceId: person.sourceId, name: "Pat Fake", level: "Splash1" }]);
        const second = await buildPackage(SESSION, "Fake Teacher", [c], first.registry);
        expect(second.registry.people[KEY_PAT].sourceId).toBe(person.sourceId);
        const other = await buildPackage(SESSION, "Fake Teacher", [c], newRegistry(SESSION));
        expect(other.registry.people[KEY_PAT].sourceId).not.toBe(person.sourceId);
    });

    it("a changed phone is a different fingerprint; because the name is unchanged it is refused rather than given a new id", async () => {
        const first = await buildPackage(SESSION, "Fake Teacher", [course([student("Pat Fake", "")])], newRegistry(SESSION));
        expect(Object.keys(first.registry.people)).toEqual([KEY_PAT_NO_PHONE]);
        await expect(buildPackage(SESSION, "Fake Teacher", [course([student("Pat Fake", "555-0101")])], first.registry)).rejects.toThrow(
            "Source details changed for Pat Fake in 004201.",
        );
    });

    it("what is persisted locally holds the swimmer's NAME (so recovery can show it) but never the phone number", async () => {
        const built = await buildPackage(SESSION, "Fake Teacher", [course([student("Pat Fake", "555-0101")])], newRegistry(SESSION));
        saveRegistry(built.registry);
        const stored = localStorage.getItem(keyOfLocal())!;
        expect(stored).toContain("Pat Fake");
        expect(stored).not.toContain("555-0101");
    });

    it("waitlisted swimmers get no identity", async () => {
        const built = await buildPackage(SESSION, "Fake Teacher", [course([student("Pat Fake", "555-0101"), student("Wait Fake", "555-0102", { waitlist: true })])], newRegistry(SESSION));
        expect(Object.values(built.registry.people).map((p) => p.name)).toEqual(["Pat Fake"]);
    });
});

describe("recovery when the local identity is missing, malformed or blocked", () => {
    const pat = () => course([student("Pat Fake", "555-0101")]);

    it("missing locally, registered on the server: adopts the server's dataset id and source ids, rebuilds the people it can match by fingerprint, and saves it", async () => {
        const recovered = await recoverRegistry(SESSION, [pat()]);
        expect(recovered.datasetId).toBe("remote-dataset");
        expect(recovered.people).toEqual({ [KEY_PAT]: { sourceId: "remote-source-pat", courseId: SOURCE, name: "Pat Fake" } });
        expect(recovered.dates).toEqual({ "004201": ["2026-09-04"] });
        expect(loadRegistry(SESSION)).toEqual(recovered);
        expect(calls).toEqual([{ method: "GET", url: `/api/sessions/${SESSION}/result-identities`, body: undefined, credentials: "include" }]);
    });

    // characterization: current behaviour, see report
    it("missing locally and NOT registered (404): returns a brand-new identity but does NOT save it, so each call returns a different dataset id", async () => {
        remote = null;
        const first = await recoverRegistry(SESSION, [pat()]);
        const second = await recoverRegistry(SESSION, [pat()]);
        expect(first.people).toEqual({});
        expect(first.datasetId).not.toBe(second.datasetId);
        expect(localStorage.length).toBe(0);
        expect(loadRegistry(SESSION)).toBeNull();
    });

    it("present locally and not registered: returns the local identity untouched", async () => {
        remote = null;
        const local = newRegistry(SESSION);
        saveRegistry(local);
        expect(await recoverRegistry(SESSION, [pat()])).toEqual(local);
    });

    it("present locally with the same dataset: keeps the local people, adds the matches the server knows, and rewrites the dates from the server", async () => {
        const local = { ...newRegistry(SESSION), datasetId: "remote-dataset" };
        local.people = { ["b".repeat(64)]: { sourceId: "kept", courseId: "other-course", name: "Kept Fake" } };
        saveRegistry(local);
        const recovered = await recoverRegistry(SESSION, [pat()]);
        expect(Object.keys(recovered.people).sort()).toEqual(["b".repeat(64), KEY_PAT].sort());
        expect(recovered.people["b".repeat(64)].sourceId).toBe("kept");
        expect(recovered.dates).toEqual({ "004201": ["2026-09-04"] });
    });

    it("present locally with a DIFFERENT dataset than the server's: refuses, saves nothing", async () => {
        const local = newRegistry(SESSION);
        saveRegistry(local);
        await expect(recoverRegistry(SESSION, [pat()])).rejects.toThrow("Saved export IDs differ from the registered session. Restore the original ID backup.");
        expect(loadRegistry(SESSION)).toEqual(local);
    });

    it("a swimmer whose name changed does not match: no identity is recovered for them", async () => {
        const renamed = course([student("Pat Renamed", "555-0101")]);
        const recovered = await recoverRegistry(SESSION, [renamed]);
        expect(recovered.people).toEqual({});
    });

    it("two server swimmers with the same match key are ambiguous: nobody is recovered", async () => {
        remote = remoteRegistry({
            courses: [{ sourceId: SOURCE, classId: "class-one", instructorId: "instructor-one", lessonDates: ["2026-09-04"], swimmers: [
                { sourceId: "one", enrollmentId: "e1", matchKey: KEY_PAT }, { sourceId: "two", enrollmentId: "e2", matchKey: KEY_PAT }] }],
        });
        expect((await recoverRegistry(SESSION, [pat()])).people).toEqual({});
    });

    it("a server swimmer that lists the key among extra matchKeys is matched too", async () => {
        remote = remoteRegistry({
            courses: [{ sourceId: SOURCE, classId: "class-one", instructorId: "instructor-one", lessonDates: ["2026-09-04"], swimmers: [
                { sourceId: "old-key", enrollmentId: "e1", matchKey: "c".repeat(64), matchKeys: [KEY_PAT] }] }],
        });
        expect((await recoverRegistry(SESSION, [pat()])).people[KEY_PAT].sourceId).toBe("old-key");
    });

    it("malformed JSON in storage throws the parser's SyntaxError (not swallowed); nothing is requested for the swimmers and nothing is overwritten", async () => {
        localStorage.setItem(keyOfLocal(), "{not json");
        await expect(recoverRegistry(SESSION, [pat()])).rejects.toBeInstanceOf(SyntaxError);
        expect(localStorage.getItem(keyOfLocal())).toBe("{not json");
    });

    it("a stored value of the wrong shape (another session, wrong kind, missing people) is refused with the backup text", async () => {
        for (const bad of [
            { ...newRegistry("another-session") },
            { ...newRegistry(SESSION), kind: "something-else" },
            { schemaVersion: 1, kind: "rec-tablet-export-ids", sessionId: SESSION, datasetId: "d" },
            { ...newRegistry(SESSION), people: [] },
        ]) {
            localStorage.setItem(keyOfLocal(), JSON.stringify(bad));
            await expect(recoverRegistry(SESSION, [pat()])).rejects.toThrow("Choose an export ID backup for this selected session.");
        }
    });

    it("an invalid fingerprint inside people is refused as 'Invalid export ID backup.'", async () => {
        const bad = { ...newRegistry(SESSION), people: { "not-hex": { sourceId: "a", courseId: "b", name: "Pat Fake" } } };
        localStorage.setItem(keyOfLocal(), JSON.stringify(bad));
        await expect(recoverRegistry(SESSION, [pat()])).rejects.toThrow("Invalid export ID backup.");
    });

    it("blocked storage throws the browser's error; a missing localStorage object throws the explanatory text", async () => {
        const spy = vi.spyOn(localStorage, "getItem").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
        await expect(recoverRegistry(SESSION, [pat()])).rejects.toThrow("blocked");
        spy.mockRestore();
        vi.stubGlobal("localStorage", undefined);
        await expect(recoverRegistry(SESSION, [pat()])).rejects.toThrow("This browser cannot save export IDs. Enable local storage before exporting.");
    });

    it("another account's identity is never read: the key is scoped by the signed-in account", async () => {
        localStorage.setItem(`cob:someone-else:rec-tablet-export:${SESSION}`, JSON.stringify({ ...newRegistry(SESSION), datasetId: "someone-elses" }));
        const recovered = await recoverRegistry(SESSION, [pat()]);
        expect(recovered.datasetId).toBe("remote-dataset");
    });

    it("a refusal (403) while recovering propagates with the permission text; the local identity is left alone", async () => {
        const local = newRegistry(SESSION);
        saveRegistry(local);
        remoteStatus = 403;
        await expect(recoverRegistry(SESSION, [pat()])).rejects.toThrow(
            "You do not have access to results for this session. If you teach in it, results appear after your supervisor exports its classes to a tablet.",
        );
        expect(loadRegistry(SESSION)).toEqual(local);
    });
});

describe("what is sent to the server", () => {
    it("registration PUTs only opaque ids: {schemaVersion, sessionId, datasetId, courses:[{sourceId, classId, instructorId, lessonDates, swimmers:[{sourceId, enrollmentId, matchKey}]}]}", async () => {
        const c = course([student("Pat Fake", "555-0101")]);
        const built = await buildPackage(SESSION, "Fake Teacher", [c], newRegistry(SESSION));
        remote = null;
        await registerResults(SESSION, [c], built.registry);
        const put = calls.find((x) => x.method === "PUT")!;
        expect(put.url).toBe(`/api/sessions/${SESSION}/result-identities`);
        expect(put.credentials).toBe("include");
        expect(Object.keys(put.body).sort()).toEqual(["courses", "datasetId", "schemaVersion", "sessionId"]);
        expect(put.body.datasetId).toBe(built.registry.datasetId);
        expect(Object.keys(put.body.courses[0]).sort()).toEqual(["classId", "instructorId", "lessonDates", "sourceId", "swimmers"]);
        expect(put.body.courses[0]).toMatchObject({ sourceId: SOURCE, classId: "class-one", instructorId: "instructor-one", lessonDates: ["2026-09-04", "2026-09-11"] });
        const swimmer = put.body.courses[0].swimmers[0];
        expect(Object.keys(swimmer).sort()).toEqual(["enrollmentId", "matchKey", "sourceId"]);
        expect(swimmer.sourceId).toBe(built.registry.people[KEY_PAT].sourceId);
        expect(swimmer.enrollmentId).toMatch(UUID);
        expect(swimmer.matchKey).toBe(KEY_PAT);
        const wire = JSON.stringify(put.body);
        for (const personal of ["Pat", "Fake", "555-0101", "Teacher", "Splash"]) expect(wire).not.toContain(personal);
    });

    it("a re-registration keeps the server's enrollment id and match key for a swimmer it already knows", async () => {
        const c = course([student("Pat Fake", "555-0101")]);
        const recovered = await recoverRegistry(SESSION, [c]);
        calls.length = 0;
        await registerResults(SESSION, [c], recovered);
        const swimmer = calls.find((x) => x.method === "PUT")!.body.courses[0].swimmers[0];
        expect(swimmer).toEqual({ sourceId: "remote-source-pat", enrollmentId: "enrollment-pat", matchKey: KEY_PAT });
    });

    it("the match key of a swimmer is the same hash recoverRegistry and studentMatchKey use", async () => {
        expect(await studentMatchKey(SOURCE, { name: " Pat Fake ", phone: " 555-0101 " })).toBe(KEY_PAT);
        expect(courseSourceId(SESSION, "004201")).toBe(SOURCE);
    });

    it("a roster whose swimmer is not registered is refused before sharing, naming the swimmer", async () => {
        await expect(assertRegisteredRoster(SESSION, [course([student("New Fake", "555-0103")])])).rejects.toThrow(
            "Review New Fake in Results: changed details, new students and transfers require explicit reconciliation.",
        );
    });
});
