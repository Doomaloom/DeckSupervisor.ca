import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT selected-day persistence through DayProvider (no selected-day event exists).
import { DayProvider, useDay } from "./DayContext";
import { setStorageScope } from "../lib/storageScope";

type Call = { op: "get" | "set" | "remove"; key: string; value?: string };

function instrument(name: "sessionStorage" | "localStorage") {
    const values = new Map<string, string>();
    const calls: Call[] = [];
    const behaviour: { get?: () => never; set?: () => never } = {};
    const original = Object.getOwnPropertyDescriptor(window, name);
    Object.defineProperty(window, name, {
        configurable: true,
        value: {
            getItem(key: string) {
                calls.push({ op: "get", key });
                behaviour.get?.();
                return values.get(key) ?? null;
            },
            setItem(key: string, value: string) {
                calls.push({ op: "set", key, value });
                behaviour.set?.();
                values.set(key, value);
            },
            removeItem(key: string) {
                calls.push({ op: "remove", key });
                values.delete(key);
            },
        },
    });
    return {
        values,
        calls,
        behaviour,
        writes: () => calls.filter((c) => c.op === "set"),
        restore: () => {
            if (original) Object.defineProperty(window, name, original);
        },
    };
}

const securityError = () => {
    throw new DOMException("blocked", "SecurityError");
};
const quotaError = () => {
    throw new DOMException("full", "QuotaExceededError");
};
let session: ReturnType<typeof instrument>;
let day: ReturnType<typeof useDay>;
function Probe() {
    day = useDay();
    return <span>{day.selectedDay}</span>;
}
beforeEach(() => {
    session = instrument("sessionStorage");
    setStorageScope("user-1");
    session.calls.length = 0;
});
afterEach(() => {
    session.restore();
    vi.restoreAllMocks();
});

describe("selected day through DayProvider", () => {
    it("starts from cob:<scope>:selectedDay and writes the raw day string on change, one write, no extra event", () => {
        session.values.set("cob:user-1:selectedDay", "Tu");
        const seen: string[] = [];
        const names = ["cob:user-1:selectedDay", "cob:user-1:selected-day-changed", "cob:storage-scope-changed"];
        const listener = (e: Event) => seen.push(e.type);
        names.forEach((n) => window.addEventListener(n, listener));
        render(
            <DayProvider>
                <Probe />
            </DayProvider>,
        );
        expect(day.selectedDay).toBe("Tu");
        session.calls.length = 0;
        act(() => day.setSelectedDay("We"));
        names.forEach((n) => window.removeEventListener(n, listener));
        expect(day.selectedDay).toBe("We");
        expect(session.writes()).toEqual([{ op: "set", key: "cob:user-1:selectedDay", value: "We" }]);
        expect(seen).toEqual([]);
    });

    it("re-reads the day from the new scope when the scope changes (no hydration from the old scope)", () => {
        session.values.set("cob:user-2:selectedDay", "Fr");
        render(
            <DayProvider>
                <Probe />
            </DayProvider>,
        );
        act(() => day.setSelectedDay("Mo"));
        act(() => setStorageScope("user-2"));
        expect(day.selectedDay).toBe("Fr");
        act(() => setStorageScope("user-3"));
        expect(day.selectedDay).toBe("");
        expect(session.values.get("cob:user-1:selectedDay")).toBe("Mo");
        expect(session.values.has("cob:user-3:selectedDay")).toBe(false);
    });

    it("re-announcing the same scope re-reads the stored day (a repeated scope event is not ignored)", () => {
        render(
            <DayProvider>
                <Probe />
            </DayProvider>,
        );
        session.values.set("cob:user-1:selectedDay", "Th");
        act(() => setStorageScope("user-1"));
        expect(day.selectedDay).toBe("Th");
    });
});
