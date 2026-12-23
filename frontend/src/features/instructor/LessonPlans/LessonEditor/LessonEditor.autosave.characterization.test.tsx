// Exercise the current batch reader, revision-aware saves and conflict rechecks
// against a gated HTTP backend so responses can arrive out of order.
import { act, render } from "@testing-library/react";
import { useMemo, useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { createEditorReader } from "../editorReader";
import { useLessonEditorLogic } from "./LessonEditor.logic";

type Pending = { url: string; init: RequestInit | undefined; resolve: (r: Response) => void; reject: (e: unknown) => void };
const calls: Pending[] = [];
const fetchMock = vi.fn((url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
        calls.push({ url, init, resolve, reject });
    })
);
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const text = (body: string, status: number) => new Response(body, { status });

const row = { skill: "Fake skill", activity: "Fake activity", location: "Lane", duration: 5 };
const planBody = (classId: string, rows: object[] = [row]) => ({
    plan: { session_id: "s1", class_id: classId, week: "2026-10-05", rows, curriculum_level: null, updated_at: "2026-10-01T00:00:00Z" },
});

const batch = (classId: string, rows: object[] = [row], revision = 1, week = "2026-10-05") => ({
    plans: [{ ...planBody(classId, rows).plan, week, revision }],
    rosters: [],
});

type Props = { sessionId: string; classId: string; week: string; level: string; lessonDuration: number };
type Logic = ReturnType<typeof useLessonEditorLogic> & {
    edit: (i: number, p: object) => void;
    rows: { activity: string; duration: number }[];
    error: string;
    saving: boolean;
    missing: boolean;
};
let logic: Logic;
let setProps: (p: Props) => void;
let setEditorOpen: (value: boolean) => void;
let router: ReturnType<typeof createMemoryRouter>;
const base: Props = { sessionId: "s1", classId: "c1", week: "2026-10-05", level: "", lessonDuration: 30 };

