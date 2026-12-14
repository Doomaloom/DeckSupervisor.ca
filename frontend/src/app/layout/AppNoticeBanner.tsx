import { useEffect, useState } from "react";
import { type AppNotice, onAppNotice } from "../../lib/browser/appNotice";

const toneClasses: Record<AppNotice["tone"], string> = {
    info: "border-secondary/30 bg-accent text-secondary",
    success: "border-primary/30 bg-primary/10 text-secondary",
    error: "border-danger/40 bg-danger/10 text-danger",
};

export default function AppNoticeBanner() {
    const [notice, setNotice] = useState<AppNotice | null>(null);

    useEffect(() => onAppNotice(setNotice), []);

    if (!notice) return null;

    return (
        <div
            className={`mb-4 flex w-full shrink-0 items-start justify-between gap-4 rounded-2xl border px-4 py-3 text-sm font-semibold ${
                toneClasses[notice.tone]
            }`}
            role={notice.tone === "error" ? "alert" : "status"}
            data-component="app-notice"
        >
            <span>{notice.message}</span>
            <button
                type="button"
                className="shrink-0 text-current/70 transition hover:text-current max-md:-my-3 max-md:-mr-3 max-md:inline-flex max-md:h-11 max-md:w-11 max-md:items-center max-md:justify-center"
                aria-label="Dismiss message"
                onClick={() => setNotice(null)}
            >
                ×
            </button>
        </div>
    );
}
