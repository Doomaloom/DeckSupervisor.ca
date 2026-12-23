import { Bars3Icon, XMarkIcon } from "@heroicons/react/24/outline";
import type { RefObject } from "react";
import { Link, matchPath } from "react-router-dom";

const pages: [string, string][] = [
    ["/instructor/my-classes", "My Classes"],
    ["/instructor/lesson-plans", "Lesson Plans"],
    ["/instructor/activity-library", "Activity Library"],
    ["/instructor/attendance", "Attendance"],
    ["/instructor/coverage", "Coverage"],
    ["/instructor/print", "Print"],
    ["/device-exports", "Tablet Delivery"],
];

type Props = {
    buttonRef: RefObject<HTMLButtonElement>;
    open: boolean;
    pathname: string;
    sessionLabel?: string;
    onToggle: () => void;
};

export function InstructorPhoneHeader({ buttonRef, open, pathname, sessionLabel, onToggle }: Props) {
    const pageName = pages.find(([path]) => matchPath(path, pathname))?.[1] ?? "Page";
    return (
        <>
            <header
                data-component="instructor-mobile-header"
                className="sticky top-0 z-40 flex h-[52px] items-center justify-between gap-3 bg-[var(--rail)] px-4 text-white [--focus:var(--rail-focus)] md:hidden"
            >
                <div className="min-w-0">
                    <Link
                        to="/"
                        className="block truncate text-sm font-semibold leading-tight text-white no-underline"
                    >
                        DeckSupervisor.ca
                    </Link>
                    <p className="truncate text-xs opacity-90">
                        Instructor • {pageName}{sessionLabel !== undefined && " • " + sessionLabel}
                    </p>
                </div>
                <button
                    ref={buttonRef}
                    type="button"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/20 text-white"
                    aria-label={open ? "Close menu" : "Open menu"}
                    aria-expanded={open}
                    aria-controls="instructor-menu-panel"
                    onClick={onToggle}
                >
                    {open
                        ? <XMarkIcon className="h-6 w-6" aria-hidden="true" />
                        : <Bars3Icon className="h-6 w-6" aria-hidden="true" />}
                </button>
            </header>
            {open && (
                <div
                    className="fixed inset-x-0 bottom-0 top-[52px] z-30 md:hidden"
                    aria-hidden="true"
                    onClick={onToggle}
                />
            )}
        </>
    );
}