function Inner({ props, loadPlan }: { props: Props; loadPlan: ReturnType<typeof createEditorReader> }) {
    logic = useLessonEditorLogic({ ...props, loadPlan }) as Logic;
    return null;
}
function Host({ keyed }: { keyed: boolean }) {
    const [props, set] = useState(base);
    const [open, setOpen] = useState(true);
    setProps = set;
    setEditorOpen = setOpen;
    // A single assignment keeps each test request independent. The reader
    // belongs to the schedule and outlives closing and reopening the editor.
    const loadPlan = useMemo(() => createEditorReader({
        id: props.sessionId, weeks: [props.week], session_day: "Mo", session_season: "Fall", session_year: 2026,
        location: "Pool", start_date: props.week, end_date: props.week,
    }, [props.classId]), [props.sessionId, props.classId, props.week]);
    return open ? <Inner key={keyed ? `${props.sessionId}:${props.classId}:${props.week}` : undefined}
        props={props} loadPlan={loadPlan} /> : null;
}
function mount(keyed = false) {
    router = createMemoryRouter([{ path: "/", element: <Host keyed={keyed} /> }, { path: "/away", element: <p>away</p> }]);
    return render(<RouterProvider router={router} />);
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const respond = (index: number, response: Response) => act(async () => { calls[index].resolve(response); await vi.advanceTimersByTimeAsync(0); });
const failNetwork = (index: number, error: unknown) => act(async () => { calls[index].reject(error); await vi.advanceTimersByTimeAsync(0); });
const edit = (patch: object) => act(async () => logic.edit(0, patch));
const reads = () => calls.filter((c) => c.init?.method === "POST");
const puts = () => calls.filter((c) => c.init?.method === "PUT");
const view = () => (logic as { view: string }).view;

async function ready(classId = "c1") {
    await flush();
    await respond(0, json(batch(classId)));
    expect(view()).toBe("ready");
}

beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    setStorageScope("guest");
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("what is requested", () => {
    it("opens with a credentialed batch read and does not save on load", async () => {
        mount();
        await flush();
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe("/api/instructor/sessions/s1/plans/read");
        expect(calls[0].init?.method).toBe("POST");
        expect(calls[0].init?.credentials).toBe("include");
        expect(calls[0].init?.headers).toEqual({ "Content-Type": "application/json" });
        expect(JSON.parse(String(calls[0].init?.body))).toEqual({
            classes: [{ class_id: "c1", weeks: ["2026-10-05"] }], include_rosters: false,
        });
        await respond(0, json(batch("c1")));
        await tick(5000);
        expect(calls).toHaveLength(1);
        expect(logic.missing).toBe(false);
    });

    it("sends the loaded revision and advances it after a successful save", async () => {
        mount();
        await flush();
        await respond(0, json(batch("c1", [row], 3)));
        await edit({ duration: 10 });
        await tick(100);
        expect(new Headers(puts()[0].init?.headers).get("X-Lesson-Plan-Revision")).toBe("3");
        await respond(1, json({ plan: { ...planBody("c1").plan, revision: 4 } }));
        await edit({ duration: 15 });
        await tick(100);
        expect(new Headers(puts()[1].init?.headers).get("X-Lesson-Plan-Revision")).toBe("4");
    });

    it("retains later edits after a conflict and only retries against the reviewed revision", async () => {
        mount();
        await flush();
        await respond(0, json(batch("c1")));
        await edit({ duration: 10 });
        await tick(100);
        await edit({ duration: 15 });
        await respond(1, text("Revision conflict", 409));
        expect(reads()).toHaveLength(1);
        expect(calls[2].url).toBe("/api/instructor/sessions/s1/classes/c1/plans/2026-10-05");
        expect(calls[2].init?.method ?? "GET").toBe("GET");
        await respond(2, json({ ...planBody("c1", [{ ...row, duration: 20 }]), revision: 2 }));
        await edit({ duration: 25 });
        await tick(500);
        expect(puts()).toHaveLength(1);
        expect(logic.conflict).toMatchObject({ revision: 2, rows: [{ duration: 20 }] });
        expect(logic.rows[0].duration).toBe(25);
        act(() => logic.resolveConflict!("draft"));
        await tick(100);
        expect(new Headers(puts()[1].init?.headers).get("X-Lesson-Plan-Revision")).toBe("2");
        expect(JSON.parse(String(puts()[1].init?.body)).rows[0].duration).toBe(25);
    });

    it("path segments are URL-encoded", async () => {
        mount();
        await flush();
        act(() => setProps({ ...base, sessionId: "s 1", classId: "c/1", week: "2026-10-05?x" }));
        await flush();
        expect(calls[1].url).toBe("/api/instructor/sessions/s%201/plans/read");
        expect(JSON.parse(String(calls[1].init?.body)).classes).toEqual([{ class_id: "c/1", weeks: ["2026-10-05?x"] }]);
        await respond(1, json({ plans: [{
            ...planBody("c/1").plan, session_id: "s 1", week: "2026-10-05?x", revision: 3,
        }], rosters: [] }));
        await edit({ duration: 10 });
        await tick(100);
        expect(puts()[0].url).toBe("/api/instructor/sessions/s%201/classes/c%2F1/plans/2026-10-05%3Fx");
    });

    it("an unsaved plan loads empty, flagged missing, and stays clean", async () => {
        mount();
        await flush();
        await respond(0, json({ plans: [], rosters: [] }));
        expect(view()).toBe("ready");
        expect(logic.missing).toBe(true);
        expect(logic.rows).toEqual([]);
        await tick(5000);
        expect(puts()).toHaveLength(0);
    });

    it("the first edit saves exactly 100 ms later with PUT, sorted-key row JSON and curriculum_level: null", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(99);
        expect(puts()).toHaveLength(0);
        await tick(1);
        expect(puts()).toHaveLength(1);
        const put = puts()[0];
        expect(put.url).toBe("/api/instructor/sessions/s1/classes/c1/plans/2026-10-05");
        expect(put.init?.credentials).toBe("include");
        const headers = new Headers(put.init?.headers);
        expect(headers.get("Content-Type")).toBe("application/json");
        expect(headers.get("X-Lesson-Plan-Revision")).toBe("1");
        expect(put.init?.body).toBe(
            '{"rows":[{"activity":"Fake activity","duration":10,"location":"Lane","skill":"Fake skill"}],"curriculum_level":null}',
        );
    });

    it("rapid edits coalesce: every edit restarts the 100 ms timer and only the last content is sent, once", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(60);
        await edit({ duration: 15 });
        await tick(60);
        await edit({ duration: 20 });
        await tick(99);
        expect(puts()).toHaveLength(0);
        await tick(1);
        expect(puts()).toHaveLength(1);
        expect(JSON.parse(String(puts()[0].init?.body)).rows[0].duration).toBe(20);
    });

    it("editing back to exactly the saved content cancels the pending save (the draft is clean again)", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(50);
        await edit({ duration: 5 });
        await tick(1000);
        expect(puts()).toHaveLength(0);
    });

    it("a blank untouched default row loaded with the plan is left out of the body", async () => {
        mount();
        await flush();
        await respond(0, json(batch("c1", [row, { skill: "", activity: "", location: "Lane", duration: 5 }])));
        await edit({ duration: 10 });
        await tick(100);
        const body = JSON.parse(String(puts()[0].init?.body));
        expect(body.rows).toHaveLength(1);
        expect(body.rows[0].skill).toBe("Fake skill");
    });

    it("a successful save marks the plan as saved: no second PUT and missing becomes false", async () => {
        mount();
        await flush();
        await respond(0, json({ plans: [], rosters: [] }));
        await edit({ duration: 10 }); // no row exists yet, so this changes nothing
        await tick(100);
        expect(puts()).toHaveLength(0);
        await act(async () => (logic as unknown as { setRows: (r: object[]) => void }).setRows([row]));
        await tick(100);
        expect(puts()).toHaveLength(1);
        expect(logic.saving).toBe(true);
        await respond(1, json(planBody("c1")));
        expect(logic.saving).toBe(false);
        expect(logic.missing).toBe(false);
        await tick(5000);
        expect(puts()).toHaveLength(1);
    });
});

