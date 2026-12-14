// Characterization tests: pin CURRENT behaviour of lib/browser/browserPrint: popup creation, object-URL lifetime,
// print timing, viewer markup and downloads.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadBlob, openPdfPreview, openPdfPrintDialog, openPrintWindow } from "./browserPrint";

type Popup = ReturnType<typeof makePopup>;

function makePopup(log: string[] = [], printResults: boolean[] | null = null) {
    const listeners = new Map<string, { listener: () => void; options: unknown }>();
    const popup = {
        document: {
            open: vi.fn(() => log.push("doc.open")),
            write: vi.fn((_html: string) => log.push("doc.write")),
            close: vi.fn(() => log.push("doc.close")),
        },
        addEventListener: vi.fn((type: string, listener: () => void, options?: unknown) => {
            listeners.set(type, { listener, options });
        }),
        focus: vi.fn(),
        onload: null as null | (() => void),
        print: vi.fn(),
        __printEmbeddedPdf: printResults === null ? undefined : vi.fn(() => printResults.shift() ?? true),
        listeners,
    };
    return popup;
}

const asWindow = (popup: Popup) => popup as unknown as Window;
const pdf = () => new Blob(["%PDF-1.4 fake"], { type: "application/pdf" });
let log: string[];
let create: ReturnType<typeof vi.spyOn>;
let revoke: ReturnType<typeof vi.spyOn>;
let counter: number;

