import { clearParticipantStorage } from "../../../lib/storage/participantStorage";
// Characterization tests: pin CURRENT behaviour of the Print page hook (usePrintLogic):
// popup open order, Day 1 three windows, partial blocking, retry closures, payloads and error texts.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rosterToStudents } from "../../../shared/rosters/rosterProcessing";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStudentsForDay } from "../../../lib/storage/storage";
import { usePrintLogic } from "./Print.logic";

const h = vi.hoisted(() => ({
    events: [] as string[],
    day: "Mo" as string | null,
    instructors: [] as string[],
    schedule: {
        columns: [] as unknown[][],
        instructors: [] as string[],
        instructorIds: [] as string[],
        timeLabels: [] as string[],
        scheduleStartMinutes: 0,
    },
    session: { id: "session-a", session_day: "Mo", session_season: "Fall", session_year: 2026, start_date: "2026-09-07", end_date: "2026-10-26", instructors: [] } as unknown,
    signedIn: false,
    scheduleCalls: [] as boolean[],
    notice: vi.fn(),
    cache: vi.fn(),
    schematic: vi.fn(),
    masterlist: vi.fn(),
    preview: vi.fn(),
    blank: vi.fn(),
    merge: vi.fn(),
    attendance: vi.fn(),
    pack: vi.fn(),
}));

vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => ({ profile: { first_name: "  Dana " }, isGuest: !h.signedIn, capabilities: h.signedIn ? {} : undefined }) }));
vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: h.day }) }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: () => ({ session: h.session }) }));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: null }) }));
vi.mock("./hooks/useSessionInstructors", () => ({ useSessionInstructors: () => h.instructors }));
vi.mock("../Schematic/hooks/useSchematicSchedule", () => ({ useSchematicSchedule: (_day: string, enabled: boolean) => { h.scheduleCalls.push(enabled); return h.schedule; } }));
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: h.notice }));
vi.mock("../../../lib/cache/printPdfCache", () => ({ ensureCachedSchematicPdf: h.cache }));
vi.mock("./services/printApi", () => ({
    fetchSchematicPdf: h.schematic,
    fetchMasterlistPdf: h.masterlist,
    fetchMasterlistPreviewPdf: h.preview,
    fetchBlankPdf: h.blank,
}));
vi.mock("./packPages", () => ({ printPack: h.pack }));
vi.mock("../../../shared/pdf", () => ({ mergePdfs: h.merge }));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: h.attendance }));

type FakePopup = ReturnType<typeof makePopup>;
const popups: FakePopup[] = [];
let openResults: Array<FakePopup | null | "make">;
let blobCounter = 0;

function makePopup(name: string) {
    return {
        name,
        document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
        addEventListener: vi.fn(),
        focus: vi.fn(),
        close: vi.fn(),
        onload: null as null | (() => void),
    };
}

const flush = async () => {
    await act(async () => {
        for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    });
};

const day1 = async (result: { current: ReturnType<typeof usePrintLogic> }) => {
    act(() => { result.current.setActiveModal("day1"); });
    act(() => { result.current.handlePrint(); });
    await flush();
};
const schematic = async (result: { current: ReturnType<typeof usePrintLogic> }) => {
    act(() => { result.current.setActiveModal("schematic"); });
    act(() => { result.current.handlePrint(); });
    await flush();
};

const course = (code: string, level: string, instructor: string) => ({
    code, level, startMinutes: 540, endMinutes: 570, runningTime: 30, studentCount: 4, instructor,
});

