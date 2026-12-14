import { describe, expect, it } from "vitest";
import { normalizeDayToken, normalizePersonName } from "./requestsCsv";

describe("requestsCsv normalisers", () => {
    it("maps every accepted day spelling to its two-letter code", () => {
        const cases: Array<[string, string]> = [
            ["Monday", "Mo"], ["mon", "Mo"], ["MO", "Mo"],
            ["Tuesday", "Tu"], ["tue", "Tu"], ["tues", "Tu"], ["tu", "Tu"],
            ["Wednesday", "We"], ["wed", "We"], ["we", "We"],
            ["Thursday", "Th"], ["thu", "Th"], ["thur", "Th"], ["thurs", "Th"], ["th", "Th"],
            ["Friday", "Fr"], ["fri", "Fr"], ["fr", "Fr"],
            ["Saturday", "Sa"], ["sat", "Sa"], ["sa", "Sa"],
            ["Sunday", "Su"], ["sun", "Su"], ["su", "Su"],
        ];
        cases.forEach(([input, expected]) => {
            expect(normalizeDayToken(input)).toBe(expected);
        });
    });

    it("keeps the weekday group, blanks and unknown tokens as they are", () => {
        expect(normalizeDayToken("Mo Tu We Th Fr")).toBe("Mo,Tu,We,Th,Fr");
        expect(normalizeDayToken("Mo,Tu,We,Th,Fr")).toBe("Mo,Tu,We,Th,Fr");
        expect(normalizeDayToken("   ")).toBe("");
        expect(normalizeDayToken(" Holiday ")).toBe("Holiday");
    });

    it("normalises person names by dropping brackets and punctuation", () => {
        expect(normalizePersonName("  O'Brien-Smith, Ann (Annie) ")).toBe(
            "o brien smith ann",
        );
    });
});
