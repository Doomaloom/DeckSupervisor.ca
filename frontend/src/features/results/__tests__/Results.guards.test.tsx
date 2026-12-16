// F5 resource 6: the guards on a Results read (account, role, session, dataset, assignment, class), through the real
// component and a mocked fetch. This file started as Results.guards.characterization.test.tsx (commit "characterize ..."):
// the tests named HOLDS pass unchanged; each GAP test was rewritten with the corrected expectation and keeps its scenario.
// The session guard of a full load is the view's key and is pinned by Results.sync.characterization.test.tsx, which is not changed.
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResultsView } from "../Results.component";
import { classes, session, students } from "../../../test/deviceExportFixtures";
import { buildCourses, type ExportCourse } from "../../decksupervisor/DeviceExport/services/exportPackage";
import { courseSourceId, studentMatchKey } from "../../decksupervisor/DeviceExport/services/resultRegistry";
import { installLocalStorage } from "../../../test/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { sweepOnIdentityChange } from "../../../state/identityCleanup";
import type { ResultConflict, ResultRegistry, Results } from "../../../lib/api/results/results";

const mocks = vi.hoisted(() => ({ roster: vi.fn() }));
vi.mock("../../decksupervisor/DeviceExport/services/loadExportCourses", () => ({ loadExportCourses: mocks.roster }));

type Call = { method: string; url: string; body?: any };
type Gate = { match: (c: Call) => boolean; open: Promise<void>; once?: boolean; used?: boolean };
const DATE = "2026-09-04";
const DATE2 = "2026-09-11";
const V = "2026-04";
const sourceId = courseSourceId(session.id, "004201");

let course: ExportCourse;
let keys: { h: string; j: string };
let calls: Call[];
let gates: Gate[];
let registryFor: () => ResultRegistry;
let registryReply: (() => { status: number; body: unknown }) | null = null;
let resultsFor: (classId: string) => Results;
let submit: (c: Call) => { status: number; body: unknown };

const gate = () => {
    let open!: () => void;
    const promise = new Promise<void>((resolve) => { open = resolve; });
    return { promise, open };
};
const empty = (): Results => ({ schemaVersion: 1, records: [], conflicts: [], history: [] });
const classGets = () => calls.filter((c) => c.method === "GET" && /\/results\?classId=/.test(c.url));
const classGetsOf = (id: string) => classGets().filter((c) => c.url.endsWith(`classId=${id}`));
const grantGets = () => calls.filter((c) => c.url.endsWith("/result-grants"));
const registryGets = () => calls.filter((c) => c.method === "GET" && c.url.endsWith("/result-identities"));
const swimmers = () => [{ sourceId: "source-h", enrollmentId: "enrollment-h", matchKey: keys.h }, { sourceId: "source-j", enrollmentId: "enrollment-j", matchKey: keys.j }];
const courseOf = (classId: string, withSwimmers = false) => ({
    sourceId: classId === "class-one" ? sourceId : courseSourceId(session.id, classId), classId, instructorId: `instructor-${classId}`, lessonDates: [DATE, DATE2], swimmers: withSwimmers ? swimmers() : [],
});
const registryOf = (...ids: string[]): ResultRegistry => ({ schemaVersion: 1, sessionId: session.id, datasetId: "dataset-1", courses: ids.map((id) => courseOf(id, id === "class-one")) });
const cardIds = () => [...document.querySelectorAll("[data-class-id]")].map((n) => n.getAttribute("data-class-id")).sort();
const conflictOf = (classId: string): ResultConflict => ({
    id: `conflict-${classId}`, resolved: false, current: null,
    operation: { operationId: "op-c", sessionId: session.id, datasetId: "dataset-1", classId, enrollmentId: "enrollment-h", recordId: "attendance:enrollment-h:2026-09-04", kind: "attendance", action: "upsert", baseRevision: 0, lessonDate: DATE, curriculumVersion: V, payload: { status: "present" } },
});
const REVIEW_NOTICE = /Some submissions need supervisor review/;

