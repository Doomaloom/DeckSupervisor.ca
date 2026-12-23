import { afterEach, expect, it, vi } from "vitest";
import { enrolmentsApi } from "../../../lib/serverApi";
import type { ClassRoster } from "../../../types/app";
import { registerRostersInWorkspace } from "./rosterSync";

function fixture(count = 5) {
    const serverClasses = Array.from({ length: count }, (_, i) => ({ code: String(101 + i), id: String(i) }));
    return {
        sessionId: "session", sessionRevision: 4, serverClasses,
        workspace: { isLocked: false, putRoster: vi.fn() },
        rosters: serverClasses.map(({ code }): ClassRoster => ({
            code, serviceName: "Swimmer 1", day: "Sa", time: "09:00-09:30",
            location: "Pool", schedule: "Sa", instructor: "",
            students: Array.from({ length: 8 }, (_, i) => ({
                name: "Session Swimmer " + i, phone: "555-0100", instructor: "", level: "Swimmer 1",
            })),
        })),
    };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([true, false])("checks roster keys during registration and saves only after both pass (assigned=%s)", async instructorOnly => {
    const input = fixture(2);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const register = vi.spyOn(enrolmentsApi, "resolveBatch").mockImplementation(async () => {
        await pending;
        return {
            classes: input.serverClasses.map(({ id }) => ({
                class_id: id, revision: 1, enrolment_ids: Array.from({ length: 8 }, (_, i) => id + "-" + i),
            })),
            revisions: {},
        };
    });
    const prepareRosterKeys = vi.fn(async () => {});
    const saving = registerRostersInWorkspace({
        ...input, instructorOnly, workspace: { ...input.workspace, prepareRosterKeys },
    });
    try {
        await vi.waitFor(() => expect(prepareRosterKeys).toHaveBeenCalledOnce());
        expect(prepareRosterKeys).toHaveBeenCalledWith("session", instructorOnly ? ["0", "1"] : undefined);
        expect(register).toHaveBeenCalledOnce();
        expect(input.workspace.putRoster).not.toHaveBeenCalled();
    } finally {
        finish();
    }
    await saving;
    expect(input.workspace.putRoster).toHaveBeenCalledTimes(instructorOnly ? 2 : 1);
});

it("waits for the server to finish after key denial and never writes the private roster", async () => {
    const input = fixture(1);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    vi.spyOn(enrolmentsApi, "resolveBatch").mockImplementation(async () => {
        await pending;
        return {
            classes: [{ class_id: "0", revision: 1, enrolment_ids: Array.from({ length: 8 }, (_, i) => String(i)) }],
            revisions: {},
        };
    });
    const prepareRosterKeys = vi.fn().mockRejectedValue(new Error("key denied"));
    const saving = registerRostersInWorkspace({ ...input, workspace: { ...input.workspace, prepareRosterKeys } });
    const settled = vi.fn();
    void saving.then(settled, settled);
    try {
        await vi.waitFor(() => expect(prepareRosterKeys).toHaveBeenCalledOnce());
        expect(settled).not.toHaveBeenCalled();
    } finally {
        finish();
    }
    await expect(saving).rejects.toThrow("key denied");
    expect(input.workspace.putRoster).not.toHaveBeenCalled();
});

it.each([1, 20, 80])("uses one roster request and keeps CSV order for %i classes", async count => {
    const input = fixture(count);
    const fetch = vi.fn(async (path: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        expect(init.body).not.toMatch(/Session Swimmer|555-0100/);
        expect(path).toBe("/api/sessions/session/enrolments");
        expect(init.method).toBe("POST");
        expect(body.expected_revision).toBe(4);
        expect(body.classes).toHaveLength(count);
        expect(body.commit.booked_indices).toEqual(input.serverClasses.map(() => [0, 1, 2, 3, 4, 5, 6, 7]));
        expect(body.commit.baselines.map((b: { class_id: string }) => b.class_id)).toEqual(input.serverClasses.map(c => c.id));
        const classes = body.classes.map(({ class_id, match_keys }: { class_id: string; match_keys: string[] }) => {
            expect(match_keys).toHaveLength(8);
            expect(match_keys.every(k => /^[a-f0-9]{64}$/.test(k))).toBe(true);
            return { class_id, revision: Number(class_id), enrolment_ids: match_keys.map((_, i) => class_id + "-" + i) };
        });
        return Response.json({ classes: classes.reverse(), revisions: { "0": "proof" } });
    });
    vi.stubGlobal("fetch", fetch);
    const saved = await registerRostersInWorkspace(input);
    expect(fetch).toHaveBeenCalledOnce();
    expect(saved.students.map(s => s.enrolment_id)).toEqual(
        input.serverClasses.flatMap(({ id }) => Array.from({ length: 8 }, (_, i) => id + "-" + i)));
    expect(input.workspace.putRoster).toHaveBeenCalledExactlyOnceWith("session",
        expect.objectContaining({ printRevisions: { "0": "proof" } }));
});

it.each(["missing", "unresolved", "duplicate", "stale", "unconfirmed", "cancelled"])("stops on a %s registration", async failure => {
    const input = fixture();
    let active = true;
    vi.spyOn(enrolmentsApi, "resolveBatch").mockImplementation(async (_id, inputs) => {
        const classes = inputs.map(({ class_id, match_keys }) => ({
            class_id, revision: 1, enrolment_ids: match_keys.map((_, i): string | null => class_id + "-" + i),
        }));
        if (failure === "missing") classes.pop();
        if (failure === "unresolved") classes[4].enrolment_ids[3] = null;
        if (failure === "duplicate") classes[4].enrolment_ids[3] = classes[4].enrolment_ids[2];
        if (failure === "cancelled") active = false;
        if (failure === "stale") throw Object.assign(new Error("conflict"), { status: 409 });
        return { classes, revisions: failure === "unconfirmed" ? undefined : {} };
    });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(registerRostersInWorkspace({ ...input, shouldContinue: () => active })).rejects.toThrow();
    expect(enrolmentsApi.resolveBatch).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    expect(input.workspace.putRoster).not.toHaveBeenCalled();
});

it("rejects ambiguous bookings before sending any batch", async () => {
    const input = fixture();
    const last = input.rosters[4];
    last.students.push(last.students[0]);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(registerRostersInWorkspace(input)).rejects.toThrow(/identity review/);
    expect(fetch).not.toHaveBeenCalled();
    expect(input.workspace.putRoster).not.toHaveBeenCalled();
});

it("keeps waitlist positions in the match request but confirms only booked swimmers", async () => {
    const input = fixture(1);
    const roster = input.rosters[0];
    const [first, waiting, last] = roster.students;
    roster.students = [first, { ...waiting, waitlist: true }, last];
    const resolve = vi.spyOn(enrolmentsApi, "resolveBatch").mockResolvedValue({
        classes: [{ class_id: "0", revision: 2, enrolment_ids: ["first", null, "last"] }],
        revisions: { "0": "saved" },
    });

    const saved = await registerRostersInWorkspace(input);

    const [, classes, matchOnly, , commit] = resolve.mock.calls[0];
    expect(matchOnly).toBe(false);
    expect(classes[0].match_keys).toHaveLength(3);
    expect(commit?.booked_indices).toEqual([[0, 2]]);
    expect(commit?.baselines[0].class_details).toMatchObject({ registered: 2, waitlist: 1 });
    expect(saved.students.map(student => student.enrolment_id)).toEqual(["first", undefined, "last"]);
    expect(saved.reviewItems).toMatchObject([{ reason: "unmatched", candidateNames: [waiting.name] }]);
});

it("keeps ambiguous instructor matches local without replacing the shared roster", async () => {
    const input = fixture(1);
    const roster = input.rosters[0];
    const student = roster.students[0];
    roster.students = [student, student];
    const resolve = vi.spyOn(enrolmentsApi, "resolveBatch").mockResolvedValue({
        classes: [{ class_id: "0", revision: null, enrolment_ids: [null, null] }],
    });

    const saved = await registerRostersInWorkspace({ ...input, instructorOnly: true });

    const [, , matchOnly, , commit] = resolve.mock.calls[0];
    expect(matchOnly).toBe(true);
    expect(commit).toBeUndefined();
    expect(saved.reviewItems).toMatchObject([{ reason: "duplicate_key", candidateNames: [student.name, student.name] }]);
    expect(input.workspace.putRoster).toHaveBeenCalledExactlyOnceWith("0", expect.objectContaining({
        students: saved.students, reviewItems: saved.reviewItems,
    }));
});

it("primes all instructor keys once and stops before any record write on an account change", async () => {
    const input = fixture(20);
    vi.spyOn(enrolmentsApi, "resolveBatch").mockResolvedValue({
        classes: input.serverClasses.map(({ id }) => ({ class_id: id, revision: null, enrolment_ids: Array(8).fill(null) })),
    });
    let current = true;
    const prepareRosterKeys = vi.fn(async () => { current = false; });
    await expect(registerRostersInWorkspace({
        ...input, instructorOnly: true, shouldContinue: () => current,
        workspace: { ...input.workspace, prepareRosterKeys },
    })).rejects.toThrow(/workspace changed/);
    expect(prepareRosterKeys).toHaveBeenCalledExactlyOnceWith("session", input.serverClasses.map(cls => cls.id));
    expect(input.workspace.putRoster).not.toHaveBeenCalled();
});

it("matches once for instructors and drains bounded key writes on failure", async () => {
    const input = { ...fixture(8), sessionId: "session/a" };
    const fetch = vi.fn(async (_path: string, _init: RequestInit) => Response.json({
        classes: input.serverClasses.map(({ id }) => ({ class_id: id, revision: null, enrolment_ids: Array(8).fill(null) })),
    }));
    vi.stubGlobal("fetch", fetch);
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const put = input.workspace.putRoster.mockImplementation(async (id: string) => {
        if (id === "0") throw new Error("key unavailable");
        await wait;
    });
    const pending = registerRostersInWorkspace({ ...input, instructorOnly: true });
    const settled = vi.fn();
    void pending.then(settled, settled);
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(4));
    expect(settled).not.toHaveBeenCalled();
    release();
    await expect(pending).rejects.toThrow("key unavailable");
    expect(put).toHaveBeenCalledTimes(4);
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/sessions/session%2Fa/enrolments/match",
        expect.objectContaining({ method: "POST", credentials: "include" }));
    // Instructor matching carries only the opaque keys. It cannot commit a new baseline.
    expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({
        classes: input.serverClasses.map(({ id }) => ({
            class_id: id,
            match_keys: Array(8).fill(expect.stringMatching(/^[a-f0-9]{64}$/)),
        })),
    });
});
