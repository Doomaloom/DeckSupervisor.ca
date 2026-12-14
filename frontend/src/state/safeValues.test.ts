import { describe, expect, it } from "vitest";
import { checkDay, checkId, checkTermKey, safeDay, safeFlag, safeId, safeTermKey } from "./safeValues";

const UUID = "3f2b8c1e-9a4d-4e6b-8c1d-2a7f5e9b0c14";

describe("safe store values", () => {
    it("accepts the id shapes the application produces and nothing else", () => {
        expect(safeId(UUID)).toBe(UUID);
        expect(safeId(UUID.toUpperCase())).toBe(UUID.toUpperCase());
        expect(safeId("1767225600000-1a2b3c4d5e6f")).toBe("1767225600000-1a2b3c4d5e6f");
        for (const bad of ["", "Zelda Quillfeather", "marker.person@example.invalid", "555-0142-4417", "tok_SYNTH_9f8e7d6c5b", `${UUID} extra`, `${UUID}\n`, 42, null, undefined, {}]) {
            expect(safeId(bad)).toBe("");
        }
    });

    it("accepts term keys of the form season-year", () => {
        expect(safeTermKey("fall-2026")).toBe("fall-2026");
        for (const bad of ["Fall 2026", "fall-26", "fall_2026", "zelda quillfeather-2026", "tok_SYNTH", "", 7]) {
            expect(safeTermKey(bad)).toBe("");
        }
    });

    it("accepts weekday names only", () => {
        expect(safeDay("Monday")).toBe("Monday");
        expect(safeDay("sat")).toBe("sat");
        for (const bad of ["Zelda", "Monday afternoon", "555-0142", "", null]) expect(safeDay(bad)).toBe("");
    });

    it("accepts a boolean true only", () => {
        expect(safeFlag(true)).toBe(true);
        for (const bad of [false, "true", 1, null, undefined]) expect(safeFlag(bad)).toBe(false);
    });
});

describe("known look-alikes (documented limit of shape guards)", () => {
    it("shapes that look like ids or keys pass: the guards are a last line of defence, not a filter for content", () => {
        expect(safeTermKey("zelda-2026")).toBe("zelda-2026");
        expect(safeTermKey("quillfeather-2026")).toBe("quillfeather-2026");
        expect(safeId("5550142441-0")).toBe("5550142441-0"); // looks like `<epoch ms>-<hex>`
        expect(safeId("1767225600000-a")).toBe("1767225600000-a");
    });

    it("what is outside the shapes is refused and reported as refused", () => {
        for (const input of ["__proto__", "ｚｚｚｚｚｚｚｚｚｚ", "1234567890123456-ab", "spring/summer-2026"]) {
            expect(safeId(input)).toBe("");
            expect(checkId(input)).toEqual({ value: "", rejected: true });
        }
        expect(checkId("")).toEqual({ value: "", rejected: false });
        expect(checkId(undefined)).toEqual({ value: "", rejected: false });
        expect(checkTermKey("spring/summer-2026")).toEqual({ value: "", rejected: true });
        expect(checkDay("Someday")).toEqual({ value: "", rejected: true });
    });
});
