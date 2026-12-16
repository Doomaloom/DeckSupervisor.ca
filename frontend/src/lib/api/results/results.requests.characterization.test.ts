// Characterization (F5 resource 6): the exact request each result function sends and the messages shown for each failure,
// so the read migration can prove it changed neither. Written before any change to the Results reads.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    fetchResultClasses, fetchResultGrants, fetchResultRegistry, fetchResults, putResultRegistry, reconcileResultIdentity,
    resolveResultConflict, revokeResultGrant, RESULTS_FORBIDDEN, RESULTS_UNAVAILABLE, submitResult, submitResults,
    type ResultOperation, type ResultRegistry,
} from "./results";

afterEach(() => vi.unstubAllGlobals());
const stub = (status = 200, body: unknown = {}) => {
    const fn = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(status === 204 ? null : typeof body === "string" ? body : JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fn);
    return fn;
};
const JSON_HEADERS = { "Content-Type": "application/json" };
const op = (n: number) => ({ operationId: `op-${n}` }) as unknown as ResultOperation;

describe("the request of every result function", () => {
    it("reads send credentials and the JSON content type, and the registry read sends credentials only", async () => {
        const fn = stub(200, { classes: [], grants: [], records: [] });
        await fetchResults("s 1");
        await fetchResults("s 1", "c/1");
        await fetchResultGrants("s 1");
        await fetchResultClasses("s 1");
        await fetchResultRegistry("s 1");
        expect(fn.mock.calls).toEqual([
            ["/api/sessions/s%201/results", { method: "GET", credentials: "include", headers: JSON_HEADERS }],
            ["/api/sessions/s%201/results?classId=c%2F1", { method: "GET", credentials: "include", headers: JSON_HEADERS }],
            ["/api/sessions/s%201/result-grants", { method: "GET", credentials: "include", headers: JSON_HEADERS }],
            ["/api/sessions/s%201/result-classes", { method: "GET", credentials: "include", headers: JSON_HEADERS }],
            ["/api/sessions/s%201/result-identities", { credentials: "include" }],
        ]);
    });

    it("writes send the method, credentials, JSON headers and the exact body", async () => {
        const fn = stub(200, {});
        const registry = { schemaVersion: 1, sessionId: "s", datasetId: "d", courses: [] } as ResultRegistry;
        await putResultRegistry(registry);
        await reconcileResultIdentity("s", { courseId: "c", swimmerId: "w", enrollmentId: "e", matchKey: "k" });
        await submitResult("s", op(1));
        await resolveResultConflict("s", "x/1", "incoming", 4);
        await revokeResultGrant("s", "g/1");
        expect(fn.mock.calls).toEqual([
            ["/api/sessions/s/result-identities", { method: "PUT", credentials: "include", headers: JSON_HEADERS, body: JSON.stringify(registry) }],
            ["/api/sessions/s/result-identities/reconcile", { method: "POST", credentials: "include", headers: JSON_HEADERS, body: JSON.stringify({ courseId: "c", swimmerId: "w", enrollmentId: "e", matchKey: "k" }) }],
            ["/api/sessions/s/results", { method: "POST", credentials: "include", headers: JSON_HEADERS, body: JSON.stringify({ schemaVersion: 1, operations: [op(1)] }) }],
            ["/api/sessions/s/results/conflicts/x%2F1/resolve", { method: "POST", credentials: "include", headers: JSON_HEADERS, body: JSON.stringify({ choice: "incoming", expectedRevision: 4 }) }],
            ["/api/sessions/s/result-grants/g%2F1", { method: "DELETE", credentials: "include", headers: JSON_HEADERS }],
        ]);
    });

    it("splits a batch at 200 operations, sends the chunks in order one after the other and joins the receipts in order", async () => {
        let open = 0, most = 0;
        const bodies: { operations: ResultOperation[] }[] = [];
        vi.stubGlobal("fetch", vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
            open++; most = Math.max(most, open);
            const body = JSON.parse(String(init?.body)) as { operations: ResultOperation[] };
            bodies.push(body);
            await Promise.resolve();
            open--;
            return new Response(JSON.stringify({ receipts: body.operations.map((o) => ({ operationId: o.operationId, status: "accepted", revision: 1 })) }), { status: 200 });
        }));
        const operations = Array.from({ length: 450 }, (_, i) => op(i));
        const out = await submitResults("s", operations);
        expect(bodies.map((b) => b.operations.length)).toEqual([200, 200, 50]);
        expect(most).toBe(1);
        expect(out.receipts.map((r) => r.operationId)).toEqual(operations.map((o) => o.operationId));
        expect(bodies.every((b) => Object.keys(b).sort().join() === "operations,schemaVersion")).toBe(true);
    });

    it("exactly 200 operations is one request and none is no request", async () => {
        const fn = stub(200, { receipts: [] });
        await submitResults("s", Array.from({ length: 200 }, (_, i) => op(i)));
        expect(fn).toHaveBeenCalledTimes(1);
        await submitResults("s", []);
        expect(fn).toHaveBeenCalledTimes(1);
    });
});

describe("what each failure says", () => {
    it.each([
        [401, "anything", "Your sign-in has expired. Sign in again."],
        [403, "Request not authorized or invalid", RESULTS_FORBIDDEN],
        [409, "Revision changed; reload", "Revision changed; reload"],
        [409, "", "Request failed (409)"],
        [400, " Invalid request ", "Invalid request"],
        [500, "database timeout", "database timeout"],
        [503, "<html>bad gateway</html>", RESULTS_UNAVAILABLE],
        [502, "x".repeat(201), RESULTS_UNAVAILABLE],
        [500, "", RESULTS_UNAVAILABLE],
    ])("%s with %j reads %j on a read and on a write", async (status, text, message) => {
        stub(status, text);
        await expect(fetchResults("s", "c")).rejects.toMatchObject({ status, message, name: "ResultRequestError" });
        await expect(fetchResultRegistry("s")).rejects.toMatchObject({ status, message });
        await expect(submitResult("s", op(1))).rejects.toMatchObject({ status, message });
    });

    it("a network failure is the unavailable text with status 0, and the registry 404 is absent, not an error", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
        await expect(fetchResults("s")).rejects.toMatchObject({ status: 0, message: RESULTS_UNAVAILABLE });
        stub(404, "not registered");
        await expect(fetchResultRegistry("s")).resolves.toBeNull();
        await expect(fetchResults("s")).rejects.toMatchObject({ status: 404, message: "not registered" });
    });

    it("a 204 resolves to undefined", async () => {
        stub(204);
        await expect(revokeResultGrant("s", "g")).resolves.toBeUndefined();
    });
});
