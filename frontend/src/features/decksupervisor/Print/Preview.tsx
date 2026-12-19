import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { usePrintLogic } from "./Print.logic";
import { prepareSkillMarkingLayout } from "../../../workflows/swimming/print/attendance/prepareSkillMarkingLayout";

export const sections = ["Schematic", "Masterlist", "Instructor sheets"];
export type PrintModel = ReturnType<typeof usePrintLogic>;
type Section = { pdf: PDFDocumentProxy; count: number } | { html: Document; count: number };

export function usePreview(model: PrintModel) {
    const { loadPreview, jobScope, previewKey, needsRoster, activeModal, canPreview } = model;
    const [result, setResult] = useState<{ scope: object; key: string; pages: Section[]; error?: string }>();
    const loader = useRef(loadPreview);
    useLayoutEffect(() => { loader.current = loadPreview; });
    useEffect(() => {
        if (needsRoster || !canPreview || activeModal === "updates") return;
        const controller = new AbortController();
        const { signal } = controller;
        const timer = window.setTimeout(async () => {
            try {
                const docs = await loader.current();
                const pages: Section[] = [];
                for (const doc of docs) {
                    signal.throwIfAborted();
                    if (doc instanceof Blob) {
                        const { openPdf } = await import("./packPages");
                        const pdf = await openPdf(doc, signal);
                        pages.push({ pdf, count: pdf.numPages });
                    } else {
                        pages.push({ html: doc, count: doc.body.children.length });
                    }
                }
                if (!signal.aborted) setResult({ scope: jobScope, key: previewKey, pages });
            } catch (cause) {
                if (!signal.aborted) setResult({ scope: jobScope, key: previewKey, pages: [],
                    error: cause instanceof Error ? cause.message : "Could not load the preview." });
            }
        }, activeModal === "masterlist" || activeModal === "schematic" ? 0 : 180);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
            setResult(undefined);
        };
    }, [jobScope, previewKey, needsRoster, activeModal, canPreview]);
    const current = result?.scope === jobScope && result.key === previewKey ? result : undefined;
    const pages = current?.pages ?? [];
    const error = needsRoster ? "No local roster available. Upload this session’s CSV on this device before printing."
        : model.masterlistPreviewError ?? model.schematicPreviewError ?? current?.error;
    return { pages, error, total: pages.reduce((sum, part) => sum + part.count, 0) };
}

function attendanceSource(doc: Document, index: number) {
    const page = doc.body.children[index];
    // Match print media in a script-free, same-origin frame so the template styles stay isolated.
    const head = doc.head.innerHTML.replace(/@media\s+screen/g, "@media not all").replace(/@media\s+print/g, "@media all");
    return `<!doctype html><html><head>${head}<style>html{overflow:hidden}body{transform-origin:top left}</style></head><body class="attendance-print-document">${page.outerHTML}</body></html>`;
}

export function Paper({ section, index = 0, thumbnail = false }: { section?: Section; index?: number; thumbnail?: boolean }) {
    const [image, setImage] = useState<{ src: string; section: Section; index: number }>();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        setFailed(false);
        if (!section || !("pdf" in section)) return;
        let active = true;
        void import("./packPages").then(({ raster }) => raster(section.pdf, index + 1, thumbnail ? 440 : 1600))
            .then(({ src }) => { if (active) setImage({ src, section, index }); })
            .catch(() => { if (active) setFailed(true); });
        return () => { active = false; };
    }, [section, index, thumbnail]);
    if (failed) return <span>Preview unavailable</span>;
    if (!section) return null;
    if ("pdf" in section) return image?.index === index && image.section === section
        ? <img className="block w-full bg-white" alt="" src={image.src} /> : null;
    return <span className="relative block aspect-[11/8.5] w-full overflow-hidden bg-white [container-type:inline-size]">
        <iframe sandbox="allow-same-origin" tabIndex={-1} title="Instructor sheet preview"
            className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
            style={{ width: 1056, height: 816, transform: "scale(calc(100cqw / 1056px))" }}
            srcDoc={attendanceSource(section.html, index)}
            onLoad={async event => {
                const doc = event.currentTarget.contentDocument;
                if (!doc) return;
                await doc.fonts?.ready;
                prepareSkillMarkingLayout(doc);
                const scale = Math.min(1, 1017 / doc.body.scrollWidth, 777 / doc.body.scrollHeight);
                doc.body.style.transform = `scale(${scale})`;
            }} />
    </span>;
}

const control = "min-h-11 rounded border border-secondary/25 px-3 text-sm font-medium hover:bg-primary/10 disabled:opacity-40";

export function Preview({ preview, start }: { preview: ReturnType<typeof usePreview>; start: number }) {
    const { pages, total, error } = preview;
    const [section, setSection] = useState(start);
    const [offset, setOffset] = useState(0);
    const [large, setLarge] = useState(false);
    const page = Math.min(offset, (pages[section]?.count ?? 1) - 1);
    const number = pages.slice(0, section).reduce((n, part) => n + part.count, 0) + page + 1;
    function jump(part: number, index = 0) {
        setSection(part);
        setOffset(index);
    }
    if (error || !total) return <p role="status" className="rounded-card bg-bg p-4">{error || "Preparing preview…"}</p>;
    return <div className="grid min-w-0 gap-3">
        {pages.length > 1 && <div className="grid grid-cols-3 gap-1">
            {sections.map((label, i) => <button key={label} type="button" aria-pressed={i === section}
                className="min-h-11 rounded border border-secondary/20 text-xs font-medium aria-pressed:bg-primary aria-pressed:text-accent sm:text-sm"
                onClick={() => jump(i)}>{label}</button>)}
        </div>}
        <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
            <button className={control} type="button" aria-label="Previous page" disabled={number === 1}
                onClick={() => page ? setOffset(page - 1) : jump(section - 1, pages[section - 1].count - 1)}>‹</button>
            <span aria-live="polite">Page {number} of {total}</span>
            <button className={control} type="button" aria-label="Next page" disabled={number === total}
                onClick={() => page + 1 === pages[section].count ? jump(section + 1) : setOffset(page + 1)}>›</button>
            <button className={control} type="button" onClick={() => setLarge(!large)}>{large ? "Fit" : "Enlarge"}</button>
        </div>
        <div key={number} className="max-h-[60dvh] overflow-auto rounded border border-secondary/20 bg-bg p-2" tabIndex={0} aria-label="Page preview">
            <div className={large ? "w-[1100px] shadow" : "shadow"}>
                <Paper section={pages[section]} index={page} />
            </div>
        </div>
    </div>;
}
