import { getDocument, GlobalWorkerOptions, PDFWorker, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { printPreparedAttendanceDocument } from "../../../workflows/swimming/print/attendance/printAttendanceHtml";

GlobalWorkerOptions.workerSrc = workerUrl;

// One worker serves the PDFs belonging to this preview or print job only.
// PDF.js leaves externally supplied workers alive when a document is closed.
export async function createPdfReader(signal: AbortSignal) {
    signal.throwIfAborted();
    const worker = new PDFWorker();
    const tasks: ReturnType<typeof getDocument>[] = [];
    signal.addEventListener("abort", () => {
        void Promise.allSettled(tasks.map(task => task.destroy())).then(() => worker.destroy());
    }, { once: true });
    await worker.promise;
    signal.throwIfAborted();
    return {
        async openPdf(blob: Blob) {
            signal.throwIfAborted();
            const data = await blob.arrayBuffer();
            signal.throwIfAborted();
            const task = getDocument({ data, worker });
            tasks.push(task);
            return task.promise;
        },
        raster,
    };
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
        const reader = await createPdfReader(controller.signal);
        for (const blob of blobs) {
            const pdf = await reader.openPdf(blob);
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
