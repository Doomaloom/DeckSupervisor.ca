import { ActionButton, Notice } from "../../../../general-components";
import { type InstructorClass, type InstructorSession } from "../../../../lib/serverApi";
import { usePlanPrintPreviewLogic } from "./PlanPrintPreview.logic";
import PreviewDocument from "./PreviewDocument";

export function PlanPrintPreview(props: {
    session: InstructorSession;
    courses: InstructorClass[];
    week: string;
    combined: boolean;
    marking?: boolean;
    interleaved?: boolean;
}) {
    const viewModel = usePlanPrintPreviewLogic(props);
    const { error, setRetry, canPrint, previewHtml, printPdf, loading, previewUrl, combined } = viewModel;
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
                        <span className="text-xs font-semibold text-secondary/70">Refreshing...</span>
                    )}
                </div>
                <div className="h-[min(70vh,52rem)] min-h-80 overflow-hidden rounded-2xl border border-secondary/20 bg-bg">
                    {(previewHtml || previewUrl) && !error ? (
                        <PreviewDocument
                            previewHtml={previewHtml}
                            previewUrl={previewUrl}
                            title={
                                props.interleaved
                                    ? "Combined lesson plans and marking sheets preview"
                                    : props.marking
                                      ? "Skill marking sheet preview"
                                      : "Lesson plan PDF preview"
                            }
                        />
                    ) : (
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
