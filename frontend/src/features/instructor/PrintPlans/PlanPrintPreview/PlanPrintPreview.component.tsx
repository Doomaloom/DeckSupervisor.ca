import { prepareSkillMarkingLayout } from "../../../../workflows/swimming/print/attendance/prepareSkillMarkingLayout";
import { ActionButton, Notice } from "../../../../general-components";
import { type InstructorClass, type InstructorSession } from "../../../../lib/serverApi";
import { usePlanPrintPreviewLogic } from "./PlanPrintPreview.logic";

export function PlanPrintPreview(props: {
    session: InstructorSession;
    courses: InstructorClass[];
    week: string;
    combined: boolean;
    marking?: boolean;
    interleaved?: boolean;
}) {
    const viewModel = usePlanPrintPreviewLogic(props);
    const {
        error,
        setRetry,
        canPrint,
        previewHtml,
        printPdf,
        loading,
        previewUrl,
        combined,
    } = viewModel;
    const noInlinePdf = typeof navigator !== "undefined" && navigator.pdfViewerEnabled === false && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1023.98px)").matches;
    return (
        <div className="flex min-w-0 flex-col gap-4">
            {error && (
                <Notice tone="danger" role="alert">
                    {error}{" "}
                    <ActionButton className="max-lg:min-h-11" onClick={() => setRetry((value) => value + 1)}>
                        Retry
                    </ActionButton>
                </Notice>
            )}
            {canPrint && !error && (
                <ActionButton variant="primary" fullWidth className="max-lg:min-h-11" onClick={printPdf}>
                    Print PDF
                </ActionButton>
            )}
            <section className="min-w-0 rounded-2xl border border-secondary/20 bg-accent p-4 text-secondary shadow-sm">
                <div className="flex items-center justify-between gap-3 px-1 pb-3">
                    <h3 className="text-sm font-semibold">Live Preview</h3>
                    {loading && (
                        <span className="text-xs font-semibold text-secondary/70">
                            Refreshing...
                        </span>
                    )}
                </div>
                <div className="h-[min(70vh,52rem)] min-h-80 overflow-hidden rounded-2xl border border-secondary/20 bg-bg">
                    {(previewHtml || (previewUrl && !noInlinePdf)) && !error
                        ? (
                            <iframe
                                title={props.interleaved ? "Combined lesson plans and marking sheets preview" : props.marking ? "Skill marking sheet preview" : "Lesson plan PDF preview"}
                                className="h-full w-full bg-white"
                                src={previewUrl || undefined}
                                srcDoc={previewHtml || undefined}
                                onLoad={async (event) => {
                                    if (!previewHtml) return;
                                    const frame = event.currentTarget;
                                    const document = frame.contentDocument;
                                    if (!document) return;
                                    if (document.fonts) await document.fonts.ready;
                                    prepareSkillMarkingLayout(document);
                                    const body = document.body;
                                    if (body) body.style.zoom = String(Math.min(1, frame.clientWidth / 1032));
                                }}
                            />
                        )
                        : previewUrl && noInlinePdf && !error
                        ? (
                            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-secondary/80">
                                <p>This device cannot show the PDF preview here.</p>
                                <a href={previewUrl} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center rounded-2xl border border-secondary/40 px-4 font-semibold text-secondary">Open PDF</a>
                            </div>
                        )
                        : (
                            <div className="flex h-full items-center justify-center p-6 text-center text-sm text-secondary/80">
                                {loading
                                    ? "Loading preview..."
                                    : error
                                        ? "Unable to load the preview."
                                        : combined
                                            ? "No saved lesson plans for this week."
                                            : "No saved lesson plan for this week. Printing creates no plan."}
                            </div>
                        )}
                </div>
            </section>
        </div>
    );
}
