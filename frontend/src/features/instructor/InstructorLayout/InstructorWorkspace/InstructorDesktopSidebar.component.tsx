import {
    BookOpenIcon, CalendarDaysIcon, ClipboardDocumentListIcon, HomeIcon, PrinterIcon, UsersIcon,
} from "@heroicons/react/24/outline";
import type { ReactNode, RefObject } from "react";
import { Link, matchPath, NavLink } from "react-router-dom";
import { ColourModeToggle } from "../../../../shared/components/ColourModeToggle";

const destinations: [string, string, typeof HomeIcon][] = [
    ["/instructor", "Home", HomeIcon],
    ["/instructor/my-classes", "My Classes", CalendarDaysIcon],
    ["/instructor/lesson-plans", "Lesson Plans", ClipboardDocumentListIcon],
    ["/instructor/activity-library", "Activity Library", BookOpenIcon],
    ["/instructor/attendance", "Attendance", UsersIcon],
    ["/instructor/print", "Print", PrinterIcon],
];

export function instructorPageName(pathname: string, grouped: boolean) {
    if (grouped && matchPath("/instructor/coverage", pathname)) return "Coverage";
    if (grouped && matchPath("/device-exports", pathname)) return "Tablet Delivery";
    return destinations.find(([path]) => matchPath(path, pathname))?.[1] ?? "Page";
}

type Props = {
    panelRef: RefObject<HTMLElement>;
    mobileOpen: boolean;
    grouped: boolean;
    children: ReactNode;
};

// Keep one list of destinations as the rail moves into the phone drawer.
export function InstructorDesktopSidebar({ panelRef, mobileOpen, grouped, children }: Props) {
    const rail = grouped
        ? "flex shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain bg-[var(--rail)] px-5 pb-5"
            + " text-[var(--rail-text)] [--focus:var(--rail-focus)] md:w-60 lg:w-72"
            + " max-md:fixed max-md:inset-x-0 max-md:top-[52px] max-md:z-40 max-md:max-h-[calc(100dvh-52px)]"
            + " max-md:p-4 max-md:shadow-xl print:hidden"
        : "flex shrink-0 flex-col gap-6 bg-primary p-6 text-accent md:h-screen md:w-72 md:overflow-y-auto"
            + " max-md:fixed max-md:inset-x-2 max-md:top-[52px] max-md:z-40 max-md:max-h-[calc(100dvh-52px-0.5rem)]"
            + " max-md:gap-4 max-md:overflow-y-auto max-md:rounded-b-2xl max-md:bg-[#1f86cc] max-md:p-4 max-md:shadow-2xl";
    return (
        <aside
            ref={panelRef}
            id="instructor-menu-panel"
            className={mobileOpen ? rail : rail + " max-md:hidden"}
        >
            {children}
        </aside>
    );
}

export function LegacyInstructorNavigation({ currentSession, onNavigate }: {
    currentSession: string;
    onNavigate: () => void;
}) {
    return (
        <>
            <div className="flex flex-col gap-1.5 max-md:hidden">
                <Link
                    to="/instructor"
                    className="text-[1.2rem] font-semibold leading-tight text-accent"
                >
                    DeckSupervisor.ca
                </Link>
                <h1 className="text-[0.95rem] opacity-80">
                    Instructor View
                </h1>
            </div>
            <div className="flex min-w-0 flex-col gap-2">
                <h3 className="text-[0.95rem] font-semibold">
                    Current Session
                </h3>
                <div
                    className="w-full break-words rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-sm text-secondary"
                    aria-label="Current session"
                >
                    {currentSession}
                </div>
            </div>
            <nav
                aria-label="Instructor navigation"
                className="flex flex-wrap gap-3 md:flex-col"
            >
                {destinations.map(([to, label, Icon]) => (
                    <NavLink
                        className={({ isActive }) =>
                            `flex items-center gap-2 rounded-[10px] px-3 py-2 max-md:min-h-11 transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${isActive
                                ? "bg-accent font-semibold text-secondary"
                                : "bg-white/10 text-accent hover:bg-hover hover:text-secondary"
                            }`}
                        key={label}
                        end
                        to={to}
                        onClick={onNavigate}
                    >
                        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                        {label}
                    </NavLink>
                ))}
            </nav>
            <ColourModeToggle />
        </>
    );
}
