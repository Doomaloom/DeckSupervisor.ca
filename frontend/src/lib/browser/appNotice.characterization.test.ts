import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT app notice event (decksupervisor:app-notice) detail, ids and delivery.
let notice: typeof import("./appNotice");
beforeEach(async () => {
    vi.resetModules();
    notice = await import("./appNotice");
});
afterEach(() => vi.restoreAllMocks());

describe("app notices", () => {
    it("dispatches decksupervisor:app-notice with {id, message, tone}, defaulting to info with ids from 1", () => {
        const raw: unknown[] = [];
        const listener = (e: Event) => raw.push((e as CustomEvent).detail);
        window.addEventListener("decksupervisor:app-notice", listener);
        notice.showAppNotice("Saved");
        notice.showAppNotice("Oops", "error");
        notice.showAppNotice("Done", "success");
        window.removeEventListener("decksupervisor:app-notice", listener);
        expect(raw).toEqual([
            { id: 1, message: "Saved", tone: "info" },
            { id: 2, message: "Oops", tone: "error" },
            { id: 3, message: "Done", tone: "success" },
        ]);
    });

    it("trims the message and ignores blank messages without consuming an id", () => {
        const handler = vi.fn();
        const stop = notice.onAppNotice(handler);
        notice.showAppNotice("   ");
        notice.showAppNotice("");
        notice.showAppNotice("  hello  ");
        stop();
        expect(handler.mock.calls).toEqual([[{ id: 1, message: "hello", tone: "info" }]]);
    });

    it("the same message twice still notifies twice with new ids; unsubscribe stops delivery; resubscribe sees later notices only", () => {
        const first = vi.fn();
        const stop = notice.onAppNotice(first);
        notice.showAppNotice("same");
        notice.showAppNotice("same");
        stop();
        notice.showAppNotice("after");
        const second = vi.fn();
        const stop2 = notice.onAppNotice(second);
        notice.showAppNotice("later", "error");
        stop2();
        expect(first.mock.calls.map(([n]) => n)).toEqual([
            { id: 1, message: "same", tone: "info" },
            { id: 2, message: "same", tone: "info" },
        ]);
        expect(second.mock.calls.map(([n]) => n)).toEqual([{ id: 4, message: "later", tone: "error" }]);
    });

    it("does not touch browser storage", () => {
        const spy = vi.spyOn(Storage.prototype, "setItem");
        notice.showAppNotice("x");
        expect(spy).not.toHaveBeenCalled();
    });
});