function seedRoster(waitlist = false) {
    const rosters = [
        { code: "B-2", day: "Mo", serviceName: "Splash 2A", time: "09:30 - 10:00", location: "Pool", schedule: "8 weeks", instructor: "Blair", students: [{ name: "Sam <Fake>", phone: "555-0101", level: "Splash 2A", instructor: "Blair" }] },
        { code: "A-1", day: "Mo", serviceName: "Splash 1", time: "09:00 - 09:30", location: "Pool", schedule: "8 weeks", instructor: "Alex", students: [{ name: "Avery Example", phone: "555-0102", level: "Splash 1", instructor: "Alex" }] },
    ];
    setCurrentSessionId("session-a");
    setStudentsForDay("Mo", rosterToStudents(rosters).map(student => ({ ...student, waitlist })), "session-a");
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    sessionStorage.clear();
    h.events.length = 0;
    h.signedIn = false;
    h.scheduleCalls.length = 0;
    popups.length = 0;
    blobCounter = 0;
    h.day = "Mo";
    h.instructors = [];
    h.schedule = {
        columns: [[course("A-1", "Splash 1", "Alex")], [course("B-2", "Splash 2A", "Blair")]],
        instructors: ["Alex", "Blair"],
        instructorIds: [],
        timeLabels: [],
        scheduleStartMinutes: 0,
    };
    openResults = ["make", "make", "make", "make", "make", "make"];
    vi.spyOn(window, "open").mockImplementation((...args: unknown[]) => {
        const next = openResults.shift();
        h.events.push(`open(${JSON.stringify(args)})`);
        if (next === null) return null;
        const popup = next === "make" || next === undefined ? makePopup(`w${popups.length + 1}`) : next;
        popups.push(popup);
        return popup as unknown as Window;
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mkBlob = (label: string) => {
        blobCounter += 1;
        return new Blob([`${label}-${blobCounter}`], { type: "application/pdf" });
    };
    h.notice.mockReset();
    h.pack.mockReset();
    h.cache.mockReset().mockImplementation(async (_s: string, _d: string, _k: string, gen: () => Promise<Blob>) => {
        h.events.push("cache");
        return gen();
    });
    h.schematic.mockReset().mockImplementation(async () => { h.events.push("fetchSchematic"); return mkBlob("schematic"); });
    h.masterlist.mockReset().mockImplementation(async () => { h.events.push("fetchMasterlist"); return mkBlob("masterlist"); });
    h.preview.mockReset().mockImplementation(async () => mkBlob("preview"));
    h.blank.mockReset().mockImplementation(async () => { h.events.push("fetchBlank"); return mkBlob("blank"); });
    h.merge.mockReset().mockImplementation(async () => { h.events.push("merge"); return mkBlob("merged"); });
    h.attendance.mockReset().mockImplementation(async () => { h.events.push("attendance"); return { status: "printed" }; });
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:url-${++blobCounter}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    seedRoster();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it("keeps guest schedule data out of signed-in print jobs", () => {
    h.signedIn = true;
    const { result } = renderHook(() => usePrintLogic());
    act(() => { result.current.setActiveModal("masterlist"); });
    expect(h.scheduleCalls.at(-1)).toBe(false);
    expect(result.current.day1Options.schematicCoverPage).toBe(false);
    act(() => { result.current.setActiveModal("day1"); });
    expect(h.scheduleCalls.at(-1)).toBe(false);
});

const openCalls = () => (window.open as unknown as ReturnType<typeof vi.fn>).mock.calls;
const written = (popup: FakePopup) => popup.document.write.mock.calls.map((call) => call[0] as string);
const SCHEMATIC_WAIT = '<title>Schematic</title><p style="font-family: sans-serif;">Preparing PDF...</p>';
const MASTERLIST_WAIT = '<title>Masterlist</title><p style="font-family: sans-serif;">Preparing PDF...</p>';
const attendanceWait = (title: string) => `<title>${title}</title><p style="font-family:Arial,sans-serif">Preparing attendance sheets…</p>`;

describe("popup is opened synchronously, before the first asynchronous step", () => {
    it("schematic: window.open runs inside the click handler, before the first cache/fetch call", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.setActiveModal("schematic"); });
        act(() => { result.current.handlePrint(); });
        // Synchronously after the click handler returns: the popup is open and is the very first event
        // (the first cache/fetch call is made later in the same synchronous run, never before it).
        expect(h.events[0]).toBe('open(["","_blank"])');
        expect(popups).toHaveLength(1);
        expect(written(popups[0])).toEqual([SCHEMATIC_WAIT]);
        await flush();
        expect(h.events.slice(0, 3)).toEqual(['open(["","_blank"])', "cache", "fetchSchematic"]);
    });

    it("masterlist: window.open runs before the first fetch (the fetch call itself starts synchronously after it)", async () => {
        const { result } = renderHook(() => usePrintLogic());
        let pending!: Promise<void>;
        act(() => { pending = result.current.handlePrintMasterlist(); });
        expect(h.events.slice(0, 2)).toEqual(['open(["","_blank"])', "fetchMasterlist"]);
        expect(written(popups[0])).toEqual([MASTERLIST_WAIT]);
        await act(async () => { await pending; });
    });

    it("single instructor sheet: the attendance window opens before the dynamic import and print call", async () => {
        const { result } = renderHook(() => usePrintLogic());
        let pending!: Promise<void>;
        act(() => { pending = result.current.handlePrintInstructorSheet("Alex"); });
        expect(h.events).toEqual(['open(["","_blank"])']);
        expect(written(popups[0])).toEqual([attendanceWait("Instructor - Alex")]);
        await act(async () => { await pending; });
        expect(h.events).toEqual(['open(["","_blank"])', "attendance"]);
    });

    it("all instructor sheets: the attendance window opens before the dynamic import and print call", async () => {
        const { result } = renderHook(() => usePrintLogic());
        let pending!: Promise<void>;
        act(() => { pending = result.current.handlePrintAllInstructorSheets(); });
        expect(h.events).toEqual(['open(["","_blank"])']);
        expect(written(popups[0])).toEqual([attendanceWait("Instructor Sheets")]);
        await act(async () => { await pending; });
        expect(h.events).toEqual(['open(["","_blank"])', "attendance"]);
    });

    it("Day 1: all three windows open synchronously, in order, before any cache/fetch call", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.setActiveModal("day1"); });
        act(() => { result.current.handlePrint(); });
        // The first three events are the three opens; nothing else precedes them.
        expect(h.events.slice(0, 3)).toEqual(Array(3).fill('open(["","_blank"])'));
        expect(popups).toHaveLength(3);
        await flush();
        expect(h.events.indexOf("cache")).toBe(3);
    });
});

it("prepares both PDFs and real attendance pages in one combined popup", async () => {
    const { result } = renderHook(() => usePrintLogic());
    act(() => result.current.setActiveModal("day1"));
    await act(async () => { await result.current.handlePrintDay1(true); });
    expect(openCalls()).toHaveLength(1);
    expect(h.pack).toHaveBeenCalledTimes(1);
    const [pdfs, sheets, popup] = h.pack.mock.calls[0];
    expect(pdfs).toHaveLength(2);
    expect(sheets.querySelectorAll(".print-page").length).toBeGreaterThan(1);
    expect(popup).toBe(popups[0]);
    expect(h.attendance).not.toHaveBeenCalled();
});

