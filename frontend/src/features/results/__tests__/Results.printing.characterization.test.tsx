// Characterization tests: pin CURRENT print behaviour of the Results page: popup order, titles, blocked-popup and
// failure texts, what is left open, and the report-card HTML including the pre-printed alignment setting.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import type { ResultRecord, ResultRegistry, Results } from "../../../lib/api/results/results";

const mocks = vi.hoisted(() => ({ roster: vi.fn(), popup: vi.fn(), print: vi.fn(), cards: vi.fn() }));
vi.mock("../../../shared/rosters/privateRoster", () => ({ loadRostersFromWorkspace: mocks.roster }));
vi.mock("../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({ openAttendancePrintWindow: mocks.popup }));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: mocks.print }));
vi.mock("../../../workflows/swimming/report-cards/reportCards", async (original) => {
    const real = await original<typeof import("../../../workflows/swimming/report-cards/reportCards")>();
    const map = {
        level: "Splash1", images: { outside: "s1-outside.jpg", inside: "s1-inside.jpg" }, fields: { participant: { page: "outside", x: 70, y: 72 } },
        nextLevel: [{ level: "Splash1", page: "outside", x: 36, y: 20 }, { level: "Splash2A", page: "outside", x: 36, y: 24 }],
        criteria: { "Splash1:1:1": { page: "inside", x: 4, y: 13 } },
    };
    return { ...real, reportCardMap: (id: string) => (id === "Splash1" ? map : undefined), printReportCards: mocks.cards };
});

const DATE = "2026-09-04";
const V = CURRENT_CURRICULUM_VERSION;
const sourceId = courseSourceId(session.id, "004201");
let course: ExportCourse;
let johnnyKey: string;
let harroldKey: string;
let results: Results;

const record = (over: Partial<ResultRecord> = {}): ResultRecord => ({
    operationId: "op", sessionId: session.id, datasetId: "synthetic-dataset", classId: "class-one", enrollmentId: "enrollment-h", recordId: "attempt-one",
    kind: "attempt", action: "upsert", baseRevision: 0, lessonDate: DATE, curriculumVersion: V,
    payload: { skillId: "Splash1:1", createdAt: "2026-09-04T12:00:00Z", submittedAt: "2026-09-04T12:01:00Z", results: [{ subskillId: "Splash1:1:1", status: "successful" }] },
    revision: 3, deleted: false, success: true, updatedAt: "2026-09-04T12:01:00Z", ...over,
} as ResultRecord);
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });

beforeEach(async () => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    localStorage.clear();
    setStorageScope("results-printing");
    course = buildCourses(session, classes, students).find((c) => c.code === "004201")!;
    harroldKey = "key-harrold";
    johnnyKey = "key-johnny";
    const registry: ResultRegistry = {
        schemaVersion: 1, sessionId: session.id, datasetId: "synthetic-dataset",
        courses: [{ sourceId, classId: "class-one", instructorId: "instructor-one", lessonDates: [DATE, "2026-09-11"], swimmers: [
            { sourceId: "source-h", enrollmentId: "enrollment-h", matchKey: harroldKey },
            { sourceId: "source-j", enrollmentId: "enrollment-j", matchKey: johnnyKey },
        ] }],
    };
    results = { schemaVersion: 1, records: [1, 2, 3].map((i) => record({ recordId: `ok-${i}` })), history: [], conflicts: [] };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/result-identities") && method === "GET") return json(registry);
        if (url.endsWith("/results/read")) return json(results);
        if (url.includes("/sessions/current/")) return json({session:{id:session.id, program_id:programId}});
        if (url.endsWith("/report-card-forms/"+programId)) return json(reportCardForms());
        return json({}, 500);
    }));
    mocks.roster.mockReset().mockImplementation(async () => privateRoster(course));
    mocks.popup.mockReset().mockReturnValue({ close: vi.fn() });
    mocks.print.mockReset().mockResolvedValue({ status: "printed" });
    mocks.cards.mockReset().mockResolvedValue(undefined);
});

