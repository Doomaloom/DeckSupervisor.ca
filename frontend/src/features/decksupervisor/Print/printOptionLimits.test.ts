import { describe, expect, it } from "vitest";

import { clampMasterlistFontSize, clampSchematicScalePercent, MASTERLIST_FONT_SIZE_MAX, MASTERLIST_FONT_SIZE_MIN, SCHEMATIC_SCALE_MAX, SCHEMATIC_SCALE_MIN, SCHEMATIC_SCALE_STEP, } from "./printOptionLimits";

describe("print option limits", () => {
    it("keeps the documented limits", () => {
        expect([MASTERLIST_FONT_SIZE_MIN, MASTERLIST_FONT_SIZE_MAX]).toEqual([8, 18]);
        expect([SCHEMATIC_SCALE_MIN, SCHEMATIC_SCALE_MAX, SCHEMATIC_SCALE_STEP]).toEqual([60, 120, 5]);
    });

    it("rounds and clamps the masterlist font size", () => {
        expect(clampMasterlistFontSize(3)).toBe(8);
        expect(clampMasterlistFontSize(30)).toBe(18);
        expect(clampMasterlistFontSize(11.6)).toBe(12);
    });

    it("snaps the schematic scale to steps of five, clamps it, and resets non-finite values to 100", () => {
        expect(clampSchematicScalePercent(Number.NaN)).toBe(100);
        expect(clampSchematicScalePercent(Number.POSITIVE_INFINITY)).toBe(100);
        expect(clampSchematicScalePercent(42)).toBe(60);
        expect(clampSchematicScalePercent(500)).toBe(120);
        expect(clampSchematicScalePercent(97)).toBe(95);
        expect(clampSchematicScalePercent(98)).toBe(100);
    });
});
