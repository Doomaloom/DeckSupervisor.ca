// Plan F5 row 6: "Never refresh merely to print." Opening the print dialog, switching its tabs, printing completed sheets,
// printing report cards, a failed print and a blocked popup make ZERO requests of any kind (no reads, no writes), for the
// supervisor view and the assigned-instructor view. Written before the read migration and unchanged by it.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResultsView } from "../Results.component";
import { session, classes, students } from "../../../test/deviceExportFixtures";
import { buildCourses, type ExportCourse } from "../../decksupervisor/DeviceExport/services/exportPackage";
import { courseSourceId, privateRoster, programId, reportCardForms } from "./resultsFixtures";
import { installLocalStorage } from "../../../test/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { CURRENT_CURRICULUM_VERSION } from "../../../workflows/swimming/curriculum/results/translate";
import type { ResultRegistry } from "../../../lib/api/results/results";

const mocks = vi.hoisted(() => ({ roster: vi.fn(), popup: vi.fn(), print: vi.fn(), cards: vi.fn() }));
vi.mock("../../../shared/rosters/privateRoster", () => ({ loadRostersFromWorkspace: mocks.roster }));
vi.mock("../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({ openAttendancePrintWindow: mocks.popup }));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: mocks.print }));
vi.mock("../../../workflows/swimming/report-cards/reportCards", async (original) => {
    const real = await original<typeof import("../../../workflows/swimming/report-cards/reportCards")>();
    return { ...real, printReportCards: mocks.cards };
});

const sourceId = courseSourceId(session.id, "004201");
let course: ExportCourse;
let requests: string[];
const attempt = (i: number) => ({
    operationId: `op-${i}`, sessionId: session.id, datasetId: "synthetic-dataset", classId: "class-one", enrollmentId: "enrollment-h", recordId: `ok-${i}`,
    kind: "attempt", action: "upsert", baseRevision: 0, lessonDate: "2026-09-04", curriculumVersion: CURRENT_CURRICULUM_VERSION,
    payload: { skillId: "Splash1:1", createdAt: "2026-09-04T12:00:00Z", submittedAt: "2026-09-04T12:01:00Z", results: [{ subskillId: "Splash1:1:1", status: "successful" }] },
    revision: 3, deleted: false, success: true, updatedAt: "2026-09-04T12:01:00Z",
});

beforeEach(async () => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    localStorage.clear();
    setStorageScope("results-print-noreads");
    course = buildCourses(session, classes, students).find((c) => c.code === "004201")!;
    const registry: ResultRegistry = {
        schemaVersion: 1, sessionId: session.id, datasetId: "synthetic-dataset",
        courses: [{ sourceId, classId: "class-one", instructorId: "instructor-one", lessonDates: ["2026-09-04"], swimmers: [
            { sourceId: "source-h", enrollmentId: "enrollment-h", matchKey: "key-harrold" },
            { sourceId: "source-j", enrollmentId: "enrollment-j", matchKey: "key-johnny" },
        ] }],
    };
    requests = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requests.push(`${init?.method ?? "GET"} ${url.replace(`/api/sessions/${session.id}`, "")}`);
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
        if (url.endsWith("/result-identities")) return json(registry);
        if (url.endsWith("/results/read")) return json({ schemaVersion: 1, records: [1, 2, 3].map(attempt), conflicts: [], history: [] });
        if (url.includes("/sessions/current/")) return json({session:{id:session.id, program_id:programId}});
        if (url.endsWith("/report-card-forms/"+programId)) return json(reportCardForms());
        return new Response("unexpected", { status: 500 });
    }));
    mocks.roster.mockReset().mockImplementation(async () => privateRoster(course));
    mocks.popup.mockReset().mockReturnValue({ close: vi.fn() });
    mocks.print.mockReset().mockResolvedValue({ status: "printed" });
    mocks.cards.mockReset().mockResolvedValue(undefined);
});

describe.each([
    ["supervisor", { supervisor: true }],
    ["instructor", { supervisor: false, ownClassIds: ["class-one"] }],
])("%s view", (_role, props) => {
    const loaded = async () => {
        render(<ResultsView session={{ ...session, instructors: [{ id: "instructor-one", name: "Linked Teacher" }] }} {...props} />);
        if (props.supervisor) await userEvent.setup().click(await screen.findByRole("button", { name: "Attendance and skills" }));
        const open = await screen.findByRole("button", { name: "Print for 004201" });
        await waitFor(() => expect(open).toBeEnabled());
        await waitFor(() => expect(screen.getByRole("button", { name: "Refresh submissions" })).toBeEnabled());
        return open;
    };

    it("opening, switching and closing the print dialog sends no request", async () => {
        const user = userEvent.setup();
        const open = await loaded();
        const before = requests.length;
        expect(before).toBeGreaterThan(1);
        await user.click(open);
        const dialog = within(await screen.findByRole("dialog", { name: /^Print: / }));
        await user.click(dialog.getByRole("tab", { name: "Attendance" }));
        await user.click(dialog.getByRole("tab", { name: "Report Card" }));
        await user.click(dialog.getByRole("button", { name: /^Close/ }));
        expect(requests).toHaveLength(before);
    });

    it("only a report card print verifies the program and form, with no further roster or results reads", async () => {
        const user = userEvent.setup();
        const localInstructor = props.supervisor ? "" : "Local Teacher";
        course = { ...course, instructor: localInstructor };
        const expectedInstructor = localInstructor || "Linked Teacher";
        const open = await loaded();
        const before = requests.length;
        const printNow = async (tab: "Attendance" | "Report Card") => {
            await user.click(open);
            const dialog = within(await screen.findByRole("dialog", { name: /^Print: / }));
            await user.click(dialog.getByRole("tab", { name: tab }));
            await user.click(dialog.getByRole("button", { name: /^Print (report card|attendance sheet)/ }));
        };
        await printNow("Attendance");
        await waitFor(() => expect(mocks.print).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Print: / })).not.toBeInTheDocument());
        await printNow("Report Card");
        await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Print: / })).not.toBeInTheDocument());
        expect(mocks.print.mock.calls[0][0].rosters[0].roster.instructor).toBe(expectedInstructor);
        expect(mocks.cards.mock.calls[0][0]).toContain('>' + expectedInstructor + '</span>');
        expect(course.instructor).toBe(localInstructor);
        mocks.print.mockResolvedValue({ status: "failed", error: new Error("Template failed to load") });
        await printNow("Attendance");
        expect(await screen.findByRole("alert")).toHaveTextContent("Template failed to load");
        await user.click(within(screen.getByRole("dialog", { name: /^Print: / })).getByRole("button", { name: /^Close/ }));
        mocks.popup.mockReturnValue(null);
        await printNow("Attendance");
        expect(await screen.findByRole("alert")).toHaveTextContent("Allow popups to print completed sheets.");
        expect(requests.slice(before)).toEqual([
            "GET /api/sessions/current/"+session.id,
            "GET /api/report-card-forms/"+programId,
        ]);
    });
});
