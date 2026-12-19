import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { printPreparedAttendanceDocument } from "../../../workflows/swimming/print/attendance/printAttendanceHtml";

GlobalWorkerOptions.workerSrc = workerUrl;

export async function openPdf(blob: Blob, signal: AbortSignal) {
    const data = await blob.arrayBuffer();
    signal.throwIfAborted();
    const task = getDocument({ data });
    signal.addEventListener("abort", () => { void task.destroy(); }, { once: true });
    return task.promise;
}

// Render one page at a time so long packs don't keep multiple print-resolution canvases alive.
export async function raster(pdf: PDFDocumentProxy, number: number, width: number) {
    const page = await pdf.getPage(number);
    const original = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / original.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    try {
        await page.render({ canvas, viewport }).promise;
        return { src: canvas.toDataURL("image/png"), landscape: original.width > original.height };
    } finally {
        canvas.width = canvas.height = 0;
    }
}

export async function printPack(blobs: Blob[], attendance: Document, popup: Window, current: () => boolean) {
    const controller = new AbortController();
    const style = attendance.createElement("style");
    style.textContent = `
        @page portraitSheet { size: letter portrait; margin: 0; }
        @page landscapeSheet { size: letter landscape; margin: 0; }
        body.attendance-print-document { margin: 0; }
        .print-page[data-page-kind] { margin-inline: 8px; }
        .print-page.pack-pdf { display: block; width: 8.5in; height: 11in; object-fit: contain; }
        .print-page.pack-pdf.landscape { width: 11in; height: 8.5in; }
    `;
    attendance.head.append(style);
    const first = attendance.body.firstChild;
    try {
        for (const blob of blobs) {
            const pdf = await openPdf(blob, controller.signal);
            for (let number = 1; number <= pdf.numPages; number++) {
                if (!current() || popup.closed) return popup.close();
                const { src, landscape } = await raster(pdf, number, 2160);
                const image = attendance.createElement("img");
                image.className = landscape ? "print-page pack-pdf landscape" : "print-page pack-pdf";
                image.style.page = landscape ? "landscapeSheet" : "portraitSheet";
                image.src = src;
                attendance.body.insertBefore(image, first);
            }
        }
        if (!current() || popup.closed) return popup.close();
        await printPreparedAttendanceDocument(attendance, popup);
    } finally {
        controller.abort();
    }
}
