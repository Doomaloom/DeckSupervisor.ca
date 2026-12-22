import type { PdfJob, PdfRequest, PdfResponse } from "./printPdf.worker";

type Pending = {
    resolve: (blob: Blob | Promise<Blob>) => void;
    reject: (error: Error) => void;
    fallback: () => Promise<Blob>;
};

// One renderer per Print visit. The worker may load its code while session
// access is checked. It receives data only from the authorized document jobs.
export function createPrintPdfRenderer() {
    let worker: Worker | undefined;
    let active = false;
    let nextId = 0;
    const pending = new Map<number, Pending>();

    function start() {
        if (active) return;
        active = true;
        if (typeof Worker === "undefined") return;
        try {
            worker = new Worker(new URL("./printPdf.worker.ts", import.meta.url), { type: "module" });
        } catch {
            // Browsers can disallow workers. Keep the in-page renderer available.
            return;
        }
        worker.onmessage = ({ data }: MessageEvent<PdfResponse>) => {
            const job = pending.get(data.id);
            if (!job) return;
            pending.delete(data.id);
            if (data.blob) job.resolve(data.blob);
            else job.reject(new Error("Could not generate the PDF."));
        };
        function workerUnavailable(event: Event) {
            event.preventDefault();
            if (!worker || worker !== event.currentTarget) return;
            worker.terminate();
            worker = undefined;
            for (const job of pending.values()) job.resolve(job.fallback());
            pending.clear();
        }
        worker.onerror = workerUnavailable;
        worker.onmessageerror = workerUnavailable;
    }

    function stop() {
        active = false;
        worker?.terminate();
        worker = undefined;
        for (const job of pending.values()) job.reject(new DOMException("Print closed", "AbortError"));
        pending.clear();
    }

    function render(job: PdfJob, fallback: () => Promise<Blob>) {
        if (!active) return Promise.reject(new DOMException("Print closed", "AbortError"));
        const current = worker;
        if (!current) return fallback();
        return new Promise<Blob>((resolve, reject) => {
            const id = ++nextId;
            current.postMessage({ ...job, id } satisfies PdfRequest);
            pending.set(id, { resolve, reject, fallback });
        });
    }

    return { start, stop, render };
}
