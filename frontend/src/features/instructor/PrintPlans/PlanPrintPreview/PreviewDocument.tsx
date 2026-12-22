import { useCallback, useMemo, useSyncExternalStore } from "react";
import { prepareSkillMarkingLayout } from "../../../../workflows/swimming/print/attendance/prepareSkillMarkingLayout";

type DocumentProps = {
    previewHtml: string | null;
    previewUrl: string | null;
    title: string;
};

export default function PreviewDocument({ previewHtml, previewUrl, title }: DocumentProps) {
    // Resizing changes how the existing PDF is shown. Keep that subscription
    // below the document loader so it cannot re-fetch or recreate the PDF.
    const checkWidth =
        !previewHtml && typeof navigator !== "undefined" && navigator.pdfViewerEnabled === false;
    const media = useMemo(
        () =>
            checkWidth && typeof window !== "undefined" && typeof window.matchMedia === "function"
                ? window.matchMedia("(max-width: 1023.98px)")
                : undefined,
        [checkWidth],
    );
    const subscribe = useCallback(
        (notify: () => void) => {
            media?.addEventListener?.("change", notify);
            return () => media?.removeEventListener?.("change", notify);
        },
        [media],
    );
    const openExternally = useSyncExternalStore(
        subscribe,
        () => !!media?.matches,
        () => false,
    );

    if (openExternally && previewUrl) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-secondary/80">
                <p>This device cannot show the PDF preview here.</p>
                <a
                    href={previewUrl}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex min-h-11 items-center rounded-2xl border border-secondary/40 px-4 font-semibold text-secondary"
                >
                    Open PDF
                </a>
            </div>
        );
    }

    return (
        <iframe
            title={title}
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
    );
}