const show = () => render(<ResultsView session={session} supervisor />);
async function openDialog(user: ReturnType<typeof userEvent.setup>, open: string, tab: "report" | "attendance") {
    await user.click(await screen.findByRole("button", { name: "Attendance and skills" }));
    const button = await screen.findByRole("button", { name: open });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    const dialog = within(await screen.findByRole("dialog", { name: /^Print: / }));
    if (tab === "attendance") await user.click(dialog.getByRole("tab", { name: "Attendance" }));
    return dialog;
}
const printButton = (dialog: ReturnType<typeof within>) => dialog.getByRole("button", { name: /^Print (report card|attendance sheet)/ });
const cardDocument = (index = 0) => new DOMParser().parseFromString(mocks.cards.mock.calls[index][0], "text/html");

describe("completed sheets (Attendance tab)", () => {
    it("opens the print window synchronously in the click handler and titles it 'Completed sheet – <code>' for a class (en dash)", async () => {
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "attendance");
        fireEvent.click(printButton(dialog));
        // Nothing awaited since the click: the popup is already open.
        expect(mocks.popup.mock.calls).toEqual([["Completed sheet – 004201"]]);
        expect(mocks.print).not.toHaveBeenCalled();
        await waitFor(() => expect(mocks.print).toHaveBeenCalledTimes(1));
        const [request, popup, options] = mocks.print.mock.calls[0];
        expect(popup).toBe(mocks.popup.mock.results[0].value);
        expect(options).toBeUndefined();
        expect(request.title).toBe("Completed sheet – 004201");
        expect(request.session).toBe("Fall 2026");
        await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Print: / })).not.toBeInTheDocument());
    });

    it("a blocked popup shows 'Allow popups to print completed sheets.' in the dialog and leaves the dialog open", async () => {
        mocks.popup.mockReturnValue(null);
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "attendance");
        await user.click(printButton(dialog));
        expect(await screen.findByRole("alert")).toHaveTextContent("Allow popups to print completed sheets.");
        expect(mocks.print).not.toHaveBeenCalled();
        expect(screen.getByRole("dialog", { name: /^Print: / })).toBeVisible();
    });

    it("a failed print shows the error in the dialog and does not close the popup from this page", async () => {
        const popup = { close: vi.fn() };
        mocks.popup.mockReturnValue(popup);
        mocks.print.mockResolvedValue({ status: "failed", error: new Error("Template failed to load") });
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "attendance");
        await user.click(printButton(dialog));
        expect(await screen.findByRole("alert")).toHaveTextContent("Template failed to load");
        // characterization: current behaviour, see report
        expect(popup.close).not.toHaveBeenCalled();
        expect(screen.getByRole("dialog", { name: /^Print: / })).toBeVisible();
    });

    it("a 'popup-blocked' result (never produced by printAttendanceHtml today) shows the completed-sheets popup text", async () => {
        mocks.print.mockResolvedValue({ status: "popup-blocked" });
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "attendance");
        await user.click(printButton(dialog));
        expect(await screen.findByRole("alert")).toHaveTextContent("Allow popups to print completed sheets.");
    });

    it("the page-level Print is a batch: popup title 'Completed sheets – all instructors' and the summary notice", async () => {
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print", "attendance");
        await user.click(printButton(dialog));
        await waitFor(() => expect(mocks.print).toHaveBeenCalledTimes(1));
        expect(mocks.popup.mock.calls).toEqual([["Completed sheets – all instructors"]]);
        expect(await screen.findByText("Printed 1 of 1 classes.")).toBeVisible();
    });
});

