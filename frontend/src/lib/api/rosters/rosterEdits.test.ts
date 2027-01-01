import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { installFakeBackend, jsonResponse } from "../../../test/fakeBackend";
import { rosterEditsApi } from "./rosterEdits";
import { customRostersApi } from "./customRosters";

let backend: ReturnType<typeof installFakeBackend>;
beforeEach(() => { backend = installFakeBackend(); });
afterEach(() => vi.unstubAllGlobals());

it("uses the read-only review endpoint separately from the owner's roster editor", async () => {
    backend.route("GET /api/sessions/current/pool%2Ffall?include=review-rosters", () => jsonResponse({ groups: [] }));
    backend.route("GET /api/sessions/pool%2Ffall/custom-rosters", () => jsonResponse({ groups: [] }));
    await expect(customRostersApi.review("pool/fall", new AbortController().signal)).resolves.toEqual({ groups: [] });
    await expect(customRostersApi.list("pool/fall")).resolves.toEqual({ groups: [] });
});

it("edits the class and the enrolled swimmer by ID, including removals", async () => {
    const expected = [
        ["POST", "/api/roster-edits/level", { class_id: "class", level: "Splash 1" }],
        ["POST", "/api/roster-edits/student", { class_id: "class", enrolment_id: "student", level: "Splash 2A" }],
        ["DELETE", "/api/roster-edits/student", { class_id: "class", enrolment_id: "student" }],
        ["DELETE", "/api/roster-edits/class", { class_id: "class" }],
    ] as const;
    for (const [method, path] of expected) {
        backend.route(method + " " + path, () => new Response(null, { status: 204 }));
    }
    await rosterEditsApi.setClassLevel("class", "Splash 1");
    await rosterEditsApi.setStudentLevel("class", "student", "Splash 2A");
    await rosterEditsApi.clearStudent("class", "student");
    await rosterEditsApi.clearClass("class");
    expect(backend.calls).toEqual(expected.map(([method, path, body]) => ({ method, path, body })));
});

it("scopes reads to the selected session and keeps participant details local", async () => {
    backend.route("GET /api/roster-edits?sessionId=pool%2Ffall", () => jsonResponse({ classes: [], enrolments: [] }));
    await expect(rosterEditsApi.list("pool/fall")).resolves.toEqual({ classes: [], enrolments: [] });
    const group = {
        id: "group", session_id: "session", label: "Friday", expected_revision: 2,
        class_ids: ["class"], enrolment_ids: ["student"],
    };
    backend.route("POST /api/custom-rosters", () => jsonResponse({ group }));
    const local = { ...group, students: [{ name: "Example", phone: "private" }] };
    await customRostersApi.save(local);
    expect(backend.calls[1].body).toEqual(group);
    backend.route("DELETE /api/custom-rosters/group?expected_revision=3", () => new Response(null, { status: 204 }));
    await customRostersApi.remove("group", 3);
    expect(backend.calls[2].path).toBe("/api/custom-rosters/group?expected_revision=3");
});
