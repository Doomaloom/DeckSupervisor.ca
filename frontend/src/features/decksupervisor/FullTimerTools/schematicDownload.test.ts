import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { schematicMakerApi } from "../../../lib/serverApi";
import { checkArchiveSize, generateSchematicDownload, OversizedArchiveError, OversizedClassError } from "./schematicDownload";

const row = {
    code: "1", label: "Splash", location: "Pool", capacity: 1, registered: 0,
    start: "09:00", end: "09:30",
};
const workbook = { filename: "pool.xlsx", blob: new Blob(["xlsx"]) };
function generate(rows: typeof row[]) {
    return generateSchematicDownload(rows, new AbortController().signal, () => {});
}

// Match the API's single XLSX / multi-workbook ZIP response. Each stand-in
// workbook contains its class codes so we can also check the final download.
function mockWorkbooks() {
    return vi.spyOn(schematicMakerApi, "generate").mockImplementation(async classes => {
        const locations = [...new Set(classes.map(c => c.location))];
        const files = locations.map(location => {
            const codes = classes.filter(c => c.location === location).map(c => c.code);
            return [`schematic-${location}.xlsx`, strToU8(codes.join(","))] as const;
        });
        if (files.length === 1) return { filename: files[0][0], blob: new Blob([files[0][1]]) };
        return { filename: "pools.zip", blob: new Blob([zipSync(Object.fromEntries(files))]) };
    });
}

function manyFacilities() {
    return Array.from({ length: 501 }, (_, i) => ({
        ...row, location: i === 0 ? "../A" : i === 500 ? "..:A" : `Pool ${i}`, code: String(i),
    }));
}

afterEach(() => { vi.restoreAllMocks(); });

it.each([1, 3544])("keeps the original download for %i rows under the byte limit", async count => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValue(workbook);
    const rows = Array.from({ length: count }, (_, i) => ({ ...row, location: `Pool ${i % 25}` }));
    expect(await generate(rows)).toBe(workbook);
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][0]).toBe(rows);
});

it("packs whole interleaved facilities and splits only those over 1 MiB of UTF-8 JSON", async () => {
    const api = mockWorkbooks();
    const label = "水".repeat(190);
    const rows = Array.from({ length: 2000 }, (_, i) => {
        const locations = i < 600 ? ["Pool", "North", "South", "West"] : ["Pool"];
        return locations.map(location => ({ ...row, code: `${location}-${i}`, location, label }));
    }).flat();
    const { blob } = await generate(rows);
    const codes = rows.map(c => c.code).sort();
    expect(api).toHaveBeenCalledTimes(4);
    expect(api.mock.calls.flatMap(([batch]) => batch.map(c => c.code)).sort()).toEqual(codes);
    for (const [classes] of api.mock.calls) {
        expect(new Blob([JSON.stringify({ classes })]).size).toBeLessThanOrEqual(1024 * 1024);
    }
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files)).toEqual([
        "001-Pool-part-1-of-2.xlsx", "002-Pool-part-2-of-2.xlsx",
        "003-North.xlsx", "004-South.xlsx", "005-West.xlsx",
    ]);
    expect(Object.values(files).flatMap(file => strFromU8(file).split(",")).sort()).toEqual(codes);
});

it("packs 501 facilities into two requests even when sanitized names collide", async () => {
    const api = mockWorkbooks();
    const { blob } = await generate(manyFacilities());
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(api.mock.calls.map(([classes]) => classes.length)).toEqual([500, 1]);
    expect(Object.keys(files)).toHaveLength(501);
    expect(strFromU8(files["001-_A.xlsx"])).toBe("0");
    expect(strFromU8(files["501-_A.xlsx"])).toBe("500");
});

it("stops on failure instead of returning a partial archive", async () => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValueOnce(workbook)
        .mockRejectedValue(new Error("failed"));
    await expect(generate(Array(2000).fill({ ...row, label: "水".repeat(190) }))).rejects.toThrow("failed");
    expect(api).toHaveBeenCalledTimes(2);
});

it("rejects a ZIP response missing workbooks before proceeding", async () => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValue({
        filename: "pools.zip", blob: new Blob([zipSync({ "one.xlsx": strToU8("1") })]),
    });
    await expect(generate(manyFacilities())).rejects.toThrow("Incomplete schematic archive");
    expect(api).toHaveBeenCalledTimes(1);
});

it("rejects a single oversized row before sending anything", async () => {
    const api = vi.spyOn(schematicMakerApi, "generate").mockResolvedValue(workbook);
    await expect(generate([{ ...row, label: "a".repeat(1024 * 1024) }])).rejects.toThrow(OversizedClassError);
    expect(api).not.toHaveBeenCalled();
});

it("rejects output that would overflow the ZIP entry count or byte offsets", () => {
    expect(() => checkArchiveSize(65_535, 2 ** 32 - 1)).not.toThrow();
    expect(() => checkArchiveSize(65_536, 1)).toThrow(OversizedArchiveError);
    expect(() => checkArchiveSize(1, 2 ** 32)).toThrow(OversizedArchiveError);
});
