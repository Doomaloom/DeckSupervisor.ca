import { afterEach, expect, it, vi } from "vitest";
import { printPack } from "./packPages";

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
    GlobalWorkerOptions: {},
    getDocument: () => ({
        destroy: vi.fn(),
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
