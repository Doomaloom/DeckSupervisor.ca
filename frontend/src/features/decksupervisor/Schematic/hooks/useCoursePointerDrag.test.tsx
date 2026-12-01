import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCoursePointerDrag } from "./useCoursePointerDrag";

function Tile({ onStart }: { onStart: () => void }) {
    const { onPointerDown } = useCoursePointerDrag(true, onStart, () => {}, () => {});
    return (
        <div data-schematic-column>
            <div data-testid="tile" onPointerDown={onPointerDown} />
        </div>
    );
}

function setup(pointerType: string, phone: boolean) {
    window.matchMedia = vi.fn().mockReturnValue({ matches: phone }) as unknown as typeof window.matchMedia;
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    proto.showPopover = vi.fn();
    proto.hidePopover = vi.fn();
    proto.setPointerCapture = vi.fn();
    proto.releasePointerCapture = vi.fn();
    proto.hasPointerCapture = vi.fn().mockReturnValue(false);
    const onStart = vi.fn();
    const { getByTestId } = render(<Tile onStart={onStart} />);
    const tile = getByTestId("tile");
    const init = (x: number, y: number) => {
        const e = new MouseEvent("pointermove", { clientX: x, clientY: y, bubbles: true, cancelable: true });
        Object.defineProperty(e, "pointerId", { value: 1 });
        return e;
    };
    const down = new MouseEvent("pointerdown", { clientX: 0, clientY: 0, button: 0, bubbles: true });
    Object.defineProperty(down, "pointerId", { value: 1 });
    Object.defineProperty(down, "isPrimary", { value: true });
    Object.defineProperty(down, "pointerType", { value: pointerType });
    act(() => { fireEvent(tile, down); });
    const move = (x: number, y = 0) => act(() => { window.dispatchEvent(init(x, y)); });
    return { onStart, move };
}

describe("useCoursePointerDrag touch hold", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it("does not start a drag on a quick touch move on a phone", () => {
        const { onStart, move } = setup("touch", true);
        move(20);
        act(() => { vi.advanceTimersByTime(400); });
        move(40);
        expect(onStart).not.toHaveBeenCalled();
    });

    it("starts a drag after the hold on a phone", () => {
        const { onStart, move } = setup("touch", true);
        act(() => { vi.advanceTimersByTime(350); });
        move(10);
        expect(onStart).toHaveBeenCalledTimes(1);
    });

    it("starts immediately for a mouse", () => {
        const { onStart, move } = setup("mouse", true);
        move(5);
        expect(onStart).toHaveBeenCalledTimes(1);
    });

    it("starts immediately for touch at desktop width", () => {
        const { onStart, move } = setup("touch", false);
        move(5);
        expect(onStart).toHaveBeenCalledTimes(1);
    });
});
