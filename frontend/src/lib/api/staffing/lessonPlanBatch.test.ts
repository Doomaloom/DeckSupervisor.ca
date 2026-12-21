import { afterEach, expect, it, vi } from "vitest";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { setStorageScope } from "../../storage/storageScope";
import { fetchInstructorSessions } from "./instructor";
import { fetchFreshLessonPlans } from "./lessonPlanBatch";

const session = "00000000-0000-4000-8000-000000000001";
const endpoint = `POST /api/instructor/sessions/${session}/plans/read`;
const week = "2040-01-07";
const plan = { session_id: session, class_id: "A", week, revision: 2, rows: [] };
const roster = { class_id: "A", revision: 1, enrolmentIds: ["opaque"] };
const classes = [{ class_id: "A", weeks: [week] }, { class_id: "B", weeks: [week] }];
const empty = { plans: [], rosters: [] };
afterEach(() => { vi.unstubAllGlobals(); setStorageScope("guest"); });

it("keeps the list small for Home and requests classes for the selected schedule", async () => {
    const backend = installFakeBackend();
    backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: [] }));
    backend.route(`GET /api/instructor/sessions?classesFor=${session}`, () => jsonResponse({ sessions: [], classes: [] }));
    await fetchInstructorSessions();
    await fetchInstructorSessions(session);
    await fetchInstructorSessions("bad/deep-link");
    expect(backend.calls.map(call => call.path)).toEqual([
        "/api/instructor/sessions", `/api/instructor/sessions?classesFor=${session}`, "/api/instructor/sessions",
    ]);
});

it("fetches one current snapshot of plans and confirmed enrolments on every explicit read", async () => {
    const backend = installFakeBackend();
    backend.route(endpoint, () => jsonResponse({ plans: [plan], rosters: [roster] }), () => textResponse("No access", 403));
    expect(await fetchFreshLessonPlans(session, classes, { includeRosters: true })).toEqual({ plans: [plan], rosters: [roster] });
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0].body).toEqual({ classes, include_rosters: true });
    await expect(fetchFreshLessonPlans(session, classes, { includeRosters: true })).rejects.toMatchObject({ status: 403 });
    expect(backend.calls).toHaveLength(2);
});

it.each([
    { plans: [{ ...plan, class_id: "C" }], rosters: [roster] },
    { plans: [{ ...plan, session_id: "other" }], rosters: [roster] },
    { plans: [{ ...plan, week: "other" }], rosters: [roster] },
    { plans: [plan, plan], rosters: [roster] },
    { plans: [{ ...plan, revision: 0 }], rosters: [roster] },
    { plans: [plan], rosters: [] },
    { plans: [plan], rosters: [roster, roster] },
    { plans: [plan], rosters: [{ ...roster, class_id: "B" }] },
    { plans: [] },
])("fails closed on malformed or out-of-scope responses %#", async response => {
    const backend = installFakeBackend();
    backend.route(endpoint, () => jsonResponse(response));
    await expect(fetchFreshLessonPlans(session, classes, { includeRosters: true })).rejects.toThrow(/verify/);
    expect(backend.calls).toHaveLength(1);
});

it("limits each request to 64 classes and 256 dates, including one long course", async () => {
    const backend = installFakeBackend();
    backend.route(endpoint, () => jsonResponse(empty));
    const dates = Array.from({ length: 300 }, (_, i) => new Date(2040, 0, i + 1).toISOString().slice(0, 10));
    await fetchFreshLessonPlans(session, [{ class_id: "A", weeks: dates }, ...Array.from({ length: 64 }, (_, i) => ({ class_id: String(i), weeks: [week] }))]);
    expect(backend.calls.map(c => (c.body as { classes: typeof classes }).classes.length)).toEqual([1, 64, 1]);
    expect(backend.calls.map(c => (c.body as { classes: typeof classes }).classes.flatMap(cls => cls.weeks).length)).toEqual([256, 107, 1]);
});

it("splits only when the server explicitly reports an oversized result", async () => {
    const backend = installFakeBackend();
    backend.route(endpoint, () => jsonResponse({ split: true }), () => jsonResponse({ plans: [plan], rosters: [] }), () => jsonResponse(empty));
    expect((await fetchFreshLessonPlans(session, classes)).plans).toEqual([plan]);
    expect(backend.calls).toHaveLength(3);
});

it("prevents another page once the account changes", async () => {
    setStorageScope("account-a");
    const backend = installFakeBackend();
    const waiting = gate<Response>();
    backend.route(endpoint, () => waiting.promise);
    const loading = fetchFreshLessonPlans(session, classes);
    setStorageScope("account-b");
    setStorageScope("account-a");
    waiting.release(jsonResponse({ split: true }));
    await expect(loading).rejects.toThrow(/account changed/);
    expect(backend.calls).toHaveLength(1);
});
