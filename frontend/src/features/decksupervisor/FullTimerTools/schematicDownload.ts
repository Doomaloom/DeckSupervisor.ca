import { schematicMakerApi, type SchematicMakerClassInput } from "../../../lib/serverApi";

const MAX_BYTES = 1024 * 1024;
const MAX_FACILITIES = 500;
const EMPTY_BYTES = JSON.stringify({ classes: [] }).length;

type Part = { rows: SchematicMakerClassInput[]; bytes: number };

export class OversizedClassError extends Error {}

function workbookName(index: number, location: string, part: number, count: number) {
    const name = location.replace(/[^a-zA-Z0-9 _-]+/g, "_").slice(0, 100).trim();
    const suffix = count > 1 ? `-part-${part}-of-${count}` : "";
    return `${String(index).padStart(3, "0")}-${name}${suffix}.xlsx`;
}

export async function generateSchematicDownload(
    classes: SchematicMakerClassInput[],
    signal: AbortSignal,
    checkCurrent: () => void,
) {
    const encoder = new TextEncoder();
    const facilities = new Map<string, Part[]>();
    // Count the JSON envelope and commas without serializing an unbounded file.
    let total = EMPTY_BYTES + classes.length - 1;
    for (const row of classes) {
        const bytes = encoder.encode(JSON.stringify(row)).length;
        if (bytes + EMPTY_BYTES > MAX_BYTES) throw new OversizedClassError();
        total += bytes;
        const location = row.location.trim();
        let parts = facilities.get(location);
        if (!parts) {
            parts = [];
            facilities.set(location, parts);
        }
        let part = parts[parts.length - 1];
        if (!part || part.bytes + 1 + bytes > MAX_BYTES) {
            part = { rows: [], bytes: EMPTY_BYTES };
            parts.push(part);
        }
        part.bytes += bytes + (part.rows.length ? 1 : 0);
        part.rows.push(row);
    }

    checkCurrent();
    if (total <= MAX_BYTES && facilities.size <= MAX_FACILITIES) {
        return schematicMakerApi.generate(classes, signal);
    }

    const { zipSync } = await import("fflate");
    const files: Record<string, Uint8Array> = {};
    let index = 0;
    for (const [location, parts] of facilities) {
        for (const [i, part] of parts.entries()) {
            checkCurrent();
            const { blob } = await schematicMakerApi.generate(part.rows, signal);
            checkCurrent();
            const name = workbookName(++index, location, i + 1, parts.length);
            files[name] = new Uint8Array(await blob.arrayBuffer());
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
