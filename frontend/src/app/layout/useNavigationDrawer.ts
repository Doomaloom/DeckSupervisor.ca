import { useEffect, useRef, useState } from "react";

// The desktop rail and the phone drawer share one panel. This keeps links,
// setup portals and the page itself mounted through a breakpoint change.
export function useNavigationDrawer(pathname: string) {
    const [menuOpen, setMenuOpen] = useState(false);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLElement>(null);

    useEffect(() => {
        setMenuOpen(false);
    }, [pathname]);

    useEffect(() => {
        if (!menuOpen) return;
        panelRef.current?.querySelector<HTMLElement>("a[href], button:not([disabled])")?.focus();
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                setMenuOpen(false);
                menuButtonRef.current?.focus();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [menuOpen]);

    // The open drawer makes the page inert. Restore keyboard access
    // when the drawer closes or rotates into the always-visible desktop rail.
    useEffect(() => {
        if (!menuOpen || !panelRef.current) return;
        const rail = panelRef.current;
        const main = rail.parentElement?.querySelector("main");
        const wide = window.matchMedia?.("(min-width: 48rem)");
        const close = () => setMenuOpen(false);
        const onSelect = (event: MouseEvent) => {
            // Setup controls render through a portal into the drawer.
            if (event.target instanceof Element && event.target.closest("#setup-sidebar button:enabled")) {
                close();
                menuButtonRef.current?.focus();
            }
        };
        const first = Array.from(rail.querySelectorAll<HTMLElement>("a[href], button:enabled"))
            .find(element => element.getClientRects().length);
        first?.focus();
        main?.setAttribute("inert", "");
        // Setup can disable the selected button as soon as it starts saving.
        // Check it during capture, before the task's click handler runs.
        rail.addEventListener("click", onSelect, true);
        wide?.addEventListener("change", close);
        return () => {
            main?.removeAttribute("inert");
            rail.removeEventListener("click", onSelect, true);
            wide?.removeEventListener("change", close);
        };
    }, [menuOpen]);

    return { menuOpen, setMenuOpen, menuButtonRef, panelRef };
}