describe("a save in flight", () => {
    it("an edit made while a save is in flight waits: no second PUT until the first settles, then the newest content is sent once", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        expect(puts()).toHaveLength(1);
        await edit({ duration: 20 });
        await tick(5000);
        expect(puts()).toHaveLength(1);
        await respond(1, json(planBody("c1")));
        await tick(99);
        expect(puts()).toHaveLength(1);
        await tick(1);
        expect(puts()).toHaveLength(2);
        expect(JSON.parse(String(puts()[1].init?.body)).rows[0].duration).toBe(20);
    });

    it("success does not clear dirty when the content changed meanwhile: it only records the content that was sent", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await edit({ duration: 20 });
        await respond(1, json(planBody("c1")));
        // Still dirty (20 vs saved 10): the draft event is true and beforeunload would still block.
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
    });

    it("a save response is never used to refresh the screen: the rows shown stay the draft, whatever the server returned", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await respond(1, json(planBody("c1", [{ ...row, duration: 99, activity: "Server rewrote this" }])));
        expect(logic.rows[0].duration).toBe(10);
        expect(logic.rows[0].activity).toBe("Fake activity");
        await tick(5000);
        expect(puts()).toHaveLength(1);
    });
});

describe("failure", () => {
    it("a failed save shows the server text, keeps the draft, and is NOT retried automatically", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await respond(1, text("Invalid activity row", 400));
        expect(logic.error).toBe("Invalid activity row");
        expect(logic.saving).toBe(false);
        expect(logic.rows[0].duration).toBe(10);
        await tick(60_000);
        expect(puts()).toHaveLength(1);
    });

    it("an empty failure body reads 'Request failed'; a network failure shows the browser's message", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await respond(1, text("", 500));
        expect(logic.error).toBe("Request failed");
        await edit({ duration: 11 });
        await tick(100);
        expect(puts()).toHaveLength(2);
        await failNetwork(2, new TypeError("Failed to fetch"));
        expect(logic.error).toBe("Failed to fetch");
    });

    it("a thrown non-Error would read 'Autosave failed.'", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await failNetwork(1, "boom");
        expect(logic.error).toBe("Autosave failed.");
    });

    // characterization: current behaviour, see report
    it("401 and 403 are not distinguished from other failures: the response text is the message and the draft stays dirty", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await respond(1, text("forbidden", 403));
        expect(logic.error).toBe("forbidden");
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
    });

    it("the only retry is the next edit: it clears the error and schedules a fresh save 100 ms later", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await respond(1, text("Invalid", 400));
        expect(logic.error).toBe("Invalid");
        await edit({ duration: 12 });
        expect(logic.error).toBe("");
        await tick(100);
        expect(puts()).toHaveLength(2);
        expect(JSON.parse(String(puts()[1].init?.body)).rows[0].duration).toBe(12);
    });

    it("a failure for content that was edited since is stale: no error is shown and the newest content is sent next", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await edit({ duration: 20 });
        await respond(1, text("Invalid", 400));
        expect(logic.error).toBe("");
        await tick(100);
        expect(puts()).toHaveLength(2);
        expect(JSON.parse(String(puts()[1].init?.body)).rows[0].duration).toBe(20);
    });

    it("a failed load shows the message through the loadError view; its retry setter reloads", async () => {
        mount();
        await flush();
        await respond(0, text("Plan service down", 503));
        expect(view()).toBe("loadError");
        expect((logic as unknown as { error: string }).error).toBe("Plan service down");
        act(() => (logic as unknown as { setRetry: (f: (v: number) => number) => void }).setRetry((v) => v + 1));
        await flush();
        expect(reads()).toHaveLength(2);
        await respond(1, json(batch("c1")));
        expect(view()).toBe("ready");
    });
});

