import { clearExportRegistries, loadRegistry } from "../adapters/deviceExport";
// Characterization tests: pin CURRENT Results read/write sync behaviour against the REAL lib/api/results and a mocked global fetch:
// per-class reads (order, concurrency, partial failure), receipt handling, attendance taps, refusals, late responses and restarts.
// Results.audit.test.tsx already pins happy paths, single rejections, rapid taps on one day and conflict resolution; this file
// pins the edges those leave open. Printing is out of scope here.
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResultsView } from "../Results.component";
import curriculum from "../../../workflows/swimming/curriculum/results/curriculum.json";
import { classes, session, students } from "../../../test/deviceExportFixtures";
import { buildCourses, type ExportCourse } from "../../decksupervisor/DeviceExport/services/exportPackage";
import { courseSourceId, studentMatchKey } from "../../decksupervisor/DeviceExport/services/resultRegistry";
import { installLocalStorage } from "../../../test/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import type { ResultRecord, ResultRegistry, Results } from "../../../lib/api/results/results";

const mocks = vi.hoisted(() => ({ roster: vi.fn() }));
vi.mock("../../decksupervisor/DeviceExport/services/loadExportCourses", () => ({ loadExportCourses: mocks.roster }));

// Literal user-facing texts, written out here on purpose (not imported from lib/api/results).
const UNAVAILABLE = "Results could not be reached right now. Try again in a moment.";
const FORBIDDEN = "You do not have access to results for this session. If you teach in it, results appear after your supervisor exports its classes to a tablet.";
const EXPIRED = "Your sign-in has expired. Sign in again.";

type Call = { method: string; url: string; body?: any };
type Reply = { status: number; body?: unknown; text?: string; network?: boolean };
type Gate = { match: (c: Call) => boolean; open: Promise<void> };
const DATE = "2026-09-04";
const DATE2 = "2026-09-11";
const V = "2026-04"; // arbitrary version string carried by the synthetic records
const sourceId = courseSourceId(session.id, "004201");
const SK = curriculum.skills as Record<string, string>;

let course: ExportCourse;
let harroldKey: string;
let johnnyKey: string;
let calls: Call[];
let gates: Gate[];
let inFlight: number;
let maxInFlight: number;
let started: string[]; // per-class GET class ids in the order the browser started them
let server: {
    registry: ResultRegistry | null;
    registryReply?: Reply;
    grantsReply?: Reply;
    results: Results;
    classReply: (classId: string, call: Call) => Reply | undefined;
    submit: (c: Call) => Reply;
    resolve: (c: Call) => Reply;
};

const sent = (method: string, suffix: string) => calls.filter((c) => c.method === method && c.url.endsWith(suffix));
const loads = () => calls.filter((c) => c.method === "GET" && c.url.endsWith("/result-grants")).length; // one per supervisor load (the registry is read again by name recovery)
const classGets = () => calls.filter((c) => c.method === "GET" && /\/results\?classId=/.test(c.url));
const results = (records: ResultRecord[], over: Partial<Results> = {}): Results => ({ schemaVersion: 1, records, history: [], conflicts: [], ...over });
const record = (over: Partial<ResultRecord> = {}): ResultRecord => ({
    operationId: "original-op", sessionId: session.id, datasetId: "synthetic-dataset", classId: "class-one", enrollmentId: "enrollment-h",
    recordId: "attempt-one", kind: "attempt", action: "upsert", baseRevision: 0, lessonDate: DATE, curriculumVersion: V,
    payload: {}, revision: 3, deleted: false, success: false, updatedAt: "2026-09-04T12:00:00Z", ...over,
});
const gate = () => {
    let open!: () => void;
    const promise = new Promise<void>((resolve) => { open = resolve; });
    return { promise, open };
};
const toResponse = (r: Reply) => new Response(r.status === 204 ? null : r.text ?? JSON.stringify(r.body ?? {}), { status: r.status });
const receipts = (list: Array<{ status: string; revision?: number; reason?: string }>) => (c: Call): Reply => ({
    status: 200,
    body: { schemaVersion: 1, receipts: list.map((r, i) => ({ operationId: c.body.operations[i]?.operationId ?? `missing-${i}`, revision: 0, ...r })) },
});
/** Like the real server: every operation is stored and answered with its own receipt. */
const store = (c: Call): Reply => {
    const receiptsOut = c.body.operations.map((op: any) => {
        const prev = server.results.records.find((r) => r.recordId === op.recordId);
        const revision = (prev?.revision ?? 0) + 1;
        server.results = {
            ...server.results,
            records: [...server.results.records.filter((r) => r.recordId !== op.recordId),
                { ...op, revision, deleted: op.action === "delete", success: false, updatedAt: "2026-09-04T13:00:00Z" }],
        };
        return { operationId: op.operationId, status: "accepted", revision };
    });
    return { status: 200, body: { schemaVersion: 1, receipts: receiptsOut } };
};
const classRegistry = (n: number) => Array.from({ length: n }, (_, i) => ({
    sourceId: courseSourceId(session.id, `code-${i}`), classId: `class-${i}`, instructorId: `instructor-${i}`, lessonDates: [DATE], swimmers: [],
}));

function route(call: Call): Reply {
    const { method, url } = call;
    if (url.endsWith("/result-identities") && method === "GET") {
        return server.registryReply ?? (server.registry ? { status: 200, body: server.registry } : { status: 404, text: "not registered" });
    }
    const byClass = /\/results\?classId=([^&]+)$/.exec(url);
    if (byClass && method === "GET") {
        const id = decodeURIComponent(byClass[1]);
        started.push(id);
        const override = server.classReply(id, call);
        if (override) return override;
        const all = server.results;
        return { status: 200, body: { ...all, records: all.records.filter((r) => r.classId === id), conflicts: all.conflicts.filter((x) => x.operation.classId === id), history: all.history.filter((h) => h.record.classId === id) } };
    }
    if (url.endsWith("/results") && method === "POST") return server.submit(call);
    if (url.endsWith("/resolve")) return server.resolve(call);
    if (url.endsWith("/result-grants") && method === "GET") return server.grantsReply ?? { status: 200, body: { grants: [] } };
    return { status: 500, text: `unexpected ${method} ${url}` };
}

