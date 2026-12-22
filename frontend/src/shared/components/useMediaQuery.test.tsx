import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMediaQuery } from "./useMediaQuery";

const phone = "(max-width: 767.98px)";

function device(matches: boolean) {
    const media = Object.assign(new EventTarget(), { matches });
    const add = vi.spyOn(media, "addEventListener");
    const remove = vi.spyOn(media, "removeEventListener");
    const matchMedia = vi.fn(() => media);
    vi.stubGlobal("matchMedia", matchMedia);
    return { media, add, remove, matchMedia };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("useMediaQuery", () => {
    it("reads the current match and keeps one listener across edits", () => {
        const { matchMedia, add, remove } = device(true);
        const { result, rerender } = renderHook(() => useMediaQuery(phone));
        rerender();
        expect(result.current).toBe(true);
        expect(matchMedia).toHaveBeenCalledExactlyOnceWith(phone);
        expect(add).toHaveBeenCalledTimes(1);
        expect(remove).not.toHaveBeenCalled();
    });

    it("follows changes and unsubscribes the same listener on unmount", () => {
        const { media, add, remove } = device(false);
        const { result, unmount } = renderHook(() => useMediaQuery(phone));
        expect(result.current).toBe(false);
        act(() => {
            media.matches = true;
            media.dispatchEvent(new Event("change"));
        });
        expect(result.current).toBe(true);
        unmount();
        expect(remove).toHaveBeenCalledExactlyOnceWith("change", add.mock.calls[0][1]);
    });

    it("skips and releases the subscription when width does not matter", () => {
        const { matchMedia, remove } = device(true);
        const { result, rerender } = renderHook((query: string | null) => useMediaQuery(query), {
            initialProps: null as string | null,
        });
        expect(matchMedia).not.toHaveBeenCalled();
        rerender(phone);
        expect(result.current).toBe(true);
        rerender(null);
        expect(result.current).toBe(false);
        expect(remove).toHaveBeenCalledTimes(1);
    });

    it("uses the default layout where the browser cannot report a match", () => {
        vi.stubGlobal("matchMedia", undefined);
        const { result } = renderHook(() => useMediaQuery(phone));
        expect(result.current).toBe(false);
    });
});