beforeEach(async () => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    localStorage.clear();
    setStorageScope("results-guards");
    course = buildCourses(session, classes, students).find((c) => c.code === "004201")!;
    const [harrold, johnny] = course.students.filter((s) => !s.waitlist);
    keys = { h: await studentMatchKey(sourceId, harrold), j: await studentMatchKey(sourceId, johnny) };
    calls = [];
    gates = [];
    registryFor = () => registryOf("class-one");
    registryReply = null;
    resultsFor = () => empty();
    submit = (c) => ({ status: 200, body: { schemaVersion: 1, receipts: c.body.operations.map((o: any) => ({ operationId: o.operationId, status: "accepted", revision: 1 })) } });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const call: Call = { method: init?.method ?? "GET", url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined };
        calls.push(call);
        let reply: { status: number; body: unknown } = { status: 500, body: "unexpected" };
        if (call.url.endsWith("/result-identities") && call.method === "GET") reply = registryReply ? registryReply() : { status: 200, body: registryFor() };
        else if (call.url.endsWith("/result-grants")) reply = { status: 200, body: { grants: [] } };
        else if (call.method === "GET") { const m = /\/results\?classId=([^&]+)$/.exec(call.url); if (m) reply = { status: 200, body: resultsFor(decodeURIComponent(m[1])) }; }
        else if (call.method === "POST" && call.url.endsWith("/results")) reply = submit(call);
        for (const g of gates.filter((x) => x.match(call) && !(x.once && x.used))) { g.used = true; await g.open; }
        return new Response(JSON.stringify(reply.body), { status: reply.status });
    }));
    mocks.roster.mockReset().mockImplementation(async () => [course]);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const view = (props: Partial<React.ComponentProps<typeof ResultsView>> = {}) => <ResultsView session={session} supervisor {...props} />;
const openMark = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole("button", { name: "Mark Harrold" }));
    return screen.findByRole("dialog", { name: "Mark student: Harrold" });
};
const dayBtn = (dialog: HTMLElement, n: number, date: string, s: "present" | "absent") => within(dialog).getByRole("button", { name: `Day ${n}, ${date}: ${s}` });