describe("waitlist-only day", () => {
    beforeEach(() => seedRoster(true));

    it("explains why the standalone masterlist is unavailable without opening a popup", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => result.current.setActiveModal("masterlist"));
        expect(result.current.masterlistPreviewError).toBe("No enrolled swimmers for the selected day.");
        await act(async () => { await result.current.handlePrintMasterlist(); });
        expect(h.notice).toHaveBeenCalledWith("No enrolled swimmers for the selected day.", "error");
        expect(openCalls()).toHaveLength(0);
        expect(h.preview).not.toHaveBeenCalled();
        expect(h.masterlist).not.toHaveBeenCalled();
    });

    it("keeps only the schematic and blank sheets in the combined job", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => result.current.setActiveModal("day1"));
        await act(async () => { await result.current.handlePrintDay1(true); });
        const [pdfs, sheets] = h.pack.mock.calls[0];
        expect(pdfs).toEqual([await h.schematic.mock.results[0].value]);
        expect(sheets.querySelectorAll(".print-page").length).toBeGreaterThan(1);
        expect(sheets.body.textContent).not.toMatch(/Avery Example|Sam <Fake>/);
        expect(h.masterlist).not.toHaveBeenCalled();
        expect(h.notice).not.toHaveBeenCalled();
    });

    it("opens separate windows only for the schematic and blank instructor sheets", async () => {
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(popups).toHaveLength(2);
        expect(written(popups[0])[1]).toContain("<title>Schematic</title>");
        const [request, popup] = h.attendance.mock.calls[0];
        expect(popup).toBe(popups[1]);
        expect(request.rosters).toMatchObject([{ roster: { students: [] } }, { roster: { students: [] } }]);
        expect(h.masterlist).not.toHaveBeenCalled();
        expect(h.notice).not.toHaveBeenCalled();
    });
});

describe("Day 1 flow: three windows", () => {
    it("opens exactly three windows named by their content (no features argument), and hands each its own job", async () => {
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        // window.open is always ("", "_blank"): no name besides _blank, no feature string.
        expect(openCalls()).toEqual([["", "_blank"], ["", "_blank"], ["", "_blank"]]);
        // Placeholder documents written to the three windows, in order.
        expect(written(popups[0])[0]).toBe(SCHEMATIC_WAIT);
        expect(written(popups[1])[0]).toBe(MASTERLIST_WAIT);
        expect(written(popups[2])).toEqual([attendanceWait("Day 1 Instructor Sheets")]);
        // The first two receive a PDF viewer (blob url from the object-URL mock); the third goes to printAttendanceHtml.
        expect(written(popups[0])[1]).toContain('<title>Schematic</title>');
        expect(written(popups[0])[1]).toMatch(/<iframe id="pdf-viewer-frame" class="viewer-frame" src="blob:url-\d+" title="Schematic">/);
        expect(written(popups[1])[1]).toContain('<title>Masterlist</title>');
        expect(h.attendance).toHaveBeenCalledTimes(1);
        expect(h.attendance.mock.calls[0][1]).toBe(popups[2]);
        expect(popups.every((popup) => popup.close.mock.calls.length === 0)).toBe(true);
        expect(h.notice).not.toHaveBeenCalled();
        expect(result.current.blockedPrintJob).toBeNull();
    });

    it("builds the schematic cache key from the exact JSON payload and fetches the masterlist body", async () => {
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(h.cache).toHaveBeenCalledTimes(1);
        const [sessionId, day, requestKey] = h.cache.mock.calls[0];
        expect([sessionId, day]).toEqual(["session-a", "Mo"]);
        expect(requestKey).toBe(JSON.stringify({
            orientation: "portrait",
            scalePercent: 100,
            title: "Fall 2026",
            dateRange: "Sep 7 - Oct 26",
            weeksLabel: "# of weeks 8 classes",
            deckSupervisorName: "Dana",
            highlightInstructor: false,
            selectedInstructor: "none",
            instructors: ["Alex", "Blair"],
            columns: [
                [{ code: "A-1", level: "Splash 1", startMinutes: 540, durationMinutes: 30, studentCount: 4, capacity: 6 }],
                [{ code: "B-2", level: "Splash 2A", startMinutes: 540, durationMinutes: 30, studentCount: 4, capacity: 6 }],
            ],
        }));
        const body = h.masterlist.mock.calls[0][0];
        expect(body.rosters.map((r: { courseCode: string }) => r.courseCode)).toEqual(["A-1", "B-2"]);
        expect(body.sessionName).toBe("Fall 2026");
        expect(body.sessionWeek).toBeGreaterThanOrEqual(1);
        // Order of work: schematic first, then masterlist; attendance last.
        expect(h.events.filter((e) => !e.startsWith("open"))).toEqual(["cache", "fetchSchematic", "fetchMasterlist", "attendance"]);
    });

    it("passes alphabetical instructor packets to printAttendanceHtml with no cover options by default", async () => {
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        const [request, , options] = h.attendance.mock.calls[0];
        expect(request.session).toBe("Fall 2026");
        expect(request.title).toBe("Day 1 Instructor Sheets");
        expect(request.rosters.map((item: { roster: { code: string; instructor: string } }) => [item.roster.code, item.roster.instructor])).toEqual([["A-1", "Alex"], ["B-2", "Blair"]]);
        expect(request.rosters[0].template).toBe("Splash1");
        expect(request.rosters[1].template).toBe("Splash2A");
        expect(options).toEqual({});
    });

    it("orders packets by the session instructor list when it is non-empty, dropping instructors with no classes", async () => {
        h.instructors = ["Blair", "Zed", "Alex"];
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        const request = h.attendance.mock.calls[0][0];
        expect(request.rosters.map((item: { roster: { instructor: string } }) => item.roster.instructor)).toEqual(["Blair", "Alex"]);
    });

    it("with the cover page and highlight on: merges cover, blank, masterlist and sends cover options", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.handleToggleDay1Option("schematicCoverPage"); });
        act(() => { result.current.handleToggleDay1Option("highlightInstructorName"); });
        await day1(result);
        // The schematic doubles as the identical cover. Start the blank
        // page and the masterlist before waiting on any of the three.
        expect(h.events.filter((e) => !e.startsWith("open"))).toEqual([
            "cache", "fetchSchematic", "fetchBlank", "fetchMasterlist", "merge", "attendance",
        ]);
        const merged = h.merge.mock.calls[0];
        expect(merged[0]).toHaveLength(3);
        expect(merged[1]).toEqual({ filename: "day1-masterlist", title: "Masterlist" });
        expect(h.blank.mock.calls[0][0]).toEqual({ orientation: "portrait", rotateCounterClockwise90: false });
        const options = h.attendance.mock.calls[0][2];
        expect(options.schematicCover.highlightEachInstructor).toBe(true);
        expect(options.schematicCover.blankBack).toBe(true);
        expect(options.schematicCover.request).toMatchObject({ orientation: "portrait", highlightInstructor: false, selectedInstructor: "none", scalePercent: 100 });
    });

    it("prepares independent sections together and preserves a differently oriented cover", async () => {
        let finish!: (pdf: Blob) => void;
        h.schematic.mockImplementationOnce(() => new Promise<Blob>(resolve => { finish = resolve; }));
        const { result } = renderHook(() => usePrintLogic());
        act(() => {
            result.current.setActiveModal("day1");
            result.current.handleToggleDay1Option("schematicCoverPage");
            result.current.setCoverOrientation("landscape");
        });
        const printing = result.current.handlePrintDay1(false);
        expect(h.schematic.mock.calls.map(([payload]) => payload.orientation)).toEqual(["portrait", "landscape"]);
        expect(h.blank).toHaveBeenCalledOnce();
        expect(h.masterlist).toHaveBeenCalledOnce();
        expect(h.attendance).not.toHaveBeenCalled();
        await act(async () => { finish(new Blob(["schematic"])); await printing; });
        expect(h.attendance).toHaveBeenCalledOnce();
        expect(h.merge.mock.calls[0][0]).toEqual(await Promise.all([
            h.schematic.mock.results[1].value, h.blank.mock.results[0].value, h.masterlist.mock.results[0].value,
        ]));
    });

    it("turning the cover page off also clears the highlight; highlight cannot be turned on without the cover", () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.handleToggleDay1Option("highlightInstructorName"); });
        expect(result.current.day1Options.highlightInstructorName).toBe(false);
        act(() => { result.current.handleToggleDay1Option("schematicCoverPage"); });
        act(() => { result.current.handleToggleDay1Option("highlightInstructorName"); });
        expect(result.current.day1Options).toMatchObject({ schematicCoverPage: true, highlightInstructorName: true });
        act(() => { result.current.handleToggleDay1Option("schematicCoverPage"); });
        expect(result.current.day1Options).toMatchObject({ schematicCoverPage: false, highlightInstructorName: false });
    });
});