beforeEach(async () => {
    clearExportRegistries();

    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    window.sessionStorage.clear();
    localStorage.clear();
    setStorageScope("results-sync");
    course = buildCourses(session, classes, students).find((c) => c.code === "004201")!;
    const [harrold, johnny] = course.students.filter((s) => !s.waitlist);
    harroldKey = await studentMatchKey(sourceId, harrold);
    johnnyKey = await studentMatchKey(sourceId, johnny);
    calls = [];
    gates = [];
    inFlight = 0;
    maxInFlight = 0;
    started = [];
    server = {
        registry: {
            schemaVersion: 1, sessionId: session.id, datasetId: "synthetic-dataset",
            courses: [{ sourceId, classId: "class-one", instructorId: "instructor-one", lessonDates: [DATE, DATE2],
                swimmers: [{ sourceId: "source-h", enrollmentId: "enrollment-h", matchKey: harroldKey }, { sourceId: "source-j", enrollmentId: "enrollment-j", matchKey: johnnyKey }] }],
        },
        results: results([]),
        classReply: () => undefined,
        submit: store,
        resolve: () => ({ status: 200, body: { resolved: true } }),
    };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const call: Call = { method: init?.method ?? "GET", url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined };
        calls.push(call);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
            const reply = route(call); // the server's answer is decided when the request ARRIVES
            for (const g of gates.filter((x) => x.match(call))) await g.open;
            if (reply.network) throw new TypeError("Failed to fetch");
            return toResponse(reply);
        } finally {
            inFlight--;
        }
    }));
    mocks.roster.mockReset().mockImplementation(async () => [course]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const show = (supervisor = true, extra: { ownClassIds?: string[] } = {}) => render(<ResultsView session={session} supervisor={supervisor} {...extra} />);
const lessonDate = async (user: ReturnType<typeof userEvent.setup>, date = DATE) => user.selectOptions(await screen.findByLabelText("Lesson date for 004201"), date);
const cardSelect = (name = "Harrold") => screen.getByLabelText(`Attendance for ${name}`) as HTMLSelectElement;
const dayBtn = (dialog: HTMLElement, n: number, date: string, s: "present" | "absent") => within(dialog).getByRole("button", { name: `Day ${n}, ${date}: ${s}` });
const openMark = async (user: ReturnType<typeof userEvent.setup>, name = "Harrold") => {
    await user.click(await screen.findByRole("button", { name: `Mark ${name}` }));
    return screen.findByRole("dialog", { name: `Mark student: ${name}` });
};

describe("reads: which classes, in what order, how many at once", () => {
    it("a supervisor loads the registry and the grants together first, then one GET /results?classId=<id> per registered class", async () => {
        server.registry!.courses = classRegistry(3) as never;
        show(true);
        await waitFor(() => expect(classGets()).toHaveLength(3));
        expect(calls.slice(0, 2).map((c) => c.url.split("/sessions/")[1].replace(session.id, "<id>"))).toEqual(["<id>/result-identities", "<id>/result-grants"]);
        expect(calls.slice(2, 5).map((c) => c.url.split("?")[1])).toEqual(["classId=class-0", "classId=class-1", "classId=class-2"]);
        expect(calls.every((c) => c.method === "GET")).toBe(true);
        for (const c of calls) expect(c.url.startsWith(`/api/sessions/${session.id}/`)).toBe(true);
    });

    it("an instructor never asks for grants and only the classes in ownClassIds are read", async () => {
        server.registry!.courses = classRegistry(3) as never;
        show(false, { ownClassIds: ["class-1"] });
        await waitFor(() => expect(classGets()).toHaveLength(1));
        expect(started).toEqual(["class-1"]);
        expect(calls.some((c) => c.url.includes("result-grants"))).toBe(false);
    });

    it("at most four class reads are in flight at once; the fifth starts when one finishes, in registry order", async () => {
        server.registry!.courses = classRegistry(6) as never;
        const g = gate();
        gates.push({ match: (c) => c.url.includes("classId=class-0"), open: g.promise });
        gates.push({ match: (c) => /classId=class-[1-3]$/.test(c.url), open: g.promise });
        show(true);
        await waitFor(() => expect(started).toHaveLength(4));
        await new Promise((r) => setTimeout(r, 30));
        expect(started).toEqual(["class-0", "class-1", "class-2", "class-3"]);
        await act(async () => { g.open(); });
        await waitFor(() => expect(started).toHaveLength(6));
        expect(started.slice(4).sort()).toEqual(["class-4", "class-5"]);
        expect(calls.filter((c) => /classId=/.test(c.url))).toHaveLength(6);
    });

    it("a class listed twice in the registry is read once", async () => {
        const [one] = classRegistry(1);
        server.registry!.courses = [one, { ...one, sourceId: courseSourceId(session.id, "again") }] as never;
        show(true);
        await waitFor(() => expect(classGets()).toHaveLength(1));
        await new Promise((r) => setTimeout(r, 30));
        expect(classGets()).toHaveLength(1);
    });

    it("an unregistered session (404) shows the empty message, reads no classes and sets no error", async () => {
        server.registry = null;
        show(true);
        expect(await screen.findByText("No registered tablet identities yet. Start authenticated sharing in Device Exports.")).toBeVisible();
        expect(classGets()).toHaveLength(0);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled();
    });

    // characterization: current behaviour, see report
    it("partial failure is all-or-nothing: if one class read fails the whole load fails, no results are shown, the cards stay but are locked", async () => {
        server.registry!.courses = classRegistry(3) as never;
        server.results = results([record({ classId: "class-0" })]);
        server.classReply = (id) => (id === "class-2" ? { status: 500, text: "" } : undefined);
        show(true);
        expect(await screen.findByRole("alert")).toHaveTextContent(UNAVAILABLE);
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        expect(screen.getByRole("button", { name: "Print" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Review report card oddities (0)" })).toBeDisabled();
        expect(document.querySelectorAll('[data-component="results-class-card"]')).toHaveLength(3);
    });

    it("the failed load is retried only by the Refresh button, which re-reads everything and clears the error", async () => {
        server.registry!.courses = classRegistry(2) as never;
        server.classReply = (id) => (id === "class-1" ? { status: 500, text: "" } : undefined);
        const user = userEvent.setup();
        show(true);
        await screen.findByRole("alert");
        const before = calls.length;
        await new Promise((r) => setTimeout(r, 50));
        expect(calls.length).toBe(before); // no automatic retry
        server.classReply = () => undefined;
        await user.click(screen.getByRole("button", { name: "Refresh submissions" }));
        await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
        await waitFor(() => expect(screen.getByRole("button", { name: "Print" })).toBeEnabled());
        expect(loads()).toBe(2);
    });

    it.each([
        [403, "denied", FORBIDDEN],
        [401, "no", EXPIRED],
        [500, "", UNAVAILABLE],
        [502, "<html>Bad gateway</html>", UNAVAILABLE],
        [500, "x".repeat(201), UNAVAILABLE],
        [500, "database is restarting", "database is restarting"],
        [400, "bad request text", "bad request text"],
        [404, "", "Request failed (404)"],
    ])("a class read answered %i %j shows exactly that text", async (status, text, expected) => {
        server.classReply = () => ({ status, text });
        show(true);
        expect(await screen.findByRole("alert")).toHaveTextContent(expected);
    });

    it("a network failure while reading shows the unavailable text (never the permission text)", async () => {
        server.classReply = () => ({ status: 0, network: true });
        show(true);
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(UNAVAILABLE);
        expect(alert).not.toHaveTextContent("do not have access");
    });

    it("pressing Refresh twice quickly runs once: the second press is ignored while busy", async () => {
        const user = userEvent.setup();
        show(true);
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        const g = gate();
        gates.push({ match: (c) => c.url.endsWith("/result-grants"), open: g.promise });
        calls.length = 0;
        await user.click(screen.getByRole("button", { name: "Refresh submissions" }));
        await user.click(screen.getByRole("button", { name: "Refresh submissions" }));
        expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeDisabled();
        await act(async () => { g.open(); });
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        expect(loads()).toBe(1);
    });
});

describe("reads: late and out-of-order responses", () => {
    it("a load that resolves after unmount sets no state and no error", async () => {
        const g = gate();
        gates.push({ match: (c) => /classId=/.test(c.url), open: g.promise });
        const view = show(true);
        await waitFor(() => expect(classGets()).toHaveLength(1));
        view.unmount();
        server.classReply = () => ({ status: 500, text: "late failure" });
        await act(async () => { g.open(); });
        await new Promise((r) => setTimeout(r, 30));
        expect(document.body).not.toHaveTextContent("late failure");
    });

    // characterization: current behaviour, see report
    it("switching the session id drops the previous session's slower answer even if the caller supplies no key", async () => {
        const other = { ...session, id: "other-session" };
        const g = gate();
        server.registry!.courses = classRegistry(1) as never;
        gates.push({ match: (c) => c.url.includes(`/sessions/${session.id}/`) && /classId=/.test(c.url), open: g.promise });
        const view = render(<ResultsView session={session} supervisor />);
        await waitFor(() => expect(classGets()).toHaveLength(1));
        const oldRegistry = server.registry!;
        server.registry = { ...oldRegistry, sessionId: other.id, datasetId: "other-dataset", courses: [{ ...classRegistry(1)[0], classId: "other-class", sourceId: courseSourceId(other.id, "other") }] } as never;
        view.rerender(<ResultsView session={other} supervisor />);
        await waitFor(() => expect(document.querySelector('[data-class-id="other-class"]')).not.toBeNull());
        await act(async () => { g.open(); });
        expect(document.querySelector('[data-class-id="class-0"]')).toBeNull();
        expect(document.querySelector('[data-class-id="other-class"]')).not.toBeNull();
    });

    it("the production pages key the view by user and session, so a remount drops the old load: the stale answer is ignored", async () => {
        const other = { ...session, id: "other-session" };
        const g = gate();
        server.registry!.courses = classRegistry(1) as never;
        gates.push({ match: (c) => c.url.includes(`/sessions/${session.id}/`) && /classId=/.test(c.url), open: g.promise });
        const view = render(<ResultsView key="u:a" session={session} supervisor />);
        await waitFor(() => expect(classGets()).toHaveLength(1));
        server.registry = { ...server.registry!, courses: [{ ...classRegistry(1)[0], classId: "other-class", sourceId: courseSourceId(other.id, "other") }] } as never;
        view.rerender(<ResultsView key="u:b" session={other} supervisor />);
        await waitFor(() => expect(document.querySelector('[data-class-id="other-class"]')).not.toBeNull());
        await act(async () => { g.open(); });
        await new Promise((r) => setTimeout(r, 30));
        expect(document.querySelector('[data-class-id="class-0"]')).toBeNull();
        expect(document.querySelector('[data-class-id="other-class"]')).not.toBeNull();
    });
});

describe("writes from the class card select (full reload after each)", () => {
    const pick = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
        show(true);
        await lessonDate(user);
        await waitFor(() => expect(cardSelect()).toBeEnabled());
        await user.selectOptions(cardSelect(), value);
    };

    it.each([
        ["accepted", "Saved as a new revision."],
        ["already_accepted", "Saved as a new revision."], // characterization: current behaviour, see report (a replay reads like a new revision)
        ["pending_review", "Correction requires supervisor review."],
    ])("receipt %s shows the notice %j and then reloads", async (status, notice) => {
        server.submit = receipts([{ status, revision: 2 }]);
        const user = userEvent.setup();
        await pick(user, "present");
        expect(await screen.findByRole("status")).toHaveTextContent(notice);
        await waitFor(() => expect(loads()).toBe(2));
    });

    it.each([
        [{ status: "rejected", reason: "changed operation reuse" }, "changed operation reuse"],
        [{ status: "rejected" }, "Correction rejected"],
        [{ status: "conflict", reason: "base revision is stale" }, "base revision is stale"],
        [{ status: "conflict" }, "Correction rejected"],
        [{ status: "something_new" }, "Correction rejected"],
    ])("receipt %j shows %j, and does NOT reload", async (receipt, message) => {
        server.submit = receipts([receipt]);
        const user = userEvent.setup();
        await pick(user, "absent");
        expect(await screen.findByRole("alert")).toHaveTextContent(message);
        await new Promise((r) => setTimeout(r, 30));
        expect(loads()).toBe(1);
    });

    it("an answer with no receipts at all reads 'Correction rejected'", async () => {
        server.submit = () => ({ status: 200, body: { schemaVersion: 1, receipts: [] } });
        const user = userEvent.setup();
        await pick(user, "present");
        expect(await screen.findByRole("alert")).toHaveTextContent("Correction rejected");
    });

    // characterization: current behaviour, see report
    it("only the FIRST receipt is read: a request holding several would report the first one's status for all", async () => {
        server.submit = receipts([{ status: "accepted", revision: 1 }, { status: "rejected", reason: "ignored" }]);
        const user = userEvent.setup();
        await pick(user, "present");
        expect(await screen.findByRole("status")).toHaveTextContent("Saved as a new revision.");
        expect(screen.queryByText("ignored")).not.toBeInTheDocument();
    });

    it("HTTP 409 shows the server text AND reloads; any other failure shows its text and does not reload", async () => {
        server.submit = () => ({ status: 409, text: "This record changed. Reload the page to see the latest." });
        const user = userEvent.setup();
        await pick(user, "present");
        expect(await screen.findByRole("alert")).toHaveTextContent("This record changed. Reload the page to see the latest.");
        await waitFor(() => expect(loads()).toBe(2));
        server.submit = () => ({ status: 400, text: "invalid operation" });
        await user.selectOptions(cardSelect(), "absent");
        expect(await screen.findByRole("alert")).toHaveTextContent("invalid operation");
        await new Promise((r) => setTimeout(r, 30));
        expect(loads()).toBe(2);
    });

    it("the select sends one operation with a fresh UUID per press, even when repeating a value that just failed", async () => {
        server.submit = () => ({ status: 500, text: "" });
        const user = userEvent.setup();
        await pick(user, "present");
        await screen.findByRole("alert");
        await user.selectOptions(cardSelect(), "absent");
        await user.selectOptions(cardSelect(), "present");
        await waitFor(() => expect(sent("POST", "/results")).toHaveLength(3));
        const ids = sent("POST", "/results").map((c) => c.body.operations[0].operationId);
        expect(new Set(ids).size).toBe(3);
        for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/);
        expect(sent("POST", "/results").map((c) => c.body.operations[0].baseRevision)).toEqual([0, 0, 0]);
        expect(sent("POST", "/results").every((c) => c.body.schemaVersion === 1 && c.body.operations.length === 1)).toBe(true);
    });
});

describe("attendance taps in the marking popup", () => {
    it.each([
        [{ status: "rejected", reason: "temporarily_unavailable" }, `Not saved: ${UNAVAILABLE}`],
        [{ status: "rejected", reason: "unauthorized_or_invalid" }, "Not saved: not allowed or no longer valid"],
        [{ status: "rejected", reason: "class is locked" }, "Not saved: class is locked"],
        [{ status: "rejected" }, "Not saved: Attendance was not saved"],
        [{ status: "conflict" }, "Not saved: Attendance was not saved"],
        [{ status: "conflict", reason: "stale base" }, "Not saved: stale base"],
    ])("receipt %j is shown on the row as %j, and that class is re-read", async (receipt, message) => {
        server.submit = receipts([receipt]);
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        const gets = classGets().length;
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
        expect(dayBtn(dialog, 1, "Fri Sep 4", "present")).toHaveAttribute("aria-pressed", "false");
        await waitFor(() => expect(classGets().length).toBe(gets + 1));
    });

    it("an already_accepted receipt counts as saved (row says Saved, button stays pressed, no re-read); pending_review is a different outcome (review text, button reverts, class re-read)", async () => {
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        const gets = classGets().length;
        server.submit = receipts([{ status: "already_accepted", revision: 1 }]);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await waitFor(() => expect(within(dialog).getByText("Saved")).toBeVisible());
        expect(dayBtn(dialog, 1, "Fri Sep 4", "present")).toHaveAttribute("aria-pressed", "true");
        expect(classGets().length).toBe(gets);
        server.submit = receipts([{ status: "pending_review" }]);
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "present"));
        expect(await within(dialog).findByText("Needs supervisor review. The saved value is unchanged.")).toBeVisible();
        expect(dayBtn(dialog, 2, "Fri Sep 11", "present")).toHaveAttribute("aria-pressed", "false");
        expect(classGets().length).toBe(gets + 1);
    });

    it("an accepted tap is applied to the page from the receipt: the next tap is based on the receipt's revision (or on base + 1 when that is not larger)", async () => {
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        server.submit = receipts([{ status: "accepted", revision: 7 }]);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await waitFor(() => expect(within(dialog).getByText("Saved")).toBeVisible());
        server.submit = receipts([{ status: "accepted", revision: 0 }]);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "absent"));
        await waitFor(() => expect(sent("POST", "/results")).toHaveLength(2));
        expect(sent("POST", "/results")[1].body.operations[0].baseRevision).toBe(7);
        await waitFor(() => expect(within(dialog).getAllByText("Saved")).toHaveLength(1));
        server.submit = receipts([{ status: "already_accepted", revision: 3 }]);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await waitFor(() => expect(sent("POST", "/results")).toHaveLength(3));
        expect(sent("POST", "/results")[2].body.operations[0].baseRevision).toBe(8);
    });

    it("a first tap sends exactly this operation (reviewed literal; the curriculum version is the current catalog version)", async () => {
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "absent"));
        await waitFor(() => expect(sent("POST", "/results")).toHaveLength(1));
        expect(sent("POST", "/results")[0].body).toEqual({
            schemaVersion: 1,
            operations: [{
                operationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
                sessionId: "export-test-session", datasetId: "synthetic-dataset", classId: "class-one", enrollmentId: "enrollment-h",
                recordId: "attendance:enrollment-h:2026-09-11", kind: "attendance", action: "upsert", baseRevision: 0,
                lessonDate: "2026-09-11", curriculumVersion: "reportcards-1235f5a7e24f", payload: { status: "absent" },
            }],
        });
    });

    it("tapping away and back while the first write is in flight sends both, in order, each based on the revision before it", async () => {
        const user = userEvent.setup();
        server.results = results([record({ recordId: `attendance:enrollment-h:${DATE}`, kind: "attendance", payload: { status: "present" }, revision: 2 })]);
        show(false);
        const dialog = await openMark(user);
        const g = gate();
        gates.push({ match: (c) => c.method === "POST", open: g.promise });
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "absent"));
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await act(async () => { g.open(); });
        await waitFor(() => expect(sent("POST", "/results")).toHaveLength(2));
        const ops = sent("POST", "/results").map((c) => c.body.operations[0]);
        expect(ops.map((o: any) => [o.baseRevision, o.payload.status])).toEqual([[2, "absent"], [3, "present"]]);
    });

    it("taps made while a write is in flight are folded: only the latest wanted status is sent next, with the revision the first produced", async () => {
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        const g = gate();
        gates.push({ match: (c) => c.method === "POST", open: g.promise });
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "present")); // -> present (in flight)
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "absent")); // -> absent (waits)
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "present")); // -> present (replaces the wait)
        await new Promise((r) => setTimeout(r, 30));
        expect(sent("POST", "/results")).toHaveLength(1);
        await act(async () => { g.open(); });
        await waitFor(() => expect(within(dialog).getByText("Saved")).toBeVisible());
        // The folded send wants "present", which is what the first request already stored, so nothing more goes out.
        expect(sent("POST", "/results")).toHaveLength(1);
        expect(sent("POST", "/results")[0].body.operations[0]).toMatchObject({ baseRevision: 0, payload: { status: "present" } });
        expect(dayBtn(dialog, 2, "Fri Sep 11", "present")).toHaveAttribute("aria-pressed", "true");
    });

    it("two different statuses in a row are two requests in order: base 0 then base 1", async () => {
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        const g = gate();
        gates.push({ match: (c) => c.method === "POST", open: g.promise });
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "present"));
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "absent"));
        await act(async () => { g.open(); });
        await waitFor(() => expect(sent("POST", "/results")).toHaveLength(2));
        const ops = sent("POST", "/results").map((c) => c.body.operations[0]);
        expect(ops.map((o: any) => [o.baseRevision, o.payload.status])).toEqual([[0, "present"], [1, "absent"]]);
        expect(ops[0].operationId).not.toBe(ops[1].operationId);
        expect(ops[0].recordId).toBe(`attendance:enrollment-h:${DATE2}`);
    });

    it.each([0, 4])("a slow day 1 review keeps the day 2 mark saved over revision %i and its next correction", async revision => {
        const user = userEvent.setup();
        const recordId = `attendance:enrollment-h:${DATE2}`;
        if (revision) {
            server.results = results([record({
                recordId, kind: "attendance", lessonDate: DATE2, payload: { status: "absent" }, revision,
            })]);
        }
        show(false);
        const dialog = await openMark(user);

        // The server takes the class snapshot before day 2 is saved, but delivers it afterwards.
        const reread = gate();
        gates.push({ match: (c) => c.method === "GET" && /classId=class-one/.test(c.url), open: reread.promise });
        server.submit = receipts([{ status: "pending_review", revision: 0 }]);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "absent"));
        await waitFor(() => expect(classGets()).toHaveLength(2));

        server.submit = store;
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "present"));
        expect(await within(dialog).findByText("Saved")).toBeVisible();
        await act(async () => { reread.open(); });
        expect(await within(dialog).findByText(/Needs supervisor review/)).toBeVisible();
        expect(dayBtn(dialog, 2, "Fri Sep 11", "present")).toHaveAttribute("aria-pressed", "true");
        expect(within(dialog).getByText(/Present 1 · Absent 0 · Unmarked 1/)).toBeVisible();

        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "absent"));
        expect(await within(dialog).findByText("Saved")).toBeVisible();
        const writes = sent("POST", "/results");
        expect(writes).toHaveLength(3);
        expect(writes[2].body.operations[0]).toMatchObject({ recordId, baseRevision: revision + 1 });
        expect(classGets()).toHaveLength(2);
    });

    it("keeps the newer attendance history if Progress finishes before the earlier review read", async () => {
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        const review = gate();
        gates.push({ match: c => c.method === "GET" && classGets().length === 2, open: review.promise });
        server.submit = receipts([{ status: "pending_review" }]);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "absent"));
        await waitFor(() => expect(classGets()).toHaveLength(2));
        server.submit = store;
        await user.click(dayBtn(dialog, 2, "Fri Sep 11", "present"));
        await within(dialog).findByText("Saved");
        await user.click(within(dialog).getByRole("button", { name: "Close marking" }));

        const saved = server.results.records[0];
        server.results.history = [{ recordId: saved.recordId, revision: saved.revision, record: saved }];
        await user.click(screen.getByRole("button", { name: "Open skill progress for Harrold" }));
        expect(await screen.findByText("Revision 1 · 2026-09-11")).toBeInTheDocument();
        await act(async () => { review.open(); });
        expect(screen.getByText("Revision 1 · 2026-09-11")).toBeInTheDocument();
        expect(classGets()).toHaveLength(3);
    });

    it("a refused tap on a page where the popup has moved on says so in the page error", async () => {
        const user = userEvent.setup();
        server.submit = receipts([{ status: "rejected", reason: "class is locked" }]);
        const g = gate();
        show(false);
        const dialog = await openMark(user);
        gates.push({ match: (c) => c.method === "POST", open: g.promise });
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await user.click(within(dialog).getByRole("button", { name: /^Next student/ }));
        await screen.findByRole("dialog", { name: /Mark student: Johnny/ });
        await act(async () => { g.open(); });
        expect(await screen.findByText("Attendance for Harrold on Fri, Sep 4 was not saved: class is locked")).toBeVisible();
    });
});

