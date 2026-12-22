import type { ReactNode, RefObject } from "react";
import { Link } from "react-router-dom";

type Props = {
    panelRef: RefObject<HTMLElement>;
    mobileOpen: boolean;
    grouped: boolean;
    collapsed: boolean;
    pageTitle: string;
    onToggleCollapse: () => void;
    children: ReactNode;
};

// At phone widths this same sidebar becomes the menu panel. In particular,
// setup must always have exactly one pair of targets for its portal controls.
export function LayoutDesktopSidebar({
    panelRef, mobileOpen, grouped, collapsed, pageTitle, onToggleCollapse, children,
}: Props) {
    const rail = grouped
        ? "flex w-72 shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain bg-[var(--rail)] px-5 pb-5"
            + " text-[var(--rail-text)] [--focus:var(--rail-focus)] max-lg:w-60"
            + " max-md:fixed max-md:inset-x-0 max-md:top-[52px] max-md:z-40 max-md:max-h-[calc(100dvh-52px)]"
            + " max-md:w-auto max-md:p-4 max-md:shadow-xl print:hidden"
        : "flex h-screen shrink-0 flex-col gap-6 overflow-y-auto bg-primary px-6 pt-6 pb-6 text-accent transition-[width] duration-300"
            + (collapsed ? " w-[84px]" : " w-72")
            + " max-md:fixed max-md:inset-x-2 max-md:top-[52px] max-md:z-40 max-md:h-auto max-md:max-h-[calc(100dvh-52px-0.5rem)]"
            + " max-md:w-auto max-md:gap-4 max-md:rounded-b-2xl max-md:bg-[#1f86cc] max-md:p-4 max-md:shadow-2xl";
    return (
        <aside
            ref={panelRef}
            id="layout-sidebar"
            data-component="layout-sidebar"
            className={mobileOpen ? rail : rail + " max-md:hidden"}
        >
            {!grouped && (
                <div className="flex flex-col gap-1.5 max-md:hidden">
                    <span className="flex items-center justify-between gap-3">
                        <Link to="/" className="text-accent no-underline">
                            {!collapsed && (
                                <h1 className="text-[1.2rem] font-semibold leading-tight">
                                    DeckSupervisor.ca
                                </h1>
                            )}
                        </Link>
                        <button
                            type="button"
                            className="mt-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-accent max-md:hidden"
                            onClick={onToggleCollapse}
                            aria-label={collapsed
                                ? "Expand sidebar"
                                : "Collapse sidebar"}
                        >
                            {collapsed ? "›" : "‹"}
                        </button>
                    </span>
                    {!collapsed && (
                        <p className="text-[0.95rem] opacity-80">{pageTitle}</p>
                    )}
                </div>
            )}
            {children}
        </aside>
    );
}
