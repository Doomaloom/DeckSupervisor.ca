import { afterEach, describe, expect, it, vi } from "vitest";
import { sweepOnIdentityChange } from "../../identityCleanup";
import { assignmentKey, currentResultsIdentityEpoch, ResultsReadGuard, snapshotWithout, withoutClasses } from "./resultsReads";

afterEach(() => vi.restoreAllMocks());
const guard = (supervisor = true, assigned?: string[], sessionId = "s1") => new ResultsReadGuard({ supervisor, sessionId }, assigned);
const known = { datasetId: "d1", classIds: ["a", "b"] };

describe("full loads", () => {
    it("the later load of a session wins: an older one that finishes last is refused, in either order", () => {
        const g = guard();
        const first = g.begin(), second = g.begin();
        expect(g.isLatest(first)).toBe(false);
        expect(g.isLatest(second)).toBe(true);
        expect(g.claim(second)).toBe(true);
        expect(g.live(first)).toBe(false);
        expect(g.claim(first)).toBe(false);
        const h = guard();
        const a = h.begin(), b = h.begin();
        expect(h.claim(a)).toBe(true);
        expect(h.claim(b)).toBe(true);
    });

    it("a real identity change refuses every load begun before it, even one already claimed elsewhere", () => {
        const g = guard();
        const before = g.begin();
        const epoch = currentResultsIdentityEpoch();
        sweepOnIdentityChange();
        expect(currentResultsIdentityEpoch()).toBe(epoch + 1);
        expect(g.live(before)).toBe(false);
        expect(g.claim(before)).toBe(false);
        expect(g.claim(g.begin())).toBe(true);
    });

    it("a load belongs to the role it began in", () => {
        const g = guard(true);
        const t = g.begin();
        g.configure({ supervisor: false, sessionId: "s1" }, ["a"]);
        expect(g.live(t)).toBe(false);
        expect(g.claim(t)).toBe(false);
        g.configure({ supervisor: true, sessionId: "s1" }, undefined);
        expect(g.claim(t)).toBe(true);
    });

    it("lists the classes that were assigned when the load began and are not any more", () => {
        const g = guard(false, ["a", "b", "c"]);
        const t = g.begin();
        g.configure({ supervisor: false, sessionId: "s1" }, ["b"]);
        expect([...g.revoked(t)].sort()).toEqual(["a", "c"]);
        expect(g.admits("b")).toBe(true);
        expect(g.admits("a")).toBe(false);
        expect(guard(true).revoked(guard(true).begin()).size).toBe(0);
        // a view that gains classes revokes nothing
        const h = guard(false, ["a"]);
        const u = h.begin();
        h.configure({ supervisor: false, sessionId: "s1" }, ["a", "z"]);
        expect(h.revoked(u).size).toBe(0);
    });
});

describe("single-class re-reads", () => {
    it("are admitted for the same dataset, a listed class and an assigned class", () => {
        const g = guard(false, ["a"]);
        expect(g.admitsClassRead(g.beginClass("a", "d1"), known)).toBe(true);
    });

    it.each([
        ["another dataset", (g: ResultsReadGuard) => g.beginClass("a", "d0"), known],
        ["no registry any more", (g: ResultsReadGuard) => g.beginClass("a", "d1"), null],
        ["a class the registry no longer lists", (g: ResultsReadGuard) => g.beginClass("a", "d1"), { datasetId: "d1", classIds: ["b"] }],
    ])("are refused after %s", (_label, begin, current) => {
        const g = guard(false, ["a", "b"]);
        expect(g.admitsClassRead(begin(g), current)).toBe(false);
    });

    it("are refused after a revocation, a role change, a session change and an identity change", () => {
        const g = guard(false, ["a", "b"]);
        const t = g.beginClass("a", "d1");
        g.configure({ supervisor: false, sessionId: "s1" }, ["b"]);
        expect(g.admitsClassRead(t, known)).toBe(false);
        g.configure({ supervisor: false, sessionId: "s1" }, ["a"]);
        expect(g.admitsClassRead(t, known)).toBe(true);
        g.configure({ supervisor: true, sessionId: "s1" }, ["a"]);
        expect(g.admitsClassRead(t, known)).toBe(false);
        g.configure({ supervisor: false, sessionId: "s2" }, ["a"]);
        expect(g.admitsClassRead(t, known)).toBe(false);
        g.configure({ supervisor: false, sessionId: "s1" }, ["a"]);
        sweepOnIdentityChange();
        expect(g.admitsClassRead(t, known)).toBe(false);
    });
});

describe("helpers", () => {
    it("remove only revoked slices and return the same object when nothing changes", () => {
        const snap = {
            schemaVersion: 1 as const,
            records: [{ classId: "a" }, { classId: "b" }], conflicts: [{ operation: { classId: "a" } }], history: [{ record: { classId: "b" } }],
        };
        expect(snapshotWithout(snap, new Set())).toBe(snap);
        expect(snapshotWithout(snap, new Set(["z"]))).toBe(snap);
        expect(snapshotWithout(snap, new Set(["a"]))).toEqual({ schemaVersion: 1, records: [{ classId: "b" }], conflicts: [], history: [{ record: { classId: "b" } }] });
        const courses = [{ classId: "a" }, { classId: "b" }];
        expect(withoutClasses(courses, new Set(["z"]))).toBe(courses);
        expect(withoutClasses(courses, new Set(["a"]))).toEqual([{ classId: "b" }]);
    });

    it("an assignment key is the same for the same set in any order and differs for another set", () => {
        expect(assignmentKey(["b", "a", "a"])).toBe(assignmentKey(["a", "b"]));
        expect(assignmentKey(["a"])).not.toBe(assignmentKey(["a", "b"]));
        expect(assignmentKey(undefined)).toBeNull();
        expect(assignmentKey([])).not.toBeNull();
    });

    it("the guard makes no request, keeps no record and writes no storage", () => {
        const fetchSpy = vi.fn();
        vi.stubGlobal("fetch", fetchSpy);
        const write = vi.spyOn(Storage.prototype, "setItem");
        const g = guard(false, ["a"]);
        g.claim(g.begin());
        g.admitsClassRead(g.beginClass("a", "d"), known);
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
        expect(JSON.stringify(g)).not.toMatch(/record|enrollment|matchKey/);
        vi.unstubAllGlobals();
    });
});
