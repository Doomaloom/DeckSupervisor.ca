// Characterization tests: pin CURRENT behaviour of attendance print documents (pairing, page kinds, packets,
// cover sheets, escaping) and of the popup helpers openAttendancePrintWindow / printAttendanceHtml.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAttendancePrintDocument, groupAttendancePrintItems } from "./buildAttendancePrintDocument";
import { openAttendancePrintWindow } from "./openAttendancePrintWindow";
import { printAttendanceHtml, printPreparedAttendanceDocument } from "./printAttendanceHtml";
import type { AttendancePrintItem, AttendancePrintOptions, AttendancePrintRoster } from "./types";

const roster = (code: string, instructor = "Alex", names = ["Avery Example"]): AttendancePrintRoster => ({
    code, level: "Splash1", serviceName: "Splash 1", time: "9:00 AM", instructor, location: "Pool", schedule: "Mon 2026-07-06",
    students: names.map((name) => ({ name })),
});
const item = (code: string, template = "Splash1", instructor = "Alex", names?: string[]): AttendancePrintItem => ({
    template, roster: { ...roster(code, instructor, names), level: template, serviceName: template },
});
const kinds = (document: Document) => Array.from(document.querySelectorAll(".print-page")).map((page) => page.getAttribute("data-page-kind"));
const cover = (extra: Partial<NonNullable<AttendancePrintOptions["schematicCover"]>> = {}): AttendancePrintOptions => ({
    schematicCover: {
        request: {
            orientation: "portrait", title: "Cover", instructors: ["Alex", "Blair"], deckSupervisorName: "Dana",
            columns: [[{ code: "A", level: "Splash 1", startMinutes: 540, durationMinutes: 30, studentCount: 3, capacity: 6 }], []],
        } as never,
        ...extra,
    },
});

describe("groupAttendancePrintItems: pairing rules", () => {
    it("pairs only the next item with the same code, same completed-ness and same first day", () => {
        const sizes = (items: AttendancePrintItem[]) => groupAttendancePrintItems(items).map((group) => group.map((entry) => entry.roster.code));
        expect(sizes([item("A"), item("A"), item("A")])).toEqual([["A", "A"], ["A"]]);
        expect(sizes([item("A"), item("B"), item("A")])).toEqual([["A"], ["B"], ["A"]]);
        expect(sizes([])).toEqual([]);
        const completed = (code: string, firstDayNumber?: number): AttendancePrintItem => ({
            ...item(code), ...(firstDayNumber ? { firstDayNumber } : {}),
            roster: { ...item(code).roster, completed: { curriculumVersion: "v", lessonDates: [] } },
        });
        // completed vs blank of the same code never pair
        expect(sizes([item("A"), completed("A")])).toEqual([["A"], ["A"]]);
        // two completed of the same code pair, unless their first day number differs
        expect(sizes([completed("A"), completed("A")])).toEqual([["A", "A"]]);
        expect(sizes([completed("A"), completed("A", 15)])).toEqual([["A"], ["A"]]);
        expect(sizes([completed("A", 15), completed("A", 15)])).toEqual([["A", "A"]]);
        // a missing firstDayNumber counts as day 1
        expect(sizes([completed("A"), completed("A", 1)])).toEqual([["A", "A"]]);
    });
    it("is order dependent: the same codes apart are not paired, and the template does not matter", () => {
        const groups = groupAttendancePrintItems([item("A", "Splash1"), item("A", "Splash2A"), item("A", "Splash3")]);
        expect(groups.map((group) => group.map((entry) => entry.template))).toEqual([["Splash1", "Splash2A"], ["Splash3"]]);
    });
});

