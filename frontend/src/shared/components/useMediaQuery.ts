import { useCallback, useMemo, useSyncExternalStore } from "react";

/** Pass null when both widths use the same view and no listener is needed. */
export function useMediaQuery(query: string | null) {
    const media = useMemo(
        () => query && typeof window !== "undefined" ? window.matchMedia?.(query) : undefined,
        [query],
    );

    // Keep the subscription stable while typing or editing a row. React also
    // rechecks matches if a resize happens between render and subscription.
    const subscribe = useCallback((notify: () => void) => {
        media?.addEventListener?.("change", notify);
        return () => media?.removeEventListener?.("change", notify);
    }, [media]);

    return useSyncExternalStore(subscribe, () => Boolean(media?.matches), () => false);
}