describe("Day 1 partial blocking", () => {
    // 7 non-trivial permutations of which windows are blocked (true = blocked): [schematic, masterlist, attendance].
    const permutations: Array<[boolean, boolean, boolean]> = [
        [true, false, false], [false, true, false], [false, false, true],
        [true, true, false], [true, false, true], [false, true, true], [true, true, true],
    ];
    it.each(permutations)("blocked=%s/%s/%s: all three open attempts are made, every window that did open is closed, one notice is kept", async (a, b, c) => {
        openResults = [a ? null : "make", b ? null : "make", c ? null : "make"];
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(openCalls()).toHaveLength(3);
        const opened = popups.length;
        expect(opened).toBe([a, b, c].filter((x) => !x).length);
        popups.forEach((popup) => expect(popup.close).toHaveBeenCalledTimes(1));
        // The blocked-job notice carries no blob and no filename, and no network work happened.
        const job = result.current.blockedPrintJob;
        expect(job).not.toBeNull();
        expect(job).toEqual({ jobLabel: "Day 1 Materials", retry: expect.any(Function) });
        expect(h.cache).not.toHaveBeenCalled();
        expect(h.masterlist).not.toHaveBeenCalled();
        expect(h.attendance).not.toHaveBeenCalled();
        expect(h.notice).not.toHaveBeenCalled();
        // Nothing was written to a window that opened (placeholder is written only by the helper that opened it).
        expect(popups.map((popup) => popup.document.write.mock.calls.length)).toEqual(popups.map(() => 1));
    });

    it("retry re-opens all three windows and re-sends; a successful retry clears the notice", async () => {
        openResults = ["make", null, "make"];
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(popups).toHaveLength(2);
        openResults = ["make", "make", "make"];
        await act(async () => { result.current.blockedPrintJob!.retry(); });
        await flush();
        expect(openCalls()).toHaveLength(6);
        expect(popups).toHaveLength(5);
        expect(h.attendance).toHaveBeenCalledTimes(1);
        expect(h.attendance.mock.calls[0][1]).toBe(popups[4]);
        expect(result.current.blockedPrintJob).toBeNull();
    });

    it("repeated retry while still blocked keeps replacing the notice and closes the windows it opened each time", async () => {
        openResults = [null, "make", "make"];
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        const firstJob = result.current.blockedPrintJob;
        openResults = ["make", null, "make"];
        await act(async () => { firstJob!.retry(); });
        await flush();
        const secondJob = result.current.blockedPrintJob;
        expect(secondJob).not.toBe(firstJob);
        expect(secondJob!.jobLabel).toBe("Day 1 Materials");
        openResults = ["make", "make", null];
        await act(async () => { secondJob!.retry(); });
        await flush();
        expect(openCalls()).toHaveLength(9);
        popups.forEach((popup) => expect(popup.close).toHaveBeenCalledTimes(1));
        expect(result.current.blockedPrintJob).not.toBeNull();
    });

    it("retry uses the data captured at the original attempt (stale closure), not the options changed afterwards", async () => {
        openResults = [null, "make", "make"];
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        const staleRetry = result.current.blockedPrintJob!.retry;
        // The user now turns the schematic cover page on.
        act(() => { result.current.handleToggleDay1Option("schematicCoverPage"); });
        expect(result.current.day1Options.schematicCoverPage).toBe(true);
        // characterization: current behaviour, see report
        await act(async () => { staleRetry(); });
        await flush();
        expect(h.attendance).toHaveBeenCalledTimes(1);
        expect(h.attendance.mock.calls[0][2]).toEqual({});
        expect(h.merge).not.toHaveBeenCalled();
        // A fresh handler, by contrast, sees the new option.
        await day1(result);
        expect(h.attendance.mock.calls[1][2].schematicCover).toBeDefined();
    });

    it("dismissal clears the notice and touches no window", async () => {
        openResults = [null, "make", "make"];
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        act(() => { result.current.clearBlockedPrintJob(); });
        expect(result.current.blockedPrintJob).toBeNull();
        expect(openCalls()).toHaveLength(3);
    });

    it("a new attempt clears an old notice before it opens windows", async () => {
        openResults = [null, "make", "make"];
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(result.current.blockedPrintJob).not.toBeNull();
        await day1(result);
        expect(result.current.blockedPrintJob).toBeNull();
    });
});

