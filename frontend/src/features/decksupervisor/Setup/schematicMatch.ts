import type { SwimmingClass } from "../../../lib/serverApi";
import type { SchematicSheet } from "./schematicFile";

export type SheetMatch = {
    name: string;
    columns: { name: string; classIds: string[] }[];
    matched: number;
    unmatchedCodes: string[];
    ambiguousCodes: string[];
};

type Course = Pick<SwimmingClass, "id" | "code" | "level" | "active">;

const labels = /\b(instructors?|level|time|start|end|class|course|pool|lane|schedule|schematic|session|lessons?|swim(?:mer|ming)?|splash|private|preschool|parent|tots?|adult|youth|aquatics?|lifesaving|patrol|monday|tuesday|wednesday|thursday|friday|saturday|sunday|winter|spring|summer|fall|am|pm|tbd|vacant)\b/i;

function instructorName(rows: string[][], column: number, before: number, levels: Set<string>) {
    for (let row = before - 1; row >= 0; row--) {
        const value = rows[row][column]?.trim().replace(/\s+/g, " ");
        if (!value || levels.has(value.toLowerCase())) continue;
        if (/^instructor \d+$/i.test(value)) return value;
        if (/^instructors?\b/i.test(value)) break;
        if (/^\p{L}[\p{L}\p{M} .’'-]*$/u.test(value) && !labels.test(value)) return value;
    }
    return "";
}

export function matchSchematic(sheets: SchematicSheet[], classes: Course[]): SheetMatch[] {
    const roster = new Map<string, string | null>();
    const levels = new Set<string>();
    for (const course of classes) {
        levels.add(course.level.trim().replace(/\s+/g, " ").toLowerCase());
        if (!course.id || course.active === false) continue;
        const code = course.code.trim();
        roster.set(code, roster.has(code) ? null : course.id);
    }

    return sheets.map(({ name, rows }) => {
        // Resolve conflicts before assigning anything, including codes repeated far down the sheet.
        const locations = new Map<string, number | null>();
        const firstRows = new Map<number, number>();
        rows.forEach((row, index) => row.forEach((cell, column) => {
            for (const code of cell.match(/(?<!\d)\d{6,8}(?!\d)/g) ?? []) {
                if (!firstRows.has(column)) firstRows.set(column, index);
                if (!locations.has(code)) locations.set(code, column);
                else if (locations.get(code) !== column) locations.set(code, null);
            }
        }));

        const unmatchedCodes: string[] = [];
        const ambiguousCodes: string[] = [];
        const assignments = new Map<number, string[]>();
        const assigned = new Set<string>();
        for (const [code, column] of locations) {
            const id = roster.get(code);
            if (id === undefined) unmatchedCodes.push(code);
            else if (id === null || column === null || assigned.has(id)) ambiguousCodes.push(code);
            else {
                assigned.add(id);
                if (!assignments.has(column)) assignments.set(column, []);
                assignments.get(column)!.push(id);
            }
        }
        const columns = [...assignments].sort(([a], [b]) => a - b).map(([column, classIds]) => ({
            name: instructorName(rows, column, firstRows.get(column)!, levels),
            classIds,
        }));
        return { name, columns, matched: assigned.size, unmatchedCodes, ambiguousCodes };
    }).sort((a, b) => b.matched - a.matched);
}
