import { afterEach, expect, it, vi } from "vitest";
import { createPdfReader, printPack } from "./packPages";

const { cleanup, terminate, open } = vi.hoisted(() => ({
    cleanup: vi.fn(), terminate: vi.fn(), open: vi.fn(),
}));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
    GlobalWorkerOptions: {},
    PDFWorker: class {
        promise = Promise.resolve();
        destroy = terminate;
    },
    getDocument: (options: unknown) => open(options) ?? ({
        destroy: cleanup,
        promise: Promise.resolve({
            numPages: 2,
            getPage: async (number: number) => ({
                getViewport: ({ scale }: { scale: number }) => ({
                    width: (number === 1 ? 612 : 792) * scale,
                    height: (number === 1 ? 792 : 612) * scale,
                }),
                render: () => ({ promise: Promise.resolve() }),
            }),
        }),
    }),
}));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({
    printPreparedAttendanceDocument: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

it("shares a worker only within one job and closes its documents before termination", async () => {
    const a = new AbortController();
    const b = new AbortController();
    const first = await createPdfReader(a.signal);
    const second = await createPdfReader(b.signal);
    const doc = new Blob(["sample"]);
    await Promise.all([first.openPdf(doc), first.openPdf(doc), second.openPdf(doc)]);
    const workers = open.mock.calls.map(([options]) => options.worker);
    expect(workers[1]).toBe(workers[0]);
    expect(workers[2]).not.toBe(workers[0]);
    a.abort();
    await expect(first.openPdf(doc)).rejects.toThrow();
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(terminate).toHaveBeenCalledOnce();
    expect(cleanup.mock.invocationCallOrder[1]).toBeLessThan(terminate.mock.invocationCallOrder[0]);
    await second.openPdf(doc);
    b.abort();
    await vi.waitFor(() => expect(terminate).toHaveBeenCalledTimes(2));
    expect(cleanup).toHaveBeenCalledTimes(4);
});

it("bounds both PDF orientations to a single letter sheet and preserves attendance backs", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AA==");
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = '<section class="print-page" data-page-kind="blank"></section>';
    await printPack([new Blob(["sample"])], doc, window, () => true);
    const [portrait, landscape, back] = Array.from(doc.body.children);
    expect(portrait.className).toBe("print-page pack-pdf");
    expect(landscape.className).toBe("print-page pack-pdf landscape");
    expect(back.getAttribute("data-page-kind")).toBe("blank");
    expect(doc.head.textContent).toContain("width: 8.5in; height: 11in; object-fit: contain");
    expect(doc.head.textContent).toContain("width: 11in; height: 8.5in");
});
