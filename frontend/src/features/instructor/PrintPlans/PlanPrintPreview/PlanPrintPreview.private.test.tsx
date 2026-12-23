import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../../test/fakeBackend";
import { notifySessionDataWritten } from "../../../../lib/sessionDataEvents";
import type { PrintMode } from "../PrintPlans.logic";
import { usePlanPrintPreviewLogic } from "./PlanPrintPreview.logic";

const m = vi.hoisted(() => ({
    auth: { isGuest: false, user: { id: "account" }, capabilities: { accountId: "account" }, loading: false },
    clear: () => {}, roster: vi.fn(), marking: vi.fn(), combined: vi.fn(), print: vi.fn(), close: vi.fn(), printPdf: vi.fn(),
    workspace: { isLocked: false, accountId: "account", workspace: {}, onClear: (fn: () => void) => { m.clear = fn; return () => {}; } },
}));
vi.mock("../../../../app/providers/AuthContext", () => ({ useAuth: () => m.auth }));
vi.mock("../../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => m.workspace }));
vi.mock("../../../../shared/rosters/privateRoster", () => ({ loadRostersFromWorkspace: m.roster }));
vi.mock("../../../../lib/browser/browserPrint", () => ({
    openPrintWindow: () => ({ close: m.close }), openPdfPrintDialog: m.printPdf,
}));
vi.mock("../../../../workflows/swimming/print/lesson-plan/generateLessonPlanPdf", () => ({
    generateLessonPlanPdf: vi.fn(),
    generateCombinedLessonPlanPdf: async () => ({ title: "Plans", blob: new Blob(["pdf"]) }),
}));
vi.mock("../../../../workflows/swimming/print/attendance/buildSkillMarkingDocument", () => ({ buildCombinedSkillMarkingDocument: m.marking }));
vi.mock("../../../../workflows/swimming/print/attendance/buildLessonPlanMarkingDocument", () => ({ buildLessonPlanMarkingDocument: m.combined }));
vi.mock("../../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printPreparedAttendanceDocument: m.print }));

const endpoint = "POST /api/instructor/sessions/s/plans/read";
const week = "2026-09-01";
const session = { id: "s", session_day: "Mo", weeks: [week] } as never;
const courses = ["a", "b", "c"].map(id => ({ id, code: id, level: "Splash 1" } as never));
const batch = {
    plans: ["c", "a"].map(class_id => ({ class_id, session_id: "s", week, revision: 2, rows: [] })),
    rosters: [{ class_id: "a", revision: 1, enrolmentIds: ["e"] }, { class_id: "c", revision: 0, enrolmentIds: [] }],
};
const doc = () => new DOMParser().parseFromString("<html><body>Private Name</body></html>", "text/html");
const render = (marking = true) => renderHook(({ chosen }) => usePlanPrintPreviewLogic({
    session, courses: chosen, week, combined: true, marking, interleaved: !marking,
}), { initialProps: { chosen: courses }, wrapper: StrictMode });
const preview = (initialProps: PrintMode = "combined") => renderHook((mode: PrintMode) => usePlanPrintPreviewLogic({
    session, courses, week, combined: true, marking: mode === "marking", interleaved: mode === "combined",
}), { initialProps, wrapper: StrictMode });
let backend: ReturnType<typeof installFakeBackend>;
const student = { class_id: "a", enrolment_id: "e", name: "Private Name", phone: "secret", waitlist: false };
beforeEach(() => {
    backend = installFakeBackend();
    m.workspace.accountId = "account";
    m.workspace.isLocked = false;
    m.auth = { isGuest: false, user: { id: "account" }, capabilities: { accountId: "account" }, loading: false };
    m.printPdf.mockReset().mockReturnValue(true);
    m.roster.mockReset().mockResolvedValue({ students: [
        student,
        { ...student, class_id: "c", name: "Other" },
        { ...student, enrolment_id: "inactive", name: "Inactive" },
        { ...student, waitlist: true, name: "Waiting" },
    ] });
    m.marking.mockReset().mockImplementation(doc);
    m.combined.mockReset().mockImplementation(doc);
    m.close.mockReset();
    m.print.mockReset();
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("shares an in-flight read across formats and builds only the selected document", async () => {
    const hold = gate<Response>();
    backend.route(endpoint, () => hold.promise);
    const { result, rerender } = preview();
    await waitFor(() => expect(backend.calls).toHaveLength(1));
    rerender("marking");
    expect(m.roster).not.toHaveBeenCalled();
    await act(async () => hold.release(jsonResponse(batch)));
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    expect(backend.calls).toHaveLength(1);
    expect(m.marking).toHaveBeenCalledTimes(1);
    expect(m.combined).not.toHaveBeenCalled();
});

it("shares the authorized week but reads names locally and always checks access before printing", async () => {
    backend.route(endpoint, () => jsonResponse(batch), () => textResponse("denied", 403));
    const { result, rerender } = preview();
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    m.roster.mockResolvedValue({ students: [{ ...student, name: "Updated" }] });
    rerender("marking");
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    expect(m.marking.mock.calls[0][1][0].students).toEqual([{ name: "Updated" }]);
    expect(backend.calls).toHaveLength(1);
    await act(() => result.current.printPdf());
    expect(result.current.canPrint).toBe(false);
    expect(m.print).not.toHaveBeenCalled();
    expect(backend.calls).toHaveLength(2);
    rerender("combined");
    await waitFor(() => expect(result.current.error).toMatch(/access changed/));
    expect(backend.calls).toHaveLength(3);
});

it("checks only plan revisions for a PDF that omits the marking sheets", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf");
    backend.route(endpoint, () => jsonResponse(batch), () => jsonResponse({ ...batch, rosters: [] }));
    const { result, rerender } = preview();
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    rerender("together");
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    expect(backend.calls).toHaveLength(1);
    await act(() => result.current.printPdf());
    expect(backend.calls[1].body).toMatchObject({ include_rosters: false });
    expect(m.printPdf).toHaveBeenCalledTimes(1);
});

it("requires a new roster check before adding names to a plan-only preview", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf");
    backend.route(endpoint, () => jsonResponse({ ...batch, rosters: [] }), () => textResponse("denied", 403));
    const { result, rerender } = preview("together");
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    rerender("combined");
    await waitFor(() => expect(result.current.error).toMatch(/access changed/));
    expect(backend.calls[1].body).toMatchObject({ include_rosters: true });
    expect(m.roster).not.toHaveBeenCalled();
});

it.each(["blur", "write", "account", "lock", "timeout"])("requires fresh access after %s", async reason => {
    backend.route(endpoint, () => jsonResponse(batch), () => textResponse("denied", 403));
    const { result, rerender } = preview();
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    if (reason === "blur") window.dispatchEvent(new Event("blur"));
    if (reason === "write") notifySessionDataWritten("session");
    if (reason === "account") m.workspace.accountId = "another";
    if (reason === "lock") act(() => m.clear());
    if (reason === "timeout") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5001);
    rerender("marking");
    await waitFor(() => expect(result.current.error).toMatch(/access changed/));
    expect(result.current.canPrint).toBe(false);
    expect(m.roster).toHaveBeenCalledTimes(1);
});

it("stops at a coverage deadline even during an immediate format switch", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const covering = { id: "s", session_day: "Mo", weeks: [week], windowEnd: new Date(now + 1000).toISOString() } as never;
    backend.route(endpoint, () => jsonResponse(batch));
    const { result, rerender } = renderHook((marking: boolean) => usePlanPrintPreviewLogic({
        session: covering, courses, week, combined: true, marking, interleaved: !marking,
    }), { initialProps: false });
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    clock.mockReturnValue(now + 1000);
    rerender(true);
    await waitFor(() => expect(result.current.error).toMatch(/access changed/));
    expect(result.current.canPrint).toBe(false);
    expect(m.roster).toHaveBeenCalledTimes(1);
    expect(backend.calls).toHaveLength(1);
});

