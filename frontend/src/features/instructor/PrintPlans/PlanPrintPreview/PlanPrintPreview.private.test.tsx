import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../../test/fakeBackend";
import { usePlanPrintPreviewLogic } from "./PlanPrintPreview.logic";

const m = vi.hoisted(() => ({
    clear: () => {}, roster: vi.fn(), marking: vi.fn(), combined: vi.fn(), print: vi.fn(), close: vi.fn(),
    workspace: { isLocked: false, accountId: "account", workspace: {}, onClear: (fn: () => void) => { m.clear = fn; return () => {}; } },
}));
vi.mock("../../../../app/providers/AuthContext", () => ({ useAuth: () => ({ capabilities: {}, loading: false }) }));
vi.mock("../../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => m.workspace }));
vi.mock("../../../../shared/rosters/privateRoster", () => ({ loadRostersFromWorkspace: m.roster }));
vi.mock("../../../../lib/browser/browserPrint", () => ({ openPrintWindow: () => ({ close: m.close }) }));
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
let backend: ReturnType<typeof installFakeBackend>;
const student = { class_id: "a", enrolment_id: "e", name: "Private Name", phone: "secret", waitlist: false };
beforeEach(() => {
    backend = installFakeBackend();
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
afterEach(() => vi.unstubAllGlobals());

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
