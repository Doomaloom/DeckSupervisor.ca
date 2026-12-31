import type { ClassRoster } from "../../../types/app";
import { normalizeEventId } from "../../../shared/csv/csvUtils";
import type { SchematicSheet } from "./schematicFile";

export type SheetMatch = {
    name: string;
    columns: { name: string; codes: string[] }[];
    worksheet?: { rows: string[][]; columns: number[]; nameRow: number | null };
    matched: number;
    unmatchedCodes: string[];
    ambiguousCodes: string[];
};

type Course = Pick<ClassRoster, "code" | "serviceName">;

const heading = /^instructors?\s*\/\s*levels?$/i;
const clock = /\b(?:[01]?\d|2[0-3]):[0-5]\d|\b(?:0?[1-9]|1[0-2])\s*[ap]\.?m\.?\b/i;
const excelTime = /^0?\.\d+$/;

export function worksheetName(value: string): string {
    const text = value.trim().replace(/\s+/g, " ");
    if (!/\p{L}/u.test(text) || clock.test(text) || /\d{6,}|^\d+\s*of\s*\d+$/i.test(text)) return "";
    return text;
}

function detectedName(value: string, levels: Set<string>) {
    const text = worksheetName(value);
    if (levels.has(text.toLowerCase()) || heading.test(text)) return "";
    if (/^(?:time|instructors?|levels?|start|end|class|course|lane|pool|inclusion|tbd|vacant)$/i.test(text)) return "";
    if (/\b(?:schedule|schematic|lessons?|swim(?:mer|ming)?|splash|preschool|lifesaving|patrol)\b/i.test(text)) return "";
    return text;
}

function findNameRow(rows: string[][], columns: number[], firstCode: number, levels: Set<string>): number | null {
    if (!columns.length) return null;
    const active = new Set(columns);
    let end = firstCode;
    for (let index = 0; index < firstCode; index++) {
        const row = rows[index];
        // A workbook title can contain the session hours. The standard heading
        // still identifies the names below it, even when the title has a time.
        if (row.some(cell => heading.test(cell.trim()))) {
            return index + 1 < firstCode ? index + 1 : null;
        }
        if (end === firstCode && row.some((cell, column) =>
            clock.test(cell) || (!active.has(column) && excelTime.test(cell.trim())))) {
            end = index;
        }
    }

    let partial: number | null = null;
    let multiple = false;
    for (let index = 0; index < end; index++) {
        const filled = columns.filter(column => detectedName(rows[index][column] ?? "", levels)).length;
        if (filled === columns.length) return index;
        if (filled >= columns.length / 2) {
            if (partial !== null) multiple = true;
            partial = index;
        }
    }
    return multiple ? null : partial;
}

export function matchSchematic(sheets: SchematicSheet[], rosters: Course[]): SheetMatch[] {
    const roster = new Map<string, string | null>();
    const levels = new Set<string>();
    for (const course of rosters) {
        levels.add(course.serviceName.trim().replace(/\s+/g, " ").toLowerCase());
        const code = normalizeEventId(course.code);
        roster.set(code, roster.has(code) ? null : course.code);
    }

    return sheets.map(({ name, rows }) => {
        // Resolve conflicts before assigning anything, including codes repeated far down the sheet.
        const locations = new Map<string, number | null>();
        let firstCode = rows.length;
        rows.forEach((row, index) => row.forEach((cell, column) => {
            if (excelTime.test(cell.trim())) return;
            for (const token of cell.match(/\d{6,}/g) ?? []) {
                const code = normalizeEventId(token);
                if (code.length > 8) continue;
                const known = roster.has(code);
                // Extra padding alone shouldn't turn an unrelated short number into a warning.
                if (!known && token.length > 8 && code.length < 6) continue;
                if (known) firstCode = Math.min(firstCode, index);
                if (!locations.has(code)) locations.set(code, column);
                else if (locations.get(code) !== column) locations.set(code, null);
            }
        }));

        const unmatchedCodes: string[] = [];
        const ambiguousCodes: string[] = [];
        const assignments = new Map<number, string[]>();
        let matched = 0;
        for (const [code, column] of locations) {
            const rosterCode = roster.get(code);
            if (rosterCode === undefined) unmatchedCodes.push(code);
            else if (rosterCode === null || column === null) ambiguousCodes.push(code);
            else {
                matched++;
                if (!assignments.has(column)) assignments.set(column, []);
                assignments.get(column)!.push(rosterCode);
            }
        }
        const indices = [...assignments.keys()].sort((a, b) => a - b);
        const nameRow = findNameRow(rows, indices, firstCode, levels);
        const columns = indices.map(column => ({
            name: nameRow === null ? "" : detectedName(rows[nameRow][column] ?? "", levels),
            codes: assignments.get(column)!,
        }));
        const worksheet = { rows, columns: indices, nameRow };
        return { name, columns, matched, unmatchedCodes, ambiguousCodes, worksheet };
    }).sort((a, b) => b.matched - a.matched);
}