describe("page kinds and structure", () => {
    it("a single roster is one front and one back, no combined class", async () => {
        const document = await buildAttendancePrintDocument({ session: "Fall", rosters: [item("A")] });
        expect(kinds(document)).toEqual(["attendance-front", "attendance-back"]);
        expect(document.querySelectorAll(".combined-page, .combined-slot")).toHaveLength(0);
    });

    it("paired rosters share a combined page (two slots per side); an odd third stays separate; sequence is front, back per group", async () => {
        const document = await buildAttendancePrintDocument({ rosters: [item("A"), item("A", "Splash2A"), item("A", "Splash3")] });
        expect(kinds(document)).toEqual(["attendance-front", "attendance-back", "attendance-front", "attendance-back"]);
        const pages = Array.from(document.querySelectorAll(".print-page"));
        expect(pages.map((page) => page.classList.contains("combined-page"))).toEqual([true, true, false, false]);
        expect(pages.map((page) => page.querySelectorAll(".combined-slot").length)).toEqual([2, 2, 0, 0]);
    });

    it("a single request.roster uses the SplashFitness template by default and 'Attendance Sheets' as the document title", async () => {
        const document = await buildAttendancePrintDocument({ roster: roster("A") });
        expect(document.title).toBe("Attendance Sheets");
        expect(kinds(document)).toEqual(["attendance-front", "attendance-back"]);
    });

    it("title is trimmed, blank falls back to 'Attendance Sheets'; lang is en; a CSP meta forbids scripts", async () => {
        const named = await buildAttendancePrintDocument({ title: "  Instructor - Alex  ", rosters: [item("A")] });
        expect(named.title).toBe("Instructor - Alex");
        const blank = await buildAttendancePrintDocument({ title: "   ", rosters: [item("A")] });
        expect(blank.title).toBe("Attendance Sheets");
        expect(named.documentElement.lang).toBe("en");
        expect(named.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content")).toBe(
            "default-src 'self' data: blob:; script-src 'none'; style-src 'unsafe-inline'; font-src 'self' data: blob:",
        );
        expect(named.body.className).toBe("attendance-print-document");
    });

    it("fails with the exact message when there are no rosters", async () => {
        await expect(buildAttendancePrintDocument({ session: "Fall" })).rejects.toThrow("No attendance rosters were provided.");
        await expect(buildAttendancePrintDocument({ rosters: [] })).rejects.toThrow("No attendance rosters were provided.");
    });

    it("an unknown template name silently prints the SplashFitness sheet; names are normalized (spaces, slashes, .html)", async () => {
        const fitness = (await buildAttendancePrintDocument({ rosters: [item("A", "SplashFitness")] })).body.innerHTML;
        // characterization: current behaviour, see report
        expect((await buildAttendancePrintDocument({ rosters: [item("A", "NotATemplate")] })).body.innerHTML).toBe(fitness);
        const splash1 = (await buildAttendancePrintDocument({ rosters: [item("A", "Splash1")] })).body.innerHTML;
        expect((await buildAttendancePrintDocument({ rosters: [item("A", " Splash 1.html ")] })).body.innerHTML).toBe(splash1);
        expect(splash1).not.toBe(fitness);
    });

    it("escapes HTML-special student names, instructor and session text (written as text, never as markup)", async () => {
        const name = `Robin <img src=x onerror=alert(1)> & "Q" 'R'`;
        const document = await buildAttendancePrintDocument({ session: `Fall <b>2026</b>`, rosters: [item("A", "Splash1", "Alex <i>", [name])] });
        const html = document.documentElement.outerHTML;
        expect(html).toContain("Robin &lt;img src=x onerror=alert(1)&gt; &amp; \"Q\" 'R'");
        expect(html).not.toContain("<img src=x");
        expect(html).toContain("Fall &lt;b&gt;2026&lt;/b&gt;");
        expect(html).toContain("Alex &lt;i&gt;");
        expect(document.querySelectorAll("script")).toHaveLength(0);
        expect(document.querySelector("img")).toBeNull();
    });

    it("blank session text becomes 'Session'", async () => {
        const document = await buildAttendancePrintDocument({ session: "   ", rosters: [item("A")] });
        expect(document.body.textContent).toContain("Session");
    });
});

