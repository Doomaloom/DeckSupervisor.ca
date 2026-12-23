// Characterization tests: pin CURRENT behaviour of the lesson-plan print preview hook: what is fetched and built,
// object URL lifetime, popup order and the exact error texts.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlanPrintPreviewLogic } from "./PlanPrintPreview.logic";

const m = vi.hoisted(() => ({
    events: [] as string[],
    readPlans: vi.fn(),
    single: vi.fn(),
    combined: vi.fn(),
    marking: vi.fn(),
    interleaved: vi.fn(),
    roster: vi.fn(),
    workspace: { accountId: "account", workspace: {}, isLocked: false, onClear: () => () => {} },
    printPrepared: vi.fn(),
}));
vi.mock("../../../../app/providers/AuthContext", () => ({
    useAuth: () => ({
        isGuest: false,
        user: { id: "account" },
        capabilities: { accountId: "account" },
        loading: false,
    }),
}));
vi.mock("../../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => m.workspace }));
vi.mock("../../../../lib/api/staffing/lessonPlanBatch", () => ({ fetchFreshLessonPlans: m.readPlans }));
vi.mock("../../../../workflows/swimming/print/lesson-plan/generateLessonPlanPdf", () => ({ generateLessonPlanPdf: m.single, generateCombinedLessonPlanPdf: m.combined }));
vi.mock("../../../../workflows/swimming/print/attendance/buildSkillMarkingDocument", () => ({ buildCombinedSkillMarkingDocument: m.marking }));
vi.mock("../../../../workflows/swimming/print/attendance/buildLessonPlanMarkingDocument", () => ({ buildLessonPlanMarkingDocument: m.interleaved }));
vi.mock("../../../../shared/rosters/privateRoster", () => ({ loadRostersFromWorkspace: m.roster }));
vi.mock("../../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printPreparedAttendanceDocument: m.printPrepared }));

const session = { id: "s1", session_day: "Mo", weeks: ["2026-10-05"] } as never;
const courseA = { id: "c1", code: "A", level: "Splash 1" } as never;
const courseB = { id: "c2", code: "B", level: "Splash 2A" } as never;
const plan = (week: string, class_id = "c1") => ({ session_id: "s1", class_id, revision: 1, week, rows: [{ skill: "Floating" }] });
const artifact = { blob: new Blob(["pdf"], { type: "application/pdf" }), title: "Lesson Plan", filename: "lesson-plan.pdf" };
const html = (title: string, body = "x") => new DOMParser().parseFromString(`<html><head><title>${title}</title></head><body>${body}</body></html>`, "text/html");
let popup: { name: string; document: { open: ReturnType<typeof vi.fn>; write: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }; addEventListener: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };
let urlCounter: number;

const settle = async () => {
    await act(async () => {
        for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    });
};
const render = (props: Partial<Parameters<typeof usePlanPrintPreviewLogic>[0]> = {}) =>
    renderHook((p: Parameters<typeof usePlanPrintPreviewLogic>[0]) => usePlanPrintPreviewLogic(p), {
        initialProps: { session, courses: [courseA], week: "2026-10-05", combined: false, ...props },
    });

beforeEach(() => {
    m.events.length = 0;
    urlCounter = 0;
    popup = { name: "popup", document: { open: vi.fn(), write: vi.fn(), close: vi.fn() }, addEventListener: vi.fn(), focus: vi.fn(), close: vi.fn() };
    vi.spyOn(window, "open").mockImplementation(() => { m.events.push("window.open"); return popup as unknown as Window; });
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:plan-${++urlCounter}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    m.readPlans.mockReset().mockImplementation(async (_session: string, classes: {class_id: string; weeks: string[]}[], options: {includeRosters: boolean}) => ({
        plans: classes.map(({ class_id, weeks }) => plan(weeks[0], class_id)),
        rosters: options.includeRosters ? classes.map(({ class_id }) => ({ class_id, revision: 1, enrolmentIds: ["e-" + class_id] })) : [],
    }));
    m.single.mockReset().mockResolvedValue(artifact);
    m.combined.mockReset().mockResolvedValue(artifact);
    m.marking.mockReset().mockImplementation(() => html("Marking sheets"));
    m.interleaved.mockReset().mockImplementation(() => html("Plans and marking"));
    m.roster.mockReset().mockResolvedValue({ students: [
        { class_id: "c1", enrolment_id: "e-c1", name: "Avery Example" },
        { class_id: "c2", enrolment_id: "e-c2", name: "Blair Example" },
    ] });
    m.printPrepared.mockReset().mockImplementation(async () => { m.events.push("printPrepared"); });
});
afterEach(() => vi.restoreAllMocks());

describe("what is fetched and built", () => {
    it("reads all selected classes for one week in a single batch and builds a single PDF from the first saved plan", async () => {
        const { result } = render({ courses: [courseA, courseB] });
        await settle();
        expect(m.readPlans).toHaveBeenCalledOnce();
        expect(m.readPlans).toHaveBeenCalledWith("s1", [
            { class_id: "c1", weeks: ["2026-10-05"] }, { class_id: "c2", weeks: ["2026-10-05"] },
        ], { includeRosters: false, signal: expect.any(AbortSignal) });
        expect(m.roster).not.toHaveBeenCalled();
        expect(m.single).toHaveBeenCalledWith(session, courseA, plan("2026-10-05"));
        expect(m.combined).not.toHaveBeenCalled();
        expect(result.current.previewUrl).toBe("blob:plan-1");
        expect(result.current.canPrint).toBe(true);
        expect(result.current.loading).toBe(false);
    });

    it("combined: passes only the courses that have a saved plan, in order, to the combined generator", async () => {
        m.readPlans.mockResolvedValue({ plans: [plan("2026-10-05", "c2")], rosters: [] });
        render({ courses: [courseA, courseB], combined: true });
        await settle();
        expect(m.combined).toHaveBeenCalledWith(session, [{ course: courseB, plan: plan("2026-10-05", "c2") }]);
        expect(m.single).not.toHaveBeenCalled();
    });

    it("marking: builds the combined skill marking document with students loaded per course; previewHtml is '<!doctype html>' + outerHTML", async () => {
        const { result } = render({ courses: [courseA, courseB], marking: true });
        await settle();
        expect(m.roster).toHaveBeenCalledOnce();
        expect(m.roster).toHaveBeenCalledWith({ sessionId: "s1", workspace: m.workspace });
        expect(m.marking.mock.calls[0]).toEqual([session, [
            { course: courseA, plan: plan("2026-10-05"), students: [{ name: "Avery Example" }] },
            { course: courseB, plan: plan("2026-10-05", "c2"), students: [{ name: "Blair Example" }] },
        ]]);
        expect(m.interleaved).not.toHaveBeenCalled();
        expect(result.current.previewHtml).toBe('<!doctype html><html><head><title>Marking sheets</title></head><body>x</body></html>');
        expect(result.current.previewUrl).toBeNull();
        expect(URL.createObjectURL).not.toHaveBeenCalled();
        expect(m.single).not.toHaveBeenCalled();
    });

    it("interleaved wins over marking when both are set", async () => {
        render({ marking: true, interleaved: true });
        await settle();
        expect(m.interleaved).toHaveBeenCalledTimes(1);
        expect(m.marking).not.toHaveBeenCalled();
    });

    it("no saved plan: no document, no URL, no error, loading ends and printing is not offered", async () => {
        m.readPlans.mockResolvedValue({ plans: [], rosters: [] });
        const { result } = render();
        await settle();
        expect(result.current).toMatchObject({ canPrint: false, previewUrl: null, previewHtml: null, error: "", loading: false });
        expect(URL.createObjectURL).not.toHaveBeenCalled();
    });
});

describe("object URL lifetime", () => {
    it("is revoked when the week changes (and a new one is created), and on unmount", async () => {
        const { result, rerender, unmount } = render();
        await settle();
        expect(result.current.previewUrl).toBe("blob:plan-1");
        rerender({ session, courses: [courseA], week: "2026-10-12", combined: false });
        expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:plan-1");
        await settle();
        expect(result.current.previewUrl).toBe("blob:plan-2");
        unmount();
        expect(URL.revokeObjectURL).toHaveBeenLastCalledWith("blob:plan-2");
        expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    });

    it("an inactive (superseded) load never creates a URL", async () => {
        let release!: (value: unknown) => void;
        m.single.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
        const { unmount } = render();
        await settle();
        unmount();
        await act(async () => { release(artifact); });
        await settle();
        expect(URL.createObjectURL).not.toHaveBeenCalled();
    });

    it("failure creates no URL: the message of an Error, or the generic text", async () => {
        m.single.mockRejectedValueOnce(new Error("Renderer offline"));
        const first = render();
        await settle();
        expect(first.result.current.error).toBe("Renderer offline");
        expect(first.result.current.loading).toBe(false);
        m.readPlans.mockRejectedValueOnce("nope");
        const second = render();
        await settle();
        expect(second.result.current.error).toBe("Unable to load the lesson plan preview.");
        expect(URL.createObjectURL).not.toHaveBeenCalled();
    });

    it("setRetry reloads and clears the error", async () => {
        m.single.mockRejectedValueOnce(new Error("Renderer offline"));
        const { result } = render();
        await settle();
        expect(result.current.error).toBe("Renderer offline");
        act(() => { result.current.setRetry((value: number) => value + 1); });
        await settle();
        expect(result.current.error).toBe("");
        expect(result.current.previewUrl).toBe("blob:plan-1");
    });
});

describe("printing", () => {
    it("PDF: window.open runs synchronously in the click handler, titled with the artifact; the viewer then gets the file name", async () => {
        const { result } = render();
        await settle();
        let pending!: Promise<void>;
        act(() => { pending = result.current.printPdf(); });
        expect(m.events).toEqual(["window.open"]);
        expect(window.open).toHaveBeenCalledWith("", "_blank");
        expect(popup.document.write.mock.calls[0][0]).toBe('<title>Lesson Plan</title><p style="font-family: sans-serif;">Preparing PDF...</p>');
        await act(async () => { await pending; });
        // The viewer was written into the same window; its blob URL is a File named after the artifact.
        const file = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0] as File;
        expect(file.name).toBe("lesson-plan.pdf");
        expect(popup.document.write.mock.calls[1][0]).toContain("<title>Lesson Plan</title>");
        expect(result.current.error).toBe("");
    });

    it("PDF: a blocked popup sets 'Allow popups to print your PDF.' and does nothing else", async () => {
        const { result } = render();
        await settle();
        (window.open as unknown as ReturnType<typeof vi.fn>).mockReturnValue(null);
        await act(async () => { await result.current.printPdf(); });
        expect(result.current.error).toBe("Allow popups to print your PDF.");
        expect(result.current.canPrint).toBe(true);
        expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    });

    it("printPdf with nothing loaded does nothing and opens no window", async () => {
        m.readPlans.mockResolvedValue({ plans: [], rosters: [] });
        const { result } = render();
        await settle();
        await act(async () => { await result.current.printPdf(); });
        expect(window.open).not.toHaveBeenCalled();
    });

    it("document: window.open (titled with the document title) runs before the dynamic import and print", async () => {
        const { result } = render({ marking: true });
        await settle();
        let pending!: Promise<void>;
        act(() => { pending = result.current.printPdf(); });
        expect(m.events).toEqual(["window.open"]);
        expect(popup.document.write.mock.calls[0][0]).toBe('<title>Marking sheets</title><p style="font-family: sans-serif;">Preparing PDF...</p>');
        await act(async () => { await pending; });
        expect(m.events).toEqual(["window.open", "printPrepared"]);
        expect(m.printPrepared.mock.calls[0][1]).toBe(popup);
        expect(popup.close).not.toHaveBeenCalled();
    });

    it("document: a blocked popup sets the PDF popup text (same wording as for a PDF)", async () => {
        const { result } = render({ marking: true });
        await settle();
        (window.open as unknown as ReturnType<typeof vi.fn>).mockReturnValue(null);
        await act(async () => { await result.current.printPdf(); });
        expect(result.current.error).toBe("Allow popups to print your PDF.");
        expect(m.printPrepared).not.toHaveBeenCalled();
    });

    it("document: a print failure closes the window and shows the message, or the generic text", async () => {
        const { result } = render({ marking: true });
        await settle();
        m.printPrepared.mockRejectedValueOnce(new Error("Layout timed out"));
        await act(async () => { await result.current.printPdf(); });
        expect(result.current.error).toBe("Layout timed out");
        expect(popup.close).toHaveBeenCalledTimes(1);
        m.printPrepared.mockRejectedValueOnce("odd");
        await act(async () => { await result.current.printPdf(); });
        expect(result.current.error).toBe("Unable to print the prepared sheets.");
        expect(popup.close).toHaveBeenCalledTimes(2);
    });
});
