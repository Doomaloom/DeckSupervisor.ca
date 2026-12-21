import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { notifySessionDataWritten } from "../../lib/sessionDataEvents";
import { usePageHandoff } from "./usePageHandoff";

afterEach(() => vi.useRealTimers());

it("gives the first live reader one response and never persists it", () => {
    const { result, rerender, unmount } = renderHook(() => usePageHandoff<string>());
    const slot = result.current;
    slot.offer("first");
    slot.offer("second");
    rerender();
    expect(result.current.take()).toBe("second");
    expect(slot.take()).toBeUndefined();
    slot.offer("another");
    unmount();
    expect(slot.take()).toBeUndefined();
});

it.each(["write", "hidden", "blur", "back", "timeout"])("drops an interrupted handoff on %s", reason => {
    vi.useFakeTimers();
    const { result } = renderHook(() => usePageHandoff<string>());
    result.current.offer("snapshot");
    if (reason === "write") notifySessionDataWritten("session");
    if (reason === "hidden") document.dispatchEvent(new Event("visibilitychange"));
    if (reason === "blur") window.dispatchEvent(new Event("blur"));
    if (reason === "back") window.dispatchEvent(new Event("popstate"));
    if (reason === "timeout") vi.advanceTimersByTime(5001);
    expect(result.current.take()).toBeUndefined();
});