describe("instructor packets and cover sheets", () => {
    it("without a cover option, all items form one packet regardless of instructor", async () => {
        const document = await buildAttendancePrintDocument({ rosters: [item("A", "Splash1", "Alex"), item("B", "Splash1", "Blair")] });
        expect(kinds(document)).toEqual(["attendance-front", "attendance-back", "attendance-front", "attendance-back"]);
    });

    it("with a cover: a packet is a maximal run of adjacent items with the same instructor; a repeat later starts a new packet", async () => {
        const document = await buildAttendancePrintDocument(
            { rosters: [item("A", "Splash1", "Alex"), item("B", "Splash1", "Blair"), item("C", "Splash1", "Alex")] },
            cover(),
        );
        expect(kinds(document)).toEqual([
            "schematic-cover", "blank", "attendance-front", "attendance-back",
            "schematic-cover", "blank", "attendance-front", "attendance-back",
            "schematic-cover", "blank", "attendance-front", "attendance-back",
        ]);
    });

    it("pairing never crosses a packet boundary even for the same class code", async () => {
        const document = await buildAttendancePrintDocument(
            { rosters: [item("A", "Splash1", "Alex"), item("A", "Splash2A", "Blair")] },
            cover(),
        );
        expect(kinds(document)).toEqual([
            "schematic-cover", "blank", "attendance-front", "attendance-back",
            "schematic-cover", "blank", "attendance-front", "attendance-back",
        ]);
        expect(document.querySelectorAll(".combined-page")).toHaveLength(0);
    });

    it("blankBack defaults to on, and only an explicit false removes the blank page", async () => {
        const items = { rosters: [item("A")] };
        expect(kinds(await buildAttendancePrintDocument(items, cover()))).toEqual(["schematic-cover", "blank", "attendance-front", "attendance-back"]);
        expect(kinds(await buildAttendancePrintDocument(items, cover({ blankBack: true })))).toEqual(["schematic-cover", "blank", "attendance-front", "attendance-back"]);
        expect(kinds(await buildAttendancePrintDocument(items, cover({ blankBack: false })))).toEqual(["schematic-cover", "attendance-front", "attendance-back"]);
    });

    it("highlightEachInstructor makes each cover highlight the packet's instructor; otherwise the request is untouched", async () => {
        const highlighted = await buildAttendancePrintDocument(
            { rosters: [item("A", "Splash1", "Alex"), item("B", "Splash1", "Blair")] },
            cover({ highlightEachInstructor: true }),
        );
        const covers = Array.from(highlighted.querySelectorAll('[data-page-kind="schematic-cover"]'));
        expect(covers).toHaveLength(2);
        expect(covers[0].innerHTML).not.toBe(covers[1].innerHTML);
        const plain = await buildAttendancePrintDocument(
            { rosters: [item("A", "Splash1", "Alex"), item("B", "Splash1", "Blair")] },
            cover(),
        );
        const plainCovers = Array.from(plain.querySelectorAll('[data-page-kind="schematic-cover"]'));
        expect(plainCovers[0].innerHTML).toBe(plainCovers[1].innerHTML);
    });
});

