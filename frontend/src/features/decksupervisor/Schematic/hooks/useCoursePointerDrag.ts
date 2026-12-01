import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

const LONG_PRESS_MS = 350;
const TOUCH_SLOP_PX = 8;
const AUTO_SCROLL_EDGE_PX = 24;
const AUTO_SCROLL_STEP_PX = 12;
// iOS Safari only honours preventDefault from a touchmove listener added
// mid-gesture when a non-passive touchmove listener already exists.
let touchMoveShimInstalled = false;
const noop = () => {};

export function useCoursePointerDrag(
    enabled: boolean,
    onStart: () => void,
    onDropAt: (x: number, y: number) => void,
    onHoverAt: (x: number | null, y: number | null) => void,
) {
    const callbacks = useRef({ onStart, onDropAt, onHoverAt });
    callbacks.current = { onStart, onDropAt, onHoverAt };
    const cleanup = useRef<(() => void) | null>(null);
    const suppressClick = useRef(false);
    useEffect(() => () => cleanup.current?.(), []);

    const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!enabled || event.button !== 0 || !event.isPrimary) return;
        cleanup.current?.();
        suppressClick.current = false;
        const tile = event.currentTarget;
        const pointerId = event.pointerId;
        const startX = event.clientX;
        const startY = event.clientY;
        const column = tile.closest("[data-schematic-column]");
        const selectedTiles = tile.dataset.courseSelected === "true"
            ? Array.from(column?.querySelectorAll<HTMLDivElement>(
                '[data-course-selected="true"]',
            ) ?? [])
            : [tile];
        const tiles = (selectedTiles.length > 0 ? selectedTiles : [tile]).map(
            (element) => ({
                element,
                rect: element.getBoundingClientRect(),
                originalStyle: element.getAttribute("style"),
            }),
        );
        const holdToDrag = event.pointerType === "touch" && typeof window.matchMedia === "function" &&
            window.matchMedia("(max-width: 1023.98px)").matches;
        let armed = !holdToDrag;
        let pressTimer: number | undefined;
        let scrollFrame: number | undefined;
        let lastX = startX;
        let lastY = startY;
        const scroller = holdToDrag ? tile.closest<HTMLElement>('[aria-label="Class schematic"]') : null;
        const leftInset = scroller?.querySelector<HTMLElement>(".sticky.left-0")?.offsetWidth ?? 0;
        const rightInset = scroller?.querySelector<HTMLElement>(".sticky.right-0")?.offsetWidth ?? 0;
        const blockTouchScroll = (e: TouchEvent) => { if (armed && e.cancelable) e.preventDefault(); };
        const blockMenu = (e: Event) => e.preventDefault();
        let moving = false;

        const restore = () => {
            if (holdToDrag) {
                window.clearTimeout(pressTimer);
                if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
                scrollFrame = undefined;
                window.removeEventListener("touchmove", blockTouchScroll);
                tile.removeEventListener("contextmenu", blockMenu);
            }
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", finish);
            window.removeEventListener("pointercancel", cancel);
            window.removeEventListener("keydown", keydown);
            window.removeEventListener("blur", cancel);
            tile.removeEventListener("lostpointercapture", lostCapture);
            if (moving) callbacks.current.onHoverAt(null, null);
            if (tile.hasPointerCapture(pointerId)) tile.releasePointerCapture(pointerId);
            if (moving) {
                for (const { element, originalStyle } of tiles) {
                    element.hidePopover();
                    element.removeAttribute("popover");
                    if (originalStyle === null) element.removeAttribute("style");
                    else element.setAttribute("style", originalStyle);
                }
            }
            cleanup.current = null;
        };
        const autoScroll = () => {
            scrollFrame = undefined;
            if (!scroller || !moving) return;
            const r = scroller.getBoundingClientRect();
            const d = lastX < r.left + leftInset + AUTO_SCROLL_EDGE_PX
                ? -AUTO_SCROLL_STEP_PX
                : lastX > r.right - rightInset - AUTO_SCROLL_EDGE_PX ? AUTO_SCROLL_STEP_PX : 0;
            if (d === 0) return;
            const before = scroller.scrollLeft;
            scroller.scrollLeft = before + d;
            if (scroller.scrollLeft === before) return;
            callbacks.current.onHoverAt(lastX, lastY);
            scrollFrame = requestAnimationFrame(autoScroll);
        };
        const move = (next: PointerEvent) => {
            if (next.pointerId !== pointerId) return;
            const dx = next.clientX - startX;
            const dy = next.clientY - startY;
            if (!armed) {
                if (Math.hypot(dx, dy) > TOUCH_SLOP_PX) restore();
                return;
            }
            if (!moving) {
                if (Math.hypot(dx, dy) < 4) return;
                moving = true;
                suppressClick.current = true;
                callbacks.current.onStart();
                // Lift every selected tile into the top layer while preserving
                // its DOM location and distance from the grabbed tile.
                for (const { element, rect } of tiles) {
                    element.setAttribute("popover", "manual");
                    Object.assign(element.style, {
                        position: "fixed", inset: "auto", margin: "0", padding: "0",
                        left: `${rect.left}px`, top: `${rect.top}px`,
                        width: `${rect.width}px`, height: `${rect.height}px`,
                        maxWidth: "none", maxHeight: "none", boxSizing: "border-box",
                        transform: "none", translate: "none", transition: "none",
                        cursor: "grabbing", pointerEvents: "none",
                    });
                    element.showPopover();
                }
                tile.setPointerCapture(pointerId);
            }
            next.preventDefault();
            for (const { element, rect } of tiles) {
                element.style.left = `${rect.left + dx}px`;
                element.style.top = `${rect.top + dy}px`;
            }
            callbacks.current.onHoverAt(next.clientX, next.clientY);
            if (scroller) {
                lastX = next.clientX;
                lastY = next.clientY;
                if (scrollFrame === undefined) scrollFrame = requestAnimationFrame(autoScroll);
            }
        };
        const finish = (next: PointerEvent) => {
            if (next.pointerId !== pointerId) return;
            if (!moving) { restore(); return; }
            callbacks.current.onDropAt(next.clientX, next.clientY);
            restore();
        };
        const cancel = () => restore();
        // Lifting a tile (pointer-events: none, top layer) makes Chromium drop the touch's
        // implicit capture; during a held touch drag, take the capture back instead of cancelling.
        const lostCapture = () => {
            if (holdToDrag && moving) {
                try { tile.setPointerCapture(pointerId); return; } catch { /* pointer is gone */ }
            }
            cancel();
        };
        const keydown = (next: KeyboardEvent) => {
            if (next.key === "Escape") { next.preventDefault(); restore(); }
        };
        cleanup.current = restore;
        window.addEventListener("pointermove", move, { passive: false });
        window.addEventListener("pointerup", finish);
        window.addEventListener("pointercancel", cancel);
        window.addEventListener("keydown", keydown);
        window.addEventListener("blur", cancel);
        tile.addEventListener("lostpointercapture", lostCapture);
        if (holdToDrag) {
            if (!touchMoveShimInstalled) {
                window.addEventListener("touchmove", noop, { passive: false });
                touchMoveShimInstalled = true;
            }
            pressTimer = window.setTimeout(() => { armed = true; }, LONG_PRESS_MS);
            window.addEventListener("touchmove", blockTouchScroll, { passive: false });
            tile.addEventListener("contextmenu", blockMenu);
        }
    };

    return { onPointerDown, suppressClick };
}
