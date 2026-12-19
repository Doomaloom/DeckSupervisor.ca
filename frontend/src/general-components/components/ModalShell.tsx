import type React from "react";
import { cn } from "../classNames";

export type ModalShellProps = {
    title: string;
    description?: React.ReactNode;
    notice?: React.ReactNode;
    onClose: () => void;
    children: React.ReactNode;
    panelClassName?: string;
    closeLabel?: string;
};

export function ModalShell({
    title,
    description,
    notice,
    onClose,
    children,
    panelClassName,
    closeLabel,
}: ModalShellProps) {
    const accessibleCloseLabel = closeLabel ?? `Close ${title.toLowerCase()}`;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-6 max-md:p-3"
            onClick={onClose}
            role="presentation"
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={title}
                className={cn(
                    "relative w-full max-w-4xl rounded-card border-2 border-secondary/20 bg-accent p-8 text-text shadow-xl max-h-[calc(100dvh-3rem)] overflow-y-auto overscroll-contain max-md:max-h-[calc(100dvh-1.5rem)] max-md:p-4",
                    panelClassName,
                )}
                onClick={(event) => event.stopPropagation()}
            >
                <button
                    type="button"
                    className="absolute right-6 top-6 inline-flex h-10 w-10 items-center justify-center rounded border border-secondary/30 bg-bg text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:border-secondary max-md:right-3 max-md:top-3 max-md:h-11 max-md:w-11"
                    aria-label={accessibleCloseLabel}
                    onClick={onClose}
                >
                    X
                </button>
                <h3 className="text-2xl font-semibold pr-12 max-md:text-xl">{title}</h3>
                {description
                    ? <p className="mt-2 text-muted">{description}</p>
                    : null}
                {notice ? <div className="mt-6">{notice}</div> : null}
                {children}
            </div>
        </div>
    );
}