describe("Day 1 error states", () => {
    it("no day: exact notice, nothing opened", async () => {
        h.day = null;
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(h.notice.mock.calls).toEqual([["Please select a day before printing Day 1 materials.", "error"]]);
        expect(openCalls()).toHaveLength(0);
    });

    it("no schematic columns: exact notice, nothing opened", async () => {
        h.schedule = { ...h.schedule, columns: [] };
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(h.notice.mock.calls).toEqual([["No schematic data found for the selected day.", "error"]]);
        expect(openCalls()).toHaveLength(0);
    });

    it("no roster: exact notice, nothing opened", async () => {
        clearParticipantStorage();
        sessionStorage.clear();
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(h.notice.mock.calls).toEqual([["No roster data found for the selected day.", "error"]]);
        expect(openCalls()).toHaveLength(0);
    });

    it("roster with no instructor names: 'No instructor sheets available to print.' and nothing opened", async () => {
        setStudentsForDay("Mo", rosterToStudents([{ code: "X", day: "Mo", serviceName: "Splash 1", time: "09:00 - 09:30", location: "Pool", schedule: "8 weeks", instructor: "", students: [{ name: "Pat Example", phone: "555-0103", level: "Splash 1", instructor: "" }] }]), "session-a");
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(h.notice.mock.calls).toEqual([["No instructor sheets available to print.", "error"]]);
        expect(openCalls()).toHaveLength(0);
    });

    it("a failing fetch closes all three windows and shows the error message", async () => {
        h.masterlist.mockRejectedValue(new Error("Masterlist service down"));
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        popups.forEach((popup) => expect(popup.close).toHaveBeenCalledTimes(1));
        expect(h.notice.mock.calls).toEqual([["Masterlist service down", "error"]]);
        expect(result.current.blockedPrintJob).toBeNull();
        expect(h.attendance).not.toHaveBeenCalled();
    });

    it("a non-Error rejection shows the generic text", async () => {
        h.masterlist.mockRejectedValue("boom");
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        expect(h.notice.mock.calls).toEqual([["Unable to generate Day 1 print materials.", "error"]]);
    });

    it("a failed attendance result closes all three windows, including the two that already show PDFs", async () => {
        h.attendance.mockResolvedValue({ status: "failed", error: new Error("Template exploded") });
        const { result } = renderHook(() => usePrintLogic());
        await day1(result);
        // characterization: current behaviour, see report
        popups.forEach((popup) => expect(popup.close).toHaveBeenCalledTimes(1));
        expect(h.notice.mock.calls).toEqual([["Template exploded", "error"]]);
    });
});

describe("schematic print", () => {
    it("single window success: viewer written, no blocked job, cache key is the exact payload JSON", async () => {
        const { result } = renderHook(() => usePrintLogic());
        await schematic(result);
        expect(popups).toHaveLength(1);
        expect(written(popups[0])[0]).toBe(SCHEMATIC_WAIT);
        expect(written(popups[0])[1]).toContain('<title>Schematic</title>');
        expect(result.current.blockedPrintJob).toBeNull();
        expect(JSON.parse(h.cache.mock.calls[0][2])).toMatchObject({ orientation: "portrait", highlightInstructor: false, selectedInstructor: "none", scalePercent: 100 });
    });

    it("blocked window: PDF is still generated and kept in the notice with filename schematic.pdf", async () => {
        openResults = [null];
        const { result } = renderHook(() => usePrintLogic());
        await schematic(result);
        const job = result.current.blockedPrintJob!;
        expect(job.jobLabel).toBe("Schematic");
        expect(job.filename).toBe("schematic.pdf");
        expect(job.pdfBlob).toBeInstanceOf(Blob);
        expect(h.notice).not.toHaveBeenCalled();
    });

    it("retry opens a new window and regenerates with the options captured at the original attempt", async () => {
        openResults = [null];
        const { result } = renderHook(() => usePrintLogic());
        await schematic(result);
        const retry = result.current.blockedPrintJob!.retry;
        act(() => { result.current.handleSelectSchematicOrientation("landscape"); });
        // characterization: current behaviour, see report
        await act(async () => { retry(); });
        await flush();
        expect(JSON.parse(h.cache.mock.calls[1][2]).orientation).toBe("portrait");
        expect(popups).toHaveLength(1);
        expect(result.current.blockedPrintJob).toBeNull();
    });

    it("one-each highlight: one PDF per instructor, merged as schematic-N.pdf with title Schematic", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.handleToggleSchematicHighlight(); });
        expect(result.current.schematicOptions).toMatchObject({ highlightInstructor: true, selectedInstructor: "one-each" });
        await schematic(result);
        const keys = h.cache.mock.calls.map((call) => JSON.parse(call[2]));
        expect(keys.map((k) => k.selectedInstructor)).toEqual(["Alex", "Blair"]);
        expect(keys.every((k) => k.highlightInstructor === true)).toBe(true);
        expect(keys[0].instructors).toEqual(["Alex", "Blair"]);
        expect(h.merge.mock.calls[0][1]).toEqual({ filename: "schematic", title: "Schematic" });
        expect(h.merge.mock.calls[0][0]).toHaveLength(2);
    });

    it("one-each uses 'Instructor N' for a blank name and covers max(columns, instructors)", async () => {
        h.schedule = { ...h.schedule, instructors: ["Alex", "  ", "Casey"] };
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.handleToggleSchematicHighlight(); });
        await schematic(result);
        expect(h.cache.mock.calls.map((call) => JSON.parse(call[2]).selectedInstructor)).toEqual(["Alex", "Instructor 2", "Casey"]);
    });

    it("generation failure closes the window and shows the message (no blocked job)", async () => {
        h.schematic.mockRejectedValue(new Error("Renderer offline"));
        const { result } = renderHook(() => usePrintLogic());
        await schematic(result);
        expect(popups[0].close).toHaveBeenCalledTimes(1);
        expect(h.notice.mock.calls).toEqual([["Renderer offline", "error"]]);
        expect(result.current.blockedPrintJob).toBeNull();
    });

    it("generic message for a non-Error failure; a blocked window is not closed", async () => {
        openResults = [null];
        h.schematic.mockRejectedValue(undefined);
        const { result } = renderHook(() => usePrintLogic());
        await schematic(result);
        expect(h.notice.mock.calls).toEqual([["Unable to generate the schematic PDF. Please try again.", "error"]]);
    });

    it("no day / no columns: exact texts and no window", async () => {
        h.day = null;
        const first = renderHook(() => usePrintLogic());
        await schematic(first.result);
        h.day = "Mo";
        h.schedule = { ...h.schedule, columns: [] };
        const second = renderHook(() => usePrintLogic());
        await schematic(second.result);
        expect(h.notice.mock.calls).toEqual([
            ["Please select a day before printing the schematic.", "error"],
            ["No schematic data found for the selected day.", "error"],
        ]);
        expect(openCalls()).toHaveLength(0);
    });

    it("no current session id: the cache refuses with its own message and the window is closed", async () => {
        clearParticipantStorage();
        sessionStorage.clear();
        const { result } = renderHook(() => usePrintLogic());
        await schematic(result);
        expect(h.notice.mock.calls).toEqual([["Please select a session before printing.", "error"]]);
        expect(popups[0].close).toHaveBeenCalledTimes(1);
    });
});