describe("completed sheets: pairing and long sessions", () => {
    const VERSION = "templates-b50c7f987e101b7e";
    const dates = (count: number) => Array.from({ length: count }, (_, index) => `2026-09-${String(index + 1).padStart(2, "0")}`);
    const completedItem = (code: string, lessonDates: string[], version = VERSION): AttendancePrintItem => ({
        template: "Splash1",
        roster: {
            ...roster(code), level: "Splash1", serviceName: "Splash 1",
            completed: { curriculumVersion: version, lessonDates },
            students: [{ name: "Avery Example", enrollmentId: "enrollment-1", results: { attendance: { "2026-09-01": "present" }, successfulAttempts: {} } }],
        },
    });
    it("rejects a different curriculum version with the exact text", async () => {
        await expect(buildAttendancePrintDocument({ rosters: [completedItem("A", ["2026-09-01"], "other")] })).rejects.toThrow(
            "These results use a different curriculum. Review the curriculum before printing.",
        );
    });
    it("14 lesson dates print one sheet; 15 repeat the front/back template (a second sheet, never paired with the first); pages are marked completed", async () => {
        const one = await buildAttendancePrintDocument({ rosters: [completedItem("A", dates(14))] });
        expect(kinds(one)).toEqual(["attendance-front", "attendance-back"]);
        expect(Array.from(one.querySelectorAll(".print-page")).every((page) => (page as HTMLElement).dataset.completed === "true")).toBe(true);
        const two = await buildAttendancePrintDocument({ rosters: [completedItem("A", dates(15))] });
        expect(kinds(two)).toEqual(["attendance-front", "attendance-back", "attendance-front", "attendance-back"]);
        expect(two.querySelectorAll(".combined-page")).toHaveLength(0);
        // The second sheet continues numbering at [Day 15].
        const rows = two.querySelectorAll("[data-generated-attendance-row]");
        expect(rows).toHaveLength(2);
        expect(rows[1].textContent).toContain("[Day 15]");
    });
    it("lesson dates are sorted before they are split; a repeated code with the same first day pairs", async () => {
        const reversed = dates(3).reverse();
        const document = await buildAttendancePrintDocument({ rosters: [completedItem("A", reversed), completedItem("A", reversed)] });
        expect(kinds(document)).toEqual(["attendance-front", "attendance-back"]);
        expect(document.querySelectorAll(".combined-page")).toHaveLength(2);
    });
    it("a completed sheet of a class never pairs with its blank sheet", async () => {
        const document = await buildAttendancePrintDocument({ rosters: [item("A"), completedItem("A", dates(2))] });
        expect(kinds(document)).toEqual(["attendance-front", "attendance-back", "attendance-front", "attendance-back"]);
        expect(document.querySelectorAll(".combined-page")).toHaveLength(0);
    });
});

describe("openAttendancePrintWindow", () => {
    afterEach(() => vi.restoreAllMocks());
    it("opens ('', '_blank'), writes an escaped title and the placeholder, in open/write/close order", () => {
        const log: string[] = [];
        const popup = { document: { open: vi.fn(() => log.push("open")), write: vi.fn((_html: string) => log.push("write")), close: vi.fn(() => log.push("close")) } };
        const open = vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
        expect(openAttendancePrintWindow(`A&B <"x"> 'y'`)).toBe(popup);
        expect(open.mock.calls).toEqual([["", "_blank"]]);
        expect(log).toEqual(["open", "write", "close"]);
        expect(popup.document.write.mock.calls[0][0]).toBe(
            '<title>A&amp;B &lt;&quot;x&quot;&gt; &#39;y&#39;</title><p style="font-family:Arial,sans-serif">Preparing attendance sheets…</p>',
        );
    });
    it("defaults the title to 'Attendance Sheets' and returns null when blocked", () => {
        const popup = { document: { open: vi.fn(), write: vi.fn(), close: vi.fn() } };
        vi.spyOn(window, "open").mockReturnValueOnce(popup as unknown as Window).mockReturnValueOnce(null);
        openAttendancePrintWindow();
        expect(popup.document.write.mock.calls[0][0]).toContain("<title>Attendance Sheets</title>");
        expect(openAttendancePrintWindow("x")).toBeNull();
    });
});