describe("beforeunload and route blocking", () => {
    it("a beforeunload listener is registered while mounted, but only prevents unload when the draft is dirty", async () => {
        mount();
        await ready();
        const clean = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(clean);
        expect(clean.defaultPrevented).toBe(false);
        await edit({ duration: 10 });
        const dirty = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(dirty);
        expect(dirty.defaultPrevented).toBe(true);
        await tick(100);
        await respond(1, json(planBody("c1")));
        const after = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
    });

    it("the listener is swapped (removed then added) each time dirty changes and removed on unmount", async () => {
        const add = vi.spyOn(window, "addEventListener");
        const remove = vi.spyOn(window, "removeEventListener");
        const beforeUnload = (spy: typeof add | typeof remove) => spy.mock.calls.filter((c) => c[0] === "beforeunload").length;
        const view1 = mount();
        await ready();
        expect(beforeUnload(add)).toBe(1);
        expect(beforeUnload(remove)).toBe(0);
        await edit({ duration: 10 });
        expect(beforeUnload(add)).toBe(2);
        expect(beforeUnload(remove)).toBe(1);
        view1.unmount();
        expect(beforeUnload(remove)).toBe(2);
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
    });

    it("in-app navigation with a dirty draft asks 'Discard unsaved lesson plan changes?'; Cancel keeps the draft, OK leaves and drops it", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        await act(async () => { await router.navigate("/away"); });
        expect(confirm).toHaveBeenCalledWith("Discard unsaved lesson plan changes?");
        expect(router.state.location.pathname).toBe("/");
        expect(logic.rows[0].duration).toBe(10);
        confirm.mockReturnValue(true);
        await act(async () => { await router.navigate("/away"); });
        expect(router.state.location.pathname).toBe("/away");
        await tick(5000);
        // characterization: current behaviour, see report -- the discarded draft is never sent
        expect(puts()).toHaveLength(0);
    });

    it("a clean plan navigates away without a prompt", async () => {
        mount();
        await ready();
        const confirm = vi.spyOn(window, "confirm");
        await act(async () => { await router.navigate("/away"); });
        expect(confirm).not.toHaveBeenCalled();
        expect(router.state.location.pathname).toBe("/away");
    });

    it("navigation is still blocked while the save is in flight, and free once it succeeds", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        await act(async () => { await router.navigate("/away"); });
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(router.state.location.pathname).toBe("/");
        await respond(1, json(planBody("c1")));
        await act(async () => { await router.navigate("/away"); });
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(router.state.location.pathname).toBe("/away");
    });
});