beforeEach(() => {
    vi.useFakeTimers();
    log = [];
    counter = 0;
    create = vi.spyOn(window.URL, "createObjectURL").mockImplementation(() => {
        counter += 1;
        log.push(`create:blob:u${counter}`);
        return `blob:u${counter}`;
    });
    revoke = vi.spyOn(window.URL, "revokeObjectURL").mockImplementation((url: string) => {
        log.push(`revoke:${url}`);
    });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("openPrintWindow", () => {
    it("opens ('', '_blank') with no feature string, writes the placeholder, in open/write/close order", () => {
        const popup = makePopup(log);
        const spy = vi.spyOn(window, "open").mockReturnValue(asWindow(popup));
        expect(openPrintWindow()).toBe(popup);
        expect(spy.mock.calls).toEqual([["", "_blank"]]);
        expect(log).toEqual(["doc.open", "doc.write", "doc.close"]);
        expect(popup.document.write.mock.calls).toEqual([
            ['<title>Preparing PDF</title><p style="font-family: sans-serif;">Preparing PDF...</p>'],
        ]);
    });

    it("returns null and touches nothing when the browser blocks the popup", () => {
        vi.spyOn(window, "open").mockReturnValue(null);
        expect(openPrintWindow("Schematic")).toBeNull();
    });
});

describe("the PDF viewer and object URL lifetime", () => {
    it("opens the popup inside the call (after creating the URL), writes a viewer with the blob URL, revokes only on beforeunload", () => {
        const popup = makePopup(log);
        vi.spyOn(window, "open").mockImplementation(() => {
            log.push("window.open");
            return asWindow(popup);
        });
        expect(openPdfPreview(pdf(), { title: "Class list" })).toBe(true);
        // characterization: current behaviour, see report
        // The object URL is created before window.open runs, so it exists even when the popup is blocked.
        expect(log.slice(0, 2)).toEqual(["create:blob:u1", "window.open"]);
        const html = popup.document.write.mock.calls[0][0] as string;
        expect(html).toContain('<iframe id="pdf-viewer-frame" class="viewer-frame" src="blob:u1" title="Class list"></iframe>');
        expect(html).toContain("<title>Class list</title>");
        expect(html).toContain('<button id="viewer-print-button" type="button" class="viewer-button">Print PDF</button>');
        expect(popup.addEventListener).toHaveBeenCalledWith("beforeunload", expect.any(Function), { once: true });
        // No timer revokes it.
        vi.advanceTimersByTime(60_000);
        expect(revoke).not.toHaveBeenCalled();
        popup.listeners.get("beforeunload")!.listener();
        expect(revoke.mock.calls).toEqual([["blob:u1"]]);
    });

    it("a blocked popup revokes the URL immediately and reports false (preview and print dialog)", () => {
        vi.spyOn(window, "open").mockReturnValue(null);
        expect(openPdfPreview(pdf())).toBe(false);
        expect(openPdfPrintDialog(pdf())).toBe(false);
        expect(log).toEqual(["create:blob:u1", "revoke:blob:u1", "create:blob:u2", "revoke:blob:u2"]);
    });

    it("uses a supplied window and does not call window.open", () => {
        const popup = makePopup(log);
        const spy = vi.spyOn(window, "open");
        expect(openPdfPreview(pdf(), "Plain title", asWindow(popup))).toBe(true);
        expect(spy).not.toHaveBeenCalled();
        expect(popup.document.write.mock.calls[0][0]).toContain("<title>Plain title</title>");
    });

    it("title defaults differ: 'Open PDF' for a preview, 'Print PDF' for the print dialog; blanks fall back too", () => {
        const a = makePopup();
        openPdfPreview(pdf(), undefined, asWindow(a));
        expect(a.document.write.mock.calls[0][0]).toContain("<title>Open PDF</title>");
        const b = makePopup();
        openPdfPrintDialog(pdf(), asWindow(b));
        expect(b.document.write.mock.calls[0][0]).toContain("<title>Print PDF</title>");
        const c = makePopup();
        openPdfPreview(pdf(), { title: "   " }, asWindow(c));
        expect(c.document.write.mock.calls[0][0]).toContain("<title>Open PDF</title>");
        const d = makePopup();
        openPdfPreview(pdf(), { title: "  Trimmed  " }, asWindow(d));
        expect(d.document.write.mock.calls[0][0]).toContain("<title>Trimmed</title>");
    });

    it("hands createObjectURL the original Blob without a filename, and a File of that name and type with one", () => {
        const blob = pdf();
        openPdfPreview(blob, { title: "T" }, asWindow(makePopup()));
        expect(create.mock.calls[0][0]).toBe(blob);
        openPdfPreview(blob, { title: "T", filename: "  class-list.pdf " }, asWindow(makePopup()));
        const file = create.mock.calls[1][0] as File;
        expect(file).toBeInstanceOf(File);
        expect(file.name).toBe("class-list.pdf");
        expect(file.type).toBe("application/pdf");
        expect(file.size).toBe(blob.size);
        const untyped = new Blob(["x"]);
        openPdfPreview(untyped, { filename: "x.pdf" }, asWindow(makePopup()));
        expect((create.mock.calls[2][0] as File).type).toBe("application/pdf");
    });

    it("viewer writes document.open, document.write, document.close in that order", () => {
        const popup = makePopup(log);
        openPdfPreview(pdf(), "T", asWindow(popup));
        expect(log.filter((entry) => entry.startsWith("doc."))).toEqual(["doc.open", "doc.write", "doc.close"]);
    });

    it("embeds a viewer script with a Print button that reports a manual-print fallback message", () => {
        const popup = makePopup();
        openPdfPreview(pdf(), "T", asWindow(popup));
        const html = popup.document.write.mock.calls[0][0] as string;
        expect(html).toContain("window.__printEmbeddedPdf = function ()");
        expect(html).toContain("Print did not open. Use the browser PDF controls to print manually.");
        expect(html).toContain("target.focus();");
        expect(html).toContain("target.print();");
    });
});

describe("print dialog timing", () => {
    it("without onload: the fallback prints at exactly 3000 ms, not before", () => {
        const popup = makePopup(log, []);
        openPdfPrintDialog(pdf(), asWindow(popup));
        vi.advanceTimersByTime(2999);
        expect(popup.__printEmbeddedPdf).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(popup.__printEmbeddedPdf).toHaveBeenCalledTimes(1);
        expect(popup.focus).toHaveBeenCalledTimes(1);
    });

    it("onload schedules the print 1000 ms later, exactly", () => {
        const popup = makePopup(log, []);
        openPdfPrintDialog(pdf(), asWindow(popup));
        popup.onload!();
        vi.advanceTimersByTime(999);
        expect(popup.__printEmbeddedPdf).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(popup.__printEmbeddedPdf).toHaveBeenCalledTimes(1);
    });

    it("a viewer that never installs __printEmbeddedPdf keeps being retried at each trigger and never counts as printed", () => {
        const popup = makePopup(log, null);
        openPdfPrintDialog(pdf(), asWindow(popup));
        popup.onload!();
        vi.advanceTimersByTime(3000);
        // focus runs for the onload trigger and the fallback trigger.
        expect(popup.focus).toHaveBeenCalledTimes(2);
    });

    it("does not revoke the object URL after printing; only the window's beforeunload does", () => {
        const popup = makePopup(log, []);
        openPdfPrintDialog(pdf(), asWindow(popup));
        vi.advanceTimersByTime(10_000);
        expect(revoke).not.toHaveBeenCalled();
        // characterization: current behaviour, see report
        // If the popup never fires beforeunload (for example the page that opened it closes first), the URL is not revoked.
    });

    it("the fallback timer is armed at once and onload adds a second one; nothing is returned to cancel them", () => {
        const popup = makePopup(log, []);
        openPdfPrintDialog(pdf(), asWindow(popup));
        expect(vi.getTimerCount()).toBe(1);
        popup.onload!();
        expect(vi.getTimerCount()).toBe(2);
    });
});

describe("downloadBlob", () => {
    it("clicks a detached-then-removed anchor with the exact href and download name, revokes after 1000 ms", () => {
        const clicks: Array<{ href: string; download: string; attached: boolean }> = [];
        vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
            clicks.push({ href: this.getAttribute("href") ?? "", download: this.download, attached: document.body.contains(this) });
            log.push("click");
        });
        downloadBlob(pdf(), "attendance-sheet.pdf");
        expect(clicks).toEqual([{ href: "blob:u1", download: "attendance-sheet.pdf", attached: true }]);
        expect(document.querySelector("a[download]")).toBeNull();
        expect(log).toEqual(["create:blob:u1", "click"]);
        vi.advanceTimersByTime(999);
        expect(revoke).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(revoke.mock.calls).toEqual([["blob:u1"]]);
    });

    it("passes the blob itself (no File wrapper) to createObjectURL", () => {
        vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
        const blob = pdf();
        downloadBlob(blob, "x.pdf");
        expect(create.mock.calls[0][0]).toBe(blob);
    });
});
