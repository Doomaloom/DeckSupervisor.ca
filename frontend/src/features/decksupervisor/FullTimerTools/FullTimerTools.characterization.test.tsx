import { afterEach, describe, expect, it, vi } from "vitest";
import { schematicMakerApi } from "../../../lib/serverApi";

afterEach(() => vi.unstubAllGlobals());

describe("workbook download", () => {
    it.each([
        ['attachment; filename="schedule.xlsx"', "schedule.xlsx"],
        ["attachment; filename=schedule.zip", "schedule.zip"],
        [null, "schematic-maker-output.zip"],
    ])("keeps the binary response and handles Content-Disposition %s", async (header, filename) => {
        const bytes = new Uint8Array([80, 75, 3, 4]);
        const headers = new Headers();
        if (header) headers.set("Content-Disposition", header);
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(bytes, { headers })));
        const result = await schematicMakerApi.generate([]);
        expect(result.filename).toBe(filename);
        expect(result.blob.size).toBe(bytes.length);
    });
});
