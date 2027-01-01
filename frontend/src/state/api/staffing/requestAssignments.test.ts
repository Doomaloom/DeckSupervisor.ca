import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestAssignmentsApi } from "../../../lib/serverApi";
import { loadRequestAssignments } from "./requestAssignments";
import { clearSessionLoader, isSupersededRead } from "../sessions/sessionsLoader";

const scope = { generation: 1, userId: "user-a" };
const assignment = {
    program_id: "swim", centre_id: "pool", event_id: "1",
    term: "Fall 2026", instructor_label: "Coach",
};
const row = { ...assignment, id: "a1", updated_at: "2026-03-05T09:30:00.123456+00:00" };
const json = (body: unknown) => Response.json(body);
const fetchMock = vi.fn<typeof fetch>();
const pending: Array<{ resolve: (r: Response) => void; reject: (e: unknown) => void }> = [];

beforeEach(() => {
    pending.length = 0;
    fetchMock.mockReset().mockImplementation(() => new Promise<Response>((resolve, reject) => {
        pending.push({ resolve, reject });
    }));
    vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
    clearSessionLoader();
    vi.unstubAllGlobals();
});

describe("Request assignment reads", () => {
    it("shares identical in-flight reads with private copies and refreshes after completion", async () => {
        const first = loadRequestAssignments(scope);
        const second = loadRequestAssignments({ ...scope, userId: "USER-A" });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        pending[0].resolve(json({ assignments: [row] }));
        const [a, b] = await Promise.all([first, second]);
        a.assignments[0].instructor_label = "Changed";
        expect(b.assignments).toEqual([row]);
        const next = loadRequestAssignments(scope);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        pending[1].resolve(json({ assignments: [] }));
        expect(await next).toEqual({ assignments: [] });
    });

    it("isolates the account, generation and every filter", async () => {
        const reads = [
            loadRequestAssignments(scope),
            loadRequestAssignments({ ...scope, generation: 2 }),
            loadRequestAssignments({ ...scope, userId: "user-b" }),
            loadRequestAssignments(scope, { programId: "swim" }),
            loadRequestAssignments(scope, { centreId: "pool" }),
            loadRequestAssignments(scope, { term: "Fall 2026" }),
            loadRequestAssignments(scope, { includeCentres: true }),
        ];
        expect(fetchMock).toHaveBeenCalledTimes(reads.length);
        pending.forEach(({ resolve }) => resolve(json({ assignments: [] })));
        await Promise.all(reads);
    });

    it("discards late rows and failure details after an account change", async () => {
        const first = loadRequestAssignments(scope).catch(error => error);
        const second = loadRequestAssignments(scope, { includeCentres: true }).catch(error => error);
        clearSessionLoader();
        pending[0].resolve(json({ assignments: [row] }));
        pending[1].reject(new Error("Sensitive outage text"));
        expect(isSupersededRead(await first)).toBe(true);
        expect(isSupersededRead(await second)).toBe(true);
        expect((await second).message).toBe("superseded");
    });

    it.each([
        { name: "create", write: () => requestAssignmentsApi.create(assignment), method: "POST", path: "", body: assignment },
        { name: "batch", write: () => requestAssignmentsApi.createBatch([assignment]), method: "POST", path: "/batch", body: { assignments: [assignment] } },
        { name: "update", write: () => requestAssignmentsApi.update(row.id, { term: "Winter 2027", expected_updated_at: row.updated_at }), method: "PATCH", path: "/a1", body: { term: "Winter 2027", expected_updated_at: row.updated_at } },
        { name: "remove", write: () => requestAssignmentsApi.remove(row.id, row.updated_at), method: "DELETE", path: "/a1", body: { expected_updated_at: row.updated_at } },
    ])("refreshes after a successful $name even when an older read is still pending", async ({ write, method, path, body }) => {
        const before = loadRequestAssignments(scope);
        fetchMock.mockResolvedValueOnce(json({ assignment: row, assignments: [row] }));
        await write();
        expect(fetchMock).toHaveBeenLastCalledWith(`/api/request-assignments${path}`, {
            credentials: "include", headers: { "Content-Type": "application/json" },
            method, body: JSON.stringify(body),
        });
        const after = loadRequestAssignments(scope);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        pending[0].resolve(json({ assignments: [] }));
        pending[1].resolve(json({ assignments: [row] }));
        expect((await before).assignments).toEqual([]);
        expect((await after).assignments).toEqual([row]);
    });

    it("keeps the current read after a failed write or a batch with no accepted rows", async () => {
        const before = loadRequestAssignments(scope);
        fetchMock.mockResolvedValueOnce(new Response("Denied", { status: 403 }));
        await expect(requestAssignmentsApi.create(assignment)).rejects.toThrow("Denied");
        fetchMock.mockResolvedValueOnce(json({ assignments: [null] }));
        await requestAssignmentsApi.createBatch([assignment]);
        const after = loadRequestAssignments(scope);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        pending[0].resolve(json({ assignments: [] }));
        await Promise.all([before, after]);
    });
});
