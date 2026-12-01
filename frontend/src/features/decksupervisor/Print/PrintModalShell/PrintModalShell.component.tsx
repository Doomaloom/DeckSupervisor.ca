import React from "react";

type PrintModalShellProps = {
    title: string;
    description?: string;
    notice?: React.ReactNode;
    onClose: () => void;
    children: React.ReactNode;
    panelClassName?: string;
};

function PrintModalShell({
    title,
    description,
    notice,
    onClose,
    children,
    panelClassName,
}: PrintModalShellProps) {
    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 max-lg:overflow-y-auto max-sm:p-3"
            onClick={onClose}
        >
            <div
                className={`relative w-full max-w-4xl rounded-card border-2 border-secondary/20 bg-accent p-8 text-secondary shadow-xl max-lg:my-auto max-sm:p-5 max-lg:[&_button]:min-h-11 max-lg:[&_select]:min-h-11 max-lg:[&_select]:text-base max-lg:[&_input]:text-base max-lg:[&_label:has(>input[type=checkbox])]:min-h-11 ${panelClassName ?? ""
                    }`}
                onClick={(event) => event.stopPropagation()}
            >
                <button
                    type="button"
                    className="absolute right-6 top-6 inline-flex h-10 w-10 items-center justify-center rounded-full border border-secondary/30 bg-bg text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:border-secondary max-lg:h-11 max-lg:w-11 max-sm:right-4 max-sm:top-4"
                    aria-label={`Close ${title.toLowerCase()}`}
                    onClick={onClose}
                >
                    X
                </button>
                <h3 className="text-2xl font-semibold max-lg:pr-12">{title}</h3>
                {description
                    ? <p className="mt-2 text-secondary/80">{description}</p>
                    : null}
                {notice ? <div className="mt-6">{notice}</div> : null}
                {children}
            </div>
        </div>
    );
}

export default PrintModalShell;
