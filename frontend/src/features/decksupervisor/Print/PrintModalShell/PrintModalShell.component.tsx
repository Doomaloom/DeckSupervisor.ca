import { useLayoutEffect, useRef, type ReactNode } from "react";

type PrintModalShellProps = {
    title: string;
    description?: string;
    notice?: ReactNode;
    onClose: () => void;
    children: ReactNode;
};

export default function PrintModalShell({ title, description, notice, onClose, children }: PrintModalShellProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const node = dialog.current!;
        node.showModal?.();
        return () => node.close?.();
    }, []);
    return (
        <dialog ref={dialog} open={typeof HTMLDialogElement.prototype.showModal !== "function" || undefined}
            aria-label={title} onCancel={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}
            className="m-auto max-h-[96dvh] w-[96vw] max-w-6xl overflow-y-auto overscroll-contain rounded-card border border-secondary/20 bg-accent p-0 text-secondary shadow-xl backdrop:bg-black/50 max-sm:max-h-dvh max-sm:w-full max-sm:max-w-full">
            <div className="p-3 [overflow-wrap:anywhere] sm:p-6 [&_button]:min-h-11 [&_select]:min-h-11 [&_select]:max-w-full [&_input]:max-w-full [&_label:has(>input[type=checkbox])]:min-h-11 max-lg:[&_select]:text-base max-lg:[&_input]:text-base">
                <button type="button" className="mb-2 rounded border border-secondary/25 px-3 text-sm font-medium hover:bg-bg"
                    aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}>‹ Back to library</button>
                <h3 className="text-2xl font-semibold">{title}</h3>
                {description && <p className="mt-1 text-sm text-secondary/80">{description}</p>}
                {notice ? <div className="mt-4 grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                    <div className="min-w-0 lg:sticky lg:top-2">{notice}</div>
                    <div className="min-w-0">{children}</div>
                </div> : children}
            </div>
        </dialog>
    );
}
