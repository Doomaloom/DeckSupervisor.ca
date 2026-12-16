import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sweepOnIdentityChange } from "../../identityCleanup";
import type { RootState } from "../../types";
import { resetSharedReads, sharedInFlightCount } from "../accounts/accountLoader";
import { analyzeCsvForScope, isSupersededCsvOperation } from "./csvAnalysis";
import {
    customRosterReadKey,
    invalidateCustomRosters,
    isSupersededCustomRosterRead,
    loadCustomRosters,
    selectCustomRosterGate,
} from "./customRosters";
import {
    deviceLessonPlansKey,
    isSupersededDeviceExport,
    loadDeviceLessonPlans,
    selectDeviceExportGate,
} from "../devices/deviceExport";
import type { CustomRoster, Student } from "../../../types/app";

const USER_A = "00000000-0000-4000-8000-00000000aaa1";
const USER_B = "00000000-0000-4000-8000-00000000bbb1";
const SESS_1 = "00000000-0000-4000-8000-000000000011";
const SESS_2 = "00000000-0000-4000-8000-000000000022";

const students: Student[] = [
    {
        id: "st-1",
        name: "Pat Fake",
        service_name: "Splash 1",
        code: "1001",
        day: "Th",
        time: "09:00",
        location: "Pool",
        schedule: "",
        phone: "555-0100",
        instructor: "Alex",
        level: "Splash 1",
        waitlist: false,
    },
];

const roster: CustomRoster = {
    id: "cr-1",
    serviceName: "Splash 1",
    instructor: "Alex",
    sourceCodes: ["1001"],
    studentIds: ["st-1"],
    createdAt: "2026-10-01T00:00:00Z",
};

const gate = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
};

const fetchMock = vi.fn();

