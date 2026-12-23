import type { ReactNode, RefObject } from "react";

type Props = {
    panelRef: RefObject<HTMLElement>;
    mobileOpen: boolean;
    children: ReactNode;
};

// Keep one list of destinations as the rail moves into the phone drawer.
export function InstructorDesktopSidebar({ panelRef, mobileOpen, children }: Props) {
    const rail = "flex shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain bg-[var(--rail)] px-5 pb-5"
        + " text-[var(--rail-text)] [--focus:var(--rail-focus)] md:w-60 lg:w-72"
        + " max-md:fixed max-md:inset-x-0 max-md:top-[52px] max-md:z-40 max-md:max-h-[calc(100dvh-52px)]"
        + " max-md:p-4 max-md:shadow-xl print:hidden";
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