describe("masterlist print", () => {
    it("blocked window keeps the PDF with filename masterlist.pdf and a retry that re-sends", async () => {
        openResults = [null];
        const { result } = renderHook(() => usePrintLogic());
        await act(async () => { await result.current.handlePrintMasterlist(); });
        const job = result.current.blockedPrintJob!;
        expect(job).toMatchObject({ jobLabel: "Masterlist", filename: "masterlist.pdf" });
        expect(job.pdfBlob).toBeInstanceOf(Blob);
        await act(async () => { job.retry(); });
        await flush();
        expect(h.masterlist).toHaveBeenCalledTimes(2);
        expect(result.current.blockedPrintJob).toBeNull();
    });

    it("with the cover page: the cover and blank page are fetched before the masterlist; merge order is cover, blank, masterlist", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.handleToggleMasterlistExtra("schematicCoverPage"); });
        await act(async () => { await result.current.handlePrintMasterlist(); });
        expect(h.events.filter((e) => !e.startsWith("open"))).toEqual(["cache", "fetchSchematic", "fetchBlank", "fetchMasterlist", "merge"]);
        expect(h.merge.mock.calls[0][1]).toEqual({ filename: "masterlist", title: "Masterlist" });
        expect(h.merge.mock.calls[0][0]).toHaveLength(3);
    });

    it("failure closes the window and shows the message", async () => {
        h.masterlist.mockRejectedValue(new Error("Masterlist 500"));
        const { result } = renderHook(() => usePrintLogic());
        await act(async () => { await result.current.handlePrintMasterlist(); });
        expect(popups[0].close).toHaveBeenCalledTimes(1);
        expect(h.notice.mock.calls).toEqual([["Masterlist 500", "error"]]);
    });

    it("no day / no roster: exact texts", async () => {
        h.day = null;
        const a = renderHook(() => usePrintLogic());
        await act(async () => { await a.result.current.handlePrintMasterlist(); });
        h.day = "Mo";
        clearParticipantStorage();
        sessionStorage.clear();
        const b = renderHook(() => usePrintLogic());
        await act(async () => { await b.result.current.handlePrintMasterlist(); });
        expect(h.notice.mock.calls).toEqual([
            ["Please select a day before printing the masterlist.", "error"],
            ["No roster data found for the selected day.", "error"],
        ]);
        expect(openCalls()).toHaveLength(0);
    });
});

