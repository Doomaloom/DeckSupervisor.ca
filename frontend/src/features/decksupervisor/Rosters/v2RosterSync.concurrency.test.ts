import { afterEach, expect, it, vi } from "vitest";
import { enrolmentsApi, resultRosterApi } from "../../../lib/serverApi";
import { registerRostersInWorkspace } from "./v2RosterSync";

function fixture(count = 5) {
    const serverClasses = Array.from({ length: count }, (_, i) => ({ code: String(101 + i), id: String(i) }));
    return {
        sessionId: "session", sessionRevision: 4, serverClasses,
        workspace: { isLocked: false, putRoster: vi.fn() },
        rosters: serverClasses.map(({ code }) => ({
            code, serviceName: "Swimmer 1", day: "Sa", time: "09:00-09:30",
            location: "Pool", schedule: "Sa", instructor: "",
            students: Array.from({ length: 8 }, (_, i) => ({
                name: "Session Swimmer " + i, phone: "555-0100", instructor: "", level: "Swimmer 1",
            })),
        })),
    };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([1, 20, 80])("uses two roster requests and keeps CSV order for %i classes", async count => {
    const input = fixture(count);
    const fetch = vi.fn(async (path: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        expect(init.body).not.toMatch(/Session Swimmer|555-0100/);
        if (path.endsWith("/enrolments")) {
            expect(body.expected_revision).toBe(4);
            expect(body.classes).toHaveLength(count);
            const classes = body.classes.map(({ class_id, match_keys }: { class_id: string; match_keys: string[] }) => {
                expect(match_keys).toHaveLength(8);
                expect(match_keys.every(k => /^[a-f0-9]{64}$/.test(k))).toBe(true);
                return { class_id, revision: Number(class_id), enrolment_ids: match_keys.map((_, i) => class_id + "-" + i) };
            });
            return Response.json({ classes: classes.reverse() });
        }
        expect(init.method).toBe("PUT");
        expect(body.expected_revision).toBe(4);
        expect(body.baselines).toHaveLength(count);
        expect(body.rosters).toEqual(input.serverClasses.map(({ id }, i) => ({
            class_id: id, expected_revision: i, enrolment_ids: Array.from({ length: 8 }, (_, n) => id + "-" + n),
        })));
        return Response.json({ revisions: { "0": "proof" } });
    });
    vi.stubGlobal("fetch", fetch);
    const saved = await registerRostersInWorkspace(input);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
        "/api/sessions/session/enrolments", "/api/sessions/session/result-rosters",
    ]);
    expect(saved.students.map(s => s.enrolment_id)).toEqual(
        input.serverClasses.flatMap(({ id }) => Array.from({ length: 8 }, (_, i) => id + "-" + i)));
    expect(input.workspace.putRoster).toHaveBeenCalledExactlyOnceWith("session",
        expect.objectContaining({ printRevisions: { "0": "proof" } }));
});

it.each(["missing", "unresolved", "duplicate", "stale", "cancelled"])("stops on a %s registration", async failure => {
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
        return { classes };
    });
    const save = vi.spyOn(resultRosterApi, "saveBatch").mockRejectedValue(new Error("conflict"));
    await expect(registerRostersInWorkspace({ ...input, shouldContinue: () => active })).rejects.toThrow();
    expect(save).toHaveBeenCalledTimes(failure === "stale" ? 1 : 0);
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
    const input = fixture(8);
    const fetch = vi.fn(async () => Response.json({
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
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/sessions/session/enrolments/match", expect.anything());
});
