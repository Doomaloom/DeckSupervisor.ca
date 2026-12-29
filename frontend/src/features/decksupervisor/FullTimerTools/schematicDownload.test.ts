import { unzipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { schematicMakerApi } from "../../../lib/serverApi";
import { generateSchematicDownload, OversizedClassError } from "./schematicDownload";

const row = {
    code: "1", label: "Splash", location: "Pool", capacity: 1, registered: 0,
    start: "09:00", end: "09:30",
};
const workbook = { filename: "pool.xlsx", blob: new Blob(["xlsx"]) };
function generate(rows: typeof row[]) {
    return generateSchematicDownload(rows, new AbortController().signal, () => {});
}

afterEach(() => { vi.restoreAllMocks(); });

it.each([1, 3544])("keeps the original download for %i rows under the byte limit", async count => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValue(workbook);
    const rows = Array.from({ length: count }, (_, i) => ({ ...row, location: `Pool ${i % 25}` }));
    expect(await generate(rows)).toBe(workbook);
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][0]).toBe(rows);
});

it("counts UTF-8 bytes and preserves every row in numbered facility parts", async () => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValue(workbook);
    const rows = Array.from({ length: 5 }, (_, i) => ({ ...row, code: String(i), label: "水".repeat(100000) }));
    const { blob } = await generate([...rows, { ...row, location: "Other" }]);
    expect(api.mock.calls.map(([batch]) => batch.length)).toEqual([3, 2, 1]);
    expect(api.mock.calls.slice(0, 2).flatMap(([batch]) => batch)).toEqual(rows);
    for (const [classes] of api.mock.calls) {
        expect(new Blob([JSON.stringify({ classes })]).size).toBeLessThanOrEqual(1024 * 1024);
    }
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files)).toEqual(["001-Pool-part-1-of-2.xlsx", "002-Pool-part-2-of-2.xlsx", "003-Other.xlsx"]);
    for (const file of Object.values(files)) expect(new TextDecoder().decode(file)).toBe("xlsx");
});

it("keeps all 501 facilities even when sanitized names collide", async () => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValue(workbook);
    const rows = Array.from({ length: 501 }, (_, i) => ({ ...row, location: i < 2 ? ["../A", "..:A"][i] : String(i) }));
    const { blob } = await generate(rows);
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(api).toHaveBeenCalledTimes(501);
    expect(Object.keys(files)).toHaveLength(501);
    expect(Object.keys(files).slice(0, 2)).toEqual(["001-_A.xlsx", "002-_A.xlsx"]);
});

it("stops on failure instead of returning a partial archive", async () => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValueOnce(workbook).mockRejectedValue(new Error("failed"));
    await expect(generate(Array(3).fill({ ...row, label: "a".repeat(600000) }))).rejects.toThrow("failed");
    expect(api).toHaveBeenCalledTimes(2);
});

it("rejects a single oversized row before sending anything", async () => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValue(workbook);
    await expect(generate([{ ...row, label: "a".repeat(1024 * 1024) }])).rejects.toThrow(OversizedClassError);
    expect(api).not.toHaveBeenCalled();
});
