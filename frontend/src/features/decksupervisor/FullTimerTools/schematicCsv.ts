import type { SchematicMakerClassInput } from "../../../lib/serverApi";
import { getCsvHeaderValue, hasAnyCsvHeader, normalizeCsvHeader } from "../../../shared/csv/csvUtils";

const required = {
    label: ["GroupName", "label", "ServiceName", "ActivityName"],
    code: ["ID", "code", "CourseCode"],
    location: ["MainFacility", "location", "Facility"],
    day: ["Day", "DayOfTheWeek"],
    start: ["Starts", "start"],
    end: ["Ends", "end"],
};
const capacity = ["Max", "capacity", "MaximumCapacity"];
const registered = ["RegTotal", "registered", "Booked"];
const knownHeaders = new Set(
    [...Object.values(required), capacity, registered].flat().map(name => normalizeCsvHeader(name)),
);

function parseNonNegativeIntOrZero(value: string): number {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function createParser() {
    const classes: SchematicMakerClassInput[] = [];
    const headers = new Map<string, number>();
    const selected = new Set<number>();
    let width = 0;
    let row: string[] = [];
    let column = 0;
    let nonempty = false;
    let value = "";
    let state: "start" | "plain" | "quoted" | "closed" = "start";

    function append(c: string) {
        if (!nonempty && c.trim()) nonempty = true;
        if (!width || selected.has(column)) value += c;
    }

    function finishCell() {
        if (!width) {
            const name = normalizeCsvHeader(value);
            if (knownHeaders.has(name)) headers.set(name, column);
        } else if (selected.has(column)) {
            row[column] = value;
        }
        column += 1;
        value = "";
        state = "start";
    }

    function acceptRow() {
        if (!width) {
            const missing = Object.values(required)
                .filter(aliases => !hasAnyCsvHeader(headers, aliases))
                .map(aliases => aliases[0]);
            if (missing.length) throw new Error(`Missing required columns: ${missing.join(", ")}`);
            width = column;
            for (const index of headers.values()) selected.add(index);
            return;
        }
        const number = classes.length + 2;
        if (column !== width) throw new Error(`Invalid column count in row ${number}.`);
        const get = (aliases: string[]) => getCsvHeaderValue(row, headers, aliases);
        const code = get(required.code);
        const label = get(required.label);
        const location = get(required.location);
        const start = get(required.start);
        const end = get(required.end);
        if (!code || !label || !location || !start || !end || !get(required.day)) {
            throw new Error(`Missing required values in row ${number}.`);
        }
        classes.push({
            code, label, location, start, end,
            capacity: parseNonNegativeIntOrZero(get(capacity)),
            registered: parseNonNegativeIntOrZero(get(registered)),
        });
    }

    function finishRow() {
        finishCell();
        if (nonempty) acceptRow();
        column = 0;
        nonempty = false;
        row = [];
    }

    // Validate even discarded fields. An invalid quote could otherwise shift a
    // private column into an allowed field. A second quote may arrive next chunk.
    function write(text: string) {
        for (let i = 0; i < text.length; i += 1) {
            const c = text[i];
            if (state === "quoted") {
                if (c === '"') state = "closed";
                else append(c);
            } else if (c === ",") {
                finishCell();
            } else if (c === "\r" || c === "\n") {
                // The LF of a CRLF pair produces an ignored empty row.
                finishRow();
            } else if (c === '"' && (state === "start" || state === "closed")) {
                if (state === "closed") append(c);
                state = "quoted";
            } else {
                if (c === '"' || state === "closed") throw new Error("Malformed schematic CSV quoting.");
                append(c);
                state = "plain";
            }
        }
    }

    function finish() {
        if (state === "quoted") throw new Error("Malformed schematic CSV quoting.");
        finishRow();
        if (!width) throw new Error("The schematic maker CSV is empty.");
        if (!classes.length) throw new Error("No class rows found in CSV.");
        return classes;
    }

    return { write, finish };
}

export function parseSchematicMakerCsv(text: string): SchematicMakerClassInput[] {
    const parser = createParser();
    parser.write(text.replace(/^\uFEFF/, ""));
    return parser.finish();
}

function readBytes(chunk: Blob): Promise<ArrayBuffer> {
    if (chunk.arrayBuffer) return chunk.arrayBuffer();
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(new Error("Unable to read schematic CSV."));
        reader.readAsArrayBuffer(chunk);
    });
}

const chunkSize = 64 * 1024;

export async function readSchematicMakerCsv(file: File, signal?: AbortSignal): Promise<SchematicMakerClassInput[]> {
    signal?.throwIfAborted();
    const decoder = new TextDecoder();
    const parser = createParser();
    for (let offset = 0; offset < file.size; offset += chunkSize) {
        const bytes = await readBytes(file.slice(offset, offset + chunkSize)).catch(() => {
            throw new Error("Unable to read schematic CSV.");
        });
        signal?.throwIfAborted();
        parser.write(decoder.decode(bytes, { stream: true }));
    }
    parser.write(decoder.decode());
    return parser.finish();
}