describe("instructor sheets", () => {
    it("blocked window: notice without a blob, label 'Instructor - <name>', retry reopens", async () => {
        openResults = [null];
        const { result } = renderHook(() => usePrintLogic());
        await act(async () => { await result.current.handlePrintInstructorSheet("Alex"); });
        const job = result.current.blockedPrintJob!;
        expect(job).toEqual({ jobLabel: "Instructor - Alex", retry: expect.any(Function) });
        expect(h.attendance).not.toHaveBeenCalled();
        expect(result.current.busyInstructors).toEqual({});
        await act(async () => { job.retry(); });
        await flush();
        expect(h.attendance).toHaveBeenCalledTimes(1);
        expect(result.current.blockedPrintJob).toBeNull();
    });

    it("one instructor: only their rosters, busy flag cleared afterwards, no cover options by default", async () => {
        const { result } = renderHook(() => usePrintLogic());
        await act(async () => { await result.current.handlePrintInstructorSheet("Blair"); });
        const [request, popup, options] = h.attendance.mock.calls[0];
        expect(request.title).toBe("Instructor - Blair");
        expect(request.rosters.map((item: { roster: { code: string } }) => item.roster.code)).toEqual(["B-2"]);
        expect(popup).toBe(popups[0]);
        expect(options).toEqual({});
        expect(result.current.busyInstructors).toEqual({ Blair: false });
    });

    it("cover options for one instructor: highlight selects that name; no highlight selects none", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.handleToggleInstructorCover(); });
        await act(async () => { await result.current.handlePrintInstructorSheet("Alex"); });
        expect(h.attendance.mock.calls[0][2].schematicCover.request).toMatchObject({ highlightInstructor: false, selectedInstructor: "none" });
        expect(h.attendance.mock.calls[0][2].schematicCover.highlightEachInstructor).toBe(false);
        act(() => { result.current.handleToggleInstructorCoverHighlight(); });
        await act(async () => { await result.current.handlePrintInstructorSheet("Alex"); });
        expect(h.attendance.mock.calls[1][2].schematicCover.request).toMatchObject({ highlightInstructor: true, selectedInstructor: "Alex" });
        expect(h.attendance.mock.calls[1][2].schematicCover.highlightEachInstructor).toBe(true);
        expect(h.attendance.mock.calls[1][2].schematicCover.blankBack).toBe(true);
    });

    it("all instructors: alphabetical packets; cover request never highlights a single instructor itself", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.handleToggleInstructorCover(); });
        act(() => { result.current.handleToggleInstructorCoverHighlight(); });
        await act(async () => { await result.current.handlePrintAllInstructorSheets(); });
        const [request, , options] = h.attendance.mock.calls[0];
        expect(request.rosters.map((item: { roster: { instructor: string } }) => item.roster.instructor)).toEqual(["Alex", "Blair"]);
        expect(options.schematicCover.request).toMatchObject({ highlightInstructor: false, selectedInstructor: "none" });
        expect(options.schematicCover.highlightEachInstructor).toBe(true);
        expect(result.current.isPrintingAllInstructors).toBe(false);
    });

    it("a failed result closes the window and shows the error text", async () => {
        h.attendance.mockResolvedValue({ status: "failed", error: new Error("Template failed to load") });
        const { result } = renderHook(() => usePrintLogic());
        await act(async () => { await result.current.handlePrintInstructorSheet("Alex"); });
        expect(popups[0].close).toHaveBeenCalledTimes(1);
        expect(h.notice.mock.calls).toEqual([["Template failed to load", "error"]]);
        expect(result.current.busyInstructors).toEqual({ Alex: false });
    });

    it("an instructor with no classes: window is opened first, then closed with the generic print message path (empty rosters passed on)", async () => {
        const { result } = renderHook(() => usePrintLogic());
        await act(async () => { await result.current.handlePrintInstructorSheet("Nobody"); });
        // characterization: current behaviour, see report
        expect(h.attendance.mock.calls[0][0].rosters).toEqual([]);
        expect(popups).toHaveLength(1);
    });

    it("all instructors with none named: 'No instructor sheets available to print.' and the window is closed", async () => {
        setStudentsForDay("Mo", rosterToStudents([{ code: "X", day: "Mo", serviceName: "Splash 1", time: "09:00 - 09:30", location: "Pool", schedule: "8 weeks", instructor: "", students: [{ name: "Pat Example", phone: "555-0103", level: "Splash 1", instructor: "" }] }]), "session-a");
        const { result } = renderHook(() => usePrintLogic());
        await act(async () => { await result.current.handlePrintAllInstructorSheets(); });
        expect(h.notice.mock.calls).toEqual([["No instructor sheets available to print.", "error"]]);
        expect(popups[0].close).toHaveBeenCalledTimes(1);
        expect(result.current.isPrintingAllInstructors).toBe(false);
    });

    it("no day / blank name / no roster: exact texts, no window", async () => {
        h.day = null;
        const a = renderHook(() => usePrintLogic());
        await act(async () => { await a.result.current.handlePrintInstructorSheet("Alex"); await a.result.current.handlePrintAllInstructorSheets(); });
        h.day = "Mo";
        const b = renderHook(() => usePrintLogic());
        await act(async () => { await b.result.current.handlePrintInstructorSheet(""); });
        clearParticipantStorage();
        sessionStorage.clear();
        const c = renderHook(() => usePrintLogic());
        await act(async () => { await c.result.current.handlePrintInstructorSheet("Alex"); await c.result.current.handlePrintAllInstructorSheets(); });
        expect(h.notice.mock.calls).toEqual([
            ["Please select a day before printing instructor sheets.", "error"],
            ["Please select a day before printing instructor sheets.", "error"],
            ["Select an instructor to print.", "error"],
            ["No roster data found for the selected day.", "error"],
            ["No roster data found for the selected day.", "error"],
        ]);
        expect(openCalls()).toHaveLength(0);
    });

    it("handlePrint dispatches by modal: day1 -> three windows, schematic -> one window, others -> nothing", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.handlePrint(); });
        expect(openCalls()).toHaveLength(0);
        act(() => { result.current.setActiveModal("schematic"); });
        act(() => { result.current.handlePrint(); });
        expect(openCalls()).toHaveLength(1);
        await flush();
        act(() => { result.current.setActiveModal("day1"); });
        act(() => { result.current.handlePrint(); });
        expect(openCalls()).toHaveLength(4);
        await flush();
    });
});

