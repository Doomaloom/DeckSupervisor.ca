import { useSyncExternalStore } from "react";
import { MoonIcon, SunIcon } from "@heroicons/react/24/outline";

function isNight() {
    return document.documentElement.dataset.scheme === "night";
}

// Keep every visible toggle in sync with the scheme applied to the document.
function subscribe(onChange: () => void) {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributeFilter: ["data-scheme"] });
    return () => observer.disconnect();
}

export function ColourModeToggle({ besideBrand = false }: { besideBrand?: boolean }) {
    const night = useSyncExternalStore(subscribe, isNight);
    const Icon = night ? SunIcon : MoonIcon;

    function toggle() {
        const scheme = isNight() ? "pool" : "night";
        document.documentElement.dataset.scheme = scheme;
        try {
            localStorage.setItem("decksupervisor.scheme", scheme);
        } catch {
            // A private browser may only allow the current page to retain this choice.
        }
    }

    return (
        <button
            type="button"
            aria-label="Night swim"
            aria-pressed={night}
            title={night ? "Switch to Pool blue" : "Switch to Night swim"}
            onClick={toggle}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded border border-control bg-accent px-2 text-sm font-medium text-text hover:bg-hover print:hidden"
        >
            <Icon aria-hidden="true" className="size-5" />
            <span className={besideBrand ? "md:hidden" : "hidden sm:inline"}>Night swim{night && " ✓"}</span>
        </button>
    );
}
