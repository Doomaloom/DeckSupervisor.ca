// Characterization tests: pin CURRENT behaviour of printReportCards (scan loading wait, timeout, afterprint close).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { printReportCards } from "./reportCards";

type Img = { complete: boolean; src: string; listeners: Map<string, () => void>; getAttribute: (name: string) => string | null; addEventListener: (type: string, fn: () => void, options?: unknown) => void };

function image(src: string, complete: boolean): Img {
    const listeners = new Map<string, () => void>();
    return {
        complete, src, listeners,
        getAttribute: (name) => (name === "src" ? src : null),
        addEventListener: (type, fn) => { listeners.set(type, fn); },
    };
}

function popup(images: Img[], log: string[] = []) {
    const added: Array<{ type: string; options: unknown; listener: () => void }> = [];
    return {
        added,
        window: {
            document: {
                open: vi.fn(() => log.push("open")),
                write: vi.fn((_html: string) => log.push("write")),
                close: vi.fn(() => log.push("close")),
                images,
            },
            addEventListener: vi.fn((type: string, listener: () => void, options?: unknown) => { added.push({ type, options, listener }); log.push(`listen:${type}`); }),
            focus: vi.fn(() => log.push("focus")),
            print: vi.fn(() => log.push("print")),
            close: vi.fn(() => log.push("window.close")),
        },
    };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("printReportCards", () => {
    it("writes the html, then (all scans already complete) registers afterprint once, focuses and prints", async () => {
        const log: string[] = [];
        const p = popup([image("a.jpg", true)], log);
        await printReportCards("<html>cards</html>", p.window as unknown as Window);
        expect(p.window.document.write.mock.calls).toEqual([["<html>cards</html>"]]);
        expect(log).toEqual(["open", "write", "close", "listen:afterprint", "focus", "print"]);
        expect(p.added[0].options).toEqual({ once: true });
        p.added[0].listener();
        expect(p.window.close).toHaveBeenCalledTimes(1);
    });

    it("waits for every incomplete scan's load event before printing", async () => {
        const first = image("a.jpg", false);
        const second = image("b.jpg", false);
        const p = popup([first, second]);
        const done = vi.fn();
        const pending = printReportCards("<html/>", p.window as unknown as Window).then(done);
        await vi.advanceTimersByTimeAsync(0);
        first.listeners.get("load")!();
        await vi.advanceTimersByTimeAsync(0);
        expect(p.window.print).not.toHaveBeenCalled();
        second.listeners.get("load")!();
        await pending;
        expect(p.window.print).toHaveBeenCalledTimes(1);
    });

    it("a scan that errors rejects with its src and nothing is printed or registered", async () => {
        const broken = image("missing.jpg", false);
        const p = popup([broken]);
        const pending = printReportCards("<html/>", p.window as unknown as Window);
        const assertion = expect(pending).rejects.toThrow("Report card scan did not load: missing.jpg");
        await vi.advanceTimersByTimeAsync(0);
        broken.listeners.get("error")!();
        await assertion;
        expect(p.window.print).not.toHaveBeenCalled();
        expect(p.added).toHaveLength(0);
    });

    it("gives up after exactly 20000 ms with 'Report card scans took too long to load.'", async () => {
        const p = popup([image("slow.jpg", false)]);
        const pending = printReportCards("<html/>", p.window as unknown as Window);
        const assertion = expect(pending).rejects.toThrow("Report card scans took too long to load.");
        await vi.advanceTimersByTimeAsync(19_999);
        expect(p.window.print).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await assertion;
        expect(p.window.print).not.toHaveBeenCalled();
    });

    it("the timeout is a parameter, and the timer is never cleared after a successful load", async () => {
        const p = popup([image("a.jpg", true)]);
        await printReportCards("<html/>", p.window as unknown as Window, 5);
        // characterization: current behaviour, see report
        expect(vi.getTimerCount()).toBe(1);
    });
});