describe("mixed receipts for a swimmer's skill ticks (one request, several operations)", () => {
    const markableTwo = () => {
        const ids = Object.keys(curriculum.criteria as Record<string, string>).filter((id) => id.startsWith("Splash1:1:"));
        server.results = results([1, 2, 3].map((i) => record({
            operationId: `op-j${i}`, recordId: `attempt-j${i}`, enrollmentId: "enrollment-j",
            payload: { skillId: "Splash1:1", createdAt: "2026-09-04T12:00:00Z", submittedAt: "2026-09-04T12:01:00Z", results: ids.map((subskillId) => ({ subskillId, status: "successful" as const })) },
            success: true,
        })));
    };
    async function tickAndLeave(user: ReturnType<typeof userEvent.setup>) {
        markableTwo();
        show(false);
        const dialog = await openMark(user);
        await user.click(within(dialog).getByRole("tab", { name: "Skills" }));
        await user.click(within(dialog).getByRole("checkbox", { name: SK["Splash1:2"] }));
        await user.click(within(dialog).getByRole("button", { name: "Next student: Johnny" }));
        return dialog;
    }

    it("accepted + already_accepted + accepted all count as saved: 'Saved marks for Harrold.' and the popup moves on", async () => {
        server.submit = receipts([{ status: "accepted", revision: 1 }, { status: "already_accepted", revision: 1 }, { status: "accepted", revision: 1 }]);
        const user = userEvent.setup();
        await tickAndLeave(user);
        await screen.findByRole("dialog", { name: "Mark student: Johnny" });
        expect(sent("POST", "/results")[0].body.operations).toHaveLength(3);
    });

    it("mixed delivery advances with the previous swimmer's review notice and does not resubmit on close", async () => {
        server.submit = receipts([{ status: "accepted", revision: 1 }, { status: "already_accepted", revision: 1 }, { status: "pending_review" }]);
        const user = userEvent.setup();
        await tickAndLeave(user);
        expect(await screen.findByText("Saved marks for Harrold; some changes need supervisor review.")).toBeVisible();
        const next = await screen.findByRole("dialog", { name: "Mark student: Johnny" });
        await user.click(within(next).getByRole("button", { name: "Close marking" }));
        await openMark(user);
        await user.click(screen.getByRole("button", { name: "Close marking" }));
        expect(sent("POST", "/results")).toHaveLength(1);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("accepted + already_accepted + rejected without a reason fails as 'Correction rejected', keeps the swimmer on screen, and re-reads the class", async () => {
        server.submit = receipts([{ status: "accepted", revision: 1 }, { status: "already_accepted", revision: 1 }, { status: "rejected" }]);
        const user = userEvent.setup();
        await tickAndLeave(user);
        expect(await screen.findByRole("alert")).toHaveTextContent("Correction rejected");
        expect(screen.queryByRole("dialog", { name: "Mark student: Johnny" })).not.toBeInTheDocument();
        expect(classGets().length).toBeGreaterThanOrEqual(2);
    });

    it("a 'conflict' receipt inside the batch is treated like any refusal: its reason is shown", async () => {
        server.submit = receipts([{ status: "accepted", revision: 1 }, { status: "conflict", reason: "base revision is stale" }, { status: "accepted", revision: 1 }]);
        const user = userEvent.setup();
        await tickAndLeave(user);
        expect(await screen.findByRole("alert")).toHaveTextContent("base revision is stale");
    });

    it("a refusal because the service is temporarily unavailable shows the unavailable text", async () => {
        server.submit = receipts([{ status: "accepted", revision: 1 }, { status: "rejected", reason: "temporarily_unavailable" }, { status: "accepted", revision: 1 }]);
        const user = userEvent.setup();
        await tickAndLeave(user);
        expect(await screen.findByRole("alert")).toHaveTextContent(UNAVAILABLE);
    });

    it("fewer receipts than operations is a failure even when every receipt received is accepted", async () => {
        server.submit = receipts([{ status: "accepted", revision: 1 }, { status: "accepted", revision: 1 }]);
        const user = userEvent.setup();
        await tickAndLeave(user);
        expect(await screen.findByRole("alert")).toHaveTextContent("Correction rejected");
    });

    it("the batch is exactly three attempts for one swimmer in ONE request: ids, base revisions, lesson date and version are all taken from the page", async () => {
        const user = userEvent.setup();
        server.submit = store;
        await tickAndLeave(user);
        await screen.findByRole("dialog", { name: "Mark student: Johnny" });
        const ops = sent("POST", "/results")[0].body.operations;
        expect(sent("POST", "/results")[0].body.schemaVersion).toBe(1);
        expect(ops.map((o: any) => Object.keys(o).sort())).toEqual(Array(3).fill(
            ["action", "baseRevision", "classId", "curriculumVersion", "datasetId", "enrollmentId", "kind", "lessonDate", "operationId", "payload", "recordId", "sessionId"],
        ));
        expect(new Set(ops.map((o: any) => o.operationId)).size).toBe(3);
        expect(new Set(ops.map((o: any) => o.recordId)).size).toBe(3);
        for (const o of ops) expect(o).toMatchObject({ sessionId: session.id, datasetId: "synthetic-dataset", classId: "class-one", enrollmentId: "enrollment-h", kind: "attempt", action: "upsert", baseRevision: 0 });
    });
});

describe("conflict resolution", () => {
    const conflicted = () => {
        const incoming = record({ operationId: "incoming-op", baseRevision: 1 });
        server.results = results([record()], { conflicts: [{ id: "conflict-one", operation: incoming, current: record(), resolved: false }] });
    };

    it("Keep current POSTs {choice, expectedRevision} to /results/conflicts/<id>/resolve and then reloads everything", async () => {
        conflicted();
        const user = userEvent.setup();
        show(true);
        await user.click(await screen.findByRole("button", { name: "Keep current" }));
        await waitFor(() => expect(sent("POST", "/results/conflicts/conflict-one/resolve")).toHaveLength(1));
        expect(sent("POST", "/results/conflicts/conflict-one/resolve")[0].body).toEqual({ choice: "current", expectedRevision: 3 });
        await waitFor(() => expect(loads()).toBe(2));
    });

    it("a refusal (403) shows the permission text, keeps the conflict listed and does not reload", async () => {
        conflicted();
        server.resolve = () => ({ status: 403, text: "no" });
        const user = userEvent.setup();
        show(true);
        await user.click(await screen.findByRole("button", { name: "Accept incoming" }));
        expect(await screen.findByRole("alert")).toHaveTextContent(FORBIDDEN);
        expect(screen.getByRole("button", { name: "Accept incoming" })).toBeVisible();
        await new Promise((r) => setTimeout(r, 30));
        expect(loads()).toBe(1);
    });

    it("a 409 shows the server text and reloads, so a conflict someone else resolved disappears", async () => {
        conflicted();
        server.resolve = () => {
            server.results = results([record()]);
            return { status: 409, text: "This conflict changed or was already resolved. Reload the page to see the latest." };
        };
        const user = userEvent.setup();
        show(true);
        await user.click(await screen.findByRole("button", { name: "Keep current" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("This conflict changed or was already resolved.");
        await waitFor(() => expect(screen.queryByRole("button", { name: "Keep current" })).not.toBeInTheDocument());
    });

    it("an instructor view shows 'Some submissions need supervisor review' for unresolved conflicts and offers no resolve buttons", async () => {
        conflicted();
        show(false);
        expect(await screen.findByText(/Some submissions need supervisor review/)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Keep current" })).not.toBeInTheDocument();
    });
});

describe("refusal for another account (403) and what is retained", () => {
    const LOCAL_A = "Account A Fake Name";
    const pkg = (name: string) => ({
        schemaVersion: 1, kind: "rec-tablet-classes", datasetId: "synthetic-dataset", instructor: "Fake Teacher",
        courses: [{ sourceId, name: "Splash 1", level: "Splash1", startTime: "16:00", location: "Fake pool", lessonDates: [DATE], swimmers: [{ sourceId: "source-h", name }] }],
    });

    it.each([
        ["registry", (s: typeof server) => { s.registryReply = { status: 403, text: "forbidden for this account" }; }],
        ["a class read", (s: typeof server) => { s.classReply = () => ({ status: 403, text: "forbidden for this account" }); }],
    ])("403 on %s shows exactly the permission text and never the server's wording", async (_label, arrange) => {
        arrange(server);
        show(true);
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(FORBIDDEN);
        expect(alert).not.toHaveTextContent("forbidden for this account");
    });

    it("another account's results, names and storage are not read or shown: the new account's page starts empty and its only requests are its own", async () => {
        // Account A has a saved local package; B has none.
        setStorageScope("acct-a");
        localStorage.setItem(`cob:acct-a:result-display-package:${session.id}`, JSON.stringify([pkg(LOCAL_A)]));
        mocks.roster.mockRejectedValue(new Error("No local roster"));
        server.results = results([record({ recordId: `attendance:enrollment-h:${DATE}`, kind: "attendance", payload: { status: "present" } })]);
        const view = render(<ResultsView key="a:s" session={session} supervisor />);
        const input = await screen.findByLabelText(/Load local class package/);
        await waitFor(() => expect(input).toBeEnabled());
        await userEvent.setup().upload(input, new File([JSON.stringify(pkg(LOCAL_A))], "classes.json", { type: "application/json" }));
        expect(await screen.findByText(LOCAL_A, { selector: "strong" })).toBeVisible();

        // Account B signs in: the scope changes, the page is remounted, and the server refuses B.
        setStorageScope("acct-b");
        server.registryReply = { status: 403, text: "nope" };
        const reads: string[] = [];
        const original = localStorage.getItem.bind(localStorage);
        vi.spyOn(localStorage, "getItem").mockImplementation((key: string) => { reads.push(key); return original(key); });
        calls.length = 0;
        view.rerender(<ResultsView key="b:s" session={session} supervisor />);
        expect(await screen.findByRole("alert")).toHaveTextContent(FORBIDDEN);
        expect(screen.queryByText(LOCAL_A)).not.toBeInTheDocument();
        expect(document.body).not.toHaveTextContent(LOCAL_A);
        expect(document.querySelectorAll('[data-component="results-class-card"]')).toHaveLength(0);
        expect(reads.some((k) => k.includes("acct-a"))).toBe(false);
        // B wrote nothing; A's own data is still where A left it (the switch does not erase it).
        expect(Object.keys(Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => [localStorage.key(i), 1]))).filter((k) => k.includes("acct-b"))).toEqual([]);
        expect(localStorage.getItem(`cob:acct-a:result-display-package:${session.id}`)).toContain(LOCAL_A);
        expect(calls.every((c) => c.url.startsWith(`/api/sessions/${session.id}/`))).toBe(true);
        expect(sent("POST", "/results")).toHaveLength(0);
    });

    // characterization: current behaviour, see report
    it("a 403 on a later Refresh of the SAME page keeps everything it had already loaded on screen, with the error above it", async () => {
        server.results = results([record({ recordId: `attendance:enrollment-h:${DATE}`, kind: "attendance", payload: { status: "present" } })]);
        const user = userEvent.setup();
        show(true);
        await lessonDate(user);
        await waitFor(() => expect(cardSelect().value).toBe("present"));
        server.registryReply = { status: 403, text: "revoked" };
        await user.click(screen.getByRole("button", { name: "Refresh submissions" }));
        expect(await screen.findByRole("alert")).toHaveTextContent(FORBIDDEN);
        expect(document.querySelector('[data-class-id="class-one"]')).not.toBeNull();
        expect(cardSelect().value).toBe("present");
    });
});

describe("a simulated server restart", () => {
    it("a tap that fails on a dropped connection then succeeds on the user's second tap: two requests, two operation ids, one stored record, no automatic retry", async () => {
        const user = userEvent.setup();
        server.submit = () => ({ status: 0, network: true });
        show(false);
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        expect(await within(dialog).findByRole("alert")).toHaveTextContent(`Not saved: ${UNAVAILABLE}`);
        await new Promise((r) => setTimeout(r, 50));
        expect(sent("POST", "/results")).toHaveLength(1); // nothing retried by itself
        server.submit = store;
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await waitFor(() => expect(within(dialog).getByText("Saved")).toBeVisible());
        const ops = sent("POST", "/results").map((c) => c.body.operations[0]);
        expect(ops).toHaveLength(2);
        expect(ops[0].operationId).not.toBe(ops[1].operationId);
        expect(ops.map((o: any) => o.baseRevision)).toEqual([0, 0]);
        expect(server.results.records.filter((r) => r.recordId === `attendance:enrollment-h:${DATE}`)).toHaveLength(1);
    });

    // characterization: current behaviour, see report
    it("when the first request was actually stored but its answer was lost, the retry is a NEW operation based on revision 0 again (it is not an idempotent replay)", async () => {
        const user = userEvent.setup();
        server.submit = (c) => { store(c); return { status: 0, network: true }; };
        show(false);
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        await within(dialog).findByRole("alert");
        expect(server.results.records).toHaveLength(1);
        server.submit = (c) => {
            const stored = server.results.records.find((r) => r.recordId === c.body.operations[0].recordId);
            return { status: 200, body: { schemaVersion: 1, receipts: [{ operationId: c.body.operations[0].operationId, status: stored && c.body.operations[0].baseRevision < stored.revision ? "conflict" : "accepted", revision: stored?.revision ?? 1 }] } };
        };
        await user.click(dayBtn(dialog, 1, "Fri Sep 4", "present"));
        expect(await within(dialog).findByText("Not saved: Attendance was not saved")).toBeVisible();
        const ops = sent("POST", "/results").map((c) => c.body.operations[0]);
        expect(ops.map((o: any) => o.baseRevision)).toEqual([0, 0]);
        expect(ops[0].operationId).not.toBe(ops[1].operationId);
    });

    it("a 503 on the first Refresh then a 200 on the second loads normally and clears the error, with each request sent once per press", async () => {
        const user = userEvent.setup();
        server.registryReply = { status: 503, text: "" };
        show(true);
        expect(await screen.findByRole("alert")).toHaveTextContent(UNAVAILABLE);
        server.registryReply = undefined;
        await user.click(screen.getByRole("button", { name: "Refresh submissions" }));
        await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
        expect(document.querySelector('[data-class-id="class-one"]')).not.toBeNull();
        expect(loads()).toBe(2);
        expect(sent("POST", "/results")).toHaveLength(0);
    });
});

describe("device identity on the page", () => {
    const REGISTRY_KEY = `cob:results-sync:rec-tablet-export:${session.id}`;

    it("a supervisor with a malformed local identity still gets the results, plus a warning that names the problem and says to load a class package", async () => {
        localStorage.setItem(REGISTRY_KEY, "{not json");
        server.results = results([record({ recordId: `attendance:enrollment-h:${DATE}`, kind: "attendance", payload: { status: "present" } })]);
        show(true);
        expect(await screen.findByText(/^Load this session’s class package below to resolve names\. /)).toBeVisible();
        expect(document.querySelector('[data-class-id="class-one"]')).not.toBeNull();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(localStorage.getItem(REGISTRY_KEY)).toBe("{not json"); // never repaired or overwritten
        expect(screen.getAllByText(/Unresolved student/).length).toBeGreaterThan(0);
    });

    it("a supervisor with no local identity recovers it from the server on load and keeps it only in memory", async () => {
        show(true);
        await waitFor(() => expect(loadRegistry(session.id)).not.toBeNull());
        expect(localStorage.getItem(REGISTRY_KEY)).toBeNull();
        const stored = loadRegistry(session.id)!;
        expect(stored).toMatchObject({ kind: "rec-tablet-export-ids", sessionId: session.id, datasetId: "synthetic-dataset" });
        expect(Object.values(stored.people).map((p: any) => p.sourceId).sort()).toEqual(["source-h", "source-j"]);
    });

    it("an instructor never recovers, reads or writes the export identity, even when it is malformed (their names come from the roster)", async () => {
        localStorage.setItem(REGISTRY_KEY, "{not json");
        show(false);
        await waitFor(() => expect(document.querySelector('[data-class-id="class-one"]')).not.toBeNull());
        expect(screen.queryByText(/Load this session’s class package/)).not.toBeInTheDocument();
        expect(mocks.roster).toHaveBeenCalledWith(expect.objectContaining({ id: session.id }), true);
        expect(calls.filter((c) => c.url.endsWith("/result-identities"))).toHaveLength(1);
        expect(localStorage.getItem(REGISTRY_KEY)).toBe("{not json");
    });
});
