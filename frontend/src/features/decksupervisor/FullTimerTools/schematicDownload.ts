import { schematicMakerApi, type SchematicMakerClassInput } from "../../../lib/serverApi";

// Count each row with one comma. The last row has no comma, so reclaim that byte.
const MAX_ROW_BYTES = 1024 * 1024 - JSON.stringify({ classes: [] }).length + 1;
const MAX_FACILITIES = 500;

type Part = { rows: SchematicMakerClassInput[]; bytes: number };

export class OversizedClassError extends Error {}

function workbookName(index: number, location: string, suffix: string) {
    const name = location.replace(/[^a-zA-Z0-9 _-]+/g, "_").slice(0, 100).trim();
    return `${String(index).padStart(3, "0")}-${name}${suffix}.xlsx`;
}

function* requestBatches(facilities: Iterable<Part[]>) {
    let whole: Part[] = [];
    let bytes = 0;
    for (const parts of facilities) {
        // Each part needs its own workbook, even when its facility name repeats.
        if (parts.length > 1) {
            for (const [i, part] of parts.entries()) {
                yield { batch: [part], suffix: `-part-${i + 1}-of-${parts.length}` };
            }
            continue;
        }
        const [part] = parts;
        if (whole.length === MAX_FACILITIES || bytes + part.bytes > MAX_ROW_BYTES) {
            yield { batch: whole, suffix: "" };
            whole = [];
            bytes = 0;
        }
        whole.push(part);
        bytes += part.bytes;
    }
    if (whole.length) yield { batch: whole, suffix: "" };
}

export async function generateSchematicDownload(
    classes: SchematicMakerClassInput[],
    signal: AbortSignal,
    checkCurrent: () => void,
) {
    const encoder = new TextEncoder();
    const facilities = new Map<string, Part[]>();
    let total = 0;
    for (const row of classes) {
        const bytes = encoder.encode(JSON.stringify(row)).length + 1;
        if (bytes > MAX_ROW_BYTES) throw new OversizedClassError();
        total += bytes;
        const location = row.location.trim();
        let parts = facilities.get(location);
        if (!parts) {
            parts = [];
            facilities.set(location, parts);
        }
        let part = parts[parts.length - 1];
        if (!part || part.bytes + bytes > MAX_ROW_BYTES) {
            part = { rows: [], bytes: 0 };
            parts.push(part);
        }
        part.bytes += bytes;
        part.rows.push(row);
    }

    checkCurrent();
    if (total <= MAX_ROW_BYTES && facilities.size <= MAX_FACILITIES) {
        return schematicMakerApi.generate(classes, signal);
    }

    const { unzipSync, zipSync } = await import("fflate");
    const files: Record<string, Uint8Array> = {};
    let index = 0;
    for (const { batch, suffix } of requestBatches(facilities.values())) {
        checkCurrent();
        const rows = batch.length === 1 ? batch[0].rows : batch.flatMap(part => part.rows);
        const { blob } = await schematicMakerApi.generate(rows, signal);
        checkCurrent();
        const data = new Uint8Array(await blob.arrayBuffer());
        if (batch.length === 1) {
            files[workbookName(++index, rows[0].location, suffix)] = data;
            continue;
        }
        const workbooks = Object.entries(unzipSync(data));
        if (workbooks.length !== batch.length) throw new Error("Incomplete schematic archive.");
        for (const [filename, workbook] of workbooks) {
            if (!filename.endsWith(".xlsx")) throw new Error("Unexpected schematic archive entry.");
            const location = filename.slice(0, -5).replace(/^schematic-/, "");
            files[workbookName(++index, location, "")] = workbook;
        }
    }
    checkCurrent();
    // XLSX files are already compressed.
    const bytes = zipSync(files, { level: 0 });
    return {
        blob: new Blob([bytes], { type: "application/zip" }),
        filename: "schematic-maker-output.zip",
    };
}
