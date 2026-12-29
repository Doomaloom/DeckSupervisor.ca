import type { ClassRoster } from "../../../types/app";
import { normalizeEventId } from "../../../shared/csv/csvUtils";
import type { SchematicSheet } from "./schematicFile";

export type SheetMatch = {
    name: string;
    columns: { name: string; codes: string[] }[];
    matched: number;
    unmatchedCodes: string[];
    ambiguousCodes: string[];
};

type Course = Pick<ClassRoster, "code" | "serviceName">;

const labels = /\b(instructors?|level|time|start|end|class|course|pool|lane|schedule|schematic|session|lessons?|swim(?:mer|ming)?|splash|private|preschool|parent|tots?|adult|youth|aquatics?|lifesaving|patrol|monday|tuesday|wednesday|thursday|friday|saturday|sunday|winter|spring|summer|fall|am|pm|tbd|vacant)\b/i;

function instructorName(rows: string[][], column: number, before: number, levels: Set<string>, header: number) {
    // The merged instructor heading spans several columns. Names lower in the grid can be swimmers.
    const hasHeader = header >= 0 && header < before;
    const first = hasHeader ? header + 1 : 0;
    const last = hasHeader ? first : before - 1;
    for (let row = last; row >= first; row--) {
        const value = rows[row][column]?.trim().replace(/\s+/g, " ");
        if (!value || levels.has(value.toLowerCase())) continue;
        if (/^instructor \d+$/i.test(value)) return value;
        if (/^instructors?\b/i.test(value)) break;
        if (/^\p{L}[\p{L}\p{M} .’'-]*(?:, *\p{L}[\p{L}\p{M} .’'-]*)?$/u.test(value) && !labels.test(value)) return value;
    }
    return "";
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
        const firstRows = new Map<number, number>();
        rows.forEach((row, index) => row.forEach((cell, column) => {
            for (const token of cell.match(/\d{6,}/g) ?? []) {
                const code = normalizeEventId(token);
                if (code.length > 8) continue;
                const known = roster.has(code);
                // Extra padding alone shouldn't turn an unrelated short number into a warning.
                if (!known && token.length > 8 && code.length < 6) continue;
                if (known && !firstRows.has(column)) firstRows.set(column, index);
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
        const header = rows.findIndex(row => row.some(cell => /^instructors?\s*\/\s*levels?$/i.test(cell.trim())));
        const columns = [...assignments].sort(([a], [b]) => a - b).map(([column, codes]) => ({
            name: instructorName(rows, column, firstRows.get(column)!, levels, header),
            codes,
        }));
        return { name, columns, matched, unmatchedCodes, ambiguousCodes };
    }).sort((a, b) => b.matched - a.matched);
}
