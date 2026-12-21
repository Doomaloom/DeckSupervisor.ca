import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { usePrintLogic } from "./Print.logic";
import { PREVIEW_EDIT_DELAY_MS } from "./constants";
import { prepareSkillMarkingLayout } from "../../../workflows/swimming/print/attendance/prepareSkillMarkingLayout";

export const sections = ["Schematic", "Masterlist", "Instructor sheets"];
export type PrintModel = ReturnType<typeof usePrintLogic>;
type Section = { image: (index: number, thumbnail: boolean) => Promise<{ src: string }>; count: number }
    | { html: Document; count: number };

async function loadPdfReader(signal: AbortSignal) {
    const { createPdfReader } = await import("./packPages");
    return createPdfReader(signal);
}

async function preparePdf(doc: Blob, { openPdf, raster }: Awaited<ReturnType<typeof loadPdfReader>>): Promise<Section> {
    const pdf = await openPdf(doc);
    // Both library cards use the same first page. Keep only its small
    // thumbnail, for as long as this particular preview is current.
    let thumbnail: ReturnType<typeof raster> | undefined;
    return {
        count: pdf.numPages,
        image(index, small) {
            if (small && !index) return thumbnail ??= raster(pdf, 1, 440);
            return raster(pdf, index + 1, small ? 440 : 1600);
        },
    };
}

export function usePreview(model: PrintModel) {
    const { loadPreview, previewScope, previewKey, previewMode, canPreview } = model;
    const issue = model.rosterIssue ?? model.schematicIssue ?? model.masterlistPreviewError ?? model.schematicPreviewError;
    const [result, setResult] = useState<{
        scope: object; key: string; pages: Section[]; pendingSheets?: Section; error?: string;
    }>();
    const started = useRef<object | null>(null);
    const loader = useRef(loadPreview);
    useLayoutEffect(() => { loader.current = loadPreview; });
    useEffect(() => {
        if (issue || !canPreview || previewMode === "updates") return;
        const controller = new AbortController();
        const { signal } = controller;
        // Start a newly available pack immediately. Only debounce edits
        // within a preview. Individual PDFs already debounce their own edits.
        const edit = started.current === previewScope && (previewMode === "day1" || previewMode === "instructors");
        const timer = window.setTimeout(async () => {
            started.current = previewScope;
            try {
                // Day 1 always contains both PDFs. Overlap PDF.js startup with
                // generating them, while HTML-only sheets never load PDF.js.
                const [docs, packReader] = await Promise.all([
                    loader.current(html => {
                        // The instructor thumbnail is ready independently. Keep the
                        // reader and page count empty until every section is ready.
                        if (!signal.aborted) setResult({
                            scope: previewScope, key: previewKey, pages: [],
                            pendingSheets: { html, count: html.body.children.length },
                        });
                    }),
                    previewMode === "day1" ? loadPdfReader(signal) : undefined,
                ]);
                signal.throwIfAborted();
                const renderer = packReader ?? (docs.some(doc => doc instanceof Blob) ? await loadPdfReader(signal) : null);
                signal.throwIfAborted();
                const pages = await Promise.all(docs.map(doc => doc instanceof Blob
                    ? preparePdf(doc, renderer!)
                    : { html: doc, count: doc.body.children.length }));
                if (!signal.aborted) setResult({ scope: previewScope, key: previewKey, pages });
            } catch (cause) {
                if (signal.aborted) return;
                controller.abort();
                setResult({ scope: previewScope, key: previewKey, pages: [],
                    error: cause instanceof Error ? cause.message : "Could not load the preview." });
            }
        }, edit ? PREVIEW_EDIT_DELAY_MS : 0);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
            setResult(undefined);
        };
    }, [previewScope, previewKey, issue, previewMode, canPreview]);
    const current = canPreview && !issue && result?.scope === previewScope && result.key === previewKey ? result : undefined;
    const pages = current?.pages ?? [];
    const error = issue ?? current?.error;
    return {
        pages, error, total: pages.reduce((sum, part) => sum + part.count, 0),
        ...(current?.pendingSheets && { pendingSheets: current.pendingSheets }),
    };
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
        if (!section || !("image" in section)) return;
        let active = true;
        void section.image(index, thumbnail)
            .then(({ src }) => { if (active) setImage({ src, section, index }); })
            .catch(() => { if (active) setFailed(true); });
        return () => { active = false; };
    }, [section, index, thumbnail]);
    if (failed) return <span>Preview unavailable</span>;
    if (!section) return null;
    if ("image" in section) return image?.index === index && image.section === section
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