beforeEach(() => {
    resetSharedReads();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("state/api/csvAnalysis", () => {
    it("sends exact POST /api/analyzeCSV without signal when omitted, and passes signal when given", async () => {
        fetchMock.mockImplementation(async () =>
            new Response(
                JSON.stringify({ success: true, rosters: [], totalStudents: 0, extracted: null, candidates: [], rostersByCandidateKey: {} }),
                { status: 200 },
            )
        );
        const file = new File(["csv"], "r.csv", { type: "text/csv" });
        await analyzeCsvForScope({ generation: 1, userId: USER_A }, file);
        const initNoSig = fetchMock.mock.calls[0][1] as RequestInit;
        expect("signal" in initNoSig).toBe(false);
        expect(initNoSig.headers).toBeUndefined();

        const controller = new AbortController();
        await analyzeCsvForScope({ generation: 1, userId: USER_A }, file, undefined, controller.signal);
        const initWithSig = fetchMock.mock.calls[1][1] as RequestInit;
        expect(initWithSig.signal).toBe(controller.signal);
    });

    it("rejects both resolved data and server error text with SupersededCsvOperationError after identity sweep", async () => {
        const g1 = gate<Response>();
        const g2 = gate<Response>();
        fetchMock.mockReturnValueOnce(g1.promise).mockReturnValueOnce(g2.promise);

        const p1 = analyzeCsvForScope({ generation: 1, userId: USER_A }, new File(["a"], "a.csv"));
        const p2 = analyzeCsvForScope({ generation: 1, userId: USER_A }, new File(["b"], "b.csv"));
        sweepOnIdentityChange();

        g1.resolve(new Response(JSON.stringify({ success: true, rosters: [], totalStudents: 0, extracted: null, candidates: [], rostersByCandidateKey: {} }), { status: 200 }));
        g2.resolve(new Response("secret error text", { status: 500 }));

        await expect(p1).rejects.toSatisfy(isSupersededCsvOperation);
        await expect(p2).rejects.toSatisfy(isSupersededCsvOperation);
    });
});

describe("state/api/customRosters", () => {
    it("deduplicates concurrent identical reads, clones answers per caller, and keeps nothing after settle", async () => {
        const g = gate<Response>();
        fetchMock.mockReturnValueOnce(g.promise);
        const scope = { generation: 1, userId: USER_A };
        const a = loadCustomRosters(scope, "Th", SESS_1, students);
        const b = loadCustomRosters(scope, "Th", SESS_1, students);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(sharedInFlightCount()).toBe(1);

        g.resolve(new Response(JSON.stringify({ rosters: [roster] }), { status: 200 }));
        const [resA, resB] = await Promise.all([a, b]);
        expect(resA).toEqual([roster]);
        expect(resB).toEqual([roster]);
        expect(resA).not.toBe(resB);
        resA[0].serviceName = "Mutated";
        expect(resB[0].serviceName).toBe("Splash 1");
        expect(sharedInFlightCount()).toBe(0);

        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ rosters: [] }), { status: 200 }));
        await loadCustomRosters(scope, "Th", SESS_1, students);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("separates keys by generation, userId (case-insensitive), day, sessionId (case-insensitive), students, and writeEpoch", () => {
        const base = customRosterReadKey({ generation: 1, userId: USER_A }, "Th", SESS_1, students);
        expect(customRosterReadKey({ generation: 1, userId: USER_A.toUpperCase() }, "Th", SESS_1.toUpperCase(), students)).toBe(base);
        expect(customRosterReadKey({ generation: 2, userId: USER_A }, "Th", SESS_1, students)).not.toBe(base);
        expect(customRosterReadKey({ generation: 1, userId: USER_B }, "Th", SESS_1, students)).not.toBe(base);
        expect(customRosterReadKey({ generation: 1, userId: USER_A }, "Fr", SESS_1, students)).not.toBe(base);
        expect(customRosterReadKey({ generation: 1, userId: USER_A }, "Th", SESS_2, students)).not.toBe(base);
        expect(customRosterReadKey({ generation: 1, userId: USER_A }, "Th", SESS_1, [])).not.toBe(base);
    });

    it("invalidateCustomRosters ends joining for prior in-flight reads, and identity sweep drops late answers/errors", async () => {
        const g1 = gate<Response>();
        const g2 = gate<Response>();
        fetchMock.mockReturnValueOnce(g1.promise).mockReturnValueOnce(g2.promise);

        const scope = { generation: 1, userId: USER_A };
        const stale = loadCustomRosters(scope, "Th", SESS_1, students);
        invalidateCustomRosters(USER_A);
        const fresh = loadCustomRosters(scope, "Th", SESS_1, students);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        g1.resolve(new Response(JSON.stringify({ rosters: [] }), { status: 200 }));
        g2.resolve(new Response(JSON.stringify({ rosters: [roster] }), { status: 200 }));
        await expect(stale).resolves.toEqual([]);
        await expect(fresh).resolves.toEqual([roster]);

        const g3 = gate<Response>();
        fetchMock.mockReturnValueOnce(g3.promise);
        const sweptErr = loadCustomRosters(scope, "Th", SESS_1, students);
        sweepOnIdentityChange();
        g3.resolve(new Response("leak", { status: 500 }));
        await expect(sweptErr).rejects.toSatisfy(isSupersededCustomRosterRead);

        const g4 = gate<Response>();
        fetchMock.mockReturnValueOnce(g4.promise);
        const sweptOk = loadCustomRosters(scope, "Th", SESS_1, students);
        sweepOnIdentityChange();
        g4.resolve(new Response(JSON.stringify({ rosters: [roster] }), { status: 200 }));
        await expect(sweptOk).rejects.toSatisfy(isSupersededCustomRosterRead);
    });

    it("selectCustomRosterGate requires identity resolved, selection loaded, authenticated, and reads selectSessionSelection", () => {
        const stateWith = (overrides: {
            authStatus?: "unresolved" | "guest" | "authenticated";
            generation?: number;
            selectionStatus?: "unloaded" | "loaded";
            sessionId?: string;
            unrepresentable?: boolean;
        }): RootState => ({
            auth: {
                status: overrides.authStatus ?? "unresolved",
                generation: overrides.generation ?? 0,
                capabilities: { instructor: false, supervisor: false },
            },
            selection: {
                status: overrides.selectionStatus ?? "unloaded",
                sessionId: overrides.sessionId ?? "",
                teamId: "",
                termKey: "",
                day: "",
                unrepresentable: {
                    session: overrides.unrepresentable ?? false,
                    team: false,
                    term: false,
                    day: false,
                },
                revisions: { scope: 0, session: 0, team: 0, term: 0 },
            },
            dirty: { instructorDraft: false },
            api: {} as RootState["api"],
        });

        expect(selectCustomRosterGate(stateWith({})).ready).toBe(false);
        expect(selectCustomRosterGate(stateWith({ selectionStatus: "loaded", sessionId: SESS_1 })).ready).toBe(false);
        expect(selectCustomRosterGate(stateWith({ authStatus: "guest", selectionStatus: "loaded", sessionId: SESS_1 }))).toEqual({
            ready: true,
            authenticated: false,
            generation: 0,
            session: { kind: "selected", id: SESS_1 },
        });
        expect(selectCustomRosterGate(stateWith({ authStatus: "authenticated", generation: 1, selectionStatus: "unloaded" }))).toEqual({
            ready: false,
            authenticated: false,
            generation: 1,
            session: { kind: "none" },
        });
        expect(selectCustomRosterGate(stateWith({ authStatus: "authenticated", generation: 1, selectionStatus: "loaded", unrepresentable: true }))).toEqual({
            ready: true,
            authenticated: true,
            generation: 1,
            session: { kind: "unrepresentable" },
        });
    });
});