for (const mode of ["marking", "combined"] as const) it(`${mode} uses one fresh read for plans, assignment and confirmed IDs, clearing on lock`, async () => {
    backend.route(endpoint, () => jsonResponse(batch));
    const { result } = render(mode === "marking");
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0].body).toEqual({
        classes: ["a", "b", "c"].map(class_id => ({ class_id, weeks: [week] })), include_rosters: true,
    });
    const args = (mode === "marking" ? m.marking : m.combined).mock.calls[0][1];
    expect(args.map((entry: { course: { id: string } }) => entry.course.id)).toEqual(["a", "c"]);
    expect(args[0].students).toEqual([{ name: "Private Name" }]);
    expect(args[1].students).toEqual([]);
    expect(JSON.stringify(args)).not.toMatch(/Other|Inactive|secret|Waiting/);
    act(() => m.clear());
    expect(result.current.canPrint).toBe(false);
    expect(result.current.previewHtml).toBeNull();
});

it("refuses classes that are no longer assigned before reading private names", async () => {
    backend.route(endpoint, () => textResponse("not allowed", 403));
    const { result } = render();
    await waitFor(() => expect(result.current.error).toMatch(/access changed/));
    expect(result.current.canPrint).toBe(false);
    expect(m.roster).not.toHaveBeenCalled();
});

it("refuses ambiguous confirmed identities", async () => {
    backend.route(endpoint, () => jsonResponse(batch));
    m.roster.mockResolvedValue({ students: [student, student] });
    const { result } = render();
    await waitFor(() => expect(result.current.error).toMatch(/duplicate/));
    expect(result.current.canPrint).toBe(false);
});

