import { afterEach, describe, expect, it, vi } from "vitest";
import { notesApi, reportsApi } from "./reports";

const note = { session_id: "s1", note_type: "general", body: "Hi" } as const;
const submission = { session_id: "s1", template_id: "t1", expected_version_no: 3, answers: {} };
const edit = { expected_revision: 2, answers: {} };

afterEach(() => vi.unstubAllGlobals());

describe("Session notes and report submissions", () => {
    it.each([
        { call: () => notesApi.create(note), path: "session-notes", method: "POST", body: note },
        { call: () => notesApi.update("n1", { done: true }), path: "session-notes/n1", method: "PATCH", body: { done: true } },
        { call: () => notesApi.remove("n1"), path: "session-notes/n1", method: "DELETE", body: undefined },
        { call: () => reportsApi.submit(submission), path: "report-submissions", method: "POST", body: submission },
        { call: () => reportsApi.updateSubmission("r1", edit), path: "report-submissions/r1", method: "PATCH", body: edit },
        { call: () => reportsApi.removeSubmission("r1", 2), path: "report-submissions/r1?revision=2", method: "DELETE", body: undefined },
    ])("sends $method $path once with the scoped data", async ({ call, path, method, body }) => {
        const fetchMock = vi.fn().mockResolvedValue(Response.json({}));
        vi.stubGlobal("fetch", fetchMock);
        await call();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(`/api/${path}`, {
            credentials: "include", headers: { "Content-Type": "application/json" },
            method, body: JSON.stringify(body),
        });
    });

    it("preserves denied write errors", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Denied", { status: 403 })));
        await expect(notesApi.create(note)).rejects.toMatchObject({ status: 403, message: "Denied" });
    });
});