describe("printAttendanceHtml", () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    function popupWindow(log: string[], options: { raf?: boolean } = {}) {
        const listeners: Array<{ type: string; listener: () => void; options: unknown }> = [];
        const popupDocument = document.implementation.createHTMLDocument("Preparing");
        const original = popupDocument.write.bind(popupDocument);
        const writes: string[] = [];
        const popup = {
            document: new Proxy(popupDocument, {
                get(target, property) {
                    if (property === "open") return () => { log.push("doc.open"); };
                    if (property === "close") return () => { log.push("doc.close"); };
                    if (property === "write") return (html: string) => { log.push("doc.write"); writes.push(html); original(""); };
                    const value = Reflect.get(target, property);
                    return typeof value === "function" ? value.bind(target) : value;
                },
            }),
            focus: vi.fn(() => log.push("focus")),
            print: vi.fn(() => log.push("print")),
            close: vi.fn(() => log.push("close")),
            addEventListener: vi.fn((type: string, listener: () => void, listenerOptions?: unknown) => {
                log.push(`listen:${type}`);
                listeners.push({ type, listener, options: listenerOptions });
            }),
            requestAnimationFrame: (callback: FrameRequestCallback) => {
                if (options.raf !== false) callback(0);
                log.push("raf");
                return 1;
            },
        };
        return { popup, writes, listeners };
    }

    it("writes '<!doctype html>' plus the document's outerHTML, waits two animation frames, then registers listeners, focuses and prints once", async () => {
        const log: string[] = [];
        const { popup, writes, listeners } = popupWindow(log);
        const result = await printAttendanceHtml({ session: "Fall", title: "Instructor Sheets", rosters: [item("A")] }, popup as unknown as Window);
        expect(result).toEqual({ status: "printed" });
        expect(writes).toHaveLength(1);
        expect(writes[0].startsWith("<!doctype html><html lang=\"en\"><head>")).toBe(true);
        expect(writes[0]).toContain("<title>Instructor Sheets</title>");
        expect(writes[0].match(/data-page-kind="attendance-front"/g)).toHaveLength(1);
        expect(log).toEqual(["doc.open", "doc.write", "doc.close", "raf", "raf", "listen:afterprint", "listen:beforeprint", "focus", "print"]);
        expect(listeners.map((entry) => [entry.type, entry.options])).toEqual([["afterprint", { once: true }], ["beforeprint", undefined]]);
        listeners[0].listener();
        expect(popup.close).toHaveBeenCalledTimes(1);
    });

    it("a template/build failure writes the error text into the window, never prints, and returns a failed result", async () => {
        const log: string[] = [];
        const { popup } = popupWindow(log);
        popup.document.body.innerHTML = "<p>Preparing</p>";
        const result = await printAttendanceHtml({ rosters: [] }, popup as unknown as Window);
        expect(result.status).toBe("failed");
        expect((result as { error: Error }).error.message).toBe("No attendance rosters were provided.");
        expect(popup.document.body.innerHTML).toBe('<p style="font-family: Arial, sans-serif;">No attendance rosters were provided.</p>');
        expect(popup.print).not.toHaveBeenCalled();
        expect(popup.close).not.toHaveBeenCalled();
    });

    it("preparation that never finishes times out after exactly 15000 ms with its own message", async () => {
        const log: string[] = [];
        const { popup } = popupWindow(log, { raf: false });
        const settled = vi.fn();
        const pending = printAttendanceHtml({ rosters: [item("A")] }, popup as unknown as Window).then(settled);
        // Let the real (asynchronous) document build finish; only then does the layout wait, which never ends, hold the job.
        while (!log.includes("doc.close")) await new Promise((resolve) => setImmediate(resolve));
        await vi.advanceTimersByTimeAsync(14_999);
        expect(settled).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await pending;
        expect(settled).toHaveBeenCalledWith({ status: "failed", error: expect.objectContaining({ message: "Attendance print preparation timed out." }) });
        expect(popup.print).not.toHaveBeenCalled();
        expect(popup.document.body.textContent).toBe("Attendance print preparation timed out.");
    });

    it("printPreparedAttendanceDocument prints a prepared document the same way and its beforeprint handler is repeatable", async () => {
        const log: string[] = [];
        const { popup, listeners } = popupWindow(log);
        const prepared = await buildAttendancePrintDocument({ rosters: [item("A")] });
        await printPreparedAttendanceDocument(prepared, popup as unknown as Window);
        expect(popup.print).toHaveBeenCalledTimes(1);
        const before = listeners.find((entry) => entry.type === "beforeprint")!;
        before.listener();
        before.listener();
        expect(popup.print).toHaveBeenCalledTimes(1);
    });
});
