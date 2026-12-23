import type { ReactNode, RefObject } from "react";

type Props = {
    panelRef: RefObject<HTMLElement>;
    mobileOpen: boolean;
    children: ReactNode;
};

// At phone widths this same sidebar becomes the menu panel. In particular,
// setup must always have exactly one pair of targets for its portal controls.
export function LayoutDesktopSidebar({
    panelRef, mobileOpen, children,
}: Props) {
    const rail = "flex w-72 shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain bg-[var(--rail)] px-5 pb-5"
            + " text-[var(--rail-text)] [--focus:var(--rail-focus)] max-lg:w-60"
            + " max-md:fixed max-md:inset-x-0 max-md:top-[52px] max-md:z-40 max-md:max-h-[calc(100dvh-52px)]"
            + " max-md:w-auto max-md:p-4 max-md:shadow-xl print:hidden";
    return (
        <aside
            ref={panelRef}
            id="layout-sidebar"
            data-component="layout-sidebar"
            className={mobileOpen ? rail : rail + " max-md:hidden"}
        >
            {children}
        </aside>
    );
}