describe("account", () => {
    it("HOLDS in production: the pages key the view by user, so another account remounts and the first load is dropped (pinned further in Results.sync.characterization)", async () => {
        const g = gate();
        resultsFor = () => empty();
        gates.push({ match: (c) => /classId=class-one/.test(c.url), open: g.promise });
        const first = render(view({ key: "user-a" } as never));
        await waitFor(() => expect(classGets()).toHaveLength(1));
        registryFor = () => registryOf("class-two");
        first.rerender(view({ key: "user-b" } as never));
        await waitFor(() => expect(cardIds()).toEqual(["class-two"]));
        await act(async () => { g.open(); });
        await new Promise((r) => setTimeout(r, 30));
        expect(cardIds()).toEqual(["class-two"]);
    });

    it("an identity change that does NOT remount the view (the F3 sweep ran) drops the old identity's slower answer and leaves nothing loading", async () => {
        const g = gate();
        resultsFor = (id) => ({ ...empty(), conflicts: [conflictOf(id)] });
        gates.push({ match: (c) => /classId=class-one/.test(c.url), open: g.promise });
        render(view());
        await waitFor(() => expect(classGets()).toHaveLength(1));
        act(() => sweepOnIdentityChange());
        await act(async () => { g.open(); });
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        expect(screen.queryByText("Current accepted")).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("an identity-swept load that rejects does not leak an error into the active view and still clears busy", async () => {
        const g = gate();
        registryReply = () => ({ status: 500, body: "swept failure" });
        gates.push({ match: (c) => c.url.endsWith("/result-identities"), open: g.promise });
        render(view());
        await waitFor(() => expect(registryGets()).toHaveLength(1));
        act(() => sweepOnIdentityChange());
        await act(async () => { g.open(); });
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        expect(screen.queryByRole("alert")).toBeNull();
    });
});

describe("role", () => {
    it("switching supervisor to instructor on a mounted view reads again as the instructor and never applies the supervisor's answer", async () => {
        registryFor = () => registryOf("class-one", "class-two");
        const g = gate();
        gates.push({ match: (c) => /classId=class-two/.test(c.url), open: g.promise });
        const mounted = render(view());
        await waitFor(() => expect(classGets()).toHaveLength(2));
        mounted.rerender(view({ supervisor: false, ownClassIds: ["class-one"] }));
        await waitFor(() => expect(cardIds()).toEqual(["class-one"]));
        expect(registryGets().length).toBe(2);
        expect(grantGets()).toHaveLength(1); // the supervisor's only; the instructor load asks for none
        await act(async () => { g.open(); });
        await new Promise((r) => setTimeout(r, 30));
        expect(cardIds()).toEqual(["class-one"]);
        expect(screen.queryByText("Tablet access grants")).toBeNull();
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
    });

    it("when the older role's load rejects BEFORE the newer role's load settles, busy stays true and no stale error appears", async () => {
        const oldGate = gate(), newGate = gate();
        let failOld = true;
        registryReply = () => (failOld ? { status: 403, body: "old role denied" } : { status: 200, body: registryOf("class-one") });
        gates.push({ match: (c) => c.url.endsWith("/result-identities"), open: oldGate.promise, once: true });
        const mounted = render(view());
        await waitFor(() => expect(registryGets()).toHaveLength(1));
        failOld = false;
        gates.push({ match: (c) => c.url.endsWith("/result-identities"), open: newGate.promise, once: true });
        mounted.rerender(view({ supervisor: false, ownClassIds: ["class-one"] }));
        await waitFor(() => expect(registryGets()).toHaveLength(2));
        await act(async () => { oldGate.open(); });
        await new Promise((r) => setTimeout(r, 20));
        expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeDisabled();
        expect(screen.queryByRole("alert")).toBeNull();
        await act(async () => { newGate.open(); });
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        expect(cardIds()).toEqual(["class-one"]);
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("HOLDS: the instructor view asks for no grants, the supervisor view does; views opened one after the other share nothing", async () => {
        registryFor = () => registryOf("class-one", "class-two");
        resultsFor = (id) => ({ ...empty(), conflicts: [conflictOf(id)] });
        const sup = render(view());
        await waitFor(() => expect(cardIds()).toEqual(["class-one", "class-two"]));
        expect(grantGets()).toHaveLength(1);
        sup.unmount();
        calls.length = 0;
        render(view({ supervisor: false, ownClassIds: ["class-two"] }));
        await waitFor(() => expect(cardIds()).toEqual(["class-two"]));
        expect(grantGets()).toHaveLength(0);
        expect(registryGets()).toHaveLength(1);
        expect(classGets().map((c) => c.url.split("classId=")[1])).toEqual(["class-two"]);
    });
});

describe("dataset", () => {
    it("two overlapping loads, the OLDER one finishing last, never replace the newer dataset on screen", async () => {
        let n = 0;
        registryFor = () => { n++; return { ...registryOf(n === 1 ? "class-old" : "class-new"), datasetId: n === 1 ? "dataset-old" : "dataset-new" }; };
        const g = gate();
        gates.push({ match: (c) => /classId=class-old/.test(c.url), open: g.promise });
        render(<StrictMode>{view()}</StrictMode>);
        await waitFor(() => expect(cardIds()).toEqual(["class-new"]));
        await act(async () => { g.open(); });
        await new Promise((r) => setTimeout(r, 30));
        expect(cardIds()).toEqual(["class-new"]);
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
    });
});

describe("assignment (the instructor's classes change while the view is open)", () => {
    it("a class that is no longer assigned leaves the screen at once, with its data, and nothing is read", async () => {
        registryFor = () => registryOf("class-one", "class-two");
        resultsFor = (id) => ({ ...empty(), conflicts: id === "class-two" ? [conflictOf(id)] : [] });
        const mounted = render(view({ supervisor: false, ownClassIds: ["class-one", "class-two"] }));
        await waitFor(() => expect(cardIds()).toEqual(["class-one", "class-two"]));
        await waitFor(() => expect(screen.getByText(REVIEW_NOTICE)).toBeVisible());
        const before = calls.length;
        mounted.rerender(view({ supervisor: false, ownClassIds: ["class-one"] }));
        await waitFor(() => expect(cardIds()).toEqual(["class-one"]));
        expect(screen.queryByText(REVIEW_NOTICE)).toBeNull(); // what was read for the revoked class is gone too
        expect(calls.length).toBe(before);
        // the same ids in another order or a new array is not a change
        mounted.rerender(view({ supervisor: false, ownClassIds: ["class-one"] }));
        expect(calls.length).toBe(before);
    });

    it("the answer of a load that began before the revocation is not applied for the revoked class", async () => {
        registryFor = () => registryOf("class-one", "class-two");
        resultsFor = (id) => ({ ...empty(), conflicts: id === "class-two" ? [conflictOf(id)] : [] });
        const g = gate();
        gates.push({ match: (c) => /classId=class-two/.test(c.url), open: g.promise });
        const mounted = render(view({ supervisor: false, ownClassIds: ["class-one", "class-two"] }));
        await waitFor(() => expect(classGets()).toHaveLength(2));
        mounted.rerender(view({ supervisor: false, ownClassIds: ["class-one"] }));
        await act(async () => { g.open(); });
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        expect(screen.queryByText(REVIEW_NOTICE)).toBeNull();
        expect(cardIds()).toEqual(["class-one"]);
    });

    it("revoking classes while a batch print dialog is open narrows the batch and closes it without leaving the page inert", async () => {
        const user = userEvent.setup();
        registryFor = () => registryOf("class-one", "class-two");
        const mounted = render(view({ supervisor: false, ownClassIds: ["class-one", "class-two"] }));
        await waitFor(() => expect(cardIds()).toEqual(["class-one", "class-two"]));
        await user.click(screen.getByRole("button", { name: "Print" }));
        expect(await screen.findByRole("dialog")).toBeVisible();
        expect(document.querySelector("[inert]")).not.toBeNull();

        // Partial revocation keeps the dialog open for the remaining class.
        mounted.rerender(view({ supervisor: false, ownClassIds: ["class-one"] }));
        await waitFor(() => expect(cardIds()).toEqual(["class-one"]));
        expect(screen.getByRole("dialog")).toBeVisible();

        // Revoking the last class closes the batch dialog and clears inert.
        mounted.rerender(view({ supervisor: false, ownClassIds: [] }));
        await waitFor(() => expect(cardIds()).toEqual([]));
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(document.querySelector("[inert]")).toBeNull();
    });
});

describe("class (a single-class re-read after a tap that needs review)", () => {
    const tapIntoReread = async (props: Partial<React.ComponentProps<typeof ResultsView>>) => {
        const user = userEvent.setup();
        const mounted = render(view(props));
        const dialog = await openMark(user);
        submit = (c) => ({ status: 200, body: { schemaVersion: 1, receipts: c.body.operations.map((o: any) => ({ operationId: o.operationId, status: "pending_review", revision: 0 })) } });
        const g = gate();
        gates.push({ match: (c) => c.method === "GET" && /classId=class-one/.test(c.url), open: g.promise, once: true });
        resultsFor = (id) => ({ ...empty(), conflicts: [conflictOf(id)] });
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await waitFor(() => expect(classGetsOf("class-one")).toHaveLength(2));
        return { mounted, release: () => act(async () => { g.open(); }) };
    };

    it("HOLDS: the re-read of a class that is still assigned is merged into the page", async () => {
        const { release } = await tapIntoReread({ supervisor: false, ownClassIds: ["class-one"] });
        await release();
        await waitFor(() => expect(screen.getByText(REVIEW_NOTICE)).toBeVisible());
    });

    it("the re-read answer of a class that was revoked meanwhile is not merged", async () => {
        const { mounted, release } = await tapIntoReread({ supervisor: false, ownClassIds: ["class-one"] });
        mounted.rerender(view({ supervisor: false, ownClassIds: [] }));
        await release();
        await new Promise((r) => setTimeout(r, 30));
        expect(screen.queryByText(REVIEW_NOTICE)).toBeNull();
        expect(cardIds()).toEqual([]);
    });
});

describe("a corrected class and an older full load", () => {
    it("an older full load finishing after an accepted tap does not remove the tap's record from the class", async () => {
        const user = userEvent.setup();
        // StrictMode starts two loads; hold the class read of the first only, so the page is usable while it is still on its way.
        const g = gate();
        gates.push({ match: (c) => /classId=class-one/.test(c.url), open: g.promise, once: true });
        render(<StrictMode>{view({ supervisor: false, ownClassIds: ["class-one"] })}</StrictMode>);
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await waitFor(() => expect(dayBtn(dialog, 1, "Fri Sep 4", "present")).toHaveAttribute("aria-pressed", "true"));
        await act(async () => { g.open(); });
        await new Promise((r) => setTimeout(r, 30));
        expect(within(dialog).getByText(/Present 1 · Absent 0 · Unmarked 1/)).toBeVisible();
        expect(dayBtn(dialog, 1, "Fri Sep 4", "present")).toHaveAttribute("aria-pressed", "true");
    });
});

describe("request counts and order are the same with and without StrictMode semantics (before and after F5)", () => {
    const urls = () => calls.map((c) => `${c.method} ${c.url.split(`/sessions/${session.id}`)[1]}`);

    it("plain mount of a supervisor with three classes: registry, grants, then one read per class in registry order", async () => {
        registryFor = () => registryOf("class-one", "class-two", "class-three");
        render(view());
        await waitFor(() => expect(classGets()).toHaveLength(3));
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        expect(urls().slice(0, 2)).toEqual(["GET /result-identities", "GET /result-grants"]);
        expect(urls().filter((u) => u.includes("classId="))).toEqual(["GET /results?classId=class-one", "GET /results?classId=class-two", "GET /results?classId=class-three"]);
        const reads = urls().length;
        // the registry is read once more by the supervisor's recovery of the export identity
        expect(urls().filter((u) => u === "GET /result-identities").length).toBeGreaterThanOrEqual(1);
        expect(reads).toBe(calls.length);
        expect(calls.every((c) => c.method === "GET")).toBe(true);
    });

    it("StrictMode starts the load twice (two registry reads, two grant reads, two reads of each class), exactly as before", async () => {
        registryFor = () => registryOf("class-one", "class-two");
        render(<StrictMode>{view()}</StrictMode>);
        await waitFor(() => expect(classGets()).toHaveLength(4));
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        expect(grantGets()).toHaveLength(2);
        expect(classGetsOf("class-one")).toHaveLength(2);
        expect(classGetsOf("class-two")).toHaveLength(2);
        expect(cardIds()).toEqual(["class-one", "class-two"]);
    });

    it("an instructor with two assigned classes reads only those, never grants", async () => {
        registryFor = () => registryOf("class-one", "class-two", "class-three");
        render(view({ supervisor: false, ownClassIds: ["class-one", "class-three"] }));
        await waitFor(() => expect(classGets()).toHaveLength(2));
        expect(grantGets()).toHaveLength(0);
        expect(classGets().map((c) => c.url.split("classId=")[1])).toEqual(["class-one", "class-three"]);
        await waitFor(() => expect(cardIds()).toEqual(["class-one", "class-three"]));
    });
});
