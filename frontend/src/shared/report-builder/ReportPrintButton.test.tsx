import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportPrintButton } from "./ReportPrintButton";
import type { ReportSubmission, ReportTemplateVersion } from "./types";

const version: ReportTemplateVersion = {
    template_id: "template",
    version_no: 2,
    title: "Published report",
    fields: [
        { id: "summary", type: "text", label: "Summary" },
        {
            id: "entries", type: "table", label: "Entries", columns: [
                { id: "description", type: "text", label: "Description" },
                { id: "count", type: "number", label: "Count" },
                { id: "status", type: "choice", label: "Status", choices: [{ id: "complete", label: "Complete" }] },
            ],
        },
    ],
};

const literalText = "<img src=bad onerror=alert(1)>";
const submission: ReportSubmission = {
    id: "submission",
    session_id: "session",
    template_id: "template",
    version_no: 2,
    author_account_id: "author",
    revision: 4,
    created_at: "2040-01-01",
    updated_at: "2040-01-02",
    answers: {
        summary: literalText,
        entries: [{ description: "Synthetic equipment", count: 0, status: "complete", extraneous: "hidden cell" }],
        extraneous: "hidden answer",
    },
};

const selection = { sessionId: "session", templateId: "template", submissionId: "submission", versionNo: 2 };

function inspectPrint() {
    const print = vi.fn<(body: HTMLElement) => void>();
    const originalAppend = document.body.append.bind(document.body);
    vi.spyOn(document.body, "append").mockImplementation((...nodes) => {
        originalAppend(...nodes);
        for (const node of nodes) {
            if (!(node instanceof HTMLIFrameElement)) continue;
            const frameWindow = node.contentWindow as Window & typeof globalThis;
            vi.spyOn(frameWindow, "print").mockImplementation(() => {
                print(frameWindow.document.body.cloneNode(true) as HTMLElement);
                frameWindow.dispatchEvent(new frameWindow.Event("afterprint"));
            });
        }
    });
    return print;
}

afterEach(() => vi.restoreAllMocks());

describe("ReportPrintButton", () => {
    it("prints only the freshly authorized submission and its bound version in a disposable document", async () => {
        const print = inspectPrint();
        const mainPrint = vi.spyOn(window, "print");
        const onPrint = vi.fn(async () => ({ submission, version }));
        render(<><div>Unsaved form value</div><ReportPrintButton {...selection} onPrint={onPrint} /></>);

        fireEvent.click(screen.getByRole("button", { name: "Print Report" }));
        await waitFor(() => expect(print).toHaveBeenCalledTimes(1));

        const [body] = print.mock.calls[0];
        expect(onPrint).toHaveBeenCalledTimes(1);
        expect(mainPrint).not.toHaveBeenCalled();
        expect(body.textContent).toContain("Published reportVersion V2 · Revision 4");
        expect(body.textContent).toContain(literalText);
        expect(body.querySelector("img")).toBeNull();
        expect([...body.querySelectorAll("th")].map((cell) => cell.textContent)).toEqual(["Description", "Count", "Status"]);
        expect([...body.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual(["Synthetic equipment", "0", "Complete"]);
        expect(body.textContent).not.toMatch(/Unsaved form value|hidden answer|hidden cell|author/);
        expect(document.querySelector("iframe")).toBeNull();
    });

    it.each([
        { submission: { ...submission, id: "another" }, version },
        { submission: { ...submission, session_id: "another" }, version },
        { submission: { ...submission, template_id: "another" }, version },
        { submission: { ...submission, version_no: 3 }, version },
        { submission, version: { ...version, template_id: "another" } },
        { submission, version: { ...version, version_no: 3 } },
    ])("refuses an authorized response with a mismatched selection %#", async (result) => {
        const print = inspectPrint();
        render(<ReportPrintButton {...selection} onPrint={async () => result} />);
        fireEvent.click(screen.getByRole("button", { name: "Print Report" }));
        await screen.findByRole("alert");
        expect(print).not.toHaveBeenCalled();
        expect(document.querySelector("iframe")).toBeNull();
    });

    it("drops an in-flight response after the selection changes", async () => {
        const print = inspectPrint();
        let resolve!: (value: { submission: ReportSubmission; version: ReportTemplateVersion }) => void;
        const onPrint = () => new Promise<{ submission: ReportSubmission; version: ReportTemplateVersion }>((done) => { resolve = done; });
        const { rerender } = render(<ReportPrintButton {...selection} onPrint={onPrint} />);
        fireEvent.click(screen.getByRole("button", { name: "Print Report" }));
        rerender(<ReportPrintButton {...selection} sessionId="another" onPrint={onPrint} />);
        await act(async () => resolve({ submission, version }));
        expect(print).not.toHaveBeenCalled();
        expect(document.querySelector("iframe")).toBeNull();
        expect(screen.getByRole("button", { name: "Print Report" })).toBeEnabled();
    });
});
