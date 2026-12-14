// Characterization tests: pin CURRENT behaviour of PrintPopupBlockedNotice (texts, buttons, Open/Download/Retry/Dismiss).
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PrintPopupBlockedNotice from "./PrintPopupBlockedNotice";

const blob = new Blob(["%PDF"], { type: "application/pdf" });
const WITH_PDF = "Allow pop-ups for this site and retry printing. You can also open or download the PDF and print it manually from the browser viewer.";
const WITHOUT_PDF = "Allow pop-ups for this site and retry. Attendance opens the Chrome or Edge print dialog, where you can print or choose Save as PDF.";
let create: ReturnType<typeof vi.spyOn>;
let revoke: ReturnType<typeof vi.spyOn>;
let click: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    vi.useFakeTimers();
    create = vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:notice");
    revoke = vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
    click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("PrintPopupBlockedNotice", () => {
    it("shows the title, the PDF text and all three buttons when it has a blob and filename", () => {
        render(<PrintPopupBlockedNotice jobLabel="Masterlist" pdfBlob={blob} filename="masterlist.pdf" onRetry={vi.fn()} onDismiss={vi.fn()} />);
        expect(screen.getByText("Browser blocked the print window.")).toBeVisible();
        expect(screen.getByText(WITH_PDF)).toBeVisible();
        expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Dismiss", "Retry Print", "Open PDF", "Download PDF"]);
    });

    it("without a blob shows the attendance text and only Retry (and Dismiss when given)", () => {
        const { rerender } = render(<PrintPopupBlockedNotice jobLabel="Instructor Sheets" onRetry={vi.fn()} />);
        expect(screen.getByText(WITHOUT_PDF)).toBeVisible();
        expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Retry Print"]);
        rerender(<PrintPopupBlockedNotice jobLabel="Instructor Sheets" onRetry={vi.fn()} onDismiss={vi.fn()} />);
        expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Dismiss", "Retry Print"]);
    });

    it("a blob with no filename offers Open PDF but not Download PDF", () => {
        render(<PrintPopupBlockedNotice jobLabel="Schematic" pdfBlob={blob} onRetry={vi.fn()} />);
        expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Retry Print", "Open PDF"]);
    });

    it("Retry and Dismiss call their callbacks once and nothing else", () => {
        const onRetry = vi.fn();
        const onDismiss = vi.fn();
        const open = vi.spyOn(window, "open");
        render(<PrintPopupBlockedNotice jobLabel="Masterlist" pdfBlob={blob} filename="masterlist.pdf" onRetry={onRetry} onDismiss={onDismiss} />);
        fireEvent.click(screen.getByRole("button", { name: "Retry Print" }));
        fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
        expect(onRetry).toHaveBeenCalledTimes(1);
        expect(onDismiss).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
    });

    it("Open PDF opens a viewer window titled with the job label, with the file name on the object URL", () => {
        const popup = { document: { open: vi.fn(), write: vi.fn(), close: vi.fn() }, addEventListener: vi.fn() };
        const open = vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
        render(<PrintPopupBlockedNotice jobLabel="Day 1 <Materials>" pdfBlob={blob} filename="day1.pdf" onRetry={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Open PDF" }));
        expect(open.mock.calls).toEqual([["", "_blank"]]);
        expect((create.mock.calls[0][0] as File).name).toBe("day1.pdf");
        expect(popup.document.write.mock.calls[0][0]).toContain("<title>Day 1 &lt;Materials&gt;</title>");
        expect(click).not.toHaveBeenCalled();
    });

    it("Open PDF falls back to a download when the popup is blocked again, and revokes the viewer URL first", () => {
        vi.spyOn(window, "open").mockReturnValue(null);
        render(<PrintPopupBlockedNotice jobLabel="Masterlist" pdfBlob={blob} filename="masterlist.pdf" onRetry={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Open PDF" }));
        expect(create).toHaveBeenCalledTimes(2);
        expect(revoke.mock.calls[0]).toEqual(["blob:notice"]);
        expect(click).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(1000);
        expect(revoke).toHaveBeenCalledTimes(2);
    });

    it("Open PDF with no filename and a blocked popup does nothing further", () => {
        vi.spyOn(window, "open").mockReturnValue(null);
        render(<PrintPopupBlockedNotice jobLabel="Schematic" pdfBlob={blob} onRetry={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Open PDF" }));
        expect(click).not.toHaveBeenCalled();
    });

    it("Download PDF downloads with the exact file name and revokes after 1000 ms", () => {
        const names: string[] = [];
        click.mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
        render(<PrintPopupBlockedNotice jobLabel="Masterlist" pdfBlob={blob} filename="masterlist.pdf" onRetry={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
        expect(names).toEqual(["masterlist.pdf"]);
        vi.advanceTimersByTime(999);
        expect(revoke).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(revoke.mock.calls).toEqual([["blob:notice"]]);
    });
});