describe("state/api/deviceExport", () => {
    it("deduplicates concurrent device-lesson-plans reads, scopes keys, and drops superseded answers", async () => {
        const key1 = deviceLessonPlansKey({ generation: 1, userId: USER_A }, SESS_1);
        expect(deviceLessonPlansKey({ generation: 1, userId: USER_A.toUpperCase() }, SESS_1.toUpperCase())).toBe(key1);
        expect(deviceLessonPlansKey({ generation: 2, userId: USER_A }, SESS_1)).not.toBe(key1);
        expect(deviceLessonPlansKey({ generation: 1, userId: USER_A }, SESS_2)).not.toBe(key1);

        const g1 = gate<Response>();
        fetchMock.mockReturnValueOnce(g1.promise);
        const scope = { generation: 1, userId: USER_A };
        const p1 = loadDeviceLessonPlans(scope, SESS_1);
        const p2 = loadDeviceLessonPlans(scope, SESS_1);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        g1.resolve(new Response(JSON.stringify({ plans: [{ code: "100", instructor: "Alex", rows: [] }] }), { status: 200 }));
        const [a, b] = await Promise.all([p1, p2]);
        expect(a).toEqual(b);
        expect(a).not.toBe(b);

        const g2 = gate<Response>();
        fetchMock.mockReturnValueOnce(g2.promise);
        const sweptErr = loadDeviceLessonPlans(scope, SESS_1);
        sweepOnIdentityChange();
        g2.resolve(new Response("secret fail", { status: 500 }));
        await expect(sweptErr).rejects.toSatisfy(isSupersededDeviceExport);

        const g3 = gate<Response>();
        fetchMock.mockReturnValueOnce(g3.promise);
        const sweptOk = loadDeviceLessonPlans(scope, SESS_1);
        sweepOnIdentityChange();
        g3.resolve(new Response(JSON.stringify({ plans: [] }), { status: 200 }));
        await expect(sweptOk).rejects.toSatisfy(isSupersededDeviceExport);
    });

    it("selectDeviceExportGate mirrors identity and selection readiness", () => {
        const base: RootState = {
            auth: { status: "unresolved", generation: 0, capabilities: { instructor: false, supervisor: false } },
            selection: {
                status: "unloaded",
                sessionId: "",
                teamId: "",
                termKey: "",
                day: "",
                unrepresentable: { session: false, team: false, term: false, day: false },
                revisions: { scope: 0, session: 0, team: 0, term: 0 },
            },
            dirty: { instructorDraft: false },
            api: {} as RootState["api"],
        };
        expect(selectDeviceExportGate(base).ready).toBe(false);
        expect(
            selectDeviceExportGate({
                ...base,
                auth: { ...base.auth, status: "authenticated" },
                selection: { ...base.selection, status: "loaded", sessionId: SESS_1 },
            }),
        ).toEqual({
            ready: true,
            authenticated: true,
            generation: 0,
            session: { kind: "selected", id: SESS_1 },
        });
    });
});