describe("report cards", () => {
    it("opens the popup synchronously with the title 'Report cards – <code>' and hands the HTML and that popup to printReportCards", async () => {
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "report");
        fireEvent.click(printButton(dialog));
        expect(mocks.popup.mock.calls).toEqual([["Report cards – 004201"]]);
        await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
        expect(mocks.cards.mock.calls[0][1]).toBe(mocks.popup.mock.results[0].value);
        expect(mocks.cards.mock.calls[0]).toHaveLength(2);
        expect(cardDocument().title).toBe("Report cards – 004201");
    });

    it("a single swimmer uses 'Report card – <name>' (no plural) and prints only that swimmer", async () => {
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print report card for Harrold", "report");
        await user.click(printButton(dialog));
        await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
        expect(mocks.popup.mock.calls).toEqual([["Report card – Harrold"]]);
        expect([...cardDocument().querySelectorAll('[data-field="participant"]')].map((f) => f.textContent)).toEqual(["Harrold"]);
    });

    it("a blocked popup shows 'Allow popups to print report cards.' and never calls printReportCards", async () => {
        mocks.popup.mockReturnValue(null);
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "report");
        await user.click(printButton(dialog));
        expect(await screen.findByRole("alert")).toHaveTextContent("Allow popups to print report cards.");
        expect(mocks.cards).not.toHaveBeenCalled();
    });

    it("a printReportCards failure (scans not loading) shows its message in the dialog and closes the empty popup", async () => {
        const popup = { close: vi.fn() };
        mocks.popup.mockReturnValue(popup);
        mocks.cards.mockRejectedValue(new Error("Report card scans took too long to load."));
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "report");
        await user.click(printButton(dialog));
        expect(await screen.findByRole("alert")).toHaveTextContent("Report card scans took too long to load.");
        // characterization: current behaviour, see report
        expect(popup.close).toHaveBeenCalledOnce();
    });

    it("blank paper embeds the scans from the page origin and applies no alignment even when one is saved", async () => {
        localStorage.setItem("decksupervisor.reportCardAlign", JSON.stringify({ frontX: 2, frontY: 3, insideX: -1, insideY: 1, stretch: 101 }));
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "report");
        await user.click(printButton(dialog));
        await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
        const doc = cardDocument();
        expect([...doc.querySelectorAll("img.rc-scan")].map((img) => img.getAttribute("src"))).toEqual([
            `${window.location.origin}/report-cards/s1-outside.jpg`, `${window.location.origin}/report-cards/s1-inside.jpg`,
            `${window.location.origin}/report-cards/s1-outside.jpg`, `${window.location.origin}/report-cards/s1-inside.jpg`,
        ]);
        expect([...doc.querySelectorAll(".rc-sheet")].map((sheet) => sheet.getAttribute("style"))).toEqual([null, null, null, null]);
    });

    it("pre-printed paper reads the saved alignment (decksupervisor.reportCardAlign): outside pages use the front offsets, inside pages the inside offsets, all stretched", async () => {
        localStorage.setItem("decksupervisor.reportCardAlign", JSON.stringify({ frontX: 2, frontY: 3, insideX: -1, insideY: 1, stretch: 101 }));
        const user = userEvent.setup();
        show();
        const dialog = await openDialog(user, "Print for 004201", "report");
        await user.selectOptions(dialog.getByLabelText("Report card paper"), "preprinted");
        await user.click(printButton(dialog));
        await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
        const doc = cardDocument();
        expect(doc.querySelectorAll("img")).toHaveLength(0);
        const pages = [...doc.querySelectorAll(".rc-page")];
        expect(pages.map((page) => page.getAttribute("data-side"))).toEqual(["outside", "inside", "outside", "inside"]);
        expect(pages.map((page) => page.querySelector(".rc-sheet")!.getAttribute("style"))).toEqual([
            "transform:translate(2mm,3mm) scaleX(1.01)", "transform:translate(-1mm,1mm) scaleX(1.01)",
            "transform:translate(2mm,3mm) scaleX(1.01)", "transform:translate(-1mm,1mm) scaleX(1.01)",
        ]);
    });

    it("pre-printed paper with nothing saved, or an unusable value, prints with no transform; out-of-range values are clamped", async () => {
        const run = async (stored: string | null) => {
            mocks.cards.mockClear();
            mocks.popup.mockClear();
            if (stored === null) localStorage.removeItem("decksupervisor.reportCardAlign");
            else localStorage.setItem("decksupervisor.reportCardAlign", stored);
            const user = userEvent.setup();
            const view = show();
            const dialog = await openDialog(user, "Print for 004201", "report");
            await user.selectOptions(dialog.getByLabelText("Report card paper"), "preprinted");
            await user.click(printButton(dialog));
            await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
            const styles = [...cardDocument().querySelectorAll(".rc-sheet")].map((sheet) => sheet.getAttribute("style"));
            view.unmount();
            return styles;
        };
        expect(await run(null)).toEqual([null, null, null, null]);
        expect(await run("not json")).toEqual([null, null, null, null]);
        // characterization: current behaviour, see report
        expect(await run(JSON.stringify({ frontX: 99, frontY: -99, insideX: 0, insideY: 0, stretch: 200 }))).toEqual([
            "transform:translate(15mm,-15mm) scaleX(1.05)", "transform:translate(0mm,0mm) scaleX(1.05)",
            "transform:translate(15mm,-15mm) scaleX(1.05)", "transform:translate(0mm,0mm) scaleX(1.05)",
        ]);
    });
});