describe("unmount and switching with a dirty draft", () => {
    it("flushes a pending edit on unmount to its original class", async () => {
        const view1 = mount();
        await ready();
        await edit({ duration: 10 });
        await tick(50);
        view1.unmount();
        await tick(5000);
        expect(puts()).toHaveLength(1);
        expect(puts()[0].url).toContain("/classes/c1/");
        expect(JSON.parse(String(puts()[0].init?.body)).rows[0].duration).toBe(10);
    });

    it("flushes a later edit after an in-flight save using its returned revision", async () => {
        const view1 = mount();
        await flush();
        await respond(0, json(batch("c1")));
        await edit({ duration: 10 });
        await tick(100);
        await edit({ duration: 15 });
        view1.unmount();
        await respond(1, json({ plan: { ...planBody("c1").plan, revision: 2 } }));
        expect(puts()).toHaveLength(2);
        expect(JSON.parse(String(puts()[1].init?.body)).rows[0].duration).toBe(15);
        expect(new Headers(puts()[1].init?.headers).get("X-Lesson-Plan-Revision")).toBe("2");
    });

    it.each([false, true])("blocks week navigation for a pending revert, discard %s", async (discard) => {
        mount();
        await flush();
        await respond(0, json(batch("c1")));
        await edit({ duration: 10 });
        await tick(100);
        await edit({ duration: 5 });
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(discard);
        await act(async () => { await router.navigate("/?week=2026-10-12"); });
        expect(confirm).toHaveBeenCalledOnce();
        expect(router.state.location.search).toBe(discard ? "?week=2026-10-12" : "");
        if (discard) act(() => setProps({ ...base, week: "2026-10-12" }));
        await respond(1, json({ plan: { ...planBody("c1").plan, revision: 2 } }));
        await tick(500);
        expect(puts()).toHaveLength(discard ? 1 : 2);
        if (!discard) {
            expect(JSON.parse(String(puts()[1].init?.body)).rows[0].duration).toBe(5);
            expect(new Headers(puts()[1].init?.headers).get("X-Lesson-Plan-Revision")).toBe("2");
        }
    });

    it("does not flush an old account draft after the storage identity changes", async () => {
        const view1 = mount();
        await ready();
        await edit({ duration: 10 });
        setStorageScope("different-account");
        view1.unmount();
        await tick(500);
        expect(puts()).toHaveLength(0);
    });

    it("does not flush when the user explicitly discards", async () => {
        mount();
        await ready();
        await edit({ duration: 10 });
        vi.spyOn(window, "confirm").mockReturnValue(true);
        await act(async () => { await router.navigate("/away"); });
        await tick(500);
        expect(puts()).toHaveLength(0);
    });

    it("unmounting while a save is in flight lets that request finish, and its result is ignored", async () => {
        const view1 = mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        view1.unmount();
        await respond(1, json(planBody("c1")));
        await tick(5000);
        expect(puts()).toHaveLength(1);
    });

    // characterization: current behaviour, see report
    it("unmounting while a save is in flight and then failing is silent (no error state is set after unmount)", async () => {
        const view1 = mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        view1.unmount();
        await respond(1, text("Invalid", 400));
        expect(logic.error).toBe("");
    });

    it("flushes a pending edit to the old class when switching classes", async () => {
        mount(false);
        await ready();
        await edit({ duration: 10 });
        await tick(50);
        act(() => setProps({ ...base, classId: "c2" }));
        await flush();
        expect(JSON.parse(String(reads()[1].init?.body)).classes).toEqual([{ class_id: "c2", weeks: ["2026-10-05"] }]);
        await respond(calls.indexOf(reads()[1]), json(batch("c2", [{ ...row, activity: "Other class", duration: 25 }])));
        expect(logic.rows[0].activity).toBe("Other class");
        await tick(5000);
        expect(puts()).toHaveLength(1);
        expect(puts()[0].url).toContain("/classes/c1/");
    });

    it("ignores an old class save that settles after switching classes", async () => {
        mount(false);
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        expect(puts()).toHaveLength(1);
        expect(puts()[0].url).toContain("/classes/c1/");
        act(() => setProps({ ...base, classId: "c2" }));
        await flush();
        await respond(2, json(batch("c2", [{ ...row, activity: "Other class", duration: 25 }])));
        expect(puts()).toHaveLength(1);
        await respond(1, json(planBody("c1")));
        await tick(100);
        expect(puts()).toHaveLength(1);
        expect(logic.rows[0].activity).toBe("Other class");
    });

    it("the production component keys the editor by session:class:week; keyed, the same sequence writes nothing to c2", async () => {
        mount(true);
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        act(() => setProps({ ...base, classId: "c2" }));
        await flush();
        await respond(2, json(batch("c2", [{ ...row, activity: "Other class", duration: 25 }])));
        await respond(1, json(planBody("c1")));
        await tick(5000);
        expect(puts()).toHaveLength(1);
        expect(logic.rows[0].activity).toBe("Other class");
    });
});