it("clears the preview immediately when the selected class changes", async () => {
    backend.route(endpoint, () => jsonResponse(batch), () => jsonResponse({ plans: [], rosters: [] }));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    rerender({ chosen: [courses[1]] });
    expect(result.current.canPrint).toBe(false);
    expect(result.current.previewHtml).toBeNull();
    await waitFor(() => expect(result.current.loading).toBe(false));
});

it.each(["plan", "roster", "access"])("stops printing if %s changed after rendering", async kind => {
    const latest = structuredClone(batch);
    if (kind === "plan") latest.plans[0].revision++;
    if (kind === "roster") latest.rosters[0].revision++;
    backend.route(endpoint, () => jsonResponse(batch), () => kind === "access" ? textResponse("denied", 403) : jsonResponse(latest));
    const { result } = render();
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    await act(() => result.current.printPdf());
    expect(backend.calls).toHaveLength(2);
    expect(m.print).not.toHaveBeenCalled();
    expect(m.close).toHaveBeenCalled();
    expect(result.current.error).toMatch(/changed/);
    expect(result.current.previewHtml).toBeNull();
    expect(result.current.canPrint).toBe(false);
});

it("checks again before sending the unchanged preview to print", async () => {
    backend.route(endpoint, () => jsonResponse(batch));
    const { result } = render();
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    await act(() => result.current.printPdf());
    expect(backend.calls).toHaveLength(2);
    expect(m.print).toHaveBeenCalledTimes(1);
});

it("cannot print a private document if the workspace clears during the final check", async () => {
    const hold = gate<Response>();
    backend.route(endpoint, () => jsonResponse(batch), () => hold.promise);
    const { result } = render();
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    const pending = result.current.printPdf();
    act(() => m.clear());
    hold.release(jsonResponse(batch));
    await pending;
    expect(m.print).not.toHaveBeenCalled();
    expect(m.close).toHaveBeenCalled();
});

it("waits for sign-in before beginning a week read", async () => {
    m.auth.loading = true;
    backend.route(endpoint, () => jsonResponse(batch));
    const { result, rerender } = preview();
    expect(result.current.loading).toBe(true);
    expect(result.current.canPrint).toBe(false);
    expect(backend.calls).toEqual([]);
    m.auth.loading = false;
    rerender("combined");
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    expect(backend.calls).toHaveLength(1);
});

it.each(["guest", "stale capabilities", "workspace mismatch", "lock"])(
    "blocks private reads when the current identity is unavailable because of %s",
    async reason => {
        backend.route(endpoint, () => jsonResponse(batch));
        if (reason === "guest") m.auth.isGuest = true;
        if (reason === "stale capabilities") m.auth.capabilities.accountId = "other";
        if (reason === "workspace mismatch") m.workspace.accountId = "other";
        if (reason === "lock") m.workspace.isLocked = true;
        const { result } = preview();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.error).toMatch(/access changed|roster is ready/);
        expect(result.current.canPrint).toBe(false);
        expect(result.current.previewHtml).toBeNull();
        expect(backend.calls).toEqual([]);
        expect(m.roster).not.toHaveBeenCalled();
    },
);

it("a private roster without rows leaves the sheets blank even if guest rows use the same codes", async () => {
    const { setStudentsForDay } = await import("../../../../lib/storage/storage");
    const { setStorageScope } = await import("../../../../lib/storage/storageScope");
    setStorageScope("guest");
    setStudentsForDay("Mo", [{ ...student, id: "guest", code: "a", name: "Old roster" } as never], "s");
    backend.route(endpoint, () => jsonResponse(batch));
    m.roster.mockResolvedValue(null);
    const { result } = render();
    await waitFor(() => expect(result.current.canPrint).toBe(true));
    expect(m.marking.mock.calls[0][1].map((entry: { students: unknown[] }) => entry.students)).toEqual([[], []]);
    expect(m.roster).toHaveBeenCalledWith({ sessionId: "s", workspace: m.workspace });
    expect(backend.calls).toHaveLength(1);
});

it("discards late private rows if account capabilities change during the local read", async () => {
    const rows = gate<{ students: (typeof student)[] }>();
    backend.route(endpoint, () => jsonResponse(batch));
    m.roster.mockReturnValue(rows.promise);
    const { result, rerender } = preview();
    await waitFor(() => expect(m.roster).toHaveBeenCalledTimes(1));
    m.auth.capabilities.accountId = "other";
    rerender("combined");
    await act(async () => rows.release({ students: [student] }));
    await waitFor(() => expect(result.current.error).toMatch(/access changed/));
    expect(result.current.previewHtml).toBeNull();
    expect(result.current.canPrint).toBe(false);
    expect(m.combined).not.toHaveBeenCalled();
    expect(backend.calls).toHaveLength(1);
});
