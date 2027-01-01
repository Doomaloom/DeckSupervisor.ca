import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
    AdjustmentsHorizontalIcon, ArrowDownTrayIcon, ArrowRightEndOnRectangleIcon, ArrowsRightLeftIcon, BookOpenIcon,
    CalendarDaysIcon, ClipboardDocumentListIcon, ClockIcon, DocumentTextIcon, HomeIcon,
    PlayCircleIcon, PrinterIcon, UserCircleIcon, UserGroupIcon, UsersIcon,
} from "@heroicons/react/24/outline";
import { ColourModeToggle } from "../../shared/components/ColourModeToggle";
import { signInReturnState } from "../../shared/pages/SignIn/signInReturnState";
import { canManageStaff, managesSwimming } from "../../state/api/accounts/accountCapabilities";
import { useAuth } from "../providers/AuthContext";

export type NavigationSession = { id: string; role: "Instructor" | "Supervisor" | "Oversight"; label: string; archived?: boolean };

type Item = [string, string, typeof HomeIcon];
type Group = [string, Item[]];

const manage: Item = ["/manage-sessions", "Manage Session", AdjustmentsHorizontalIcon];
const schematic: Item = ["/schematic", "Schematic", CalendarDaysIcon];
const planning: Item = ["/session-planning", "Session Planning", ArrowsRightLeftIcon];
const rosters: Item = ["/rosters", "Rosters", UsersIcon];
const reports: Item = ["/report-cards", "Report Cards", ClipboardDocumentListIcon];
const notes: Item = ["/staff-notes", "Notes", DocumentTextIcon];
const print: Item = ["/print", "Print", PrinterIcon];
const exportsItem: Item = ["/device-exports", "Device Exports", ArrowDownTrayIcon];
const guest: Group[] = [
    ["Session", [manage, schematic, planning, rosters]],
    ["On deck", [reports, notes, print, exportsItem]],
];
const supervisor: Group[] = [
    ["Session", [manage, schematic, rosters, print]],
    ["On deck", [exportsItem, ["/results", "Attendance and Results", CalendarDaysIcon], reports, notes]],
];

const oversight: Group[] = [["Session", [
    ["/manage-sessions", "Manage Session", AdjustmentsHorizontalIcon],
    ["/staff-notes", "Session reports", DocumentTextIcon],
]]];

export function isGuestPage(path: string) {
    return path === "/" || guest.some(([, items]) => items.some(([to]) => to === path));
}

export function isOversightPage(path: string) {
    return oversight.some(([, items]) => items.some(([to]) => to === path));
}

export function isSessionPage(path: string) {
    return path === "/session" || path === "/setup" || path === planning[0] ||
        supervisor.some(([, items]) => items.some(([to]) => to === path));
}

const library: Item = ["/instructor/activity-library", "Activity Library", BookOpenIcon];
const teaching: Group[] = [
    ["My teaching", [
        ["/instructor/my-classes", "My Classes", CalendarDaysIcon],
        ["/instructor/lesson-plans", "Lesson Plans", ClipboardDocumentListIcon],
        library,
    ]],
    ["Class records", [["/instructor/attendance", "Attendance", UsersIcon]]],
    ["Shift tools", [
        ["/instructor/coverage", "Coverage", ArrowsRightLeftIcon],
        ["/instructor/print", "Print", PrinterIcon],
        ["/device-exports", "Tablet Delivery", ArrowDownTrayIcon],
    ]],
];

const railItem = "flex min-h-11 w-full items-center gap-2 rounded px-3 py-2 text-left text-sm font-medium";
export const railButton = railItem + " bg-[var(--rail-item)] hover:bg-[var(--rail-hover)]";