describe("late and out-of-order responses", () => {
    it("a load that resolves after the class changed is ignored; the newer load wins", async () => {
        mount(false);
        await flush();
        act(() => setProps({ ...base, classId: "c2" }));
        await flush();
        await respond(1, json(batch("c2", [{ ...row, activity: "Class two" }])));
        await respond(0, json(batch("c1", [{ ...row, activity: "Class one" }])));
        expect(logic.rows[0].activity).toBe("Class two");
    });

    it("two loads answered in order (old first) also leave only the newest selection", async () => {
        mount(false);
        await flush();
        act(() => setProps({ ...base, week: "2026-10-12" }));
        await flush();
        await respond(0, json(batch("c1", [{ ...row, activity: "Week one" }])));
        expect(view()).toBe("loading");
        await respond(1, json(batch("c1", [{ ...row, activity: "Week two" }], 1, "2026-10-12")));
        expect(logic.rows[0].activity).toBe("Week two");
    });

    it("a load that fails after the selection changed does not show its error", async () => {
        mount(false);
        await flush();
        act(() => setProps({ ...base, classId: "c2" }));
        await flush();
        await respond(1, json(batch("c2")));
        await respond(0, text("Old class failed", 500));
        expect(view()).toBe("ready");
        expect(logic.error).toBe("");
    });

    it("a load that resolves after unmount sets no state (no crash, no warning)", async () => {
        const view1 = mount();
        await flush();
        view1.unmount();
        await respond(0, json(batch("c1")));
        expect(console.error).not.toHaveBeenCalled();
    });

    it("the Retry reload after a failed load ignores the first (late) answer", async () => {
        mount();
        await flush();
        await respond(0, text("down", 503));
        act(() => (logic as unknown as { setRetry: (f: (v: number) => number) => void }).setRetry((v) => v + 1));
        await flush();
        await respond(1, json(batch("c1", [{ ...row, activity: "After retry" }])));
        expect(logic.rows[0].activity).toBe("After retry");
    });
});

describe("the editor reader and its assignment-scoped cache", () => {
    it("reuses a save within the same assignments and verifies again on reopening the schedule", async () => {
        setStorageScope("lesson-cache-user");
        const first = mount();
        await ready();
        await edit({ duration: 10 });
        await tick(100);
        await respond(1, json({ plan: { ...planBody("c1", [{ ...row, duration: 10 }]).plan, revision: 2 } }));
        act(() => setEditorOpen(false));
        act(() => setEditorOpen(true));
        await flush();
        expect(reads()).toHaveLength(1);
        expect(view()).toBe("ready");
        expect(logic.rows[0].duration).toBe(10);

        first.unmount();
        mount();
        await flush();
        expect(reads()).toHaveLength(2);
        expect(view()).toBe("loading");
    });

    it("keeps the guest storage scope uncached even for the same reader", async () => {
        mount();
        await ready();
        act(() => setEditorOpen(false));
        act(() => setEditorOpen(true));
        await flush();
        expect(reads()).toHaveLength(2);
    });
});