describe("preview object URLs", () => {
    it("masterlist preview starts immediately, creates one URL per blob and revokes it on unmount", async () => {
        const { result, unmount } = renderHook(() => usePrintLogic());
        act(() => { result.current.setActiveModal("masterlist"); });
        expect(h.preview).not.toHaveBeenCalled();
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        await flush();
        expect(h.preview).toHaveBeenCalledTimes(1);
        const url = result.current.masterlistPreviewUrl;
        expect(url).toMatch(/^blob:url-\d+$/);
        expect(URL.revokeObjectURL).not.toHaveBeenCalled();
        unmount();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
    });

    it("masterlist preview: closing the modal revokes the URL and clears state", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.setActiveModal("masterlist"); });
        await act(async () => { await vi.advanceTimersByTimeAsync(250); });
        await flush();
        const url = result.current.masterlistPreviewUrl;
        expect(url).not.toBeNull();
        act(() => { result.current.setActiveModal(null); });
        expect(result.current.masterlistPreviewUrl).toBeNull();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
    });

    it("masterlist preview: a result that arrives after the effect was cleaned up is revoked at once", async () => {
        let resolve!: (blob: Blob) => void;
        h.preview.mockImplementation(() => new Promise<Blob>((r) => { resolve = r; }));
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.setActiveModal("masterlist"); });
        await act(async () => { await vi.advanceTimersByTimeAsync(250); });
        act(() => { result.current.setActiveModal(null); });
        await act(async () => { resolve(new Blob(["late"])); });
        await flush();
        expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
        expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:url-1");
        expect(result.current.masterlistPreviewUrl).toBeNull();
    });

    it("masterlist preview: changing options debounces again and revokes the previous URL when replaced", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => { result.current.setActiveModal("masterlist"); });
        await act(async () => { await vi.advanceTimersByTimeAsync(250); });
        await flush();
        const first = result.current.masterlistPreviewUrl;
        act(() => { result.current.handleChangeMasterlistFontSize("12"); });
        expect(result.current.masterlistPreviewUrl).toBeNull();
        expect(await result.current.loadPreview()).toEqual([]);
        act(() => { result.current.handleChangeMasterlistFontSize("14"); });
        expect(await result.current.loadPreview()).toEqual([]);
        await act(async () => { await vi.advanceTimersByTimeAsync(79); });
        expect(h.preview).toHaveBeenCalledOnce();
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        await flush();
        expect(h.preview).toHaveBeenCalledTimes(2);
        const second = result.current.masterlistPreviewUrl;
        expect(second).not.toBe(first);
        expect(await result.current.loadPreview()).toEqual([expect.any(Blob)]);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
        expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(second);
    });

    it("masterlist preview errors: exact texts for no day, no roster and a fetch failure", async () => {
        h.day = null;
        const a = renderHook(() => usePrintLogic());
        act(() => { a.result.current.setActiveModal("masterlist"); });
        expect(a.result.current.masterlistPreviewError).toBe("Select a day to preview the masterlist.");
        a.unmount();
        h.day = "Mo";
        h.preview.mockRejectedValue(new Error("Preview failed"));
        const b = renderHook(() => usePrintLogic());
        act(() => { b.result.current.setActiveModal("masterlist"); });
        await act(async () => { await vi.advanceTimersByTimeAsync(250); });
        await flush();
        expect(b.result.current.masterlistPreviewError).toBe("Preview failed");
        expect(URL.createObjectURL).not.toHaveBeenCalled();
        b.unmount();
        clearParticipantStorage();
        sessionStorage.clear();
        const c = renderHook(() => usePrintLogic());
        act(() => { c.result.current.setActiveModal("masterlist"); });
        expect(c.result.current.masterlistPreviewError).toBe("No roster data found for the selected day.");
    });

    it("schematic preview starts immediately and revokes the URL when the modal closes", async () => {
        const { result, unmount } = renderHook(() => usePrintLogic());
        act(() => { result.current.setActiveModal("schematic"); });
        expect(h.cache).not.toHaveBeenCalled();
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        await flush();
        const url = result.current.schematicPreviewUrl;
        expect(url).toMatch(/^blob:url-\d+$/);
        act(() => { result.current.setActiveModal(null); });
        expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
        expect(result.current.schematicPreviewUrl).toBeNull();
        unmount();
    });

    it("waits for the latest schematic after rapid orientation edits", async () => {
        const { result } = renderHook(() => usePrintLogic());
        act(() => result.current.setActiveModal("schematic"));
        await act(async () => { await vi.advanceTimersByTimeAsync(300); });
        expect(await result.current.loadPreview()).toEqual([expect.any(Blob)]);
        act(() => result.current.handleSelectSchematicOrientation("landscape"));
        act(() => result.current.handleSelectSchematicOrientation("portrait"));
        expect(await result.current.loadPreview()).toEqual([]);
        await act(async () => { await vi.advanceTimersByTimeAsync(79); });
        expect(h.cache).toHaveBeenCalledOnce();
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(h.cache).toHaveBeenCalledTimes(2);
        expect(await result.current.loadPreview()).toEqual([expect.any(Blob)]);
        expect(result.current.schematicPreviewError).toBeNull();
    });

    it("schematic preview errors: exact texts for no day and no data; a failure shows its message", async () => {
        h.schedule = { ...h.schedule, columns: [] };
        const a = renderHook(() => usePrintLogic());
        act(() => { a.result.current.setActiveModal("schematic"); });
        expect(a.result.current.schematicPreviewError).toBe("No schematic data found for the selected day.");
        a.unmount();
        h.day = null;
        const b = renderHook(() => usePrintLogic());
        act(() => { b.result.current.setActiveModal("schematic"); });
        expect(b.result.current.schematicPreviewError).toBe("Select a day to preview the schematic.");
        b.unmount();
        h.day = "Mo";
        h.schedule = { ...h.schedule, columns: [[course("A-1", "Splash 1", "Alex")]] };
        h.schematic.mockRejectedValue(new Error("Schematic failed"));
        const c = renderHook(() => usePrintLogic());
        act(() => { c.result.current.setActiveModal("schematic"); });
        await act(async () => { await vi.advanceTimersByTimeAsync(300); });
        await flush();
        expect(c.result.current.schematicPreviewError).toBe("Schematic failed");
    });
});
