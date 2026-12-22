import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { saveLessonPlan, type InstructorSession } from "../../../lib/serverApi";
import { createEditorReader } from "./editorReader";

const endpoint = "POST /api/instructor/sessions/s/plans/read";
const session = { id: "s", weeks: ["2040-01-07", "2040-01-14", "2040-01-21"] } as InstructorSession;
const ids = ["a", "b", "c"];
const plan = { session_id: "s", class_id: "b", week: "2040-01-14", revision: 3, rows: [], updated_at: "2040-01-07T12:00:00Z" };
const batch = { plans: [plan], rosters: [] };
let backend: ReturnType<typeof installFakeBackend>;

beforeEach(() => {
    setStorageScope("teacher");
    backend = installFakeBackend();
});
afterEach(() => {
    setStorageScope("guest");
    vi.unstubAllGlobals();
});

it("loads the nine selections in one request and shares the in-flight request across fast switches", async () => {
    const read = createEditorReader(session, ids);
    backend.route(endpoint, () => jsonResponse(batch));
    const [empty, saved] = await Promise.all([read("s", "a", session.weeks[0]), read("s", "b", plan.week)]);
    expect(empty).toEqual({ plan: null, revision: 0 });
    expect(saved).toEqual({ plan, revision: 3 });
    saved.plan!.revision = 999;
    for (const id of ids) for (const week of session.weeks) {
        const result = await read("s", id, week);
        expect(result.revision).toBe(id === "b" && week === plan.week ? 3 : 0);
    }
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0].body).toEqual({
        classes: ids.map(class_id => ({ class_id, weeks: session.weeks })), include_rosters: false,
    });
});

it.each([[6, 13], [8, 16]])("reads a full season of %i classes and %i weeks once", async (count, length) => {
    const courses = Array.from({ length: count }, (_, i) => String(i));
    const weeks = Array.from({ length }, (_, i) => new Date(Date.UTC(2040, 0, 7 + i * 7)).toISOString().slice(0, 10));
    const last = { ...plan, class_id: courses[count - 1], week: weeks[length - 1] };
    backend.route(endpoint, () => jsonResponse({ plans: [last], rosters: [] }));
    const read = createEditorReader({ ...session, weeks }, courses);
    expect(await read("s", courses[0], weeks[0])).toEqual({ plan: null, revision: 0 });
    expect(await read("s", last.class_id, last.week)).toEqual({ plan: last, revision: last.revision });
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0].body).toEqual({
        classes: courses.map(class_id => ({ class_id, weeks })), include_rosters: false,
    });
});

it("keeps smaller blocks when a full season would exceed 128 selections", async () => {
    const courses = Array.from({ length: 9 }, (_, i) => String(i));
    const weeks = Array.from({ length: 15 }, (_, i) => `w${i}`);
    backend.route(endpoint, () => jsonResponse({ plans: [], rosters: [] }));
    const read = createEditorReader({ ...session, weeks }, courses);
    await read("s", courses[5], weeks[10]);
    await read("s", courses[8], weeks[7]);
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0].body).toEqual({
        classes: courses.map(class_id => ({ class_id, weeks: weeks.slice(7, 14) })), include_rosters: false,
    });
});

it("limits larger schedules to a block containing the selected course and week", async () => {
    const courses = Array.from({ length: 40 }, (_, i) => String(i));
    const weeks = Array.from({ length: 100 }, (_, i) => `w${i}`);
    const read = createEditorReader({ ...session, weeks }, courses);
    backend.route(endpoint, () => jsonResponse({ plans: [], rosters: [] }));
    await read("s", "23", "w79");
    const body = backend.calls[0].body as { classes: { class_id: string; weeks: string[] }[] };
    expect(body.classes.flatMap(c => c.weeks)).toHaveLength(64);
    expect(body.classes.find(c => c.class_id === "23")?.weeks).toContain("w79");
});

it("never replays a prefetched plan for a newly loaded assignment list, even on a denied read", async () => {
    backend.route(endpoint, () => jsonResponse(batch), () => textResponse("Denied", 403));
    const read = createEditorReader(session, ids);
    await read("s", "a", plan.week);
    const refreshed = createEditorReader(session, ids);
    await expect(refreshed("s", "b", plan.week)).rejects.toMatchObject({ status: 403 });
    expect(backend.calls).toHaveLength(2);
});

it("stops before an expired coverage window can use a warm cache entry", async () => {
    const now = Date.now();
    const read = createEditorReader({ ...session, windowEnd: new Date(now + 1000).toISOString() }, ids);
    backend.route(endpoint, () => jsonResponse(batch));
    await read("s", "a", plan.week);
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 1000);
    try {
        await expect(read("s", "b", plan.week)).rejects.toThrow(/access changed/);
    } finally { clock.mockRestore(); }
    expect(backend.calls).toHaveLength(1);
});

it("keeps a concurrent confirmed save ahead of a delayed batch, with a single revision-checked write", async () => {
    const read = createEditorReader(session, ids);
    const delayed = gate<Response>();
    const write = gate<Response>();
    backend.route(endpoint, () => delayed.promise);
    backend.route(`PUT /api/instructor/sessions/s/classes/b/plans/${plan.week}`, () => write.promise);
    const opening = read("s", "a", plan.week);
    const saving = saveLessonPlan("s", "b", plan.week, [], null, 3);
    const switching = read("s", "b", plan.week);
    write.release(jsonResponse({ plan: { ...plan, revision: 4 } }));
    await saving;
    expect((await switching).plan?.revision).toBe(4);
    delayed.release(jsonResponse(batch));
    await opening;
    expect((await read("s", "b", plan.week)).plan?.revision).toBe(4);
    expect(backend.calls.map(c => c.method)).toEqual(["POST", "PUT"]);
    expect(new Headers(backend.fetchMock.mock.calls[1][1]?.headers).get("X-Lesson-Plan-Revision")).toBe("3");
});

it("evicts all misses after a failed batch without issuing a background retry", async () => {
    const read = createEditorReader(session, ids);
    backend.route(endpoint, () => textResponse("Unavailable", 503), () => jsonResponse(batch));
    await expect(read("s", "a", plan.week)).rejects.toMatchObject({ status: 503 });
    expect(backend.calls).toHaveLength(1);
    expect((await read("s", "b", plan.week)).revision).toBe(3);
    expect(backend.calls).toHaveLength(2);
});

it("invalidates warm selections when the server denies a later block", async () => {
    const weeks = [...session.weeks, ...Array.from({ length: 16 }, (_, i) => `w${i}`)];
    const read = createEditorReader({ ...session, weeks }, ids);
    backend.route(endpoint, () => jsonResponse(batch), () => textResponse("Denied", 403));
    await read("s", "a", plan.week);
    await expect(read("s", "a", "w15")).rejects.toMatchObject({ status: 403 });
    await expect(read("s", "b", plan.week)).rejects.toMatchObject({ status: 403 });
    expect(backend.calls).toHaveLength(3);
});

it("rejects a response after the coverage window closes", async () => {
    const now = Date.now();
    const read = createEditorReader({ ...session, windowEnd: new Date(now + 1000).toISOString() }, ids);
    const hold = gate<Response>();
    backend.route(endpoint, () => hold.promise);
    const pending = read("s", "b", plan.week);
    await Promise.resolve();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 1000);
    try {
        hold.release(jsonResponse(batch));
        await expect(pending).rejects.toThrow(/access changed/);
    } finally { clock.mockRestore(); }
});