export function GroupedNavigation({ session, onNavigate, children }: {
    session?: NavigationSession; onNavigate: () => void; children?: ReactNode;
}) {
    const { isGuest, capabilities, workflowCapabilities: workflows, profile, user } = useAuth();
    const location = useLocation();
    const { pathname, search } = location;
    const path = pathname.toLowerCase().replace(/\/+$/, "") || "/";
    const params = new URLSearchParams(search);
    let current = path;
    if (!isGuest && path === "/") current = params.has("tutorials") ? "/?tutorials=1" : params.has("past") ? "/?past=1" : "/";
    function accountGroups(): Group[] {
        const staff: Item[] = [];
        if (workflows.supervisor || workflows.instructor) staff.push(["/coverage", "Coverage", ArrowsRightLeftIcon]);
        staff.push(["/team", "Teams", UserGroupIcon]);
        const review: Group[] = [];
        if (managesSwimming(capabilities)) {
            const requests: Item = ["/requests", "Instructor Requests", ClipboardDocumentListIcon];
            if (session?.role === "Supervisor") staff.push(requests);
            else review.push(["Session review", [
                ["/full-time/schematics", "Schematics", CalendarDaysIcon],
                ["/full-time/rosters", "Rosters", UsersIcon],
                ["/full-time/report-cards", "Report Cards", ClipboardDocumentListIcon],
                requests,
            ]]);
        }
        if (canManageStaff(capabilities)) staff.push(["/staff", "Staff", UsersIcon]);
        const tools: Item[] = [planning];
        if (managesSwimming(capabilities) || workflows.supervisor) {
            const fullTimer: Item = ["/full-timer-tools", "Full Timer Tools", ClockIcon];
            if (session?.role === "Supervisor") tools.push(fullTimer);
            else staff.push(fullTimer);
        }
        return session?.role === "Instructor" ? teaching : session?.role === "Supervisor"
            ? [...supervisor, ["Staff", staff], ["Other Tools", tools]]
            : session?.role === "Oversight" ? [...oversight, ...review, ["Staff", staff]]
            : [
                ...review,
                ["Session library", [["/?past=1", "Past sessions", ClockIcon]]],
                ["Help", [["/?tutorials=1", "Watch tutorials", PlayCircleIcon]]],
                ...(workflows.instructor ? [["Teaching", [library]] as Group] : []),
                ["Staff", staff],
            ];
    }
    const groups = isGuest ? guest : accountGroups();
    const displayName = [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || profile?.email || user?.email;
    function item([to, label, Icon]: Item) {
        const selected = current === to;
        const href = session?.role === "Instructor" && to.startsWith("/instructor/")
            ? to + "?session=" + encodeURIComponent(session.id) : to;
        return <Link key={to} to={href} onClick={onNavigate} aria-label={label}
            state={to === "/sign-in" ? signInReturnState(location) : undefined}
            aria-current={selected ? "page" : undefined}
            className={selected ? railItem + " bg-[var(--selected)] text-[var(--selected-text)]" : railButton}>
            <Icon className="size-5 shrink-0" aria-hidden="true" />
            <span>{label}{to === "/account" && displayName && <small className="block text-xs font-normal">{displayName}</small>}</span>
        </Link>;
    }
    return <>
        <SidebarBrand onNavigate={onNavigate} />
        {children}
        <nav id="layout-nav" aria-label={isGuest ? "Guest navigation" : session ? session.role + " navigation" : "Main navigation"} className="grid gap-4">
            {item(["/", "Home", HomeIcon])}
            {groups.map(([title, links]) => <section key={title} className="grid gap-1">
                <h2 className="mb-1 px-3 text-xs font-semibold uppercase tracking-wider">{title}</h2>
                {links.map(item)}
            </section>)}
            {isGuest ? item(["/sign-in", "Sign In", ArrowRightEndOnRectangleIcon]) : item(["/account", "Account", UserCircleIcon])}
        </nav>
    </>;
}

export function SidebarBrand({ onNavigate }: { onNavigate: () => void }) {
    return <div className="flex min-h-16 shrink-0 items-center justify-between gap-1 border-b border-white/30">
        <Link to="/" onClick={onNavigate} className="hidden min-h-11 items-center text-sm font-semibold md:flex lg:text-lg">
            DeckSupervisor.ca
        </Link>
        <ColourModeToggle besideBrand />
    </div>;
}
