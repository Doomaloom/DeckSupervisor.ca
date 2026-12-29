import { schematicMakerApi, type SchematicMakerClassInput } from "../../../lib/serverApi";

// Count each row with one comma. The last row has no comma, so reclaim that byte.
const MAX_ROW_BYTES = 1024 * 1024 - JSON.stringify({ classes: [] }).length + 1;
const MAX_FACILITIES = 500;

type Part = { rows: SchematicMakerClassInput[]; bytes: number };

export class OversizedClassError extends Error {}
export class OversizedArchiveError extends Error {}

// fflate writes classic ZIP headers. Larger counts and offsets would wrap.
export function checkArchiveSize(workbooks: number, bytes: number) {
    if (workbooks > 0xffff || bytes > 0xffffffff) throw new OversizedArchiveError();
}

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

function groupClasses(classes: SchematicMakerClassInput[]) {
    const encoder = new TextEncoder();
    const facilities = new Map<string, Part[]>();
    let total = 0;
    let workbooks = 0;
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
            workbooks += 1;
            part = { rows: [], bytes: 0 };
            parts.push(part);
        }
        part.bytes += bytes;
        part.rows.push(row);
    }
    return { facilities, total, workbooks };
}

export async function generateSchematicDownload(
    classes: SchematicMakerClassInput[],
    signal: AbortSignal,
    checkCurrent: () => void,
) {
    const { facilities, total, workbooks } = groupClasses(classes);
    checkCurrent();
    if (total <= MAX_ROW_BYTES && facilities.size <= MAX_FACILITIES) {
        return schematicMakerApi.generate(classes, signal);
    }

    checkArchiveSize(workbooks, 0);
    const { unzipSync, Zip, ZipPassThrough } = await import("fflate");
    const pieces: Blob[] = [];
    const chunks: BlobPart[] = [];
    let bytes = 0;
    let index = 0;
    const archive = new Zip((error, chunk) => {
        if (error) throw error;
        bytes += chunk.byteLength;
        checkArchiveSize(workbooks, bytes);
        chunks.push(chunk);
    });

    function addWorkbook(location: string, data: Uint8Array, suffix = "") {
        if (!data.length) throw new Error("Empty schematic workbook.");
        // XLSX is already compressed. Pass each workbook straight through.
        const entry = new ZipPassThrough(workbookName(++index, location, suffix));
        archive.add(entry);
        entry.push(data, true);
    }

    for (const { batch, suffix } of requestBatches(facilities.values())) {
        checkCurrent();
        const rows = batch.length === 1 ? batch[0].rows : batch.flatMap(part => part.rows);
        const { blob } = await schematicMakerApi.generate(rows, signal);
        checkCurrent();
        const data = new Uint8Array(await blob.arrayBuffer());
        checkCurrent();
        if (batch.length === 1) {
            addWorkbook(rows[0].location, data, suffix);
        } else {
            const files = Object.entries(unzipSync(data));
            if (files.length !== batch.length) throw new Error("Incomplete schematic archive.");
            for (const [filename, workbook] of files) {
                if (!filename.endsWith(".xlsx")) throw new Error("Unexpected schematic archive entry.");
                addWorkbook(filename.slice(0, -5).replace(/^schematic-/, ""), workbook);
            }
        }
        // Release this response's typed arrays before requesting the next batch.
        pieces.push(new Blob(chunks));
        chunks.length = 0;
    }
    checkCurrent();
    archive.end(); // The remaining chunks contain the central directory.
    return {
        blob: new Blob([...pieces, ...chunks], { type: "application/zip" }),
        filename: "schematic-maker-output.zip",
    };
}
