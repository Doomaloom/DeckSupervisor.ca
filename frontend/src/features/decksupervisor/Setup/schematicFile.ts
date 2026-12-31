import { unzipSync } from "fflate";
import { parseCsvText } from "../../../shared/csv/csvUtils";

export type SchematicSheet = { name: string; rows: string[][] };

const maxRows = 5000;
const maxColumns = 256;
const maxCells = 250000;
const invalid = "Could not read this workbook. Export it again as XLSX or CSV.";
const tooLarge = "This schematic is too large. Export fewer rows or sheets.";

function readBytes(file: File): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(new Error("Could not open this file."));
        reader.readAsArrayBuffer(file);
    });
}

function elements(parent: Document | Element, name: string) {
    return Array.from(parent.getElementsByTagNameNS("*", name));
}

function richText(cell: Element) {
    return elements(cell, "t").map(part => part.textContent).join("");
}

function columnIndex(ref: string) {
    const letters = /^([A-Z]+)\d+$/.exec(ref)?.[1];
    if (!letters) throw new Error(invalid);
    let column = 0;
    for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
    return column - 1;
}

function readWorkbook(bytes: Uint8Array): SchematicSheet[] {
    let expanded = 0;
    const files = unzipSync(bytes, {
        filter({ name, originalSize, size, compression }) {
            if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name)) return false;
            expanded += compression === 0 ? size : originalSize;
            if (expanded > 12 * 1024 * 1024) throw new Error(tooLarge);
            return true;
        },
    });

    function xml(path: string) {
        if (!files[path]) throw new Error(invalid);
        const source = new TextDecoder().decode(files[path]);
        if (source.includes("<!DOCTYPE")) throw new Error(invalid);
        const doc = new DOMParser().parseFromString(source, "application/xml");
        if (doc.getElementsByTagName("parsererror").length) throw new Error(invalid);
        return doc;
    }

    const targets = new Map<string, string>();
    for (const rel of elements(xml("xl/_rels/workbook.xml.rels"), "Relationship")) {
        const target = rel.getAttribute("Target");
        if (target && rel.getAttribute("Type")?.endsWith("/worksheet")) {
            targets.set(rel.getAttribute("Id")!, target.startsWith("/") ? target.slice(1) : "xl/" + target);
        }
    }
    const strings = files["xl/sharedStrings.xml"]
        ? elements(xml("xl/sharedStrings.xml"), "si").map(richText)
        : [];
    const sheets: SchematicSheet[] = [];
    let cells = 0;
    let characters = 0;
    for (const sheet of elements(xml("xl/workbook.xml"), "sheet")) {
        const id = Array.from(sheet.attributes).find(attr => attr.localName === "id")?.value;
        const path = id && targets.get(id);
        if (!path) continue; // Workbooks can also contain chart sheets.
        if (sheets.length >= 64) throw new Error(tooLarge);
        const rows: string[][] = [];
        let nextRow = 0;
        for (const row of elements(xml(path), "row")) {
            const index = Number(row.getAttribute("r") ?? nextRow + 1) - 1;
            if (!Number.isInteger(index) || index < nextRow) throw new Error(invalid);
            nextRow = index + 1;
            const values: string[] = [];
            let nextColumn = 0;
            for (const cell of elements(row, "c")) {
                const ref = cell.getAttribute("r");
                const column = ref ? columnIndex(ref) : nextColumn;
                nextColumn = column + 1;
                const type = cell.getAttribute("t");
                // Only read stored values, including cached formula results.
                const raw = elements(cell, "v")[0]?.textContent ?? "";
                const value = type === "inlineStr" ? richText(cell)
                    : type === "s" && raw ? strings[Number(raw)] : raw;
                if (value === undefined) throw new Error(invalid);
                if (!value) continue;
                characters += value.length;
                if (index >= maxRows || column >= maxColumns || characters > 4000000) throw new Error(tooLarge);
                while (values.length < column) values.push("");
                values[column] = value;
            }
            if (!values.length) continue;
            cells += values.length;
            if (cells > maxCells) throw new Error(tooLarge);
            while (rows.length < index) rows.push([]);
            rows.push(values);
        }
        sheets.push({ name: sheet.getAttribute("name") || "Sheet", rows });
    }
    if (!sheets.length) throw new Error(invalid);
    return sheets;
}

function readCsv(text: string) {
    // A broken quote or the wrong delimiter can put two instructors' codes
    // in a single cell. Check the structure before reading any assignments.
    let quoted = false;
    let separators = 0;
    let hasComma = false;
    let alternateDelimiter = false;
    for (const char of text) {
        if (char === '"') quoted = !quoted; // Escaped pairs toggle back immediately.
        if (quoted) continue;
        if (char === ",") hasComma = true;
        if (char === ";" || char === "\t" || char === "|") alternateDelimiter = true;
        if ((char === "," || char === "\n" || char === "\r") && ++separators > maxCells) throw new Error(tooLarge);
    }
    if (quoted) throw new Error("The CSV has an unclosed quote. Check the file and upload it again.");
    if (!hasComma && alternateDelimiter) throw new Error("Export the schematic as a comma-separated CSV or XLSX file.");
    const rows = parseCsvText(text, { preserveBlankRows: true });
    if (rows.length > maxRows || rows.some(row => row.length > maxColumns)) throw new Error(tooLarge);
    return rows;
}

export async function readSchematicFile(file: File): Promise<SchematicSheet[]> {
    if (!/\.(xlsx|csv)$/i.test(file.name)) throw new Error("Choose an XLSX or CSV file.");
    if (file.size > 5 * 1024 * 1024) throw new Error(tooLarge);
    const bytes = await readBytes(file);
    if (/\.csv$/i.test(file.name)) {
        const rows = readCsv(new TextDecoder().decode(bytes));
        return [{ name: file.name.slice(0, -4), rows }];
    }
    try {
        return readWorkbook(bytes);
    } catch (error) {
        if (error instanceof Error && error.message === tooLarge) throw error;
        throw new Error(invalid);
    }
}
