import { type ReactNode, type RefObject, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import {
    AdjustmentsHorizontalIcon, ArrowDownTrayIcon, ArrowRightEndOnRectangleIcon, PlusCircleIcon, ArrowsRightLeftIcon, BookOpenIcon,
    CalendarDaysIcon, ClipboardDocumentListIcon, ClockIcon, DocumentTextIcon, HomeIcon,
    PlayCircleIcon, PrinterIcon, Squares2X2Icon, UserCircleIcon, UserGroupIcon, UsersIcon,
} from "@heroicons/react/24/outline";
import { ColourModeToggle } from "../../shared/ColourModeToggle";
import { canManageStaff, managesSwimming } from "../../state/api/accounts/accountCapabilities";
import { useAuth } from "../providers/AuthContext";

export type NavigationSession = { id: string; role: "Instructor" | "Supervisor" | "Oversight"; label: string; archived?: boolean };

type Item = [string, string, typeof HomeIcon];
type Group = [string, Item[]];

const guestSession: Item[] = [
    ["/manage-sessions", "Manage Session", AdjustmentsHorizontalIcon],
    ["/schematic", "Schematic", CalendarDaysIcon],
    ["/session-planning", "Session Planning", ArrowsRightLeftIcon],
    ["/rosters", "Rosters", UsersIcon],
];
const guestDeck: Item[] = [
    ["/report-cards", "Report Cards", ClipboardDocumentListIcon],
    ["/staff-notes", "Notes", DocumentTextIcon],
    ["/print", "Print", PrinterIcon],
    ["/device-exports", "Device Exports", ArrowDownTrayIcon],
];
const guest: Group[] = [["Session", guestSession], ["On deck", guestDeck]];
const supervisor: Group[] = [
    ["Session", [["/session", "Session overview", Squares2X2Icon], ...guestSession]],
    ["On deck", [["/results", "Attendance and Results", CalendarDaysIcon], ...guestDeck]],
];

const oversight: Group[] = [["Session", [
    ["/manage-sessions", "Manage Session", AdjustmentsHorizontalIcon],
    ["/staff-notes", "Session reports", DocumentTextIcon],
]]];

export function isOversightPage(path: string) {
    return oversight.some(([, items]) => items.some(([to]) => to === path));
}

export function isSessionPage(path: string) {
    return path === "/setup" || supervisor.some(([, items]) => items.some(([to]) => to === path));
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
    const { pathname, search } = useLocation();
    const path = pathname.toLowerCase().replace(/\/+$/, "") || "/";
    const params = new URLSearchParams(search);
    let current = path;
    if (!isGuest && path === "/") current = params.has("tutorials") ? "/?tutorials=1" : params.has("past") ? "/?past=1" : "/";
    if (!isGuest && path === "/manage-sessions" && params.get("new") === "1") current = "/manage-sessions?new=1";
    function accountGroups(): Group[] {
        const staff: Item[] = [];
        if (workflows.supervisor || workflows.instructor) staff.push(["/coverage", "Coverage", ArrowsRightLeftIcon]);
        staff.push(["/team", "Teams", UserGroupIcon]);
        if (managesSwimming(capabilities)) staff.push(["/requests", "Requests", ClipboardDocumentListIcon]);
        if (canManageStaff(capabilities)) staff.push(["/staff", "Staff", UsersIcon]);
        if (managesSwimming(capabilities) || workflows.supervisor) staff.push(["/full-timer-tools", "Full Timer Tools", ClockIcon]);
        const sessionLibrary: Item[] = [];
        if (workflows.supervisor) {
            sessionLibrary.push(["/manage-sessions?new=1", "New Session", PlusCircleIcon]);
        }
        sessionLibrary.push(["/?past=1", "Past sessions", ClockIcon]);
        return session?.role === "Instructor" ? teaching : session?.role === "Supervisor"
            ? [...supervisor, ["Staff", staff]]
            : session?.role === "Oversight" ? [...oversight, ["Staff", staff]]
            : [
                ["Session library", sessionLibrary],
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

export function SessionHeader({ session }: { session: NavigationSession }) {
    return <div className="mb-4 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line pb-3 print:hidden">
        <span className="rounded-full bg-hover px-3 py-1 text-xs font-medium max-md:hidden">{session.role}</span>
        <strong aria-label="Current session" className="min-w-0 flex-1 basis-52 text-sm font-medium [overflow-wrap:anywhere] max-md:hidden">{session.label}</strong>
        <Link to="/" className="inline-flex min-h-11 items-center font-medium text-primary underline">Change session</Link>
    </div>;
}

// Keep the page behind the open drawer out of the keyboard tab order. Reset
// on rotation to the desktop layout, where the rail is always visible.
export function useMobileDrawer(
    open: boolean,
    setOpen: (open: boolean) => void,
    panel: RefObject<HTMLElement>,
    trigger: RefObject<HTMLButtonElement>,
) {
    useEffect(() => {
        if (!open || !panel.current) return;
        const rail = panel.current;
        const main = rail.parentElement?.querySelector("main");
        const wide = window.matchMedia?.("(min-width: 48rem)");
        const close = () => setOpen(false);
        const onSelect = (event: MouseEvent) => {
            // Setup controls render through a portal into the drawer.
            if (event.target instanceof Element && event.target.closest("#setup-sidebar button:enabled")) {
                close();
                trigger.current?.focus();
            }
        };
        const first = Array.from(rail.querySelectorAll<HTMLElement>("a[href], button:enabled"))
            .find(element => element.getClientRects().length);
        first?.focus();
        main?.setAttribute("inert", "");
        rail.addEventListener("click", onSelect);
        wide?.addEventListener("change", close);
        return () => {
            main?.removeAttribute("inert");
            rail.removeEventListener("click", onSelect);
            wide?.removeEventListener("change", close);
        };
    }, [open, panel, trigger, setOpen]);
}
