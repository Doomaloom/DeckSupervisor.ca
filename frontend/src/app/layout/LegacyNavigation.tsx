import {
    AdjustmentsHorizontalIcon, ArrowDownTrayIcon, ArrowsRightLeftIcon, CalendarDaysIcon,
    ClipboardDocumentListIcon, ClockIcon, DocumentTextIcon, HomeIcon, PrinterIcon,
    UserCircleIcon, UserGroupIcon, UserPlusIcon, UsersIcon,
} from "@heroicons/react/24/outline";
import { Link } from "react-router-dom";
import { ColourModeToggle } from "../../shared/components/ColourModeToggle";

type Item = [path: string, label: string, icon: typeof HomeIcon];
const common: Item[] = [
    ["/schematic", "Schematic", CalendarDaysIcon],
    ["/device-exports", "Device Exports", ArrowDownTrayIcon],
    ["/results", "Attendance and Results", CalendarDaysIcon],
    ["/rosters", "Rosters", UsersIcon],
];
const planning: Item[] = [
    ["/session-planning", "Session Planning", ArrowsRightLeftIcon],
    ["/report-cards", "Report Cards", ClipboardDocumentListIcon],
    ["/staff-notes", "Notes", DocumentTextIcon],
];
const standard: Item[] = [
    ["/", "Home", HomeIcon],
    ["/manage-sessions", "Manage Session", AdjustmentsHorizontalIcon],
    ...common,
    ["/print", "Print", PrinterIcon],
    ...planning,
    ["/account", "Account", UserCircleIcon],
];
const fullTime: Item[] = [
    ["/", "Home", HomeIcon],
    ["/requests", "Requests", UserPlusIcon],
    ...common,
    ...planning,
    ["/full-timer-tools", "Full Timer Tools", ClockIcon],
    ["/team", "Team", UserGroupIcon],
    ["/account", "Account", UserCircleIcon],
];

export function legacyLinks(isFullTime: boolean) {
    return isFullTime ? fullTime : standard;
}

export function LegacySessionSummary({ sessionName, teamName, onUpload }: {
    sessionName: string;
    teamName?: string;
    onUpload?: () => void;
}) {
    const isFullTime = teamName !== undefined;
    return (
        <>
            <div className="flex flex-col gap-2">
                <h3 className="text-[0.95rem] font-semibold">
                    {isFullTime ? "Current Session Term" : "Current Session"}
                </h3>
                <div className="w-full rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-sm text-secondary">
                    {sessionName || (isFullTime ? "No term selected" : "No session selected")}
                </div>
            </div>
            {isFullTime && (
                <div className="flex flex-col gap-2">
                    <h3 className="text-[0.95rem] font-semibold">Current Team</h3>
                    <div className="w-full rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-sm text-secondary">
                        {teamName}
                    </div>
                </div>
            )}
            {onUpload && (
                <div className="flex flex-col gap-2">
                    <button
                        type="button"
                        className="flex h-12 items-center justify-center rounded-[10px] border border-dashed border-white/50 bg-white/10 px-2 text-center text-sm font-medium text-accent transition hover:-translate-y-0.5 hover:bg-hover"
                        onClick={onUpload}
                    >
                        Upload Roster
                    </button>
                </div>
            )}
        </>
    );
}

export function LegacyNavigation({ items, pathname, collapsed, onNavigate }: {
    items: Item[];
    pathname: string;
    collapsed: boolean;
    onNavigate: () => void;
}) {
    const base = "flex items-center justify-start rounded-[10px] bg-white/10 px-3 py-2 text-accent transition hover:-translate-y-0.5 max-md:min-h-11";
    const compact = collapsed ? "justify-center px-0 py-2 text-[0.85rem]" : "";
    return (
        <nav id="layout-nav" data-component="layout-nav" className="flex flex-col gap-3">
            {items.map(([to, label, Icon]) => (
                <Link
                    key={to}
                    to={to}
                    className={`${base} ${compact} ${pathname === to ? "bg-accent text-secondary" : "hover:bg-hover hover:text-secondary"}`}
                    aria-label={label}
                    onClick={onNavigate}
                >
                    {collapsed ? (
                        <>
                            <Icon className="h-5 w-5" />
                            <span className="sr-only">{label}</span>
                        </>
                    ) : (
                        <span className="flex items-center gap-2">
                            <Icon className="h-5 w-5" />
                            {label}
                        </span>
                    )}
                </Link>
            ))}
        </nav>
    );
}

export function LegacyAccount({ displayName, label, onNavigate, onLogout }: {
    displayName: string;
    label: string;
    onNavigate: () => void;
    onLogout: () => void;
}) {
    return (
        <div className="sticky bottom-0 mt-auto flex flex-col gap-2 bg-primary px-3 py-3 max-md:static max-md:bg-transparent max-md:p-0">
            <h3 className="text-[0.95rem] font-semibold">Account</h3>
            <div className="rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-sm text-secondary">
                <p className="font-semibold">{displayName}</p>
                <p className="text-xs uppercase tracking-wide text-secondary/70">{label}</p>
            </div>
            <ColourModeToggle />
            <Link
                to="/instructor"
                className="rounded-2xl bg-white/10 px-3 py-2 text-center text-sm font-semibold text-accent transition hover:bg-accent hover:text-secondary max-md:flex max-md:min-h-11 max-md:items-center max-md:justify-center"
                onClick={onNavigate}
            >
                Instructor View
            </Link>
            <button
                type="button"
                className="rounded-2xl border border-secondary/40 px-3 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-accent max-md:flex max-md:min-h-11 max-md:items-center max-md:justify-center"
                onClick={onLogout}
            >
                Logout
            </button>
        </div>
    );
}
